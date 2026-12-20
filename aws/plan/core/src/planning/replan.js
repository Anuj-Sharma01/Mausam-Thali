import { rateFor, mealTotal } from "../pricing.js";
// Re-plan on live changes and explain the difference. Pure: the caller fetches weather, prices and safety.
import { assess, buildPlan, classifyWeather } from "../planner.js";
import { diffPlans } from "../adapt.js";
import { gramsFor } from "../mealRules.js";
import { eligible, evaluateHealth } from "../healthSafety.js";
import { getCity } from "./cities.js";
import { optimize } from "./optimizer.js";
import { applyRegion } from "./regionalFoods.js";
import { applyFestival, festivalMenus } from "./festivals.js";
import { pausedRoutine, recommend } from "./exercise.js";

const suppressedPlan = { plan: [], suppressed: true };

// A lock keeps one dish on one date: what is cooked, not that day's weather or price.
export const lockKey = (date, slot) => date + "|" + slot;
export const lockOf = ({ name, items, why, ruleId, weights }) => ({
  // Recipe titles can exceed what the server accepts.
  name: name.slice(0, 100),
  items,
  why,
  ruleId,
  ...(weights && { weights }),
});

function relock(computed, dish, prices) {
  const { regional: _, weights: __, ...slot } = computed;
  const rates = dish.items.map((n) => rateFor(prices, n));
  const costs = dish.items.map((n, i) =>
    Math.ceil((rates[i] * (dish.weights?.[i] ?? gramsFor(n))) / 1000),
  );
  return {
    ...slot,
    ...lockOf(dish),
    rates,
    costs,
    cost: mealTotal(costs, computed.key),
  };
}

// Fails closed: anything but an explicit "not blocked" suppresses the plan.
export function makePlan({
  profile,
  values,
  days,
  swaps = {},
  options = {},
  prices = {},
  safety,
  city,
  generated,
  locks = {},
}) {
  if (safety?.safetyBlocked !== false || !Array.isArray(safety.blockedFoods))
    return suppressedPlan;
  const blocked = new Set(safety.blockedFoods);
  const safe = {
    ...options,
    // Festivals are applied here, so the core planner gets none.
    festival: "",
    prices,
    exclude: [...(options.exclude ?? []), ...blocked],
  };
  const report = assess(values, options.ranges);
  const banned = new Set(safe.exclude);
  let festival;
  const health = evaluateHealth(profile.health, profile.diet, safe.exclude);
  const released = new Map();
  // A lock never outranks a hard constraint.
  const refusal = (dish) =>
    !eligible(dish.items, health) || dish.items.some((n) => banned.has(n))
      ? "it no longer fits your allergies, exclusions or diet"
      : dish.ruleId.startsWith("festival.") && report.flagged.length
        ? "festival sweets are held while report values are flagged"
        : "";
  // Locked dishes go on last, so they also bind every optimizer candidate.
  const keep = (plan) =>
    plan.map((day, i) => ({
      ...day,
      meals: day.meals.map((meal) => {
        const key = lockKey(days[i]?.date, meal.key);
        const dish = locks[key];
        if (!dish) return meal;
        const reason = refusal(dish);
        if (!reason) return relock(meal, dish, prices);
        released.set(key, { key, name: dish.name, reason });
        return meal;
      }),
    }));
  const adjust = (plan) => keep(shape(plan));
  // Regional availability, then the festival treat.
  function shape(plan) {
    const local = applyRegion(plan, {
      city,
      date: days[0]?.date,
      banned,
      prices,
      inSeason: generated?.available ?? undefined,
    });
    if (!options.festival) return local;
    const treat = applyFestival(local, {
      id: options.festival,
      city,
      flagged: report.flagged.length > 0,
      banned,
      diet: profile.diet,
      prices,
      dish: generated?.festival,
    });
    festival = treat.festival;
    return treat.plan;
  }
  function core() {
    const plan = buildPlan(profile, values, days, swaps, safe);
    return plan.length ? adjust(plan) : plan;
  }
  // A weekly budget switches to the optimizer. Otherwise the core plan as is.
  const { plan, optimization } =
    safe.budget > 0
      ? optimize({
          profile,
          values,
          days,
          swaps,
          options: safe,
          prices,
          adjust,
        })
      : { plan: core() };
  if (
    !plan.length ||
    plan.some((d) => d.meals.some((m) => m.items.some((n) => blocked.has(n))))
  )
    return suppressedPlan;
  // Like the regional rules, weather-aware movement needs a city.
  if (city)
    plan.forEach((day, index) => {
      const { routine, ...exercise } = recommend({
        routine: day.routine,
        day: days[index],
        index,
        safety,
      });
      day.routine = routine;
      day.exercise = exercise;
    });
  else if (safety.holdMovement !== false)
    for (const day of plan) day.routine = [...pausedRoutine];
  return {
    plan,
    suppressed: false,
    ...(festival && { festival }),
    ...(optimization && { optimization }),
    ...(released.size && { released: [...released.values()] }),
  };
}

const itemCost = (prices, n) =>
  Math.ceil((rateFor(prices, n) * gramsFor(n)) / 1000);
const band = (aqi) => (aqi === null ? "none" : aqi > 100 ? "high" : "ok");
const wet = (day) =>
  (day.hours ?? []).reduce(
    (sum, h) => sum + (Number.isFinite(h?.rainfall) ? h.rainfall : 0),
    0,
  ) >= 1;

function aqiMessage(before, after) {
  if (after === null) return "AQI became unavailable";
  if (after > 100) return "AQI rose to " + after + ", above the indoor limit";
  return before === null
    ? "AQI is available again at " + after
    : "AQI fell to " + after + ", back within the indoor limit";
}

// Days are compared by position, which is how the planner reads them.
function dayTriggers(a, b, oldMeals, newMeals, day) {
  const x = classifyWeather(a),
    y = classifyWeather(b),
    found = [],
    parts = [];
  if (band(x.aqi) !== band(y.aqi))
    found.push({ type: "aqi", day, message: aqiMessage(x.aqi, y.aqi) });
  if (x.condition !== y.condition)
    parts.push("weather changed from " + x.condition + " to " + y.condition);
  if (x.chilly !== y.chilly)
    parts.push(y.chilly ? "it turned chilly" : "it is no longer chilly");
  if (Math.abs(x.temp - y.temp) >= 5)
    parts.push("temperature moved from " + x.temp + "°C to " + y.temp + "°C");
  if (wet(a) !== wet(b))
    parts.push(wet(b) ? "rain is now expected" : "rain is no longer expected");
  newMeals.forEach((m, j) => {
    const old = oldMeals[j];
    if (old.mode !== m.mode)
      parts.push(
        m.key + " weather changed from " + old.weather + " to " + m.weather,
      );
  });
  if (parts.length)
    found.push({ type: "weather", day, message: parts.join("; ") });
  return found;
}

export function replan({
  profile,
  values,
  swaps,
  options,
  safety,
  previous,
  current,
  generated,
  previousGenerated = generated,
  locks,
}) {
  const city = getCity(current.city ?? "pune")?.name;
  const before = getCity(previous.city)?.name ?? city;
  const prices = current.prices ?? {};
  // Without a price snapshot there is nothing to compare prices against.
  const oldPrices = previous.prices ?? prices;
  const shared = { profile, values, swaps, options, safety, locks };
  const next = makePlan({
    ...shared,
    city: current.city,
    days: current.days,
    prices,
    generated,
  });
  const festival = options?.festival ?? "";
  const oldFestival = previous.festival ?? festival;
  // The raw city: an app that sends none must keep getting none back.
  const snapshot = {
    city: getCity(current.city)?.name,
    festival,
    prices,
  };
  const none = (summary) => ({
    ...next,
    diff: {
      changed: false,
      triggers: [],
      summary,
      changes: [],
      costDelta: 0,
      snapshot,
    },
  });
  if (next.suppressed)
    return none("Planning is paused, so there is nothing to compare.");
  const old = makePlan({
    ...shared,
    options: { ...options, festival: oldFestival },
    city: previous.city ?? current.city,
    days: previous.days,
    prices: oldPrices,
    generated: previousGenerated,
  });
  if (old.suppressed) return none("There is no previous plan to compare.");

  const triggers = [];
  if (before !== city)
    triggers.push({
      type: "city",
      message: "City changed from " + before + " to " + city,
    });
  if (oldFestival !== festival)
    triggers.push({
      type: "festival",
      message: festival
        ? "Festival Mode is on for " +
          (festivalMenus[festival]?.label ?? festival)
        : "Festival Mode is off",
    });
  if (previous.days[0].date !== current.days[0].date)
    triggers.push({
      type: "date",
      message: "The forecast week has moved on",
    });
  current.days.forEach((d, i) =>
    triggers.push(
      ...dayTriggers(
        previous.days[i],
        d,
        old.plan[i].meals,
        next.plan[i].meals,
        i,
      ),
    ),
  );
  const planned = new Set(
    [...old.plan, ...next.plan].flatMap((d) => d.meals.flatMap((m) => m.items)),
  );
  const priced = new Map();
  for (const n of planned)
    if (itemCost(oldPrices, n) !== itemCost(prices, n)) {
      const message =
        n +
        " price " +
        (rateFor(prices, n) > rateFor(oldPrices, n) ? "rose" : "fell") +
        " from ₹" +
        rateFor(oldPrices, n) +
        " to ₹" +
        rateFor(prices, n) +
        "/kg";
      priced.set(n, message);
      triggers.push({ type: "price", message });
    }

  const find = (type, day) =>
    triggers.find(
      (t) => t.type === type && (day === undefined || t.day === day),
    );
  const moved = (t) =>
    before !== city && ["aqi", "weather"].includes(t.type)
      ? "After moving to " + city + ": " + t.message
      : t.message;
  const cause = (t) =>
    t
      ? { trigger: t.type, why: moved(t) }
      : { trigger: "plan", why: "Rebalanced for your budget or preferences" };
  function mealCause(i, j) {
    const a = old.plan[i].meals[j],
      b = next.plan[i].meals[j];
    const festive = (m) => m.ruleId.startsWith("festival.");
    if (a.name !== b.name && (festive(a) || festive(b))) {
      const t = find("festival") ?? find("city") ?? find("date");
      return {
        trigger: t?.type ?? "festival",
        why: festive(b)
          ? "Festival Mode added " + b.name
          : a.name + " was a festival treat and no longer applies",
      };
    }
    if (a.mode !== b.mode) return cause(find("weather", i));
    if (a.regional !== b.regional) {
      const t = find("city") ?? find("date");
      return {
        trigger: t?.type ?? "plan",
        why: b.regional ?? "Regional restrictions no longer apply in " + city,
      };
    }
    const item = [...a.items, ...b.items].find((n) => priced.has(n));
    if (item) return cause({ type: "price", message: priced.get(item) });
    if (priced.size && [a, b].some((m) => /^(budget|variety)\./.test(m.ruleId)))
      return cause({
        type: "price",
        message: "Swapped for your budget after price changes",
      });
    return cause(find("city") ?? find("date"));
  }

  const diff = diffPlans(old.plan, next.plan);
  const changes = [];
  next.plan.forEach((d, i) => {
    d.meals.forEach((m, j) => {
      const was = old.plan[i].meals[j];
      const swapped = diff.changes.some((c) => c.day === i && c.slot === m.key);
      if (!swapped && was.cost === m.cost) return;
      changes.push({
        kind: swapped ? "meal" : "cost",
        day: i,
        slot: m.key,
        from: was.name,
        to: m.name,
        costFrom: was.cost,
        costTo: m.cost,
        ...mealCause(i, j),
      });
    });
  });
  for (const { day, slot, from, to } of diff.movement) {
    // A weather or AQI change on that day explains itself; otherwise use the exercise reason.
    const seen = find("aqi", day) ?? find("weather", day);
    const reason = !seen && next.plan[day].exercise?.reasons[0];
    changes.push({
      kind: "movement",
      day,
      slot,
      from,
      to,
      ...cause(
        find("aqi", day) ??
          find("weather", day) ??
          find("city") ??
          find("date"),
      ),
      ...(reason && { why: reason }),
    });
  }

  const count = (kind) => changes.filter((c) => c.kind === kind).length;
  const summary = changes.length
    ? count("meal") +
      " meal, " +
      count("movement") +
      " movement and " +
      count("cost") +
      " cost-only changes. Weekly food cost " +
      (diff.delta
        ? "₹" + Math.abs(diff.delta) + (diff.delta > 0 ? " higher." : " lower.")
        : "unchanged.")
    : "No change to your plan.";
  return {
    ...next,
    diff: {
      changed: changes.length > 0,
      triggers,
      summary,
      changes,
      costDelta: diff.delta,
      snapshot,
    },
  };
}

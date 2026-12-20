import { rateFor, mealTotal } from "./pricing.js";
import { eligible } from "./healthSafety.js";
import { foods } from "./data.js";
import { gramsFor } from "./mealRules.js";
export const festivals = {
  sankranti: {
    label: "Makar Sankranti · Maharashtra",
    name: "Tilgul",
    items: ["Til", "Jaggery"],
  },
  lohri: {
    label: "Lohri · Punjab",
    name: "Peanuts and rewari",
    items: ["Peanuts", "Til", "Jaggery"],
  },
};
export function weekCost(plan) {
  return plan.reduce((s, d) => s + d.meals.reduce((t, m) => t + m.cost, 0), 0);
}
// Evidence of a named nutrient only. No nutrient targets or medical equivalence.
const nutrientLabels = {
  protein: "Protein",
  iron: "Iron",
  calcium: "Calcium",
  fibre: "Fibre",
  C: "Vitamin C",
  D: "Vitamin D",
  B12: "Vitamin B12",
  potassium: "Potassium",
  folate: "Folate",
  carbohydrate: "Carbohydrates",
  fat: "Fat",
};
function evidence(food, target, records, now) {
  const record = records[food];
  if (
    record?.food !== food ||
    record.source !== "USDA FoodData Central" ||
    record.confidence !== "exact generic description" ||
    record.basis !== "100 g" ||
    !(record.expiresAt > now)
  )
    return false;
  const value = record.nutrients?.[nutrientLabels[foods[target].nutrients]];
  return Number.isFinite(value?.amount) && value.amount > 0;
}
export function adapt(
  plan,
  report,
  make,
  swaps,
  { festival = "", budget = 0, prices = {}, nutrition = {} } = {},
  safety,
) {
  const avoid = safety.blocked,
    candidates = [],
    feast = festivals[festival];
  const uses = new Map();
  const now = Date.now();
  function prepare(m) {
    if (m.items.some((n) => !Object.hasOwn(foods, n))) return null;
    const removed = m.items.filter((n) => avoid.has(n));
    const measured = [];
    let items = m.items.slice();
    if (items.some((n) => avoid.has(n))) {
      const available = [
        "Moong",
        "Chana",
        "Masoor",
        "Rajma",
        "Bajra",
        "Rice",
        "Carrot",
        "Peas",
        "Guava",
        "Orange",
        "Jowar",
        "Poha",
        "Amla",
        "Cabbage",
        "Besan",
        "Ragi",
        "Tomato",
        "Dalia",
      ].filter((n) => !avoid.has(n) && !items.includes(n));
      items = items.map((n) => {
        if (!avoid.has(n)) return n;
        // Catalogue tags are a similarity hint only. No clinical equivalence is assumed.
        const rank = (x) => [
          Number(foods[x].category === foods[n].category),
          Number(evidence(x, n, nutrition, now)),
          Number(foods[x].nutrients === foods[n].nutrients),
          Number(Boolean(prices[x]?.date && prices[x].marketCount > 0)),
          budget ? -(rateFor(prices, x) * gramsFor(x)) : 0,
          -(uses.get(x) ?? 0),
        ];
        available.sort((a, b) => {
          const x = rank(a),
            y = rank(b);
          for (let i = 0; i < x.length; i++)
            if (x[i] !== y[i]) return y[i] - x[i];
          return 0;
        });
        const pick = available.shift();
        if (pick && evidence(pick, n, nutrition, now))
          measured.push(pick + " (" + nutrientLabels[foods[n].nutrients] + ")");
        return pick;
      });
      if (items.includes(undefined)) return null;
      m = {
        ...m,
        name: items.slice(0, 3).join(" & ") + " bowl",
        why:
          "Excluded " +
          removed.join(", ") +
          ". " +
          (measured.length
            ? "USDA reports " + measured.join(", ") + ". "
            : "Nutrient equivalence unverified. ") +
          "Ranked by category, nutrient evidence, recent market reports, budget and variety. Review suitability with a dietitian.",
        ruleId: "ingredient.excluded",
      };
    }
    if (!eligible(items, safety)) return null;
    if (safety.entries.length) {
      m = {
        ...m,
        name: items.slice(0, 3).join(" & ") + " bowl",
        why: removed.length
          ? m.why
          : "Listed ingredients match your diet and exclusions. Selected for " +
            m.weather.toLowerCase() +
            " weather and weekly variety.",
      };
    }
    const costs = items.map((n) =>
      Math.ceil((rateFor(prices, n) * gramsFor(n)) / 1000),
    );
    return {
      ...m,
      items,
      rates: items.map((n) => rateFor(prices, n)),
      costs,
      cost: mealTotal(costs, m.key),
      ruleId: m.ruleId || "menu." + m.mode,
    };
  }
  for (const [i, d] of plan.entries()) {
    for (let j = 0; j < 4; j++) {
      const id = i + "-" + j,
        original = d.meals[j];
      let m = original;
      if (
        !i &&
        j === 2 &&
        feast &&
        report.complete &&
        !report.flagged.length &&
        !feast.items.some((x) => avoid.has(x))
      ) {
        m = {
          ...m,
          name: feast.name,
          items: feast.items,
          why: "Your festival choice · Share a small serving with family.",
          ruleId: "festival." + festival,
        };
      }
      d.meals[j] = prepare(m);
      if (!d.meals[j]) {
        for (const k of [0, 1, 2]) {
          d.meals[j] = prepare(make(i, j, k));
          if (d.meals[j]) break;
        }
        if (!d.meals[j]) return [];
      }
      for (const food of d.meals[j].items)
        uses.set(food, (uses.get(food) ?? 0) + 1);
      if (budget > 0 && m === original && !(id in swaps)) {
        let best = d.meals[j];
        for (const k of [1, 2]) {
          const option = prepare(make(i, j, k));
          if (option && option.cost < best.cost) best = option;
        }
        const saving = d.meals[j].cost - best.cost;
        if (saving > 0) candidates.push({ i, j, best, saving });
      }
    }
  }
  // Each slot is independent. Largest savings first minimizes the number of edits.
  let total = weekCost(plan);
  for (const { i, j, best, saving } of candidates.sort(
    (a, b) => b.saving - a.saving,
  )) {
    if (total <= budget) break;
    plan[i].meals[j] = {
      ...best,
      ruleId: "budget.lower",
      why: "Lower cost · " + best.why,
    };
    total -= saving;
  }
  return plan;
}
export function diffPlans(a, b) {
  if (a?.length !== 7 || b?.length !== 7) return null;
  const changes = [],
    movement = [];
  b.forEach((d, i) => {
    const last = a[i];
    d.meals.forEach((m, j) => {
      const old = last.meals[j];
      if (old.name === m.name && old.items.join() === m.items.join()) return;
      const reason =
        m.mode !== old.mode
          ? m.weather + " weather"
          : m.ruleId === "budget.lower"
            ? "Lower cost"
            : old.ruleId === "budget.lower"
              ? "Budget adjustment"
              : [m, old].some((x) => x.ruleId.startsWith("festival."))
                ? "Festival choice"
                : [m, old].some((x) => x.ruleId === "ingredient.excluded")
                  ? "Ingredient preference"
                  : "Meal swap";
      changes.push({
        day: i,
        slot: m.key,
        from: old.name,
        to: m.name,
        ruleId: m.ruleId,
        contextChange: reason,
      });
    });
    if (last.routine[0] !== d.routine[0]) {
      const w = d.weather;
      movement.push({
        day: i,
        slot: "Move",
        from: last.routine[0],
        to: d.routine[0],
        ruleId: "move.weather",
        contextChange: w.chilly
          ? "Cold morning"
          : w.aqi > 100
            ? "High AQI"
            : w.inside
              ? "Indoor conditions"
              : "Outdoor conditions restored",
      });
    }
  });
  return {
    changes,
    movement,
    unchanged: 28 - changes.length,
    delta: weekCost(b) - weekCost(a),
  };
}

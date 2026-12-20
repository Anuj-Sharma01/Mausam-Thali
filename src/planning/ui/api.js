// Network with on-device fallbacks. A server answer of "paused" is always respected.
import { forecast } from "../../../aws/weather/provider.mjs";
import { API_BASE, sampleWeather } from "../../services.js";
import { makePlan, replan } from "../replan.js";
import { toSafety } from "../safetyAdapter.js";
import { substituteRules } from "../substituteRules.js";

export const BASE = (
  import.meta.env?.VITE_PLAN_API_BASE ||
  API_BASE ||
  ""
).replace(/\/+$/, "");
const HOUR = 3600000;

async function json(url, options, timeout) {
  const response = await fetch(url, {
    ...options,
    credentials: "omit",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw Error("Request failed");
  return response.json();
}

function checked(data, now) {
  const age = now - Date.parse(data?.fetchedAt);
  if (
    !(age > -300000 && age < 3 * HOUR) ||
    data.days?.length !== 7 ||
    !data.days.every(
      (d) =>
        /^\d{4}-\d{2}-\d{2}$/.test(d.date) &&
        Number.isFinite(d.temp) &&
        d.hours?.length === 24,
    )
  )
    throw Error("Unverified forecast");
  const stale = data.stale === true || age > 0.75 * HOUR;
  return {
    source: "Open-Meteo",
    fetchedAt: data.fetchedAt,
    stale,
    days: stale ? data.days.map((d) => ({ ...d, stale: true })) : data.days,
  };
}

export async function loadWeather(city, now = Date.now()) {
  const tries = [];
  if (BASE)
    tries.push(() =>
      json(BASE + "/weather?city=" + city.toLowerCase(), {}, 8500),
    );
  if (globalThis.location?.protocol.startsWith("http"))
    tries.push(() => forecast(now, fetch, city));
  for (const attempt of tries)
    try {
      return checked(await attempt(), now);
    } catch {
      // Try the next source.
    }
  return {
    source: "Sample",
    fetchedAt: null,
    stale: false,
    days: sampleWeather().map((d, i) => ({
      ...d,
      ...d.hours[10],
      date: new Date(now + 19800000 + i * 86400000).toISOString().slice(0, 10),
    })),
  };
}

const post = (path, body) =>
  json(
    BASE + path,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    12000,
  );
// Medicines and supplements never leave the device.
const shared = (health) =>
  health &&
  Object.fromEntries(
    Object.entries(health).filter(
      ([k]) => !["medications", "supplements"].includes(k),
    ),
  );

export async function requestPlan({ safety, device = {}, ...input }) {
  const { profile, values, days, swaps, options, previous, locks } = input;
  if (safety.paused)
    return {
      plan: [],
      suppressed: true,
      review: safety.reasons,
      via: "This device",
    };
  let problem = "No planning service is configured.";
  if (BASE)
    try {
      const result = await post("/plan", {
        confirmed: true,
        profile: { ...profile, health: shared(profile.health) },
        values,
        days,
        swaps,
        options,
        ...(previous && { previous }),
        ...(locks && { locks }),
      });
      // The server only sees part of the health entry, so its plan is checked here too.
      if (
        typeof result.suppressed === "boolean" &&
        [0, 7].includes(result.plan?.length) &&
        result.plan.every((d) =>
          d.meals.every((m) => m.items.every((n) => !safety.blocked.has(n))),
        )
      )
        return { ...result, via: "API" };
      problem = "The planning service sent an unusable plan.";
    } catch (error) {
      problem = "The planning service did not answer.";
      console.warn(
        JSON.stringify({ event: "plan", stage: "api", name: error.name }),
      );
    }
  const local = {
    profile,
    values,
    swaps,
    locks,
    options: { ...options, nutrition: device.nutrition },
    safety: toSafety(safety),
  };
  const prices = device.prices ?? {};
  const result = previous
    ? replan({
        ...local,
        previous,
        current: { city: profile.city, days, prices },
      })
    : makePlan({ ...local, city: profile.city, days, prices });
  return { ...result, via: "This device", problem };
}

export async function requestSubstitute({
  food,
  pantry,
  profile,
  exclude,
  safety,
  city,
}) {
  if (safety.paused)
    return {
      substitute: null,
      recipe: null,
      reason: "Substitutions are paused until a clinician clears them.",
      source: "fallback-rules",
    };
  const banned = new Set([...exclude, ...safety.blocked]);
  if (BASE)
    try {
      const result = await post("/plan/substitute", {
        food,
        pantry,
        city,
        safety: toSafety(safety),
        profile: {
          diet: profile.diet,
          exclude,
          health: shared(profile.health),
        },
      });
      if ("substitute" in result && !banned.has(result.substitute))
        return result;
    } catch (error) {
      console.warn(
        JSON.stringify({ event: "substitute", stage: "api", name: error.name }),
      );
    }
  return {
    ...substituteRules({
      food,
      pantry,
      diet: profile.diet,
      banned,
      city,
    }).result,
    source: "fallback-rules",
  };
}

import { evaluateHealth, eligible } from "./healthSafety.js";
import { adapt } from "./adapt.js";
import { chooseMeal, slots } from "./mealRules.js";
import { kind } from "./conditions.js";
import { labs, routines } from "./data.js";
function assess(values, ranges) {
  const byName = {};
  const measured = [];
  let valid = Array.isArray(values) && values.length === labs.length;
  const flagged = [],
    serious = [];
  labs.forEach(([name, unit, min, max, stop], i) => {
    const value = values?.[i];
    // Evaluate stops even if a custom reference range fails validation.
    if (Number.isFinite(value) && value >= 0 && stop(value)) serious.push(i);
    if (ranges?.[i]) [min, max] = ranges[i];
    const exclusive = ["LDL", "Fasting glucose"].includes(name);
    const above = exclusive ? value >= max : value > max;
    const status =
      !Number.isFinite(value) ||
      value < 0 ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      min < 0 ||
      min >= max
        ? "Missing"
        : value < min
          ? "Low"
          : above
            ? "High"
            : "Normal";
    byName[name] = status;
    if (status === "Missing") {
      if (value !== null) valid = false;
      return;
    }
    measured.push(i);
    if (status !== "Normal") flagged.push(i);
  });
  return {
    byName,
    flagged,
    serious,
    measured,
    ready: valid && measured.length > 0,
    complete: valid && measured.length === labs.length,
  };
}

function classifyWeather(day) {
  const aqi = Number.isFinite(day?.aqi) && day.aqi >= 0 ? day.aqi : null;
  const temp = Number.isFinite(day?.temp) ? day.temp : null;
  return {
    temp,
    aqi,
    condition: kind(day?.code),
    inside:
      aqi === null ||
      temp === null ||
      aqi > 100 ||
      ["storm", "rain", "snow", "mist"].includes(kind(day?.code)),
    chilly: temp !== null && temp < 14,
  };
}

// AWS API Gateway + Lambda can call this synchronous, deterministic core.
// Confirmation is enforced separately at the UI or API boundary.
function buildPlan(profile, values, weatherDays, swaps = {}, options = {}) {
  if (
    !profile ||
    !Array.isArray(values) ||
    !Array.isArray(weatherDays) ||
    weatherDays.length !== 7
  )
    return [];
  const report = assess(values, options.ranges);
  // A general plan is only for an entirely empty report. Partial or invalid values still stop.
  const general = options.general === true && values.every((v) => v === null);
  if ((!report.ready && !general) || report.serious.length) return [];
  const safety = evaluateHealth(profile.health, profile.diet, options.exclude);
  if (safety.paused) return [];
  const rules = {
    workout(i, w) {
      if (w.chilly) return 11;
      if (w.inside) return i % 2 ? 7 : 6;
      if (report.byName.Hemoglobin === "Low") return i % 2 ? 2 : 0;
      if (profile.goal === "Build muscle" && i % 2 === 0) return 8;
      return [0, 1, 2, 3, 0, 9, 2][i];
    },
  };

  const make = (i, j, k) =>
    chooseMeal(profile, report.byName, weatherDays[i], i, j, k);
  const plan = Array.from({ length: 7 }, (_, i) => {
    const weather = classifyWeather(weatherDays[i]);
    const meals = slots.map((_, slot) =>
      chooseMeal(
        profile,
        report.byName,
        weatherDays[i],
        i,
        slot,
        swaps[i + "-" + slot] ?? 0,
      ),
    );
    return {
      meals,
      weather,
      routine: safety.holdMovement
        ? [
            "Movement paused",
            0,
            "Review",
            "Paused",
            "Ask a clinician or physiotherapist about your limitations.",
          ]
        : [...routines[rules.workout(i, weather)]],
    };
  });
  const result = adapt(plan, report, make, swaps, options, safety);
  return result.every((d) => d.meals.every((m) => eligible(m.items, safety)))
    ? result
    : [];
}
export { assess, buildPlan, classifyWeather };

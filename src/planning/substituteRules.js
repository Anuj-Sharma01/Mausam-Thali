// Safe candidates for swapping one food, and the no-model answer. Shared by the Lambda and the browser.
import { foods } from "../data.js";
import { regionFoods } from "./regionalFoods.js";

export const eligible = (name, diet, banned) =>
  typeof name === "string" &&
  Object.hasOwn(foods, name) &&
  !banned.has(name) &&
  ["Veg", diet].includes(foods[name].diet);

export function substituteRules({
  food,
  pantry = [],
  diet,
  banned,
  city,
  now = Date.now(),
}) {
  // The India date, for the season.
  const date = new Date(now + 19800000).toISOString().slice(0, 10);
  const local = city ? regionFoods(city, date) : null;
  const inSeason = (n) => !local?.unavailable.includes(n);
  const safe = Object.keys(foods).filter(
    (n) =>
      n !== food &&
      foods[n].category === foods[food].category &&
      eligible(n, diet, banned),
  );
  const have = safe.filter((n) => pantry.includes(n));
  // What the user already has wins, then what is in season.
  const candidates = (have.length ? have : safe).sort(
    (a, b) => inSeason(b) - inSeason(a),
  );
  const pick = candidates[0];
  return {
    date,
    candidates,
    result: pick
      ? {
          substitute: pick,
          recipe: {
            ingredients: [pick],
            steps: [
              "Use " + pick + " in place of " + food + " in the same dish.",
            ],
          },
          reason:
            pick +
            " is a safe choice from the same food group as " +
            food +
            (have.length ? ", and it is in your pantry." : "."),
          source: "fallback-rules",
        }
      : {
          substitute: null,
          recipe: null,
          reason: "No safe substitute for " + food + " is available.",
          source: "fallback-rules",
        },
  };
}

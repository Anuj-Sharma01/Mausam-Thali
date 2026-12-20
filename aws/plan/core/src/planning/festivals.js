import { rateFor, mealTotal } from "../pricing.js";
// Festival Mode menus. One small treat replaces today's snack.
import { festivals as core } from "../adapt.js";
import { foods } from "../data.js";
import { gramsFor } from "../mealRules.js";
import { cities, getCity } from "./cities.js";

export const festivalMenus = {
  sankranti: core.sankranti,
  lohri: core.lohri,
  "gudi-padwa": {
    label: "Gudi Padwa",
    name: "Shrikhand with almonds",
    items: ["Curd", "Jaggery", "Almonds"],
  },
  "ganesh-chaturthi": {
    label: "Ganesh Chaturthi",
    name: "Rice modak",
    items: ["Rice", "Jaggery"],
  },
  diwali: {
    label: "Diwali",
    name: "Besan ladoo",
    items: ["Besan", "Jaggery", "Almonds"],
  },
  navratri: {
    label: "Navratri",
    name: "Fruit and curd fasting bowl",
    items: ["Banana", "Curd", "Dates"],
  },
  holi: {
    label: "Holi",
    name: "Thandai curd",
    items: ["Curd", "Almonds", "Pepper"],
  },
};

// Without a city (the current app) both original festivals stay available.
export const allowedFestivals = (city) =>
  city === undefined
    ? [...cities.pune.festivals, "lohri"]
    : (getCity(city)?.festivals ?? []);

export function applyFestival(
  plan,
  { id, city, flagged, banned, diet, prices = {}, dish },
) {
  const fixed = Object.hasOwn(festivalMenus, id) ? festivalMenus[id] : null;
  const fits = (n) =>
    Object.hasOwn(foods, n) &&
    !banned.has(n) &&
    ["Veg", diet].includes(foods[n].diet);
  // A generated dish is used only if every ingredient passes the same checks.
  const made = fixed && dish?.ingredients.every(fits) ? dish : null;
  const menu = made
    ? { label: fixed.label, name: made.name, items: made.ingredients }
    : fixed;
  const skip = (reason) => ({
    plan,
    festival: { id, name: menu?.name ?? null, applied: false, reason },
  });
  if (!menu) return skip("Unknown festival.");
  if (!allowedFestivals(city).includes(id))
    return skip(
      menu.label + " is not a festival listed for " + getCity(city)?.name + ".",
    );
  // Same rule as the core planner: no festival food with any flagged value.
  if (flagged)
    return skip(
      "Festival food is paused while a report value is out of range.",
    );
  if (!menu.items.every(fits))
    return skip(menu.name + " contains an excluded ingredient.");
  const items = [...menu.items];
  const costs = items.map((n) =>
    Math.ceil((rateFor(prices, n) * gramsFor(n)) / 1000),
  );
  const { regional: _, ...snack } = plan[0].meals[2];
  const meals = [...plan[0].meals];
  meals[2] = {
    ...snack,
    name: menu.name,
    items,
    costs,
    cost: mealTotal(costs, snack.key),
    ...(snack.rates && {
      rates: items.map((n) => rateFor(prices, n)),
    }),
    why: "Your festival choice · Share a small serving with family.",
    ruleId: "festival." + id,
  };
  return {
    plan: [{ ...plan[0], meals }, ...plan.slice(1)],
    festival: {
      id,
      name: menu.name,
      applied: true,
      reason: menu.label + " treat for today's snack.",
      day: 0,
      slot: meals[2].key,
      source: made ? "model" : "fallback-rules",
      ...(made && {
        recipe: {
          ingredients: made.ingredients,
          steps: made.steps,
          prepMinutes: made.prepMinutes,
          nutritionNote: made.nutritionNote,
        },
      }),
    },
  };
}

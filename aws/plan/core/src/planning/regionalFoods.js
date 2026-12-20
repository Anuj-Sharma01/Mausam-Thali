import { rateFor, mealTotal } from "../pricing.js";
// Regional and seasonal availability of catalogue foods.
// ILLUSTRATIVE ESTIMATES, not sourced market data. Replace before any real use.
import { foods } from "../data.js";
import { gramsFor } from "../mealRules.js";
import { getCity } from "./cities.js";

// What is hard to get, by region and season. Everything unlisted counts as available.
const out = {
  "maharashtra-inland": {
    winter: [],
    summer: ["Peas", "Cauliflower", "Radish", "Guava", "Amla", "Orange"],
    monsoon: ["Spinach", "Peas", "Cauliflower", "Orange", "Amla"],
    transitional: ["Peas"],
  },
  "maharashtra-coast": {
    winter: ["Radish", "Bajra"],
    summer: ["Peas", "Cauliflower", "Radish", "Guava", "Amla", "Bajra"],
    monsoon: ["Spinach", "Methi", "Peas", "Cauliflower", "Orange", "Amla"],
    transitional: ["Radish"],
  },
  north: {
    winter: ["Cucumber", "Mint", "Corn", "Pomegranate", "Jowar", "Ragi"],
    summer: [
      "Peas",
      "Cauliflower",
      "Radish",
      "Amla",
      "Guava",
      "Orange",
      "Bajra",
      "Ragi",
    ],
    monsoon: ["Peas", "Cauliflower", "Radish", "Spinach", "Amla", "Ragi"],
    transitional: ["Peas", "Ragi"],
  },
};

// Stand-ins in order of preference. All are vegetarian.
const substitutes = {
  Amla: ["Lemon", "Banana", "Pomegranate"],
  Bajra: ["Jowar", "Ragi", "Rice"],
  Cauliflower: ["Cabbage", "Carrot"],
  Corn: ["Peas", "Carrot"],
  Cucumber: ["Carrot", "Tomato"],
  Guava: ["Banana", "Pomegranate", "Orange"],
  Jowar: ["Bajra", "Rice"],
  Methi: ["Spinach", "Beetroot", "Cabbage"],
  Mint: ["Tomato", "Lemon"],
  Orange: ["Banana", "Pomegranate", "Guava"],
  Peas: ["Carrot", "Beetroot", "Cabbage"],
  Pomegranate: ["Banana", "Orange", "Guava"],
  Radish: ["Carrot", "Beetroot"],
  Ragi: ["Bajra", "Jowar", "Oats"],
  Spinach: ["Methi", "Beetroot", "Cabbage"],
};

export function seasonOf(date) {
  const month = Number(/^\d{4}-(\d{2})-\d{2}$/.exec(date ?? "")?.[1]);
  if (!(month >= 1 && month <= 12)) return null;
  if (month >= 11 || month <= 2) return "winter";
  if (month <= 5) return "summer";
  return month <= 9 ? "monsoon" : "transitional";
}

// inSeason, when given, is a validated list that replaces the table for vegetables and fruit.
export function regionFoods(city, date, inSeason) {
  const region = getCity(city)?.region,
    season = seasonOf(date);
  if (!region || !season) return null;
  const fresh = (n) => ["Vegetables", "Fruit"].includes(foods[n].category);
  const table = out[region][season];
  const unavailable = inSeason
    ? [
        ...table.filter((n) => !fresh(n)),
        ...Object.keys(foods).filter((n) => fresh(n) && !inSeason.includes(n)),
      ]
    : table;
  return {
    region,
    season,
    unavailable,
    available: Object.keys(foods).filter((n) => !unavailable.includes(n)),
  };
}

// A preference, not a safety rule: without a safe substitute the ingredient stays.
export function applyRegion(
  plan,
  { city, date, banned, prices = {}, inSeason },
) {
  const local = regionFoods(city, date, inSeason);
  if (!local?.unavailable.length) return plan;
  const missing = new Set(local.unavailable),
    name = getCity(city).name;
  return plan.map((day) => ({
    ...day,
    meals: day.meals.map((meal) => {
      const items = [...meal.items],
        notes = [];
      let title = meal.name;
      items.forEach((item, i) => {
        if (!missing.has(item)) return;
        const pick = substitutes[item]?.find(
          (n) => !missing.has(n) && !banned.has(n) && !items.includes(n),
        );
        if (!pick) return;
        items[i] = pick;
        title = title.replace(new RegExp(item, "gi"), (found) =>
          found[0] === found[0].toUpperCase() ? pick : pick.toLowerCase(),
        );
        notes.push(
          pick +
            " replaces " +
            item +
            ", which is less available in " +
            name +
            " in " +
            local.season +
            ".",
        );
      });
      if (!notes.length) return meal;
      const costs = items.map((n) =>
        Math.ceil((rateFor(prices, n) * gramsFor(n)) / 1000),
      );
      return {
        ...meal,
        name: title,
        items,
        costs,
        cost: mealTotal(costs, meal.key),
        ...(meal.rates && {
          rates: items.map((n) => rateFor(prices, n)),
        }),
        regional: notes.join(" "),
        why: meal.why + " " + notes.join(" "),
        ruleId: meal.ruleId.startsWith("menu.") ? "region.season" : meal.ruleId,
      };
    }),
  }));
}

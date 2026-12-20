import { rateFor, mealTotal } from "./pricing.js";
import { evaluateHealth, recipeConflict } from "./healthSafety.js";
import { foods } from "./data.js";

// Only mass measurements are comparable with the catalogue and USDA's 100 g basis.
export function portions(recipe) {
  if (
    !Number.isInteger(recipe?.servings) ||
    recipe.servings <= 0 ||
    !recipe.ingredients?.length
  )
    return null;
  const totals = new Map();
  for (const { food, grams } of recipe.ingredients) {
    if (!Object.hasOwn(foods, food) || !Number.isFinite(grams) || grams <= 0)
      return null;
    totals.set(food, (totals.get(food) ?? 0) + grams / recipe.servings);
  }
  return [...totals].map(([food, grams]) => ({ food, grams }));
}
export function perServing(recipe, records) {
  const parts = portions(recipe);
  if (
    !parts ||
    parts.some(
      ({ food }) =>
        records[food]?.food !== food || records[food].basis !== "100 g",
    )
  )
    return null;
  const out = {};
  for (const key of Object.keys(records[parts[0].food].nutrients)) {
    const values = parts.map(({ food }) => records[food].nutrients[key]);
    const unit = values[0]?.unit;
    out[key] =
      unit && values.every((v) => v?.unit === unit && Number.isFinite(v.amount))
        ? {
            unit,
            amount: parts.reduce(
              (n, p, i) => n + (p.grams * values[i].amount) / 100,
              0,
            ),
          }
        : null;
  }
  return out;
}
export function recipeCost(recipe, prices = {}) {
  const parts = portions(recipe);
  if (!parts) return null;
  const items = parts.map((p) => p.food);
  const rates = items.map((n) => rateFor(prices, n));
  const costs = parts.map((p, i) => Math.ceil((p.grams * rates[i]) / 1000));
  return {
    items,
    rates,
    costs,
    weights: parts.map((p) => p.grams),
    cost: costs.reduce((a, b) => a + b, 0),
  };
}
export function restriction(recipe, diet, options, report, meal, health) {
  if (
    !options.general &&
    (!report.complete || report.flagged.length || report.serious.length)
  )
    return "Your report requires the rule-based plan.";
  if (meal.ruleId.startsWith("festival.") || options.budget > 0)
    return "Keep the festival or budget plan.";
  if (!portions(recipe))
    return "Ingredient, weight or serving information is incomplete.";
  if (recipeConflict(recipe, evaluateHealth(health, diet, options.exclude)))
    return "Ingredient unresolved or outside your diet or restrictions.";
  return "";
}
export function applyRecipes(plan, picks, diet, options, report, health) {
  if (!plan.length || !Object.keys(picks).length) return plan;
  return plan.map((day, d) => ({
    ...day,
    meals: day.meals.map((meal, i) => {
      const recipe = picks[d + "-" + i];
      if (!recipe || restriction(recipe, diet, options, report, meal, health))
        return meal;
      const priced = recipeCost(recipe, options.prices);
      return {
        ...meal,
        ...priced,
        cost: mealTotal(priced.costs, meal.key),
        recipe,
        name: recipe.title,
        why: "Foodoscope · one serving · verify ingredients before cooking",
        ruleId: "recipe.selected",
      };
    }),
  }));
}

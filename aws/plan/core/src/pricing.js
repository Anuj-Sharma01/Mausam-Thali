// Shared meal-cost assumptions. Both factors are shown to the user.
import { foods } from "./data.js";

// Mandi modal prices are wholesale; a household pays more.
export const RETAIL_MARKUP = 1.5;
// Rupees of oil, salt and spices per cooked meal. Fruit snacks use none.
export const STAPLES = 5;

export const rateFor = (prices, name) =>
  prices[name]?.rate
    ? Math.round(prices[name].rate * RETAIL_MARKUP)
    : foods[name].price;
export const staplesFor = (slot) => (slot === "Snack" ? 0 : STAPLES);
export const mealTotal = (costs, slot) =>
  costs.reduce((a, b) => a + b, staplesFor(slot));
export const planStaples = (plan) =>
  plan.reduce(
    (sum, d) => sum + d.meals.reduce((n, m) => n + staplesFor(m.key), 0),
    0,
  );
export const ASSUMPTIONS =
  "Estimates for one person: live mandi rates are wholesale, so " +
  Math.round((RETAIL_MARKUP - 1) * 100) +
  "% is added for retail. Each cooked meal adds ₹" +
  STAPLES +
  " for oil, salt and spices.";

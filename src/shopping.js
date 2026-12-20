import { planStaples, ASSUMPTIONS } from "./pricing.js";
import { gramsFor } from "./mealRules.js";
import { foods } from "./data.js";
export function fmt(i, options) {
  return new Date(Date.now() + i * 86400000).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    ...options,
  });
}
function shoppingCart(plan, quantities = {}) {
  const rates = new Map();
  const cart = new Map();
  for (const d of plan)
    for (const m of d.meals)
      m.items.forEach((name, i) => {
        const entry = cart.get(name) || { name, grams: 0, cost: 0 };
        if (m.rates) rates.set(name, m.rates[i]);
        entry.grams += m.weights?.[i] ?? gramsFor(name);
        entry.cost +=
          m.costs?.[i] ??
          Math.ceil((foods[name].price * gramsFor(name)) / 1000);
        cart.set(name, entry);
      });
  return [...cart.values()]
    .map((x) => {
      const grams = quantities[x.name] ?? Number(x.grams.toFixed(3));
      return {
        ...x,
        grams,
        cost:
          quantities[x.name] != null && rates.has(x.name)
            ? Math.ceil((rates.get(x.name) * grams) / 1000)
            : quantities[x.name] == null
              ? x.cost
              : Math.ceil((x.cost * grams) / x.grams),
      };
    })
    .filter((x) => x.grams > 0);
}
// Download generated plan only. Omit identity, lab results and uploaded files.
function planText(plan, checked, source, quantities) {
  if (plan.length !== 7) return "";
  const entries = shoppingCart(plan, quantities);
  const lines = [
    "MAUSAM THALI | Winter week",
    "Food and fitness guidance, not medical advice.",
    "Check all ingredients and labels. Cross-contact is possible.",
    "Weather: " + source + ". Check actual conditions before going outdoors.",
  ];
  plan.forEach((p, i) => {
    lines.push("", fmt(i, { weekday: "long", day: "numeric", month: "long" }));
    for (const meal of p.meals)
      lines.push(
        meal.key +
          ": " +
          meal.name +
          " · " +
          meal.label +
          " · " +
          meal.weather +
          " " +
          meal.temp +
          "°C",
        "  " + meal.items.join(", "),
      );
    lines.push(
      p.routine
        .slice(0, 4)
        .map((v, j) => (j === 1 ? v + " min" : v))
        .join(" | "),
      p.routine[4],
    );
  });
  lines.push("", "SHOPPING LIST | Approximate prices");
  for (const { name, grams, cost } of entries) {
    lines.push(
      `[${checked.has(name + ":" + grams) ? "x" : " "}] ${name} / ${foods[name].hi} / ${foods[name].mr} · ${grams} g · ₹${cost}`,
    );
  }
  lines.push("Oil, salt and spices ≈ ₹" + planStaples(plan));
  lines.push(
    "Total ≈ ₹" +
      entries.reduce((sum, item) => sum + item.cost, planStaples(plan)),
    ASSUMPTIONS,
  );
  return lines.join("\r\n");
}

function downloadPlan(plan, checked, source, quantities) {
  const text = planText(plan, checked, source, quantities);
  if (!text) return;
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  anchor.download = "Mausam-Thali-week.txt";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

export { shoppingCart, planText, downloadPlan };

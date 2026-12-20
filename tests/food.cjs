const assert = require("node:assert/strict");
const { planStaples } = require("../src/pricing.js");
const { buildPlan } = require("../src/planner.js");
const { sample, foods } = require("../src/data.js");
const { sampleWeather } = require("../src/services.js");
const { atHour } = require("../src/conditions.js");
const { shoppingCart, planText } = require("../src/shopping.js");
const profile = { diet: "Veg", goal: "General health" };
const week = sampleWeather();
const base = buildPlan(profile, sample, week);
const cold = buildPlan(profile, sample, atHour(week, "08", false, true));
assert.notEqual(cold[0].meals[0].name, base[0].meals[0].name);
assert.deepEqual(cold[0].meals.slice(1), base[0].meals.slice(1));
assert.deepEqual(cold.slice(1), base.slice(1));
const rain = structuredClone(week);
rain[0].hours[16].code = 61;
const wet = buildPlan(profile, sample, rain);
assert.equal(wet[0].meals[2].mode, "rain");
for (const i of [0, 1, 3]) assert.deepEqual(wet[0].meals[i], base[0].meals[i]);
assert.deepEqual(
  buildPlan(profile, sample, atHour(week, "08", true, false))[0].meals,
  base[0].meals,
);
for (const diet of ["Veg", "Eggs", "Non-veg"])
  for (const goal of [
    "General health",
    "Manage cholesterol",
    "Build muscle",
    "Lose weight",
  ])
    for (const scenario of ["forecast", "cold", "rain", "hot"]) {
      const days = atHour(week, "08", false, scenario === "cold", scenario);
      const names = Array.from({ length: 4 }, () => new Set());
      for (let n = 0; n < 3; n++) {
        const swaps = { "0-0": n, "0-1": n, "0-2": n, "0-3": n };
        const plan = buildPlan({ diet, goal }, sample, days, swaps);
        const [breakfast, lunch, , dinner] = plan[0].meals;
        assert(["Oats", "Flax"].every((x) => breakfast.items.includes(x)));
        assert(lunch.items.includes("Lemon"));
        assert(
          dinner.items.includes(
            { Veg: "Mushrooms", Eggs: "Eggs", "Non-veg": "Fish" }[diet],
          ),
        );
        const text = planText(plan, new Set(), "Sample");
        plan[0].meals.forEach((m, i) => {
          names[i].add(m.name);
          assert(text.includes(m.name));
          for (const x of m.items)
            assert(["Veg", diet].includes(foods[x].diet));
        });
        const subtotal = plan
          .flatMap((d) => d.meals)
          .reduce((s, m) => s + m.cost, 0);
        assert.equal(
          subtotal,
          shoppingCart(plan).reduce((s, x) => s + x.cost, planStaples(plan)),
        );
        assert.equal(
          buildPlan({ diet, goal }, [7, ...sample.slice(1)], days, swaps)
            .length,
          0,
        );
      }
      for (const group of names) assert.equal(group.size, 3);
    }
console.log(
  "PASS · Meal-hour isolation, 144 swap scenarios, diet, safety, weekly totals and export",
);

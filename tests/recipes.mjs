import assert from "node:assert/strict";
import { route } from "../aws/api/index.js";
import { createSecretReader } from "../aws/api/secrets.js";
import { quantity, ingredient, normalizeRecipe } from "../aws/api/recipes.js";
import {
  applyRecipes,
  perServing,
  restriction,
  recipeCost,
} from "../src/recipePlan.js";
import { assess, buildPlan } from "../src/planner.js";
import { sampleWeather } from "../src/services.js";
import { atHour } from "../src/conditions.js";
import { shoppingCart } from "../src/shopping.js";

const summary = { Recipe_id: 23, Recipe_title: "Fixture soup" };
const detail = {
  ...summary,
  Ingredients: [{ ingredient: "gajar", quantity: "1/2", unit: "kg" }],
  instructions: ["Cook"],
  servings: "2",
  prep_time: "5 min",
  Calories: 20,
  Calories_per_serving: 12,
};
const generic = {
  fdcId: 123,
  description: "Carrots, raw",
  dataType: "SR Legacy",
};
const data = {
  ...generic,
  foodNutrients: [
    { nutrient: { id: 1003, unitName: "g" }, amount: 2 },
    { nutrient: { id: 1089, unitName: "mg" }, amount: 0 },
    { nutrient: { id: 1114, unitName: "IU" }, amount: 10 },
    { nutrient: { id: 2048, unitName: "kcal" }, amount: 31 },
  ],
};
const ok = (value) => ({ ok: true, json: async () => value });
const cache = new Map();
const store = {
  read: (k) => cache.get(k),
  write: (k, v, ttl) => {
    assert.equal(ttl, 86400);
    cache.set(k, v);
  },
};
const secrets = createSecretReader(async () => ({
  SecretString: JSON.stringify({
    USDA_API_KEY: "mock-usda",
    FOODOSCOPE_API_KEY: "mock-food",
  }),
}));
let calls = 0;
const request = async (url, { headers, signal, redirect }) => {
  calls++;
  assert.ok(signal);
  assert.equal(redirect, "error");
  assert.ok(!url.href.includes("mock-"));
  if (url.hostname === "api.foodoscope.com") {
    assert.equal(headers.Authorization, "Bearer mock-food");
    if (url.pathname.endsWith("/search-recipe/23")) return ok({ data: detail });
    assert.ok(url.pathname.endsWith("cuisine/Indian%20Subcontinent"));
    assert.equal(url.searchParams.get("limit"), "10");
    assert.equal(url.searchParams.get("subRegion"), "Indian");
    return ok({ data: [summary, summary], meta: { total: 20 } });
  }
  assert.equal(url.hostname, "api.nal.usda.gov");
  assert.equal(headers["X-Api-Key"], "mock-usda");
  if (url.pathname.endsWith("foods/search"))
    return ok({
      foods: [
        { ...generic, fdcId: 1, dataType: "Branded" },
        { ...generic, fdcId: 2, description: "Carrots, cooked" },
        generic,
      ],
    });
  assert.ok(url.pathname.endsWith("/food/123"));
  return ok(data);
};
async function get(path, query = {}, overrides = {}) {
  const r = await route(
    {
      rawPath: path,
      queryStringParameters: query,
      requestContext: { http: { method: "GET" } },
    },
    store,
    undefined,
    { request, secrets, ...overrides },
  );
  assert.ok(!r.body.includes("mock-"));
  return { status: r.statusCode, ...JSON.parse(r.body) };
}
for (const [path, q] of [
  ["/recipes", { page: "6" }],
  ["/recipes/0"],
  ["/recipes/23", { profile: "x" }],
  ["/nutrition", { food: "not food" }],
])
  assert.equal((await get(path, q)).status, 400);
assert.equal(calls, 0);
const [a, b] = await Promise.all([get("/recipes"), get("/recipes")]);
assert.deepEqual(a, b);
assert.equal(a.items.length, 1);
assert.equal(calls, 1);
const recipe = await get("/recipes/23");
assert.equal(recipe.ingredients[0].grams, 500);
assert.equal(recipe.reported.length, 2);
assert.equal(recipe.prep, "5 min");
assert.equal(recipe.steps[0], "Cook");
assert.equal(cache.size, 0);
assert.equal(quantity("3 1/2"), 3.5);
for (const x of ["1/0", "1-2", "some", 0]) assert.equal(quantity(x), null);
assert.equal(ingredient({ ingredient: "fenugreek seeds" }).food, null);
assert.equal(ingredient({ ingredient: "fenugreek leaves" }).food, "Methi");
assert.equal(
  ingredient({ ingredient: "Carrot", unit: "cup", quantity: 1 }).grams,
  null,
);
const lookup = () => get("/nutrition", { food: "Carrot" });
const record = await lookup();
assert.equal(record.fdcId, 123);
assert.equal(record.nutrients.Iron.amount, 0);
assert.equal(record.nutrients["Vitamin D"], null);
assert.equal(record.nutrients.Calories.amount, 31);
const before = calls;
await lookup();
assert.equal(calls, before);
cache.values().next().value.expiresAt = 0;
await lookup();
assert.equal(calls, before + 2);
const totals = perServing(recipe, { Carrot: record });
assert.equal(totals.Protein.amount, 5);
assert.equal(totals.Iron.amount, 0);
assert.equal(totals.Calcium, null);
assert.equal(
  perServing({ ...recipe, servings: null }, { Carrot: record }),
  null,
);
assert.equal(perServing(recipe, {}), null);
assert.equal(recipeCost(recipe, { Carrot: { rate: 20 } }).cost, 8);
const days = atHour(sampleWeather(), "10", false, false);
const profile = { diet: "Veg", goal: "General health" },
  values = [14, 40, 450, 90, 90, 2],
  report = assess(values);
const plan = buildPlan(profile, values, days);
const options = { exclude: [], prices: {} };
const select = (base, r = recipe, o = options) =>
  applyRecipes(base, { "0-0": r }, "Veg", o, report);
const picked = select(plan)[0].meals[0];
assert.equal(picked.name, recipe.title);
assert.equal(shoppingCart([{ meals: [picked] }])[0].grams, 250);
assert.equal(
  select(plan, recipe, { ...options, exclude: ["Carrot"] })[0].meals[0],
  plan[0].meals[0],
);
for (const name of ["Eggs", "Chicken", "unknown"]) {
  const other = normalizeRecipe(
    { ...detail, Ingredients: [{ ingredient: name, unit: "g", quantity: 10 }] },
    "23",
  );
  assert.ok(restriction(other, "Veg", options, report, picked));
}
const stopped = buildPlan(profile, [1, ...values.slice(1)], days);
assert.deepEqual(select(stopped), []);
assert.equal(applyRecipes(plan, {}, "Veg", options, report), plan);
const original = console.warn;
const warnings = [];
try {
  console.warn = (line) => warnings.push(line);
  for (const [status, mock] of [
    [
      503,
      { secrets: createSecretReader(async () => ({ SecretString: "{}" })) },
    ],
    [502, { request: async () => ok({ bad: true }) }],
    [
      502,
      {
        request: async () => {
          throw Error("mock-down");
        },
      },
    ],
    [429, { request: async () => ({ ok: false, status: 429 }) }],
    [
      504,
      {
        request: async () => {
          throw new DOMException("mock-timeout", "TimeoutError");
        },
      },
    ],
  ]) {
    assert.equal((await get("/recipes", {}, mock)).status, status);
    // Nutrition reports a provider failure as a labelled 200 with no values.
    const n = await get("/nutrition", { food: "Spinach" }, mock);
    assert.equal(n.status, "unavailable");
    assert.equal(n.nutrients, null);
    assert.ok(n.reason);
  }
  assert.equal(
    (
      await get(
        "/nutrition",
        { food: "Methi" },
        {
          request: async () =>
            ok({
              foods: [{ ...generic, description: "Spices, fenugreek seed" }],
            }),
        },
      )
    ).status,
    404,
  );
} finally {
  console.warn = original;
}
assert.ok(!warnings.join("").includes("mock-"));
console.log(
  "PASS Foodoscope and USDA routes, cache, units, swaps, exclusions, safety and service failures",
);

// Exercise the connected React path without writing a second build or allowing network access.
import { build } from "vite";
import { JSDOM } from "jsdom";
const bundle = await build({
  logLevel: "error",
  envFile: false,
  define: {
    "import.meta.env.VITE_API_BASE": JSON.stringify("https://fixture.invalid"),
  },
  build: { write: false },
});
const dom = new JSDOM('<div id="root"></div>', {
  runScripts: "outside-only",
  pretendToBeVisual: true,
  url: "https://app.invalid/",
});
const w = dom.window;
w.scrollTo = () => {};
w.AbortSignal = AbortSignal;
w.AbortController = AbortController;
let browsing = 0;
w.fetch = async (url) => {
  const u = new URL(url);
  if (u.origin !== "https://fixture.invalid") throw Error("offline");
  if (u.pathname === "/prices")
    return ok({
      status: "estimate",
      prices: {},
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
  if (u.pathname === "/recipes") {
    if (++browsing === 1) throw Error("offline");
    return ok(a);
  }
  if (u.pathname === "/recipes/23") return ok(recipe);
  if (u.pathname === "/nutrition") return ok(record);
  throw Error("offline");
};
const wait = () => new Promise((resolve) => setTimeout(resolve, 85));
const button = (label) =>
  [...w.document.querySelectorAll("button")].find((x) =>
    x.textContent.trim().startsWith(label),
  );
const click = async (label) => {
  assert.ok(button(label), label);
  button(label).click();
  await wait();
};
try {
  w.eval(bundle.output.find((o) => o.type === "chunk" && o.isEntry).code);
  await wait();
  assert.equal(browsing, 0);
  await click("Continue as Guest");
  await click("Skip and plan my meals");
  await click("Show my plan");
  const name = () => w.document.querySelector(".pmeal strong").textContent;
  const originalName = name();
  await click("Browse recipes");
  assert.equal(name(), originalName);
  assert.match(w.document.body.textContent, /Could not load data/);
  await click("Browse recipes");
  const select = w.document.querySelector(".pmeal select");
  select.value = "23";
  select.dispatchEvent(new w.Event("change", { bubbles: true }));
  await wait();
  await click("Carrot");
  assert.match(w.document.body.textContent, /Protein 5 g/);
  await click("Swap in this recipe");
  assert.match(name(), new RegExp(detail.Recipe_title));
  w.document.querySelector(".pmeal .swap").click();
  await wait();
  assert.doesNotMatch(name(), new RegExp(detail.Recipe_title));
  assert.equal(browsing, 2);
  console.log(
    "PASS Connected React preview, offline retry, nutrition and recipe swap",
  );
} finally {
  w.close();
}

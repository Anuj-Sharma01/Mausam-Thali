import assert from "node:assert/strict";
import { convert, fetchPune, getPrices } from "../aws/api/prices.js";
import { foods } from "../src/data.js";
import mapping from "../aws/api/price-map.json" with { type: "json" };
for (const key of Object.keys(mapping))
  assert.ok(Object.hasOwn(foods, key), key);
const now = Date.parse("2026-12-19T18:00:00+05:30");
const row = {
  state: "Maharashtra",
  district: "Pune",
  market: "APMC Khed ",
  arrival_date: "19/12/2026",
  commodity: "Tomato",
  modal_price: 1000,
};
const data = convert(
  [
    row,
    { ...row, market: "Pune(Moshi)", modal_price: 1400 },
    { ...row, market: "APMC Khed", modal_price: 1200 },
    { ...row, arrival_date: "18/12/2026", modal_price: 8000 },
    { ...row, commodity: "Amla(Nelli Kai)", modal_price: 3000 },
    { ...row, commodity: "Mint(Pudina)", modal_price: 8 },
    { ...row, commodity: "Onion Green", modal_price: 20 },
  ],
  now,
);
assert.equal(data.Tomato.rate, 12.5);
assert.equal(data.Tomato.marketCount, 2);
assert.equal(data.Amla.rate, 30);
assert.ok(!data.Mint && !data.Onion);
for (const invalid of [
  { district: "Mumbai" },
  { arrival_date: "16/12/2026" },
  { arrival_date: "20/12/2026" },
  { unit: "bunch" },
  { modal_price: 0 },
])
  assert.deepEqual(convert([{ ...row, ...invalid }], now), {});
assert.equal(
  convert([{ ...row, unit: "kg", modal_price: 15 }], now).Tomato.rate,
  15,
);
const offsets = [];
const request = async (url) => {
  const q = url.searchParams;
  assert.equal(q.get("filters[state.keyword]"), "Maharashtra");
  assert.equal(q.get("filters[district]"), "Pune");
  assert.ok(!q.has("filters[market]"));
  const offset = Number(q.get("offset"));
  offsets.push(offset);
  const records = Array(offset === 0 ? 100 : 1).fill({
    ...row,
    arrival_date: new Date().toLocaleDateString("en-GB", {
      timeZone: "Asia/Kolkata",
    }),
  });
  return {
    ok: true,
    json: async () => ({ status: "ok", total: 101, offset, records }),
  };
};
let cache;
const store = {
  read: async () => cache,
  write: async (_, value) => {
    cache = value;
  },
};
const result = await getPrices(store, false, async () => "fixture", request);
assert.deepEqual(offsets, [0, 100]);
assert.equal(result.records, 101);
assert.equal(result.prices.Tomato.rate, 10);
assert.ok(!JSON.stringify(result).includes("fixture"));
import { readFileSync } from "node:fs";
import { createSecretReader } from "../aws/api/secrets.js";
import { priceOptions, priceLabel, sampleWeather } from "../src/services.js";
import { route } from "../aws/api/index.js";
import { buildPlan } from "../src/planner.js";
import { sample } from "../src/data.js";
import { shoppingCart } from "../src/shopping.js";
import { atHour } from "../src/conditions.js";

const template = readFileSync(
  new URL("../aws/template.yaml", import.meta.url),
  "utf8",
).replaceAll("\r", "");
const planner = template.split("\n  Planner:")[1];
assert.ok(planner.includes("SECRET_ID: !Ref ApiSecretName"));
assert.ok(
  planner.includes(
    "Action: secretsmanager:GetSecretValue\n              Resource: !Sub 'arn:${AWS::Partition}:secretsmanager:${AWS::Region}:${AWS::AccountId}:secret:${ApiSecretName}-??????'",
  ),
);
assert.equal(template.match(/secretsmanager:/g).length, 2);
process.env.SECRET_ID = "mock/mandi";
let calls = 0,
  clock = 0;
const reader = createSecretReader(
  async (id) => {
    assert.equal(id, "mock/mandi");
    calls++;
    return { SecretString: JSON.stringify({ MANDI_KEY: "fixture" }) };
  },
  () => clock,
);
await reader();
await reader();
assert.equal(calls, 1);
clock = 300000;
await reader();
assert.equal(calls, 2);
for (const SecretString of [undefined, "bad", "{}", '{"MANDI_KEY":" "}'])
  await assert.rejects(createSecretReader(async () => ({ SecretString }))());

const cached = await getPrices(store, false, () =>
  assert.fail("unexpected lookup"),
);
assert.equal(cached.status, "cached");
assert.equal(result.status, "live");
const response = await route(
  { rawPath: "/prices", requestContext: { http: { method: "GET" } } },
  store,
);
assert.deepEqual(JSON.parse(response.body), cached);
for (const value of [result, cached]) {
  const options = priceOptions(value);
  assert.match(
    priceLabel(options.prices.Tomato, options.priceStatus),
    new RegExp(value.status + " Agmarknet wholesale.*1 market", "i"),
  );
}
assert.throws(() => priceOptions(result, Date.parse(result.expiresAt)));
assert.equal(priceLabel(undefined), "Estimated · catalogue rate");
const days = atHour(sampleWeather(), "10", false, false);
const plan = buildPlan(
  { diet: "Veg", goal: "General health" },
  sample,
  days,
  {},
  priceOptions(result),
);
const tomato = shoppingCart(plan, { Tomato: 1234 }).find(
  (x) => x.name === "Tomato",
);
assert.equal(tomato.cost, 19);
for (const bad of [
  { unit: "piece" },
  { commodity: "Banana" },
  { price_unit: "kg", unit: "bunch" },
])
  assert.deepEqual(convert([{ ...row, ...bad }], now), {});
for (const page of [
  null,
  { status: "ok", total: 1, offset: 0, records: [] },
  { status: "ok", total: 1, offset: 1, records: [row] },
  { status: "ok", total: 1, offset: 0, records: {} },
])
  await assert.rejects(
    fetchPune("fixture", async () => ({ ok: true, json: async () => page })),
  );

const fail = async () => {
  throw Error("fixture");
};
const warnings = [];
const warn = console.warn;
console.warn = (...args) => warnings.push(args);
try {
  assert.deepEqual(await getPrices(store, true, fail), cached);
  const broken = { read: fail, write: fail };
  assert.equal(
    (await getPrices(broken, false, async () => "fixture", request)).status,
    "live",
  );
  for (const [provider, fetcher] of [
    [async () => "", fail],
    [fail, fail],
    [
      async () => "fixture",
      async () => {
        throw new DOMException("fixture", "TimeoutError");
      },
    ],
    [async () => "fixture", async () => ({ ok: false })],
    [
      async () => "fixture",
      async () => ({
        ok: true,
        json: async () => ({ status: "ok", total: 0, offset: 0, records: [] }),
      }),
    ],
  ]) {
    const fallback = await getPrices(broken, false, provider, fetcher);
    assert.equal(fallback.source, "Catalogue estimates");
    assert.deepEqual(priceOptions(fallback).prices, {});
  }
  cache = { ...result, expiresAt: new Date(0).toISOString() };
  assert.equal((await getPrices(store, false, fail)).status, "estimate");
} finally {
  console.warn = warn;
}
assert.ok(!JSON.stringify(warnings).includes("fixture"));
const logs = warnings.map(([line]) => JSON.parse(line));
for (const stage of [
  "credentials",
  "cache_read",
  "cache_write",
  "fetch",
  "no_usable_quotes",
])
  assert.ok(logs.some((log) => log.stage === stage));
assert.ok(logs.some((log) => log.timeout));
console.log(
  "PASS Pune pricing, cache, failures, redaction, secret reader, SAM scope and shopping",
);

// Retail pricing, general plans, the guest stash and local .env keys.
{
  const { rateFor, mealTotal } = await import("../src/pricing.js");
  const { takeStash, stash } = await import("../src/guestStash.js");
  const { createSecretReader } = await import("../aws/api/secrets.js");
  assert.equal(rateFor({ Tomato: { rate: 20 } }, "Tomato"), 30);
  assert.equal(mealTotal([2, 3], "Lunch"), 10);
  assert.equal(mealTotal([2, 3], "Snack"), 5);
  const days = atHour(sampleWeather(), "10", false, false);
  const none = Array(6).fill(null);
  const build = (values, options) =>
    buildPlan({ diet: "Veg" }, values, days, {}, options).length;
  assert.equal(build(none, {}), 0);
  assert.equal(build(none, { general: true }), 7);
  assert.equal(build([-1, ...none.slice(1)], { general: true }), 0);
  const kept = new Map();
  const storage = {
    setItem: (k, v) => kept.set(k, v),
    getItem: (k) => kept.get(k) ?? null,
    removeItem: (k) => kept.delete(k),
  };
  const data = { profile: {}, report: { numbers: [] }, options: {} };
  stash(data, storage);
  assert.deepEqual(takeStash(storage), data);
  assert.equal(takeStash(storage), null);
  const read = createSecretReader(
    () => assert.fail("Secrets Manager not needed"),
    Date.now,
    { USDA_API_KEY: " local " },
  );
  assert.deepEqual(await read("USDA_API_KEY"), { USDA_API_KEY: "local" });
  console.log("PASS retail pricing, general plan, guest stash and local keys");
}

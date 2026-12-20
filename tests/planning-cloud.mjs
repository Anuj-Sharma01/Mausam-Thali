import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { replan } from "../src/planning/replan.js";
import { optimize, varietyPenalty } from "../src/planning/optimizer.js";
import {
  applyRegion,
  regionFoods,
  seasonOf,
} from "../src/planning/regionalFoods.js";
import { allowedFestivals, festivalMenus } from "../src/planning/festivals.js";
import { makePlan } from "../src/planning/replan.js";
import { createCache } from "../aws/plan/cache.js";
import { callTool } from "../aws/plan/bedrock.js";
import { safeText } from "../aws/plan/guard.js";
import { generateRegionalAndFestive } from "../aws/plan/generate.js";
import {
  changeQuantity,
  shoppingList,
} from "../src/planning/shoppingQuantities.js";
import { recommend } from "../src/planning/exercise.js";
import { sceneState } from "../src/planning/scene.js";
import { routines } from "../src/data.js";
import planSync from "../aws/plan/sync.cjs";
import { route as planRoute } from "../aws/plan/index.js";
import weatherLambda from "../aws/weather/index.js";
import { forecast } from "../aws/weather/provider.mjs";
import { foods, sample } from "../src/data.js";
import { buildPlan } from "../src/planner.js";
import { sampleWeather } from "../src/services.js";
import { cities, getCity } from "../src/planning/cities.js";
import { getPrices } from "../src/planning/pricesAdapter.js";
import { toSafety } from "../src/planning/safetyAdapter.js";
import { mockEvaluation, mockPrices } from "../src/planning/mocks.js";

const { resolveWeather, route } = weatherLambda;

// Cities
assert.deepEqual(Object.keys(cities), ["pune", "mumbai", "delhi"]);
for (const [id, c] of Object.entries(cities)) {
  assert.equal(c.name.toLowerCase(), id);
  assert(c.lat > 8 && c.lat < 37 && c.lon > 68 && c.lon < 98);
  assert(c.region && c.festivals.length);
  assert.equal(c.timeZone, "Asia/Kolkata");
}
assert.equal(getCity("Pune"), cities.pune);
assert.equal(getCity("DELHI"), cities.delhi);
for (const bad of ["Nagpur", "", "__proto__", "toString", 5, null, undefined])
  assert.equal(getCity(bad), null);
console.log("PASS · Cities");

// Prices
const now = Date.parse("2026-12-20T06:00:00Z");
const base = "https://api.example/";
const reply = (data) => async () => ({ ok: true, json: async () => data });
const get = (data, city = "Pune") =>
  getPrices(city, { base, now, request: reply(data) });
// Estimates also say why; the reason text is not part of this contract.
const bare = async (p) => {
  const { reason: _, ...rest } = await p;
  return rest;
};
const good = mockPrices(now);
const estimate = {
  prices: {},
  priceStatus: "estimate",
  source: "Catalogue estimates",
};

const live = await getPrices("Mumbai", {
  base,
  now,
  request: async (url) => {
    assert.equal(url, "https://api.example/prices?city=mumbai");
    return reply(mockPrices(now, "Mumbai"))();
  },
});
assert.equal(live.priceStatus, "live");
assert.equal(live.prices.Tomato.rate, 30);
assert.equal((await get({ ...good, status: "cached" })).priceStatus, "cached");
const noCity = { ...good, city: undefined };
assert.equal((await get(noCity)).priceStatus, "live");

const tomato = good.prices.Tomato;
const withQuote = (quote, name = "Tomato") => ({
  ...good,
  prices: { [name]: quote },
});
for (const data of [
  null,
  {},
  { ...good, expiresAt: new Date(now).toISOString() },
  { ...good, expiresAt: undefined },
  { ...good, source: "Other" },
  { ...good, status: "estimate" },
  { ...good, city: "Delhi" },
  { ...good, city: 7 },
  { ...good, prices: {} },
  { ...good, prices: null },
  withQuote(null),
  withQuote({ ...tomato, rate: -1 }),
  withQuote({ ...tomato, rate: "30" }),
  withQuote({ ...tomato, rate: 10000 }),
  withQuote({ ...tomato, date: "2026-12-16" }),
  withQuote({ ...tomato, date: "2026-12-22" }),
  withQuote({ ...tomato, date: "soon" }),
  withQuote({ ...tomato, marketCount: 0 }),
  withQuote(tomato, "Caviar"),
])
  assert.deepEqual(await bare(get(data)), estimate, JSON.stringify(data));
assert.deepEqual(await bare(get(noCity, "Mumbai")), estimate);

const never = () => assert.fail("no request expected");
for (const [city, options] of [
  ["Pune", { base: "", request: never }],
  ["Nagpur", { base, request: never }],
  ["Pune", { base: "not a url", request: never }],
  [
    "Pune",
    {
      base,
      request: async () => {
        throw Error("offline");
      },
    },
  ],
  ["Pune", { base, request: async () => ({ ok: false }) }],
  [
    "Pune",
    {
      base,
      request: async () => ({
        ok: true,
        json: async () => {
          throw SyntaxError("bad JSON");
        },
      }),
    },
  ],
])
  assert.deepEqual(await bare(getPrices(city, { now, ...options })), estimate);

for (const { prices } of [live, estimate])
  assert.equal(
    buildPlan(
      { diet: "Veg", goal: "General health" },
      sample,
      sampleWeather(),
      {},
      { prices },
    ).length,
    7,
  );
console.log("PASS · Price adapter, fallbacks and planner compatibility");

// Safety
const clear = {
  safetyBlocked: false,
  blockedFoods: [],
  holdMovement: false,
};
assert.deepEqual(toSafety(mockEvaluation()), clear);
assert.deepEqual(
  toSafety({ paused: true, blocked: new Set(["Paneer"]), holdMovement: false }),
  { safetyBlocked: true, blockedFoods: ["Paneer"], holdMovement: false },
);
assert.deepEqual(
  toSafety({ paused: false, blocked: ["Curd"], holdMovement: true }),
  { safetyBlocked: false, blockedFoods: ["Curd"], holdMovement: true },
);
const ok = mockEvaluation();
for (const bad of [
  undefined,
  null,
  {},
  "clear",
  { ...ok, paused: "false" },
  { ...ok, paused: undefined },
  { ...ok, holdMovement: 0 },
  { ...ok, blocked: undefined },
  { ...ok, blocked: "Paneer" },
  { ...ok, blocked: {} },
  { ...ok, blocked: ["Unknown"] },
  { ...ok, blocked: [null] },
]) {
  const result = toSafety(bad);
  assert.equal(result.safetyBlocked, true);
  assert.equal(result.holdMovement, true);
  assert.deepEqual(result.blockedFoods, Object.keys(foods));
}
console.log("PASS · Safety adapter fails closed");

// Weather Lambda
const read = (file) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
for (const [copy, source] of [
  ["aws/weather/cities.mjs", "src/planning/cities.js"],
  ["aws/api/cities.mjs", "src/planning/cities.js"],
  ["aws/api/provider.mjs", "aws/weather/provider.mjs"],
])
  assert.equal(read(copy), read(source), copy + " is stale: npm run sync");

const morning = Date.parse("2026-12-20T06:00:00Z"); // 11:30 IST
const minute = 60000;
function feeds(at, { airDown = false, weather = {}, air = {} } = {}) {
  const time = Array.from({ length: 8 * 24 }, (_, i) =>
    new Date(at + 19800000 + Math.floor(i / 24) * 86400000)
      .toISOString()
      .slice(0, 11)
      .concat(String(i % 24).padStart(2, "0"), ":00"),
  );
  const dates = time.filter((_, i) => i % 24 === 0).map((t) => t.slice(0, 10));
  const fill = (value) => time.map(() => value);
  const urls = [];
  const request = async (url) => {
    urls.push(new URL(url));
    const isAir = url.includes("air-quality");
    if (isAir && airDown) throw Error("air down");
    return {
      ok: true,
      json: async () =>
        isAir
          ? {
              hourly: {
                time,
                us_aqi: fill(80.2),
                pm2_5: fill(30),
                pm10: fill(60),
                ...air,
              },
            }
          : {
              hourly: {
                time,
                temperature_2m: fill(22),
                weather_code: fill(0),
                relative_humidity_2m: fill(55),
                precipitation: fill(0),
                wind_speed_10m: fill(9),
                ...weather,
              },
              daily: {
                time: dates,
                sunrise: dates.map((d) => d + "T07:00"),
                sunset: dates.map((d) => d + "T18:00"),
              },
            },
    };
  };
  return { request, urls };
}
const offline = async () => {
  throw Error("offline");
};
const memory = () => {
  const items = new Map();
  return {
    items,
    get: (id) => items.get(id),
    put: (item) => items.set(item.id, item),
  };
};

for (const [id, c] of Object.entries(cities)) {
  const { request, urls } = feeds(morning);
  const data = await forecast(morning, request, id);
  assert.equal(data.city, c.name);
  assert.equal(data.days.length, 7);
  assert.equal(data.aqiAvailable, true);
  assert.deepEqual(data.days[0].hours[0], {
    temp: 22,
    code: 0,
    aqi: 81,
    humidity: 55,
    rainfall: 0,
    wind: 9,
    pm25: 30,
    pm10: 60,
  });
  for (const url of urls) {
    assert.equal(url.searchParams.get("latitude"), String(c.lat));
    assert.equal(url.searchParams.get("longitude"), String(c.lon));
  }
}
assert.equal((await forecast(morning, feeds(morning).request)).city, "Pune");
await assert.rejects(forecast(morning, () => assert.fail(), "Nagpur"));

const noAir = await forecast(
  morning,
  feeds(morning, { airDown: true }).request,
);
assert.equal(noAir.aqiAvailable, false);
for (const key of ["aqi", "pm25", "pm10"])
  assert.equal(noAir.days[0].hours[0][key], null);
const junk = await forecast(
  morning,
  feeds(morning, {
    weather: { relative_humidity_2m: undefined, wind_speed_10m: [] },
    air: { us_aqi: [], pm2_5: Array(192).fill(-1) },
  }).request,
);
assert.equal(junk.aqiAvailable, false);
for (const key of ["humidity", "wind", "aqi", "pm25"])
  assert.equal(junk.days[0].hours[0][key], null);
console.log("PASS · Three-city forecast, optional readings and missing AQI");

const logged = console.error;
console.error = () => {};
const cache = memory();
const call = (at, request, extra) =>
  resolveWeather({ cache, now: at, request, city: "delhi", ...extra });
const first = feeds(morning);
assert.equal((await call(morning, first.request)).stale, false);
assert.deepEqual([...cache.items.keys()], ["weather-v3-delhi"]);
assert.equal(
  cache.items.get("weather-v3-delhi").expiresAt,
  morning / 1000 + 3 * 3600,
);
assert.equal((await call(morning + 29 * minute, offline)).stale, false);
assert.equal((await call(morning + 30 * minute, offline)).stale, true);
assert.equal((await call(morning + 179 * minute, offline)).stale, true);
await assert.rejects(call(morning + 180 * minute, offline));
await assert.rejects(call(morning + minute, offline, { force: true }));
const later = feeds(morning);
await call(morning + 30 * minute, later.request);
assert.equal(later.urls.length, 2, "30 minutes old refetches");

const night = Date.parse("2026-12-20T18:00:00Z"); // 23:30 IST
await call(night, feeds(night).request);
await assert.rejects(call(night + 40 * minute, offline), "yesterday's data");

const broken = () => {
  throw Error("dynamo");
};
const survived = await resolveWeather({
  cache: { get: broken, put: broken },
  now: morning,
  request: feeds(morning).request,
});
assert.equal(survived.city, "Pune");
console.log("PASS · Weather cache freshness, stale fallback and cache errors");

const getRoute = (city, io) =>
  route(
    { queryStringParameters: city === undefined ? undefined : { city } },
    { cache: memory(), now: morning, ...io },
  );
const online = { request: feeds(morning).request };
const ok200 = await getRoute("Mumbai", online);
assert.equal(ok200.statusCode, 200);
assert.equal(JSON.parse(ok200.body).city, "Mumbai");
assert.equal(ok200.headers["Cache-Control"], "no-store");
assert.equal(JSON.parse((await getRoute(undefined, online)).body).city, "Pune");
for (const city of ["Nagpur", "", "__proto__", "pune,delhi"])
  assert.equal(
    (await getRoute(city, { request: () => assert.fail() })).statusCode,
    400,
  );
assert.equal((await getRoute("pune", { request: offline })).statusCode, 503);

const scheduled = memory();
const event = { source: "aws.events" };
const run = (request) =>
  route(event, { cache: scheduled, now: morning, request });
assert.deepEqual(await run(feeds(morning).request), {
  refreshed: ["pune", "mumbai", "delhi"],
});
assert.equal(scheduled.items.size, 3);
scheduled.items.clear();
const delhiDown = feeds(morning);
await assert.rejects(
  run((url, options) =>
    url.includes("latitude=28.6139")
      ? offline()
      : delhiDown.request(url, options),
  ),
  /delhi/,
);
assert.deepEqual([...scheduled.items.keys()].sort(), [
  "weather-v3-mumbai",
  "weather-v3-pune",
]);
console.error = logged;
console.log("PASS · Route 200/400/503 and EventBridge refresh");

const template = read("aws/planning-cloud.yaml");
for (const part of ["rate(30 minutes)", "Path: /weather", "CodeUri: weather/"])
  assert(template.includes(part), part);

// Plan Lambda
for (const [source, copy] of planSync.files)
  assert.equal(
    read("aws/plan/core/" + copy),
    read(source),
    copy + " is stale: node aws/plan/sync.cjs",
  );

const profile = { diet: "Veg", goal: "General health", city: "Pune" };
const week = sampleWeather();
const request = {
  confirmed: true,
  values: sample,
  profile,
  days: week,
  swaps: {},
  options: {},
};
const post = async (body, deps = {}) => {
  const response = await planRoute(
    {
      rawPath: "/plan",
      requestContext: { http: { method: "POST" } },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    {
      pricesUrl: "",
      now,
      bedrock: {
        send: async () => {
          throw new Error("No model in tests");
        },
      },
      cache: createCache(),
      ...deps,
    },
  );
  return { ...response, data: JSON.parse(response.body) };
};
const plain = (x) => JSON.parse(JSON.stringify(x));
const local = plain(buildPlan(profile, sample, week, {}, {}));

for (const city of ["Pune", "mumbai", "Delhi", undefined]) {
  const { statusCode, headers, data } = await post({
    ...request,
    profile: { ...profile, city },
  });
  assert.equal(statusCode, 200, city);
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(data.suppressed, false);
  assert.deepEqual(
    data.plan.map((d) => d.meals),
    local.map((d) => d.meals),
  );
  // Without a city nothing differs at all.
  if (!city) assert.deepEqual(data, { plan: local, suppressed: false });
  else assert(data.plan.every((d) => d.exercise.reasons.length));
}
assert.equal(
  (await post({ ...request, profile: { ...profile, health: {} } })).data
    .suppressed,
  false,
);
console.log("PASS · /plan for three cities, matching the browser planner");

for (const body of [
  "{",
  "null",
  "[]",
  "",
  "x".repeat(64001),
  {},
  { ...request, confirmed: "true" },
  { ...request, safetyBlocked: false },
  { ...request, options: { safetyBlocked: false } },
  { ...request, profile: { ...profile, safetyBlocked: false } },
  { ...request, profile: { ...profile, city: "Nagpur" } },
  { ...request, profile: { ...profile, city: "" } },
  { ...request, profile: { ...profile, diet: "Keto" } },
  { ...request, profile: { ...profile, health: [] } },
  { ...request, profile: { ...profile, health: { allergies: "nuts" } } },
  { ...request, profile: null },
  { ...request, values: sample.slice(1) },
  { ...request, values: ["11", ...sample.slice(1)] },
  { ...request, days: week.slice(1) },
  { ...request, days: Array(7).fill(null) },
  { ...request, swaps: { "9-9": 1 } },
  { ...request, options: null },
  { ...request, options: { exclude: ["Caviar"] } },
  { ...request, options: { festival: "xmas" } },
  { ...request, options: { prices: { Tomato: { rate: -1 } } } },
])
  assert.equal((await post(body)).statusCode, 400, JSON.stringify(body));
assert.equal((await planRoute({ rawPath: "/plan" })).statusCode, 404);
console.log("PASS · /plan rejects malformed input and unknown cities");

// A partial report plans from the values it has; an empty one is rejected.
{
  const partial = [sample[0], null, null, null, null, null];
  const { statusCode, data } = await post({ ...request, values: partial });
  assert.equal(statusCode, 200);
  assert.equal(typeof data.suppressed, "boolean");
  assert.equal(
    (await post({ ...request, values: Array(6).fill(null) })).statusCode,
    400,
  );
  console.log("PASS · /plan accepts a partial report");
}

console.error = () => {};
const assertSuppressed = async (body, deps) => {
  const { statusCode, data } = await post(body, deps);
  assert.equal(statusCode, 200);
  assert.equal(data.suppressed, true);
  assert.deepEqual(data.plan, []);
  assert(data.review.length);
};
await assertSuppressed({ ...request, values: [7, ...sample.slice(1)] });
await assertSuppressed({
  ...request,
  profile: { ...profile, health: { allergies: ["unmappable item"] } },
});
for (const evaluate of [
  () => undefined,
  () => ({ paused: "no", blocked: [], holdMovement: false }),
  () => ({ paused: true, blocked: [], holdMovement: false }),
  async () => {
    throw Error("down");
  },
])
  await assertSuppressed(request, { evaluate });
const restricted = (
  await post(request, {
    evaluate: async () => ({
      paused: false,
      blocked: new Set(["Paneer", "Peanuts"]),
      holdMovement: true,
    }),
  })
).data;
assert.equal(restricted.suppressed, false);
for (const day of restricted.plan) {
  assert.equal(day.routine[0], "Movement paused");
  for (const meal of day.meals)
    assert(!meal.items.some((n) => ["Paneer", "Peanuts"].includes(n)));
}
console.log("PASS · /plan safety is recomputed and fails closed");

const feed = {
  ...mockPrices(now, "Mumbai"),
  prices: {
    Onion: { ...good.prices.Onion, rate: 900 },
    Tomato: { ...good.prices.Tomato, rate: 900 },
    Carrot: { ...good.prices.Tomato, rate: 900 },
  },
};
const clientPrices = { Rice: { rate: 9999 } };
const mumbai = {
  ...request,
  profile: { ...profile, city: "Mumbai" },
  options: { prices: clientPrices },
};
const priced = (
  await post(mumbai, {
    pricesUrl: base,
    request: async (url) => {
      assert.equal(url, "https://api.example/prices?city=mumbai");
      return reply(feed)();
    },
  })
).data.plan;
const meals = (plan) => plan.map((d) => d.meals);
assert.deepEqual(
  meals(priced),
  meals(plain(buildPlan(profile, sample, week, {}, { prices: feed.prices }))),
);
assert.notDeepEqual(meals(priced), meals(local));
for (const request of [
  offline,
  reply({ ...feed, expiresAt: new Date(now).toISOString() }),
])
  assert.deepEqual(
    meals((await post(mumbai, { pricesUrl: base, request })).data.plan),
    meals(local),
  );
assert.deepEqual(meals((await post(mumbai)).data.plan), meals(local));
console.error = logged;
console.log(
  "PASS · /plan live prices, catalogue fallback, client prices ignored",
);

for (const part of [
  "PlanFunction",
  "CodeUri: plan/",
  "Path: /plan",
  "PRICES_API_URL",
])
  assert(read("aws/planning-cloud.yaml").includes(part), part);

// Re-planning
const calm = week.map((d, i) => ({
  ...d,
  date: "2026-12-" + (20 + i),
  temp: 20,
  aqi: 60,
  code: 0,
  hours: d.hours.map(() => ({ temp: 20, code: 0, aqi: 60, rainfall: 0 })),
}));
// Change one day, both its headline reading and every hour.
const shift = (index, reading) =>
  calm.map((d, i) =>
    i === index
      ? {
          ...d,
          ...reading,
          hours: d.hours.map((h) => ({ ...h, ...reading })),
        }
      : d,
  );
const clearSafety = toSafety(mockEvaluation());
const compare = (current, previous = {}, extra = {}) =>
  replan({
    profile,
    values: sample,
    swaps: {},
    options: {},
    safety: clearSafety,
    previous: { city: "Pune", days: calm, prices: {}, ...previous },
    current: { city: "Pune", days: calm, prices: {}, ...current },
    ...extra,
  });
const types = (diff) => [...new Set(diff.triggers.map((x) => x.type))];

const same = compare({}).diff;
assert.deepEqual(
  [same.changed, same.triggers, same.changes, same.costDelta, same.summary],
  [false, [], [], 0, "No change to your plan."],
);
assert.deepEqual(compare({ days: shift(0, { aqi: 90 }) }).diff.triggers, []);
console.log("PASS · Unchanged inputs are a no-op");

const smog = compare({ days: shift(0, { aqi: 180 }) });
assert.deepEqual(types(smog.diff), ["aqi"]);
assert.equal(smog.diff.changes.length, 1);
const [move] = smog.diff.changes;
assert.deepEqual(
  [move.kind, move.day, move.from, move.trigger],
  ["movement", 0, "Winter walk", "aqi"],
);
assert.match(move.why, /AQI rose to 180/);
assert.match(smog.plan[0].routine[2], /Indoor/);
const blind = compare({ days: shift(0, { aqi: null }) }).diff;
assert.match(blind.changes[0].why, /unavailable/);
const rainy = compare({ days: shift(0, { code: 61, rainfall: 3 }) }).diff;
assert.deepEqual(types(rainy), ["weather"]);
assert(rainy.changes.some((c) => c.kind === "meal" && /rain/i.test(c.why)));
assert(rainy.changes.some((c) => c.kind === "movement"));
const warmer = compare({ days: shift(2, { temp: 25 }) }).diff;
assert.match(warmer.triggers[0].message, /20°C to 25°C/);
assert.equal(warmer.changed, false);
console.log("PASS · AQI, rain and temperature triggers with reasons");

const dear = { Guava: { rate: 900 }, Orange: { rate: 900 } };
const costly = compare({ prices: dear }).diff;
assert.deepEqual(types(costly), ["price"]);
assert(costly.costDelta > 0);
assert(costly.changes.length);
for (const c of costly.changes) {
  assert.equal(c.kind, "cost");
  assert(c.costTo > c.costFrom);
  assert.match(c.why, /price rose from/);
}
assert.match(costly.summary, /higher/);
const budget = local.reduce(
  (sum, d) => sum + d.meals.reduce((n, m) => n + m.cost, 0),
  0,
);
const swapped = compare({ prices: dear }, {}, { options: { budget } }).diff;
assert(swapped.changes.some((c) => c.kind === "meal" && c.trigger === "price"));
assert.deepEqual(
  compare({ prices: dear }, { prices: undefined }).diff.triggers,
  [],
);
console.log("PASS · Price changes move costs and budget swaps");

const moved = compare({ city: "Delhi", days: shift(0, { aqi: 200 }) }).diff;
assert.deepEqual(types(moved), ["city", "aqi"]);
assert.match(
  moved.changes.find((c) => c.kind === "movement").why,
  /After moving to Delhi/,
);
assert.equal(moved.snapshot.city, "Delhi");
const tomorrow = calm.map((d, i) => ({ ...d, date: "2026-12-" + (21 + i) }));
assert.deepEqual(types(compare({ days: tomorrow }).diff), ["date"]);
for (const safety of [
  { safetyBlocked: true, blockedFoods: [], holdMovement: false },
  undefined,
]) {
  const result = compare({ days: shift(0, { aqi: 200 }) }, {}, { safety });
  assert.deepEqual(
    [result.plan, result.suppressed, result.diff.changed],
    [[], true, false],
  );
  assert.deepEqual(result.diff.changes, []);
}
console.log("PASS · City switch, date roll and suppressed plans");

const before = { city: "Pune", days: calm };
const current = { ...request, days: shift(0, { aqi: 180 }) };
const plainResponse = (await post(current)).data;
assert.deepEqual(Object.keys(plainResponse), [
  "plan",
  "suppressed",
  "seasonal",
]);
const withDiff = (await post({ ...current, previous: before })).data;
assert.deepEqual(withDiff.plan, plainResponse.plan);
assert.equal(withDiff.diff.changes[0].trigger, "aqi");
// The snapshot can be sent straight back.
const feedRequest = async () => reply(mockPrices(now))();
const firstPriced = (
  await post(
    { ...current, previous: before },
    { pricesUrl: base, request: feedRequest },
  )
).data;
const second = (
  await post(
    {
      ...current,
      previous: { days: current.days, ...firstPriced.diff.snapshot },
    },
    { pricesUrl: base, request: feedRequest },
  )
).data;
assert.deepEqual(second.diff.triggers, []);
const held = (
  await post({
    ...current,
    previous: before,
    profile: { ...profile, health: { allergies: ["unmappable item"] } },
  })
).data;
assert.equal(held.suppressed, true);
assert.equal(held.diff.changed, false);
assert(held.review.length);
for (const previous of [
  null,
  [],
  {},
  { days: calm.slice(1) },
  { days: calm, city: "Nagpur" },
  { days: calm, prices: { Caviar: { rate: 1 } } },
  { days: calm, prices: { Rice: { rate: "1" } } },
  { days: calm, plan: [] },
])
  assert.equal(
    (await post({ ...current, previous })).statusCode,
    400,
    JSON.stringify(previous),
  );
// Two real-shaped weeks plus a full price snapshot stay under the body limit.
const real = (await forecast(morning, feeds(morning).request)).days;
const big = {
  ...request,
  days: real,
  previous: {
    city: "Mumbai",
    days: real,
    prices: Object.fromEntries(
      Object.keys(foods).map((n) => [n, mockPrices(now).prices.Tomato]),
    ),
  },
};
assert(JSON.stringify(big).length < 64000, String(JSON.stringify(big).length));
assert.equal((await post(big)).statusCode, 200);
console.log("PASS · /plan diff is optional, validated and fits the body limit");

// Budget and variety optimizer
{
  const meals = (plan) => plan.flatMap((d) => d.meals);
  const cost = (plan) => meals(plan).reduce((sum, m) => sum + m.cost, 0);
  const run = (budget, extra = {}) =>
    optimize({
      profile,
      values: sample,
      days: calm,
      options: { budget },
      ...extra,
    });
  const everySlot = (k) =>
    Object.fromEntries(
      Array.from({ length: 28 }, (_, n) => [
        Math.floor(n / 4) + "-" + (n % 4),
        k,
      ]),
    );
  const options3 = [0, 1, 2].map((k) =>
    meals(buildPlan(profile, sample, calm, everySlot(k))),
  );
  const cheapest = options3[0].map((_, n) =>
    options3.map((list) => list[n]).reduce((a, b) => (b.cost < a.cost ? b : a)),
  );
  const floor = cheapest.reduce((sum, m) => sum + m.cost, 0);
  const usual = cost(buildPlan(profile, sample, calm));
  assert(floor < usual);

  const tight = Math.ceil((floor + usual) / 2);
  const fit = run(tight);
  assert.equal(fit.optimization.withinBudget, true);
  assert.equal(fit.optimization.beforeCost, usual);
  assert.equal(fit.optimization.afterCost, cost(fit.plan));
  assert(fit.optimization.afterCost <= tight);
  assert(fit.optimization.optimized);
  assert.equal(
    fit.optimization.swaps.reduce((sum, s) => sum + s.saving, 0),
    usual - fit.optimization.afterCost,
  );
  assert(fit.optimization.swaps.every((s) => s.reason && s.from !== undefined));
  assert.deepEqual(run(tight), fit, "deterministic");
  const impossible = run(1).optimization;
  assert.equal(impossible.withinBudget, false);
  assert.equal(impossible.afterCost, floor);
  // Every budget the old cheapest-first logic could meet is still met.
  for (let budget = floor; budget <= usual; budget += 5)
    assert(run(budget).optimization.afterCost <= budget, String(budget));
  console.log("PASS · Optimizer fits the budget and records exact savings");

  const mid = run(tight);
  assert(varietyPenalty(meals(mid.plan)) < varietyPenalty(cheapest));
  assert.equal(
    mid.optimization.varietyScore,
    Math.max(0, 100 - varietyPenalty(meals(mid.plan))),
  );
  const repeated = Array(28).fill(options3[0][0]);
  assert(varietyPenalty(repeated) > varietyPenalty(options3[0]));
  const roomy = run(100000).optimization;
  assert(
    roomy.varietyScore >= Math.max(0, 100 - varietyPenalty(options3[0])),
    "never less varied than the default",
  );
  console.log(
    "PASS · Optimizer keeps variety instead of repeating the cheapest",
  );

  for (const diet of ["Veg", "Eggs", "Non-veg"]) {
    const { plan } = run(1, { profile: { ...profile, diet } });
    for (const m of meals(plan))
      for (const item of m.items)
        assert(["Veg", diet].includes(foods[item].diet), diet + " " + item);
  }
  const banned = ["Paneer", "Peanuts", "Guava", "Chana"];
  const safe = run(1, { options: { budget: 1, exclude: banned } });
  assert(safe.plan.length);
  for (const m of meals(safe.plan))
    assert(!m.items.some((n) => banned.includes(n)), m.name);
  const locked = run(1, { swaps: { "0-0": 2, "3-1": 1 } });
  assert.equal(locked.plan[0].meals[0].swap, 2);
  assert.equal(locked.plan[3].meals[1].swap, 1);
  assert(
    !locked.optimization.swaps.some(
      (s) =>
        (s.day === 0 && s.slot === "Breakfast") ||
        (s.day === 3 && s.slot === "Lunch"),
    ),
  );
  const inRange = [14, 30, 650, 70, 90, 3];
  const feast = run(1, {
    values: inRange,
    options: { budget: 1, festival: "lohri" },
  });
  assert.equal(feast.plan[0].meals[2].ruleId, "festival.lohri");
  assert.deepEqual(run(1, { values: [7, ...sample.slice(1)] }), {
    plan: [],
    optimization: null,
  });
  console.log("PASS · Optimizer respects diet, exclusions, locks and safety");

  const spike = { Guava: { rate: 900 }, Orange: { rate: 900 } };
  const reselected = run(usual, { prices: spike });
  const fruit = (plan) =>
    meals(plan).filter((m) => m.items.some((n) => n in spike)).length;
  assert(fruit(reselected.plan) < fruit(run(usual).plan));
  const spiked = compare({ prices: spike }, {}, { options: { budget: usual } });
  assert.equal(spiked.optimization.budgetTarget, usual);
  const meal = spiked.diff.changes.filter((c) => c.kind === "meal");
  assert(meal.some((c) => c.trigger === "price"));
  for (const c of spiked.diff.changes)
    assert.equal(
      c.costTo,
      spiked.plan[c.day].meals.find((m) => m.key === c.slot).cost,
    );
  assert.deepEqual(
    compare({}, {}, { options: { budget: tight } }).diff.changes,
    [],
  );
  const budgeted = (
    await post({ ...request, days: calm, options: { budget: tight } })
  ).data;
  assert.deepEqual(Object.keys(budgeted), [
    "plan",
    "suppressed",
    "optimization",
    "seasonal",
  ]);
  assert(budgeted.optimization.withinBudget);
  assert(!("optimization" in (await post(request)).data));
  const stopped = (
    await post({
      ...request,
      options: { budget: tight },
      profile: { ...profile, health: { allergies: ["unmappable item"] } },
    })
  ).data;
  assert(stopped.suppressed && !("optimization" in stopped));
  const excluded = (
    await post(
      { ...request, options: { budget: 1 } },
      {
        evaluate: () => ({
          paused: false,
          blocked: banned,
          holdMovement: false,
        }),
      },
    )
  ).data;
  assert.equal(excluded.suppressed, false);
  for (const m of meals(excluded.plan))
    assert(!m.items.some((n) => banned.includes(n)), m.name);
  console.log(
    "PASS · Price spikes re-select meals; /plan and diffs stay accurate",
  );
}

// Regional foods and Festival Mode
{
  assert.deepEqual(
    ["2026-01-05", "2026-04-05", "2026-07-05", "2026-10-05", "soon"].map(
      seasonOf,
    ),
    ["winter", "summer", "monsoon", "transitional", null],
  );
  const unavailable = (city, date) => regionFoods(city, date).unavailable;
  assert.deepEqual(unavailable("Pune", "2026-12-20"), []);
  assert.notDeepEqual(
    unavailable("Mumbai", "2026-12-20"),
    unavailable("Delhi", "2026-12-20"),
  );
  assert.notDeepEqual(
    unavailable("Pune", "2026-07-20"),
    unavailable("Pune", "2026-12-20"),
  );
  assert.equal(regionFoods("Nagpur", "2026-12-20"), null);

  const inRange = [14, 30, 650, 70, 90, 3];
  const make = (city, extra = {}) =>
    makePlan({
      profile,
      values: inRange,
      days: calm,
      safety: clearSafety,
      city,
      ...extra,
    });
  const items = (plan) => plan.flatMap((d) => d.meals.flatMap((m) => m.items));
  const core = buildPlan(profile, inRange, calm);
  assert.deepEqual(make(undefined).plan, core);
  assert.deepEqual(
    make("Pune").plan.map((d) => d.meals),
    core.map((d) => d.meals),
  );
  for (const city of ["Mumbai", "Delhi"]) {
    const { plan, suppressed } = make(city);
    assert.equal(suppressed, false);
    assert.notDeepEqual(plan, core);
    const missing = unavailable(city, "2026-12-20");
    assert(!items(plan).some((n) => missing.includes(n)), city);
    for (const m of plan.flatMap((d) => d.meals))
      assert.equal(
        m.cost,
        m.costs.reduce((a, b) => a + b, m.key === "Snack" ? 0 : 5),
      );
  }
  // Substitution never introduces a blocked food; without one the original stays.
  const blockedSafety = toSafety({
    paused: false,
    blocked: ["Bajra"],
    holdMovement: false,
  });
  assert(
    !items(make("Delhi", { safety: blockedSafety }).plan).includes("Bajra"),
  );
  const noSubstitute = applyRegion(core, {
    city: "Delhi",
    date: "2026-12-20",
    banned: new Set(["Bajra", "Rice", "Jowar", "Oats"]),
  });
  assert.equal(noSubstitute.length, 7);
  assert(items(noSubstitute).includes("Jowar"));
  console.log("PASS · Regional and seasonal availability by city");

  for (const [id, city] of Object.entries(cities)) {
    assert(city.festivals.every((f) => Object.hasOwn(festivalMenus, f)));
    for (const festival of Object.keys(festivalMenus)) {
      const result = make(city.name, { options: { festival } });
      const snack = result.plan[0].meals[2];
      const offered = city.festivals.includes(festival);
      assert.equal(result.festival.applied, offered, id + " " + festival);
      assert.equal(snack.ruleId === "festival." + festival, offered);
      if (offered) assert.deepEqual(snack.items, festivalMenus[festival].items);
      else assert.match(result.festival.reason, /not a festival listed/);
    }
  }
  // Same output as the core planner for the two original festivals.
  for (const festival of ["sankranti", "lohri"])
    assert.deepEqual(
      make(undefined, { options: { festival } }).plan,
      buildPlan(profile, inRange, calm, {}, { festival }),
    );
  assert.deepEqual(allowedFestivals("Nagpur"), []);
  assert.equal(
    make("Pune", { options: { festival: "__proto__" } }).festival.applied,
    false,
  );
  assert(!("festival" in make("Pune")));
  console.log("PASS · Each city offers only its own festivals");

  const diwali = { festival: "diwali" };
  for (const extra of [
    { values: sample, options: diwali },
    { options: { ...diwali, exclude: ["Besan"] } },
    {
      options: diwali,
      safety: toSafety({
        paused: false,
        blocked: ["Almonds"],
        holdMovement: false,
      }),
    },
  ]) {
    const result = make("Pune", extra);
    assert.equal(result.festival.applied, false);
    assert(!result.plan[0].meals[2].ruleId.startsWith("festival."));
  }
  for (const diet of ["Veg", "Eggs", "Non-veg"])
    for (const m of Object.values(festivalMenus))
      assert(m.items.every((n) => ["Veg", diet].includes(foods[n].diet)));
  const paused = make("Pune", {
    options: diwali,
    safety: { safetyBlocked: true, blockedFoods: [] },
  });
  assert.deepEqual([paused.plan, "festival" in paused], [[], false]);
  const tight = make("Delhi", { options: { festival: "holi", budget: 1 } });
  assert.equal(tight.plan[0].meals[2].ruleId, "festival.holi");
  assert(
    !tight.optimization.swaps.some((s) => s.day === 0 && s.slot === "Snack"),
  );
  assert(
    !items(tight.plan).some((n) =>
      unavailable("Delhi", "2026-12-20").includes(n),
    ),
  );
  console.log("PASS · Festival Mode never bypasses safety and stays locked");

  const inputs = { values: inRange };
  const switched = compare(
    { city: "Delhi" },
    {},
    { ...inputs, profile: { ...profile, city: "Delhi" } },
  ).diff;
  assert.deepEqual(types(switched), ["city"]);
  assert(switched.changes.length);
  for (const c of switched.changes) {
    assert.equal(c.trigger, "city");
    assert.match(c.why, /less available in Delhi/);
  }
  const on = compare({}, { festival: "" }, { ...inputs, options: diwali }).diff;
  assert.deepEqual(types(on), ["festival"]);
  assert.equal(on.changes.length, 1);
  assert.match(on.changes[0].why, /Festival Mode added Besan ladoo/);
  const off = compare({}, { festival: "diwali" }, inputs).diff;
  assert.match(off.changes[0].why, /no longer applies/);
  assert.equal(off.snapshot.festival, "");
  console.log("PASS · City switch and festival toggle explain their diffs");

  const body = {
    ...request,
    values: inRange,
    days: calm,
    profile: { ...profile, city: "Delhi" },
    options: { festival: "lohri" },
  };
  const delhi = (await post(body)).data;
  assert.equal(delhi.festival.applied, true);
  assert.equal(delhi.plan[0].meals[2].ruleId, "festival.lohri");
  const pune = (await post({ ...body, profile })).data;
  assert.equal(pune.festival.applied, false);
  const legacy = (
    await post({ ...body, profile: { diet: "Veg", goal: "General health" } })
  ).data;
  assert.equal(legacy.festival.applied, true);
  const toggled = (
    await post({ ...body, previous: { days: calm, festival: "" } })
  ).data;
  assert.equal(toggled.diff.changes[0].trigger, "festival");
  for (const bad of [
    { ...body, options: { festival: "xmas" } },
    { ...body, options: { festival: "__proto__" } },
    { ...body, previous: { days: calm, festival: "xmas" } },
  ])
    assert.equal((await post(bad)).statusCode, 400);
  const held = (
    await post({
      ...body,
      profile: { ...body.profile, health: { allergies: ["unmappable item"] } },
    })
  ).data;
  assert(held.suppressed && !("festival" in held));
  console.log("PASS · /plan regional and festival cases");
}

// Nova 2 Lite generation, substitution and shopping quantities. The model is mocked.
{
  const answer = (input, seen = []) => ({
    send: async (payload) => {
      seen.push(payload);
      return {
        output: {
          message: { content: [{ toolUse: { name: "answer", input } }] },
        },
      };
    },
  });
  const produce = [
    "Methi",
    "Spinach",
    "Carrot",
    "Peas",
    "Tomato",
    "Cabbage",
    "Ginger",
    "Onion",
    "Guava",
    "Banana",
  ];
  const dish = {
    name: "Til jaggery squares",
    ingredients: ["Til", "Jaggery"],
    steps: ["Roast the sesame.", "Mix with melted jaggery and cut squares."],
    prepMinutes: 25,
    nutritionNote: "Sesame adds calcium.",
  };
  const gen = (input, extra = {}, seen) =>
    generateRegionalAndFestive({
      city: "Pune",
      season: "winter",
      festivalId: "sankranti",
      diet: "Veg",
      bedrock: answer(input, seen),
      cache: createCache(),
      ...extra,
    });
  const good = await gen({ inSeason: produce, dish });
  assert.equal(good.source, "model");
  assert.equal(good.festival.name, dish.name);
  const unsafe = (change) => ({
    inSeason: produce,
    dish: { ...dish, ...change },
  });
  for (const input of [
    null,
    "text",
    { inSeason: ["Mango"], dish },
    unsafe({ ingredients: ["Cashew"] }),
    unsafe({ ingredients: ["Chicken"] }),
    unsafe({ prepMinutes: 0 }),
    unsafe({ steps: ["Fry in ghee."] }),
    unsafe({ steps: ["Add crushed peanuts."] }),
    unsafe({ name: "Cashew barfi" }),
    unsafe({ nutritionNote: "Cures diabetes." }),
    unsafe({ steps: ["\u0926\u0942\u0927 \u0921\u093e\u0932\u0947\u0902"] }),
  ]) {
    const result = await gen(input);
    assert.equal(result.source, "fallback-rules", JSON.stringify(input));
    assert.equal(result.festival, null);
  }
  for (const extra of [{ blockedFoods: ["Til"] }, { exclude: ["Jaggery"] }])
    assert.equal(
      (await gen({ inSeason: produce, dish }, extra)).source,
      "fallback-rules",
    );
  assert(safeText("Roast the sesame.", 99, ["Til"]));
  assert(safeText("A healthy festive treat for the family.", 99, []));
  for (const claim of ["Cures colds.", "Heals joints.", "Good for diabetes."])
    assert(!safeText(claim, 99, []), claim);
  assert(!safeText("Roast the sesame.", 99, ["Jaggery"]));
  assert.equal(
    await callTool("x", {}, { send: () => new Promise(() => {}), timeout: 20 }),
    null,
  );

  // Cache: one call per key, re-checked per user, shared through the store.
  const calls = [],
    saved = new Map();
  const store = {
    get: async (id) => saved.get(id),
    put: async (id, value) => saved.set(id, value),
  };
  const cache = createCache(store);
  await gen({ inSeason: produce, dish }, { cache }, calls);
  await gen({ inSeason: produce, dish }, { cache }, calls);
  await gen({ inSeason: produce, dish }, { cache: createCache(store) }, calls);
  assert.equal(calls.length, 1);
  const other = await gen(
    { inSeason: produce, dish },
    { cache, blockedFoods: ["Til"] },
    calls,
  );
  assert.equal(other.festival, null);
  const fail = async () => {
    throw new Error("down");
  };
  assert.equal(
    (
      await gen(
        { inSeason: produce, dish },
        { cache: createCache({ get: fail, put: fail }) },
      )
    ).source,
    "model",
  );
  console.log("PASS · Model output is checked, cached and falls back to rules");

  const inRange = [14, 30, 650, 70, 90, 3];
  const body = {
    ...request,
    values: inRange,
    days: calm,
    profile: { ...profile, city: "Pune" },
    options: { festival: "sankranti", exclude: ["Paneer"] },
  };
  const seen = [];
  const made = (
    await post(body, { bedrock: answer({ inSeason: produce, dish }, seen) })
  ).data;
  assert.equal(made.festival.source, "model");
  assert.deepEqual(made.festival.recipe.steps, dish.steps);
  assert.equal(made.plan[0].meals[2].name, dish.name);
  assert.equal(made.seasonal.source, "model");
  // Cauliflower is not in the generated list, so it is swapped out.
  assert(
    !made.plan.some((d) =>
      d.meals.some((m) => m.items.includes("Cauliflower")),
    ),
  );
  assert.equal(seen.length, 1);
  const sent = seen[0].messages[0].content[0].text;
  for (const secret of ["650", "allerg", "Build muscle", "exclude"])
    assert(!sent.includes(secret), secret);
  const down = (await post(body)).data;
  assert.equal(down.festival.source, "fallback-rules");
  assert.equal(down.festival.applied, true);
  assert.equal(down.seasonal.source, "fallback-rules");
  const flagged = [];
  const held = (
    await post(
      { ...body, values: sample },
      { bedrock: answer({ inSeason: produce }, flagged) },
    )
  ).data;
  assert.equal(held.festival.applied, false);
  assert(!flagged[0].messages[0].content[0].text.includes("Sankranti"));
  const none = [];
  const model = { bedrock: answer({ inSeason: produce, dish }, none) };
  await post(
    { ...body, profile: { ...body.profile, health: { allergies: ["nuts"] } } },
    model,
  );
  await post({ ...body, profile: { ...profile, city: undefined } }, model);
  assert.equal(none.length, 0); // suppressed, then no city
  console.log("PASS · /plan uses generated data and never sends health data");

  const call = async (input, deps = {}) => {
    const response = await planRoute(
      {
        rawPath: "/plan/substitute",
        requestContext: { http: { method: "POST" } },
        body: JSON.stringify(input),
      },
      { now, cache: createCache(), bedrock: answer(null), ...deps },
    );
    return { ...response, data: JSON.parse(response.body) };
  };
  const ask = {
    food: "Spinach",
    pantry: ["Carrot", "my secret note"],
    profile: { diet: "Veg" },
    safety: { safetyBlocked: false, blockedFoods: [] },
    city: "Pune",
  };
  const rules = (await call(ask)).data;
  assert.deepEqual([rules.substitute, rules.source], ["Carrot", "fallback-rules"]);
  const reply = {
    substitute: "Carrot",
    reason: "Carrot works well where spinach was used.",
    ingredients: ["Carrot"],
    steps: ["Grate the carrot and saute."],
    prepMinutes: 10,
  };
  const prompts = [];
  const chosen = (await call(ask, { bedrock: answer(reply, prompts) })).data;
  assert.equal(chosen.source, "model");
  assert.equal(chosen.recipe.prepMinutes, 10);
  assert(!JSON.stringify(prompts).includes("secret"));
  for (const bad of [
    { ...reply, substitute: "Chicken" },
    { ...reply, ingredients: ["Carrot", "Paneer"] },
    { ...reply, steps: ["Finish with cream."] },
  ]) {
    const data = (
      await call(
        { ...ask, profile: { diet: "Veg", exclude: ["Paneer"] } },
        { bedrock: answer(bad) },
      )
    ).data;
    assert.equal(data.source, "fallback-rules");
  }
  const blocked = (
    await call({
      ...ask,
      safety: { safetyBlocked: false, blockedFoods: ["Carrot"] },
    })
  ).data;
  assert(blocked.substitute && blocked.substitute !== "Carrot");
  for (const safety of [
    undefined,
    { safetyBlocked: true, blockedFoods: [] },
    { safetyBlocked: false, blockedFoods: ["Ghee"] },
  ])
    assert.equal((await call({ ...ask, safety })).data.substitute, null);
  const restricted = { diet: "Veg", health: { allergies: ["x"] } };
  assert.equal(
    (await call({ ...ask, profile: restricted })).data.substitute,
    null,
  );
  for (const bad of [
    { ...ask, food: "Ghee" },
    { ...ask, city: "Nagpur" },
    { ...ask, extra: 1 },
    { ...ask, profile: {} },
  ])
    assert.equal((await call(bad)).statusCode, 400);
  console.log("PASS · /plan/substitute never lets the model bypass safety");

  const meals = buildPlan(profile, sample, calm);
  const all = (list) => list.groups.flatMap((g) => g.items);
  const start = shoppingList(meals);
  const [head, next] = all(start);
  assert(start.groups.length > 1 && head.grams === head.planned);
  assert.equal(
    start.total,
    all(start).reduce((s, x) => s + x.cost, start.staples),
  );
  const { name } = head;
  let q = changeQuantity({}, name, head.grams, { addUnits: 1 });
  assert(q[name] > head.grams);
  q = changeQuantity(q, name, q[name], { addGrams: -999999 });
  assert.equal(q[name], 0);
  assert.deepEqual(changeQuantity(q, "Ghee", 0, { grams: 5 }), q);
  assert.deepEqual(changeQuantity(q, name, 0, { grams: NaN }), q);
  assert.equal(changeQuantity({}, name, 0, { grams: 250 })[name], 250);
  const stocked = shoppingList(meals, {
    pantry: { [name]: head.planned },
    purchased: [next.name],
    prices: { [next.name]: { rate: 1000 } },
  });
  assert.equal(all(stocked).find((x) => x.name === name).grams, 0);
  const bought = all(stocked).find((x) => x.purchased);
  assert.equal(bought.cost, Math.ceil(bought.grams * 1.5)); // retail markup
  assert.equal(stocked.remaining, stocked.total - bought.cost);
  console.log("PASS · Shopping quantities, pantry deductions and live totals");
}

// Weather-based exercise and the sky scene
{
  const day = (over = {}, hour = {}) => ({
    temp: 24,
    code: 0,
    aqi: 40,
    ...over,
    hours: Array.from({ length: 24 }, () => ({
      temp: over.temp ?? 24,
      code: over.code ?? 0,
      rainfall: 0,
      ...hour,
    })),
  });
  const outdoor = [...routines[1]]; // Park intervals, moderate
  const pick = (d, routine = outdoor, safety = clearSafety) =>
    recommend({ routine, day: d, safety });
  const nice = pick(day());
  assert.deepEqual(nice.routine, outdoor);
  assert.equal(nice.reasons[0], "Conditions suit the usual routine.");
  const smoky = pick(day({ aqi: 120 }));
  assert.deepEqual(smoky.routine.slice(2, 4), ["Indoor", "Moderate"]);
  assert.match(smoky.reasons[0], /above 100/);
  const hazardous = pick(day({ aqi: 180 }));
  assert.deepEqual(hazardous.routine.slice(2, 4), ["Indoor", "Easy"]);
  const wetDay = pick(day({}, { rainfall: 1 }));
  assert.equal(wetDay.routine[2], "Indoor");
  assert.match(wetDay.reasons.join(), /Rain/);
  const hot = pick(day({ temp: 33 }));
  assert.equal(hot.routine[2], "Indoor");
  assert.match(hot.coolDown, /water/);
  assert.equal(pick(day({ temp: 36 })).routine[3], "Easy");
  const cold = pick(day({ temp: 11 }), [...routines[11]]);
  assert.match(cold.warmUp, /8 to 10/);
  assert.match(cold.reasons.join(), /Cool morning/);
  for (const [unknown, why] of [
    [day({ aqi: null }), /No air quality forecast/],
    [{ ...day(), stale: true }, /out of date/],
  ]) {
    const result = pick(unknown);
    assert.equal(result.routine[2], "Indoor");
    assert.match(result.reasons[0], why);
  }
  for (const safety of [
    undefined,
    { safetyBlocked: true, holdMovement: false },
    { safetyBlocked: false, holdMovement: true },
  ]) {
    const result = pick(day(), outdoor, safety ?? null);
    assert.equal(result.paused, true);
    assert.equal(result.routine[0], "Movement paused");
  }
  // Never harder than the planner's choice.
  const level = { Paused: 0, Easy: 1, Moderate: 2, Vigorous: 3 };
  for (const routine of routines)
    for (const d of [
      day(),
      day({ aqi: 120 }),
      day({ aqi: 300 }),
      day({ temp: 40 }),
      day({ temp: 5, code: 61 }),
      day({ aqi: null }),
    ])
      assert(level[pick(d, routine).routine[3]] <= level[routine[3]]);

  const moved = replan({
    profile,
    values: sample,
    safety: clearSafety,
    previous: { days: calm },
    current: { city: "Pune", days: shift(0, { aqi: 180 }) },
  });
  const change = moved.diff.changes.find((c) => c.kind === "movement");
  assert.match(change.why, /AQI rose to 180/);
  // No trigger for a stale forecast, so the exercise reason explains the switch.
  const old = replan({
    profile,
    values: sample,
    safety: clearSafety,
    previous: { days: calm },
    current: { city: "Pune", days: shift(0, { stale: true }) },
  });
  assert.match(
    old.diff.changes.find((c) => c.kind === "movement").why,
    /out of date/,
  );
  console.log("PASS · Exercise adapts to weather and only gets gentler");

  const sky = (over, clock) =>
    sceneState(
      { code: 0, temp: 24, date: "2026-12-20", ...over },
      clock ?? "12:00",
    );
  assert.deepEqual(
    ["06:45", "12:00", "17:30", "22:00"].map((c) => sky({}, c).phase),
    ["dawn", "day", "dusk", "night"],
  );
  assert.equal(sky({}).theme, "sun");
  assert.equal(sky({}, "22:00").theme, "night");
  assert.equal(sky({ rainfall: 2 }).theme, "rain");
  assert.equal(sky({ code: 45 }).theme, "mist");
  assert.equal(sky({ temp: 10 }).theme, "frost");
  assert.equal(sky({ date: "2026-10-05" }).theme, "autumn");
  assert.equal(sky({ date: "2026-03-05" }).theme, "spring");
  assert.deepEqual(
    [40, 150, 260, null].map((aqi) => sky({ aqi }).haze),
    [0, 1, 2, 0],
  );
  console.log("PASS · Sky scene follows weather, season and daylight");
}

// Meal locks survive weather, budget and preference changes; hard constraints still win.
{
  const {
    makePlan: build,
    lockKey,
    lockOf,
  } = await import("../src/planning/replan.js");
  const days = calm.map((d, i) => ({ ...d, date: "2026-12-" + (20 + i) }));
  const clear = { safetyBlocked: false, blockedFoods: [], holdMovement: false };
  const inRange = [14, 30, 650, 70, 90, 3];
  const base = {
    profile,
    values: inRange,
    days,
    safety: clear,
    city: "Pune",
  };
  const first = build(base).plan;
  const locks = {};
  for (const [i, j] of [
    [0, 0],
    [2, 1],
    [6, 3],
  ])
    locks[lockKey(days[i].date, first[i].meals[j].key)] = lockOf(
      first[i].meals[j],
    );
  const same = (plan) => {
    for (const [i, j] of [
      [0, 0],
      [2, 1],
      [6, 3],
    ]) {
      assert.equal(plan[i].meals[j].name, first[i].meals[j].name);
      assert.deepEqual(plan[i].meals[j].items, first[i].meals[j].items);
    }
  };
  const hot = days.map((d) => ({ ...d, temp: 36, code: 61, aqi: 180 }));
  for (const change of [
    { days: hot },
    { options: { budget: 1 } },
    { options: { budget: 600 }, days: hot },
    { options: { festival: "sankranti" } },
    { city: "Delhi" },
    { profile: { ...profile, goal: "Build muscle" } },
    { prices: { Rice: { rate: 999 } } },
  ]) {
    const next = build({ ...base, ...change, locks });
    same(next.plan);
    assert.equal(next.released, undefined);
    const replanned = replan({
      ...base,
      ...change,
      locks,
      previous: { city: "Pune", days },
      current: { city: change.city ?? "Pune", days: change.days ?? days },
    });
    same(replanned.plan);
  }
  // A new exclusion releases the lock that contains it, and says so.
  const [key, dish] = Object.entries(locks)[0];
  const next = build({
    ...base,
    locks,
    options: { exclude: [dish.items[0]] },
  });
  assert(next.released.some((r) => r.key === key));
  assert(
    !next.plan.some((d) =>
      d.meals.some((m) => m.items.includes(dish.items[0])),
    ),
  );
  const allergic = build({
    ...base,
    locks: { [key]: { ...dish, items: ["Peanuts"] } },
    profile: { ...profile, health: { allergies: ["peanut"] } },
  });
  assert.equal(allergic.released[0].key, key);
  assert(!allergic.plan[0].meals[0].items.includes("Peanuts"));

  const body = { ...request, profile, values: inRange, days, locks };
  const served = await post(body);
  assert.equal(served.statusCode, 200);
  same(served.data.plan);
  for (const bad of [
    { "today|Lunch": dish },
    { [key]: { ...dish, items: ["Gold"] } },
    { [key]: { ...dish, items: [] } },
    { [key]: { ...dish, cost: 1 } },
    { [key]: { ...dish, weights: [-1] } },
    [],
  ])
    assert.equal((await post({ ...body, locks: bad })).statusCode, 400);
  console.log("PASS · Locked meals are never overwritten");
}

// Undo restores the exact prior plan; a bad or unsafe re-plan never replaces a good one.
{
  const { accept, emptyHistory, undo, undoBlocker, validPlan } =
    await import("../src/planning/history.js");
  const { makePlan: build, lockKey } =
    await import("../src/planning/replan.js");
  const days = calm.map((d, i) => ({ ...d, date: "2026-12-" + (20 + i) }));
  const safety = { safetyBlocked: false, blockedFoods: [] };
  const make = (extra) => ({
    ...build({
      profile,
      values: [14, 30, 650, 70, 90, 3],
      days,
      safety,
      city: "Pune",
      ...extra,
    }),
    city: "Pune",
  });
  const rules = { diet: "Veg" };
  const a = make(),
    b = make({ options: { budget: 1 } });
  const exact = structuredClone(a);
  let history = accept(emptyHistory, a, rules);
  history = accept(history, b, rules);
  assert.equal(history.previous, a);
  assert.equal(undoBlocker(history, rules, {}, days), "");
  assert.deepEqual(undo(history).current, exact);

  // A broken re-plan keeps the last valid plan.
  const broken = { ...b, plan: b.plan.slice(1) };
  assert.equal(accept(history, broken, rules).current, b);
  // Unless that plan breaks a new restriction too: then pause.
  const used = b.plan[0].meals[0].items[0];
  const strict = { diet: "Veg", exclude: [used] };
  assert.equal(accept(history, broken, strict).current.suppressed, true);
  // Undo is refused for a plan that breaks a current restriction or a lock.
  const old = a.plan[0].meals[0].items[0];
  assert(undoBlocker(history, { diet: "Veg", exclude: [old] }, {}, days));
  const key = lockKey(days[0].date, "Breakfast");
  assert.match(
    undoBlocker(history, rules, { [key]: { name: "X", items: ["Til"] } }, days),
    /Unlock X/,
  );
  // A safety pause wins and clears the way back.
  const paused = accept(history, { plan: [], suppressed: true }, rules);
  assert.equal(paused.current.suppressed, true);
  assert.equal(paused.previous, null);
  assert(!validPlan([], rules));
  console.log("PASS · Undo and last-valid-plan rules");
}

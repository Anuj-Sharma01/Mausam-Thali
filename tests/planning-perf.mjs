// Latency budgets, caching and failure handling. No AWS, no network: `node tests/planning-perf.mjs`.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import weatherLambda from "../aws/weather/index.js";
import { observe, route as planRoute } from "../aws/plan/index.js";
import { createCache, dynamoStore } from "../aws/plan/cache.js";
import { getPrices } from "../src/planning/pricesAdapter.js";
import { mockPrices } from "../src/planning/mocks.js";
import { sample } from "../src/data.js";

const { route: weatherRoute, resolveWeather, dynamoCache } = weatherLambda;
const minute = 60000,
  now = Date.parse("2026-12-20T03:00:00Z"); // 08:30 IST
const cities = ["Pune", "Mumbai", "Delhi"];
const inRange = [14, 30, 650, 70, 90, 3];
// Planted in requests and errors. It must never reach a log or a response.
const MARK = "SECRET-marker-9137";

const logs = [],
  results = [];
const realError = console.error,
  realLog = console.log;
console.error = console.log = (...parts) => logs.push(parts.join(" "));
const pass = (name) => realLog("PASS · " + name);

// Open-Meteo stand-in
function feeds(at, { air = true } = {}) {
  const date = (i) =>
    new Date(at + 19800000 + i * 86400000).toISOString().slice(0, 10);
  const time = Array.from(
    { length: 168 },
    (_, i) =>
      date(Math.floor(i / 24)) + "T" + String(i % 24).padStart(2, "0") + ":00",
  );
  const fill = (x) => time.map(() => x);
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    if (url.includes("air-quality")) {
      if (!air) return { ok: false, status: 500 };
      return {
        ok: true,
        json: async () => ({ hourly: { time, us_aqi: fill(70) } }),
      };
    }
    const days = Array.from({ length: 7 }, (_, i) => date(i));
    return {
      ok: true,
      json: async () => ({
        hourly: { time, temperature_2m: fill(22), weather_code: fill(0) },
        daily: {
          time: days,
          sunrise: days.map((d) => d + "T07:00"),
          sunset: days.map((d) => d + "T18:00"),
        },
      }),
    };
  };
  return { request, urls };
}
const store = () => {
  const items = new Map();
  return {
    items,
    get: async (id) => items.get(id),
    put: async (a, b) =>
      b === undefined ? items.set(a.id, a) : items.set(a, b),
  };
};
const down = async () => {
  throw new Error(MARK);
};
// Never answers until the caller aborts.
const hang = (_, options) =>
  new Promise((_, reject) =>
    options.signal.addEventListener("abort", () =>
      reject(new Error("aborted")),
    ),
  );

const weather = await (async () => {
  const data = await resolveWeather({
    cache: store(),
    now,
    request: feeds(now).request,
  });
  return data.days;
})();

const request = (city, extra = {}) => ({
  confirmed: true,
  values: inRange,
  profile: { diet: "Veg", goal: "General health", city },
  days: weather,
  ...extra,
});
const dish = {
  name: "Til jaggery squares",
  ingredients: ["Til", "Jaggery"],
  steps: ["Roast the sesame.", "Mix with melted jaggery and cut squares."],
  prepMinutes: 25,
  nutritionNote: "Sesame adds calcium.",
};
const inSeason = [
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
const swap = {
  substitute: "Carrot",
  reason: "Carrot works well here.",
  ingredients: ["Carrot"],
  steps: ["Grate and saute."],
  prepMinutes: 10,
};
function model(input) {
  const bedrock = {
    calls: 0,
    send: async () => {
      bedrock.calls++;
      return {
        output: {
          message: { content: [{ toolUse: { name: "answer", input } }] },
        },
      };
    },
  };
  return bedrock;
}
const failing = (name) => ({
  send: async () => {
    throw Object.assign(new Error(MARK), { name });
  },
});

async function post(path, body, deps = {}) {
  const response = await planRoute(
    {
      rawPath: path,
      requestContext: { http: { method: "POST" } },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    {
      now,
      pricesUrl: "",
      cache: createCache(),
      bedrock: failing("Offline"),
      ...deps,
    },
  );
  assert(!response.body.includes(MARK), "response leaked the request");
  return { ...response, data: JSON.parse(response.body) };
}
const ask = (extra = {}) => ({
  food: "Spinach",
  pantry: ["Carrot"],
  profile: { diet: "Veg" },
  safety: { safetyBlocked: false, blockedFoods: [] },
  city: "Pune",
  ...extra,
});

// Latency budgets are generous: they catch a regression, not a slow laptop.
async function bench(name, budget, run, times = 25) {
  await run(); // warm up
  const spent = [];
  for (let i = 0; i < times; i++) {
    const start = performance.now();
    await run();
    spent.push(performance.now() - start);
  }
  spent.sort((a, b) => a - b);
  const median = spent[times >> 1],
    worst = spent[times - 1];
  results.push({
    name,
    medianMs: +median.toFixed(2),
    worstMs: +worst.toFixed(2),
    budgetMs: budget,
  });
  assert(median < budget, name + " took " + median.toFixed(1) + " ms");
}

// Latency
{
  const cache = store();
  await resolveWeather({ cache, now, request: feeds(now).request });
  const get = () =>
    weatherRoute(
      { queryStringParameters: { city: "pune" } },
      { cache, now: now + minute, request: down },
    );
  assert.equal((await get()).statusCode, 200);
  await bench("cached GET /weather", 20, get);

  const plan = async (body, deps) => {
    const response = await post("/plan", body, deps);
    assert.equal(response.statusCode, 200);
    // A suppressed plan is empty, so its timing would mean nothing.
    assert.equal(response.data.plan.length, 7);
    return response.data;
  };
  const cached = () => ({
    cache: shared,
    bedrock: model({ inSeason, dish }),
  });
  const shared = createCache();
  await bench("POST /plan, no city", 150, () => plan(request(undefined)));
  await bench("POST /plan, city, cached model", 200, () =>
    plan(request("Pune"), cached()),
  );
  await bench("POST /plan, weekly budget", 500, () =>
    plan(request("Pune", { options: { budget: 700 } }), cached()),
  );
  const previous = { city: "Delhi", days: weather };
  await bench("POST /plan, re-plan diff", 400, () =>
    plan(request("Pune", { previous }), cached()),
  );
  await bench("POST /plan/substitute, rules", 50, async () =>
    assert.equal((await post("/plan/substitute", ask())).data.source, "fallback-rules"),
  );
  const burst = (path, body) =>
    Promise.all(
      Array.from({ length: 30 }, async (_, i) => {
        const city = cities[i % 3];
        const response = await post(path, body(city), cached());
        assert.equal(response.statusCode, 200);
        assert.notEqual(response.data.suppressed, true);
      }),
    );
  await bench(
    "30 concurrent /plan, three cities",
    4000,
    () => burst("/plan", (city) => request(city)),
    5,
  );
  await bench(
    "30 concurrent /plan/substitute",
    1000,
    () => burst("/plan/substitute", (city) => ask({ city })),
    5,
  );
  await bench("30 concurrent cached /weather", 200, () =>
    Promise.all(Array.from({ length: 30 }, get)),
  );
  pass("Latency budgets for weather, plan, substitute and bursts");
}

// Weather cache
{
  const cache = store();
  const at = async (age, request) =>
    weatherRoute(
      { queryStringParameters: { city: "delhi" } },
      { cache, now: now + age * minute, request },
    );
  const fresh = feeds(now);
  await at(0, fresh.request);
  assert.equal(fresh.urls.length, 2);
  assert.equal(JSON.parse((await at(29, down)).body).stale, false);
  assert.equal(JSON.parse((await at(31, down)).body).stale, true);
  assert.equal(JSON.parse((await at(179, down)).body).stale, true);
  assert.equal((await at(180, down)).statusCode, 503);
  const refresh = feeds(now + 30 * minute);
  assert.equal(JSON.parse((await at(30, refresh.request)).body).stale, false);
  assert.equal(refresh.urls.length, 2);
  const night = Date.parse("2026-12-20T18:00:00Z"); // 23:30 IST
  const late = store();
  await resolveWeather({
    cache: late,
    now: night,
    request: feeds(night).request,
  });
  await assert.rejects(
    resolveWeather({ cache: late, now: night + 40 * minute, request: down }),
  );
  pass("Weather: fresh, refresh, stale, 503 after 3 h and past midnight");

  const get = (request, extra = store()) =>
    weatherRoute(
      { queryStringParameters: { city: "pune" } },
      { cache: extra, now, request },
    );
  const start = performance.now();
  assert.equal((await get(hang)).statusCode, 503);
  const waited = performance.now() - start;
  assert(waited > 5000 && waited < 7000, "Open-Meteo timeout: " + waited);
  results.push({ name: "Open-Meteo timeout", medianMs: Math.round(waited) });
  assert.equal(
    (await get(async () => ({ ok: false, status: 500 }))).statusCode,
    503,
  );
  const noAir = JSON.parse(
    (await get(feeds(now, { air: false }).request)).body,
  );
  assert.equal(noAir.aqiAvailable, false);
  assert(noAir.days.every((d) => d.aqi === null));
  const broken = await get(feeds(now).request, { get: down, put: down });
  assert.equal(broken.statusCode, 200);
  pass("Weather: timeout, HTTP 500, missing air feed and DynamoDB errors");
}

// Price feed
{
  const base = "https://api.example/";
  const reply = (data) => async () => ({ ok: true, json: async () => data });
  const good = mockPrices(now);
  const start = performance.now();
  // AbortSignal.timeout does not keep Node alive on its own.
  const alive = setInterval(() => {}, 1000);
  const slow = await getPrices("Pune", { base, now, request: hang });
  clearInterval(alive);
  results.push({
    name: "Price feed timeout",
    medianMs: Math.round(performance.now() - start),
  });
  assert.equal(slow.priceStatus, "estimate");
  const old = {
    ...good,
    prices: { Tomato: { ...good.prices.Tomato, date: "2026-12-10" } },
  };
  for (const [city, request] of [
    ["Pune", reply(old)],
    ["Pune", reply({ ...good, expiresAt: new Date(now).toISOString() })],
    ["Delhi", reply(good)],
    ["Delhi", reply(mockPrices(now, "Mumbai"))],
    ["Pune", async () => ({ ok: false, status: 500 })],
    ["Pune", reply(null)],
    ["Pune", down],
  ])
    assert.equal(
      (await getPrices(city, { base, now, request })).priceStatus,
      "estimate",
    );
  const planned = await post("/plan", request("Pune"), {
    pricesUrl: base,
    request: down,
  });
  assert.equal(planned.statusCode, 200);
  pass("Prices: timeout, expired, wrong city and errors use estimates");
}

// Model cache
{
  const options = { festival: "sankranti" };
  const shared = store();
  const bedrock = model({ inSeason, dish });
  const cache = createCache(shared);
  const plan = async (extra, deps = {}) =>
    (
      await post("/plan", request("Pune", { options, ...extra }), {
        bedrock,
        cache,
        ...deps,
      })
    ).data;
  // A re-plan asks for the current and previous week at once: still one call.
  const first = await plan({
    previous: { days: weather, festival: "sankranti" },
  });
  assert.equal(first.festival.source, "model");
  assert.equal(bedrock.calls, 1);
  await plan();
  await plan({}, { cache: createCache(shared) });
  assert.equal(bedrock.calls, 1);

  // Safety is re-checked on the cached dish, with no new call, even hours later.
  const avoid = { options: { ...options, exclude: ["Til"] } };
  for (const later of [0, 10 * minute, 23 * 60 * minute]) {
    const data = await plan(avoid, { now: now + later });
    assert.equal(data.festival.applied, false);
    assert.equal(data.seasonal.source, "fallback-rules");
    assert(
      !data.plan.some((d) => d.meals.some((m) => m.items.includes("Til"))),
    );
  }
  assert.equal(bedrock.calls, 1);
  const held = await plan({
    profile: { ...request("Pune").profile, health: { allergies: [MARK] } },
  });
  assert.equal(held.suppressed, true);
  assert.equal(bedrock.calls, 1);

  // 24 hours, judged by our own clock rather than DynamoDB TTL deletion.
  await plan({}, { now: now + 24 * 60 * minute - 1 });
  assert.equal(bedrock.calls, 1);
  await plan({}, { now: now + 24 * 60 * minute });
  assert.equal(bedrock.calls, 2);
  await plan({}, { cache: createCache(shared), now: now + 49 * 60 * minute });
  assert.equal(bedrock.calls, 3);

  // The first user has exclusions: nothing unsafe for them, and others still share it.
  const picky = model({ inSeason, dish });
  const fresh = createCache(store());
  for (let i = 0; i < 2; i++)
    await plan(avoid, {
      bedrock: picky,
      cache: fresh,
      now: now + i * 10 * minute,
    });
  await plan({}, { bedrock: picky, cache: fresh });
  assert.equal(picky.calls, 1);
  pass("/plan: one model call per key in 24 h, re-checked for every user");

  const swaps = model(swap);
  const swapCache = createCache(shared);
  const sub = async (extra, deps = {}) =>
    (
      await post("/plan/substitute", ask(extra), {
        bedrock: swaps,
        cache: swapCache,
        ...deps,
      })
    ).data;
  assert.equal((await sub()).source, "model");
  await sub();
  await sub({}, { cache: createCache(shared) });
  assert.equal(swaps.calls, 1);
  const paused = await sub({
    safety: { safetyBlocked: true, blockedFoods: [] },
  });
  assert.equal(paused.substitute, null);
  const blocked = await sub({
    safety: { safetyBlocked: false, blockedFoods: ["Carrot"] },
  });
  assert.notEqual(blocked.substitute, "Carrot");
  // Different exclusions are a different question for the model.
  const before = swaps.calls;
  const excluded = { profile: { diet: "Veg", exclude: ["Paneer"] } };
  await sub(excluded);
  await sub(excluded);
  assert.equal(swaps.calls, before + 1);
  pass("/plan/substitute: cached, keyed by exclusions, safety never cached");
}

// Model and store failures
{
  const options = { festival: "sankranti" };
  const fallback = async (deps) => {
    const planned = await post("/plan", request("Pune", { options }), deps);
    assert.equal(planned.statusCode, 200);
    assert.equal(planned.data.festival.source, "fallback-rules");
    assert.equal(planned.data.seasonal.source, "fallback-rules");
    const swapped = await post("/plan/substitute", ask(), deps);
    assert.equal(swapped.data.source, "fallback-rules");
  };
  await fallback({ bedrock: failing("ThrottlingException") });
  await fallback({ bedrock: failing("ServiceUnavailableException") });
  for (const input of [
    null,
    "not an object",
    { inSeason: "Carrot" },
    { inSeason, dish: { ...dish, steps: "Fry" }, ...swap, steps: "Fry" },
    {
      inSeason,
      dish: { ...dish, steps: ["Add cashew paste."] },
      ...swap,
      steps: ["Add cashew paste."],
    },
  ])
    await fallback({ bedrock: model(input) });
  const start = performance.now();
  const slow = await post("/plan/substitute", ask(), {
    bedrock: { send: () => new Promise(() => {}) },
  });
  const waited = performance.now() - start;
  results.push({ name: "Model timeout", medianMs: Math.round(waited) });
  assert.equal(slow.data.source, "fallback-rules");
  assert(waited > 3900 && waited < 5500, "Model timeout: " + waited);
  const noStore = await post("/plan", request("Pune", { options }), {
    bedrock: model({ inSeason, dish }),
    cache: createCache({ get: down, put: down }),
  });
  assert.equal(noStore.data.festival.source, "model");
  const noSafety = await post("/plan", request("Pune"), { evaluate: down });
  assert.equal(noSafety.data.suppressed, true);
  pass("Model, store and safety-check failures fall back or fail closed");
}

// A DynamoDB call that never answers
{
  // A stand-in SDK whose requests only end when the caller aborts them.
  class Command {}
  let sent = 0;
  const sdk = {
    DynamoDBClient: class {
      send(_, options) {
        sent++;
        return hang(_, { signal: options.abortSignal });
      }
    },
    GetItemCommand: Command,
    PutItemCommand: Command,
  };
  // AbortSignal.timeout does not keep Node alive on its own.
  const alive = setInterval(() => {}, 1000);
  const timed = async (name, run) => {
    const start = performance.now();
    const value = await run();
    const waited = performance.now() - start;
    results.push({ name, medianMs: Math.round(waited) });
    // One get and one put, two seconds each.
    assert(waited > 3900 && waited < 5000, name + ": " + waited);
    return value;
  };
  const weatherNow = await timed("Hung DynamoDB, /weather", () =>
    weatherRoute(
      { queryStringParameters: { city: "pune" } },
      { cache: dynamoCache(sdk), now, request: feeds(now).request },
    ),
  );
  assert.equal(weatherNow.statusCode, 200);
  assert.equal(JSON.parse(weatherNow.body).stale, false);
  const planned = await timed("Hung DynamoDB, /plan", () =>
    post("/plan", request("Pune"), {
      bedrock: model({ inSeason }),
      cache: createCache(dynamoStore("table", sdk)),
    }),
  );
  assert.equal(planned.data.seasonal.source, "model");
  assert.equal(sent, 4);
  clearInterval(alive);
  pass(
    "A hung DynamoDB call is aborted after 2 s and the request still answers",
  );
}

// Bad input
{
  const paths = ["/plan", "/plan/substitute"];
  for (const path of paths) {
    for (const body of [
      JSON.stringify({ note: MARK.repeat(4000) }),
      "{" + MARK,
      "",
      "null",
      "[]",
      JSON.stringify(MARK),
      "{}",
    ])
      assert.equal((await post(path, body)).statusCode, 400, body.slice(0, 20));
    const encoded = await planRoute({
      rawPath: path,
      requestContext: { http: { method: "POST" } },
      isBase64Encoded: true,
      body: Buffer.from(MARK).toString("base64"),
    });
    assert.equal(encoded.statusCode, 400);
  }
  const good = request("Pune");
  const day = weather[0];
  const week = (change) => [{ ...day, ...change }, ...weather.slice(1)];
  const odd = { toString: 1, valueOf: 1 };
  const shapes = {
    "/plan": [
      { ...good, extra: MARK },
      { ...good, values: [MARK, 1, 1, 1, 1, 1] },
      { ...good, profile: { ...good.profile, age: MARK } },
      { ...good, profile: { ...good.profile, health: { a: [null, MARK] } } },
      { ...good, days: weather.slice(1) },
      { ...good, days: week({ hours: [null] }) },
      { ...good, days: week({ hours: [{ temp: MARK }] }) },
      { ...good, days: week({ date: odd }) },
      { ...good, days: week({ code: odd }) },
      { ...good, days: week({ aqi: odd }) },
      { ...good, days: week({ sunrise: odd }) },
      { ...good, swaps: [] },
      { ...good, swaps: { "0-0": 9 } },
      { ...good, options: { ranges: Array(6).fill([null, MARK]) } },
      { ...good, options: { budget: MARK } },
      { ...good, options: { exclude: [MARK] } },
      { ...good, previous: MARK },
      { ...good, previous: { days: week({ date: odd }) } },
      { ...good, previous: { days: weather, city: odd } },
    ],
    "/plan/substitute": [
      ask({ food: odd }),
      ask({ pantry: [odd] }),
      ask({ pantry: Array(101).fill("x") }),
      ask({ city: odd }),
      ask({ safety: MARK }),
      ask({ safety: { safetyBlocked: false, blockedFoods: [odd] } }),
      ask({ profile: { diet: "Veg", health: { a: odd } } }),
      ask({ profile: { diet: "Veg", exclude: [MARK] } }),
    ],
  };
  for (const [path, bodies] of Object.entries(shapes))
    for (const body of bodies) {
      const { statusCode } = await post(path, body);
      assert(
        [200, 400].includes(statusCode),
        statusCode + " " + path + " " + JSON.stringify(body).slice(0, 300),
      );
    }
  // Then every field in turn, replaced by an object that breaks on coercion.
  function* mutations(value) {
    yield odd;
    if (value && typeof value === "object")
      for (const key of Object.keys(value)) {
        // One day and one hour stand for all of them.
        if (Array.isArray(value) && Number(key) > 0) continue;
        for (const changed of mutations(value[key])) {
          const copy = Array.isArray(value) ? [...value] : { ...value };
          copy[key] = changed;
          yield copy;
        }
      }
  }
  const full = request("Pune", {
    swaps: { "0-0": 1 },
    options: {
      festival: "sankranti",
      budget: 700,
      exclude: ["Paneer"],
      nutritionFoods: ["Til"],
      priceStatus: "estimate",
      prices: { Rice: { rate: 50 } },
      ranges: Array(6).fill([1, 1000]),
    },
    previous: {
      city: "Delhi",
      days: weather,
      festival: "",
      prices: { Rice: { rate: 40 } },
    },
  });
  const failures = new Set();
  let tried = 0;
  for (const [path, body] of [
    ["/plan", full],
    ["/plan/substitute", ask({ profile: { diet: "Veg", exclude: ["Til"] } })],
  ])
    for (const changed of mutations(body)) {
      tried++;
      const { statusCode } = await post(path, changed);
      if (![200, 400].includes(statusCode)) {
        // Name the path to the broken field, not the whole body.
        const find = (x, at) =>
          x === odd
            ? at
            : x && typeof x === "object"
              ? Object.keys(x)
                  .map((k) => find(x[k], at + "." + k))
                  .find(Boolean)
              : undefined;
        failures.add(statusCode + " " + path + find(changed, ""));
      }
    }
  assert(tried > 80, "fuzz ran " + tried);
  assert.deepEqual([...failures], []);

  assert(logs.length, "failures were logged");
  assert(
    !logs.some((line) => line.includes(MARK)),
    "a log leaked request data",
  );
  pass("Bad input gets 400, never 500, and nothing sensitive is logged");
}

// Telemetry: one structured line per request, carrying nothing from the request
{
  const lines = [];
  const log = (line) => lines.push(line);
  const http = (rawPath, body) => ({
    rawPath,
    requestContext: { requestId: "r-1", http: { method: "POST" } },
    body: JSON.stringify(body),
  });
  const deps = () => ({
    now,
    pricesUrl: "",
    cache: createCache(),
    bedrock: model({ inSeason }),
  });
  const allergy = request("Pune");
  allergy.profile.health = { allergies: [MARK] };
  await observe(http("/plan", request("Pune")), {}, deps(), log);
  await observe(http("/plan", allergy), {}, deps(), log);
  await observe(http("/plan", { note: MARK }), {}, deps(), log);
  await observe(http("/" + MARK, {}), {}, deps(), log);
  const weatherDeps = { cache: store(), now, request: feeds(now).request };
  const get = (city) => ({ queryStringParameters: { city } });
  await weatherLambda.observe(get("pune"), {}, weatherDeps, log);
  await weatherLambda.observe(get(MARK), {}, weatherDeps, log);
  await assert.rejects(
    weatherLambda.observe(
      { source: "aws.events" },
      { awsRequestId: "r-2" },
      { cache: store(), now, request: down },
      log,
    ),
  );
  const seen = lines.map((line) => JSON.parse(line));
  assert(!lines.join().includes(MARK), "telemetry leaked request data");
  for (const entry of seen)
    assert.deepEqual(Object.keys(entry), [
      "requestId",
      "route",
      "statusCode",
      "durationMs",
      "source",
      "errorCode",
    ]);
  assert.deepEqual(
    seen.map((e) => [e.route, e.statusCode, e.source, e.errorCode]),
    [
      ["/plan", 200, "model", null],
      ["/plan", 200, "fallback-rules", null],
      ["/plan", 400, null, "INVALID_INPUT"],
      ["unknown", 404, null, "NOT_FOUND"],
      ["/weather", 200, "open-meteo", null],
      ["/weather", 400, null, "UNKNOWN_CITY"],
      ["refresh", 500, null, "REFRESH_FAILED"],
    ],
  );
  pass("Telemetry has the six fields and no request data");
}

console.error = realError;
console.log = realLog;
console.table(results);

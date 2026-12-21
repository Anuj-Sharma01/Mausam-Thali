import { validHealth, evaluateHealth } from "./core/healthSafety.js";
import { recipes } from "./recipes.js";
import { nutrition, cachedNutrition } from "./nutrition.js";
import { FoodError } from "./foodProvider.js";
import { agentRoute, converse } from "./agent.js";
import { buildPlan, assess } from "./core/planner.js";
import { foods } from "./core/data.js";
import { getPrices } from "./prices.js";

// Lambda provides AWS SDK v3. Lazy imports keep local and offline tests independent.
async function storage() {
  const {
    DynamoDBClient,
    GetItemCommand,
    PutItemCommand,
    UpdateItemCommand,
    BatchWriteItemCommand,
    QueryCommand,
  } = await import("@aws-sdk/client-dynamodb");
  const db = new DynamoDBClient({ maxAttempts: 2 });
  const TableName = process.env.APP_TABLE;
  const now = () => Math.floor(Date.now() / 1000);
  const decode = (item) =>
    item?.payload && Number(item.expiresAt.N) > now()
      ? JSON.parse(item.payload.S)
      : null;
  return {
    // Fixed windows are shared across Lambda instances. Counters contain no prompts.
    async admit(id) {
      const window = Math.floor(now() / 60);
      try {
        await db.send(
          new UpdateItemCommand({
            TableName,
            Key: { id: { S: id }, sort: { S: "!rate-" + window } },
            ExpressionAttributeNames: { "#hits": "hits" },
            ConditionExpression:
              "attribute_not_exists(#hits) OR #hits < :limit",
            UpdateExpression: "SET expiresAt = :ttl ADD #hits :one",
            ExpressionAttributeValues: {
              ":ttl": { N: String((window + 2) * 60) },
              ":limit": { N: "8" },
              ":one": { N: "1" },
            },
          }),
          { abortSignal: AbortSignal.timeout(1200) },
        );
        return true;
      } catch (error) {
        if (error.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },
    async read(id) {
      return decode(
        (
          await db.send(
            new GetItemCommand({
              TableName,
              Key: { id: { S: id }, sort: { S: "latest" } },
            }),
          )
        ).Item,
      );
    },
    async write(id, payload, ttl, sort = "latest") {
      await db.send(
        new PutItemCommand({
          TableName,
          Item: {
            id: { S: id },
            sort: { S: sort },
            expiresAt: { N: String(now() + ttl) },
            payload: { S: JSON.stringify(payload) },
          },
        }),
      );
    },
    async purge(id) {
      for (let batch = 0; batch < 40; batch++) {
        const page = await db.send(
          new QueryCommand({
            TableName,
            ConsistentRead: true,
            KeyConditionExpression: "id = :id",
            ExpressionAttributeValues: { ":id": { S: id } },
            ProjectionExpression: "id,#s",
            ExpressionAttributeNames: { "#s": "sort" },
            Limit: 25,
          }),
        );
        if (!page.Items?.length) return;
        const result = await db.send(
          new BatchWriteItemCommand({
            RequestItems: {
              [TableName]: page.Items.map((Key) => ({
                DeleteRequest: { Key },
              })),
            },
          }),
        );
        if (result.UnprocessedItems?.[TableName]?.length)
          throw Error("Incomplete deletion");
      }
      throw Error("Retry deletion");
    },
    async list(id) {
      const res = await db.send(
        new QueryCommand({
          TableName,
          KeyConditionExpression: "id = :id",
          ExpressionAttributeValues: { ":id": { S: id } },
          Limit: 30,
          ScanIndexForward: false,
          ConsistentRead: true,
        }),
      );
      return res.Items.map(decode).filter(Boolean);
    },
  };
}
function valid({ confirmed, values, profile, days, swaps = {}, options = {} }) {
  return (
    confirmed === true &&
    validHealth(profile?.health) &&
    Object.keys(profile ?? {}).every((k) =>
      ["diet", "goal", "age", "weight", "height", "city", "health"].includes(k),
    ) &&
    options &&
    typeof options === "object" &&
    !Array.isArray(options) &&
    Object.keys(options).every((k) =>
      [
        "prices",
        "priceStatus",
        "nutritionFoods",
        "budget",
        "festival",
        "exclude",
        "ranges",
      ].includes(k),
    ) &&
    (options.nutritionFoods === undefined ||
      (Array.isArray(options.nutritionFoods) &&
        options.nutritionFoods.length <= 6 &&
        options.nutritionFoods.every(
          (n) => typeof n === "string" && Object.hasOwn(foods, n),
        ))) &&
    (options.exclude === undefined || Array.isArray(options.exclude)) &&
    Array.isArray(values) &&
    values.length === 6 &&
    Array.isArray(days) &&
    days.length === 7 &&
    days.every((d) => d && Number.isFinite(d.temp)) &&
    ["Veg", "Eggs", "Non-veg"].includes(profile?.diet) &&
    [
      "Build muscle",
      "Manage cholesterol",
      "General health",
      "Lose weight",
    ].includes(profile?.goal) &&
    swaps &&
    typeof swaps === "object" &&
    !Array.isArray(swaps) &&
    Object.entries(swaps).every(
      ([k, v]) => /^[0-6]-[0-3]$/.test(k) && [0, 1, 2].includes(v),
    ) &&
    (!options.ranges ||
      (Array.isArray(options.ranges) &&
        [0, 6].includes(options.ranges.length) &&
        options.ranges.every((r) => Array.isArray(r) && r.length === 2))) &&
    (!options.exclude ||
      (Array.isArray(options.exclude) &&
        options.exclude.length <= 10 &&
        options.exclude.every(
          (x) => typeof x === "string" && Object.hasOwn(foods, x),
        ))) &&
    ["", "sankranti", "lohri"].includes(options.festival ?? "") &&
    Number.isFinite(options.budget ?? 0) &&
    Object.entries(options.prices ?? {}).every(
      ([name, p]) =>
        Object.hasOwn(foods, name) &&
        Number.isFinite(p.rate) &&
        p.rate > 0 &&
        p.rate < 10000,
    ) &&
    assess(values, options.ranges).ready
  );
}
export async function route(event, store, model = converse, io = {}) {
  const send = (statusCode, data) => ({
    statusCode,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
    body: JSON.stringify(data),
  });
  const bad = () => send(400, { error: "Invalid demo input" });
  const path = event.rawPath,
    method = event.requestContext?.http?.method;
  if (
    method === "GET" &&
    (path === "/recipes" ||
      path?.startsWith("/recipes/") ||
      path === "/nutrition")
  ) {
    const q = event.queryStringParameters ?? {};
    const id = /^\/recipes\/([1-9]\d{0,9})$/.exec(path)?.[1];
    try {
      if (path === "/nutrition") {
        if (
          Object.keys(q).length !== 1 ||
          typeof q.food !== "string" ||
          !Object.hasOwn(foods, q.food)
        )
          return bad();
        return send(200, await nutrition(q.food, store, io));
      }
      if (
        id
          ? Object.keys(q).length
          : path !== "/recipes" ||
            Object.keys(q).some((k) => k !== "page") ||
            !/^[1-5]$/.test(q.page ?? "1")
      )
        return bad();
      return send(200, await recipes(id, Number(q.page ?? 1), io));
    } catch (e) {
      const status = e instanceof FoodError ? e.status : 502;
      const reason = e instanceof FoodError ? e.reason : undefined;
      console.warn(
        JSON.stringify({
          event: path === "/nutrition" ? "nutrition" : "recipe",
          status,
          reason,
        }),
      );
      // Nutrition is supporting evidence: when the provider fails, say so with a 200 and no values.
      if (path === "/nutrition" && status !== 404)
        return send(200, {
          status: "unavailable",
          reason:
            reason ?? (status === 429 ? "rate_limited" : "provider_error"),
          nutrients: null,
        });
      return send(status, {
        error:
          status === 404 ? "No verified match" : "Food service unavailable",
        ...(reason && { reason }),
      });
    }
  }
  if (event.source === "aws.events" || (path === "/prices" && method === "GET"))
    return send(200, await getPrices(store, !!event.source));
  if (event.body?.length > 64000 || event.isBase64Encoded) return bad();
  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return bad();
  }
  if (!body || typeof body !== "object") return bad();
  if (path === "/plan" && method === "POST") {
    try {
      if (
        Object.keys(body).some(
          (k) =>
            ![
              "confirmed",
              "profile",
              "values",
              "days",
              "swaps",
              "options",
            ].includes(k),
        ) ||
        !valid(body)
      )
        return bad();
      // Rehydrate public nutrient data from the cache only. Never fetch on behalf of a profile.
      const nutrition = {};
      await Promise.all(
        [...new Set(body.options?.nutritionFoods ?? [])].map(async (food) => {
          try {
            nutrition[food] = await cachedNutrition(food, store);
          } catch {
            nutrition[food] = null;
          }
        }),
      );
      const plan = buildPlan(body.profile, body.values, body.days, body.swaps, {
        ...body.options,
        nutrition,
      });
      const safety = evaluateHealth(
        body.profile.health,
        body.profile.diet,
        body.options?.exclude,
      );
      return send(200, {
        plan,
        suppressed: !plan.length,
        ...(!plan.length
          ? {
              review: safety.reasons.length
                ? safety.reasons
                : ["No eligible plan. Review report values and restrictions."],
            }
          : {}),
      });
    } catch {
      return bad();
    }
  }
  return agentRoute(event, store, model, body, send);
}
export async function handler(event) {
  try {
    return await route(event, await storage());
  } catch {
    return { statusCode: 503, body: "{}" };
  }
}

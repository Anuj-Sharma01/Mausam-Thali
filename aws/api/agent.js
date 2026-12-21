import { accountOwner } from "./account.js";
import { accountStore } from "./accountStore.js";
import { createHash, randomUUID } from "node:crypto";
import {
  definitions,
  decision,
  validRow,
  validInput,
  validCall,
  permitted,
  exact,
  toolSpecs,
} from "./core/assistantPolicy.js";
import { refusals } from "./core/guard.js";
import { createBedrockClient } from "./core/bedrockClient.js";

const connect = createBedrockClient();

export async function converse({ category, input }, send) {
  if (!validInput(category, input)) throw Error("Invalid tool input");
  const modelId = process.env.INFERENCE_PROFILE_ID || process.env.MODEL_ID;
  if (!send) {
    if (!modelId) throw Error("Unconfigured");
    const { client, ConverseCommand } = await connect();
    send = (payload) =>
      client.send(new ConverseCommand(payload), {
        abortSignal: AbortSignal.timeout(4500),
      });
  }
  const result = await send({
    modelId,
    messages: [
      {
        role: "user",
        content: [
          {
            text:
              "Call exactly one planner tool. Use these arguments unchanged. " +
              definitions[category][1] +
              " " +
              JSON.stringify(input),
          },
        ],
      },
    ],
    toolConfig: { tools: toolSpecs, toolChoice: { any: {} } },
    inferenceConfig: { maxTokens: 160, temperature: 0 },
  });
  const blocks = result?.output?.message?.content;
  return result?.stopReason === "tool_use" &&
    Array.isArray(blocks) &&
    blocks.length === 1 &&
    exact(blocks[0], ["toolUse"])
    ? blocks[0].toolUse
    : null;
}

const sessions = new Map();
function admit(id) {
  const now = Date.now();
  for (const [key, v] of sessions) if (v.until <= now) sessions.delete(key);
  if (!sessions.has(id)) {
    if (sessions.size >= 2048) return false;
    sessions.set(id, { until: now + 60000, count: 0 });
  }
  return ++sessions.get(id).count <= 8;
}
function owner(event, account) {
  const headers = event.headers ?? {};
  let identity = ["anonymous"],
    session = headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (account) {
    if (process.env.ACCOUNT_TABLE) {
      const key = accountOwner(event);
      if (!key) return;
      identity = ["account", key];
    } else {
      const jwt = event.requestContext?.authorizer?.jwt;
      const { iss, sub } = jwt?.claims ?? {};
      if (
        !process.env.ASSISTANT_ISSUER ||
        iss !== process.env.ASSISTANT_ISSUER ||
        typeof sub !== "string" ||
        !sub.trim() ||
        !Array.isArray(jwt.scopes) ||
        !jwt.scopes.includes("assistant:use")
      )
        return;
      identity = ["account", iss, sub];
    }
    session = headers["x-session-id"];
  }
  if (
    typeof session !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      session,
    )
  )
    return;
  return (
    "audit#" +
    createHash("sha256")
      .update(JSON.stringify([...identity, session]))
      .digest("hex")
  );
}
export async function agentRoute(
  event,
  store,
  model,
  body,
  send,
  open = accountStore,
) {
  const account = event.rawPath?.startsWith("/account/");
  const path = account ? event.rawPath.slice(8) : event.rawPath;
  const method = event.requestContext?.http?.method;
  const id = owner(event, account);
  if (!id) return send(401, {});
  if (account && process.env.ACCOUNT_TABLE) {
    const records = await open(accountOwner(event));
    if (method === "POST" && (await records.read("consent"))?.ai !== true)
      return send(403, {});
    const prefix = id + "#";
    store = {
      admit: store.admit?.bind(store),
      list: async () => (await records.page(prefix, 30)).items,
      purge: () => records.purge(prefix),
      write: (_, row, ttl, sort) =>
        records.write(prefix + sort, row, "ai", ttl),
    };
  }
  if (path === "/safety-log") {
    if (method === "GET")
      return send(200, {
        log: (await store.list(id)).filter((row) => validRow(row)).slice(0, 30),
      });
    if (method === "DELETE") {
      await store.purge(id);
      return send(200, { deleted: true });
    }
  }
  if (path !== "/agent" || method !== "POST") return send(404, {});
  const { category, input, state, consent } = body;
  const blocked =
    typeof category === "string" && Object.hasOwn(refusals, category);
  if (
    event.body.length > 1024 ||
    !exact(body, ["category", "input", "state", "consent"]) ||
    consent !== true ||
    !["active", "limited", "paused"].includes(state) ||
    (blocked ? !exact(input, []) : !validInput(category, input))
  )
    return send(400, {});
  // The state can only narrow routing. This endpoint has no power to grant
  // eligibility, change a plan, or supply recommendation text.
  let row, call;
  const request = { category, input };
  if (blocked) row = decision(category);
  else if (!permitted(category, state)) row = decision("paused");
  else
    try {
      if (!(store.admit ? await store.admit(id) : admit(id)))
        row = decision(category, "unavailable", "limited");
      else {
        const result = await model(structuredClone(request));
        if (validCall(request, result) && permitted(category, state)) {
          call = result;
          row = decision(category, "bedrock");
        } else {
          console.warn("Bedrock answer rejected");
          row = decision(category, "unavailable", "invalid");
        }
      }
    } catch (error) {
      console.error("Bedrock call failed", error.name);
      row = decision(category, "unavailable", "unavailable");
    }
  let saved = false;
  try {
    await store.write(id, row, 86400, row.time + "-" + randomUUID());
    saved = true;
  } catch {
    /* Explicit local-only status */
  }
  return send(200, { ...row, saved, call });
}

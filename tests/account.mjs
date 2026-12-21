import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { accountRoute } from "../aws/api/account.js";
import { agentRoute } from "../aws/api/agent.js";
import { handle } from "../aws/reports/route.js";
import {
  configuration,
  authenticate,
  defaults,
  accessFor,
  accountAction,
} from "../src/accountAuth.js";
import { snapshot, series, selectedProfile } from "../src/history.js";
import { labs } from "../src/data.js";

const env = {
  ACCOUNT_ISSUER: "https://pool.invalid",
  ACCOUNT_CLIENT: "fictional",
  ACCOUNT_TABLE: "mock",
};
const claims = {
  iss: env.ACCOUNT_ISSUER,
  client_id: env.ACCOUNT_CLIENT,
  token_use: "access",
  sub: "fictionalA",
  exp: Math.floor(Date.now() / 1000) + 600,
};
const event = (rawPath, method = "GET", data, c = claims, q = {}) => ({
  rawPath,
  body: JSON.stringify(data),
  queryStringParameters: q,
  requestContext: {
    http: { method },
    authorizer: { jwt: { claims: c, scopes: ["openid"] } },
  },
});
const records = new Map();
let interrupted = false;
async function open(owner) {
  assert.match(owner, /^[a-f0-9]{64}$/);
  if (!records.has(owner)) records.set(owner, new Map());
  const map = records.get(owner);
  return {
    read: (key) => map.get(key),
    remove: (key) => map.delete(key),
    consent: (data) => map.set("consent", data),
    write(key, value, permission) {
      assert.equal(map.get("consent")[permission], true);
      map.set(key, value);
    },
    page(prefix, limit, cursor) {
      const keys = [...map.keys()]
        .filter((k) => k.startsWith(prefix) && (!cursor || k < prefix + cursor))
        .sort()
        .reverse();
      const items = keys.slice(0, limit).map((k) => map.get(k));
      return { items, cursor: keys.length > limit ? items.at(-1).id : null };
    },
    purge(prefix) {
      for (const k of map.keys()) if (k.startsWith(prefix)) map.delete(k);
    },
    erase() {
      if (interrupted) {
        map.set("consent", { deleting: true });
        throw Error();
      }
      map.clear();
    },
  };
}
async function api(...args) {
  const result = await accountRoute(event(...args), open, env);
  return { code: result.statusCode, data: JSON.parse(result.body) };
}
assert.equal(configuration({}, { protocol: "file:" }, ""), null);
assert.equal(accessFor(null), null);
assert.equal(
  (await accountRoute({ rawPath: "/profile" }, open, env)).statusCode,
  401,
);
for (const bad of [
  { sub: "" },
  { iss: "other" },
  { exp: 1 },
  { exp: "bad" },
  { client_id: "wrong" },
  { token_use: "id" },
]) {
  assert.equal(
    (await api("/profile", "GET", undefined, { ...claims, ...bad })).code,
    401,
  );
}
assert.deepEqual((await api("/consent")).data, defaults);
const consent = { ...defaults, history: true };
assert.equal((await api("/profile", "PUT", { budget: 700 })).code, 403);
assert.equal(
  (await api("/consent", "PUT", { ...consent, userId: "B" })).code,
  400,
);
assert.equal((await api("/consent", "PUT", consent)).code, 200);
assert.deepEqual((await api("/consent", "PUT", { ai: true })).data, {
  ...consent,
  ai: true,
});
await api("/consent", "PUT", { ai: false });
const profile = selectedProfile(
  {
    profile: {
      health: { allergies: ["Milk"], medications: [{ name: "fictional" }] },
    },
    options: { budget: 800 },
  },
  { budget: true, health: true },
);
assert.deepEqual(profile, { budget: 800, health: { allergies: ["Milk"] } });
assert.equal((await api("/profile", "PUT", profile)).code, 200);
assert.deepEqual((await api("/profile")).data.profile, profile);
for (const p of [
  { ...profile, userId: "x" },
  { budget: -1 },
  { health: { medications: [] } },
  { meals: { exclude: ["unknown"], festival: "" } },
]) {
  assert.equal((await api("/profile", "PUT", p)).code, 400);
}
const b = { ...claims, sub: "fictionalB" };
assert.equal((await api("/consent", "PUT", consent, b)).code, 200);
assert.equal((await api("/profile", "GET", undefined, b)).data.profile, null);
assert.equal(
  (await api("/profile", "GET", undefined, b, { sub: "fictionalA" })).code,
  400,
);
const fixture = {
  numbers: [12, 30, 400, 90, 85, 2],
  confirmed: true,
  importer: { review: { source: "CSV", text: "excluded" } },
};
const row = snapshot(fixture, "2025-01-01");
assert(!JSON.stringify(row).includes("excluded"));
assert.equal(snapshot({ ...fixture, demo: true }, row.date), null);
assert.equal(snapshot({ ...fixture, confirmed: false }, row.date), null);
assert.equal(
  (await api("/history", "POST", { ...row, confirmed: false })).code,
  400,
);
assert.equal(
  (await api("/history", "POST", { ...row, date: "2025-02-31" })).code,
  400,
);
assert.equal(
  (await api("/history", "POST", { ...row, raw: "private" })).code,
  400,
);
const wrong = {
  ...row,
  measurements: { Hemoglobin: { value: 5, unit: "g/L" } },
};
assert.equal((await api("/history", "POST", wrong)).code, 400);
const first = (await api("/history", "POST", row)).data;
const next = {
  ...row,
  date: "2025-02-01",
  measurements: { Hemoglobin: { value: 11, unit: "g/dL" } },
};
assert.equal((await api("/history", "POST", next)).code, 201);
assert.equal(series([next, row], labs[0])[1].difference, 1);
assert.equal(series([wrong, next], labs[0])[1].difference, null);
assert.equal(series([row, next], labs[1])[1].value, null);
assert.equal((await api("/history", "GET", undefined, b)).data.items.length, 0);
const page = (await api("/history", "GET", undefined, claims, { limit: "1" }))
  .data;
assert.equal(page.items.length, 1);
assert.equal(
  (await api("/history", "GET", undefined, claims, { cursor: page.cursor }))
    .data.items[0].id,
  first.id,
);
assert.equal(
  (await api("/history", "GET", undefined, claims, { limit: "99" })).code,
  400,
);
assert.equal(
  (await api("/history/" + first.id, "DELETE", undefined, b)).code,
  404,
);
assert.equal((await api("/history/" + first.id, "DELETE")).code, 200);
assert.equal((await api("/profile", "DELETE")).code, 200);
await api("/consent", "PUT", defaults);
assert.equal((await api("/history", "POST", row)).code, 403);
assert.equal((await api("/history")).code, 403);

// Cognito gates are additional to per-request confirmation.
Object.assign(process.env, env);
const agent = {
  category: "meal",
  state: "active",
  input: { day: 0, slot: "Day" },
  consent: true,
};
const req = {
  ...event("/account/agent", "POST", agent),
  headers: { "x-session-id": randomUUID() },
};
const invoke = () =>
  agentRoute(
    req,
    {},
    async () => ({
      name: "explainMeal",
      input: agent.input,
      toolUseId: "fixture",
    }),
    agent,
    (code, result) => ({ code, result }),
    open,
  );
assert.equal((await invoke()).code, 403);
const report = event("/reports", "POST", { consent: true });
assert.equal(
  (await handle(report, { allowed: () => false }, true)).statusCode,
  403,
);
assert.equal(
  (await handle(report, { allowed: () => true }, true)).statusCode,
  400,
);
assert.equal(
  (await handle(event("/reports", "POST", {}, { ...claims, exp: 1 }), {}, true))
    .statusCode,
  401,
);
await api("/consent", "PUT", { ...defaults, ai: true });
assert.equal((await invoke()).result.saved, true);
interrupted = true;
assert.equal((await api("/account/data", "DELETE")).code, 503);
assert.deepEqual((await api("/consent")).data, defaults);
assert.equal((await api("/history", "POST", row)).code, 409);
interrupted = false;
assert.equal((await api("/account/data", "DELETE")).data.deleted, true);
assert.equal([...records.values()][0].size, 0);
assert.deepEqual((await api("/consent", "GET", undefined, b)).data, consent);

// OIDC manager and gateway are fakes. No network or credentials.
let cleared = 0;
const manager = {
  signinRedirectCallback: async () => ({
    access_token: "fixture",
    expires_at: claims.exp,
  }),
  removeUser: async () => {
    cleared++;
  },
};
const config = { api: "https://fictional.invalid" };
const response = async () => ({ ok: true, json: async () => defaults });
const session = await authenticate(manager, config, "callback", response);
assert.equal(accessFor(session).canAssist, false);
assert.equal(accessFor(session).canReport, false);
session.close();
assert.throws(() => session.token());
await assert.rejects(session.api("/profile"));
await assert.rejects(
  authenticate(manager, config, "callback", async () => ({
    status: 401,
    ok: false,
  })),
);
await assert.rejects(
  authenticate(
    {
      ...manager,
      signinRedirectCallback: async () => {
        throw Error();
      },
    },
    config,
    "bad",
    response,
  ),
);
await assert.rejects(
  authenticate(manager, config, "callback", async () => {
    throw Error("Offline");
  }),
);
assert(cleared >= 4);

// A reload restores the stored session, renews an expired one and clears a dead one.
const stored = { access_token: "old", expires_at: 1 };
let renewals = 0;
const restoring = {
  getUser: async () => stored,
  signinSilent: async () => {
    renewals++;
    return { access_token: "new", expires_at: claims.exp };
  },
  removeUser: async () => {
    cleared++;
  },
};
const restored = await authenticate(restoring, config, null, response);
assert.equal(restored.token(), "new");
assert.equal(renewals, 1);
assert.equal(
  await authenticate(
    { ...restoring, getUser: async () => null },
    config,
    null,
    response,
  ),
  null,
);
const before = cleared;
await assert.rejects(
  authenticate(
    {
      ...restoring,
      signinSilent: async () => {
        throw Error();
      },
    },
    config,
    null,
    response,
  ),
);
assert(cleared > before);

// Header action: Log out when signed in, Sign in for a guest, nothing without accounts.
assert.equal(accountAction({}, true), "Log out");
assert.equal(accountAction({}, false), "Log out");
assert.equal(accountAction(null, true), "Sign in");
assert.equal(accountAction(null, false), null);

// Log out revokes the refresh token, clears the stored user, blocks further calls and
// ends the Cognito session through the hosted /logout endpoint.
{
  const calls = [];
  const manager = {
    async getUser() {
      return {
        access_token: "fictional-access",
        expires_at: Math.floor(Date.now() / 1000) + 600,
      };
    },
    async revokeTokens(types) {
      calls.push(["revoke", types]);
    },
    async removeUser() {
      calls.push(["removeUser"]);
    },
  };
  const config = {
    api: "https://api.invalid",
    domain: "https://login.invalid",
    client: "fictionalclient",
    logout: "https://app.invalid/",
  };
  const request = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ...defaults }),
  });
  const active = await authenticate(manager, config, null, request);
  const before = globalThis.location;
  let redirect;
  globalThis.location = { replace: (url) => (redirect = url) };
  try {
    await active.logout();
  } finally {
    globalThis.location = before;
  }
  assert.deepEqual(calls, [["revoke", ["refresh_token"]], ["removeUser"]]);
  const target = new URL(redirect);
  assert.equal(target.origin + target.pathname, "https://login.invalid/logout");
  assert.equal(target.searchParams.get("client_id"), "fictionalclient");
  assert.equal(target.searchParams.get("logout_uri"), "https://app.invalid/");
  await assert.rejects(active.api("/consent"));
  assert.throws(() => active.token());
}
console.log(
  "PASS · Log out: header action, token revocation, session cleared, hosted logout",
);

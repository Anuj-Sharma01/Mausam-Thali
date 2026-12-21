import { getSecrets } from "./secrets.js";

export class FoodError extends Error {
  constructor(status, reason) {
    super("Food service unavailable");
    this.status = status;
    this.reason = reason;
  }
}
export function requireData(ok) {
  if (!ok) throw new FoodError(502);
}
const pending = new Map();
export function once(id, work) {
  if (!pending.has(id))
    pending.set(
      id,
      Promise.resolve()
        .then(work)
        .finally(() => pending.delete(id)),
    );
  return pending.get(id);
}
export async function providerJson(
  url,
  { request = fetch, secrets = getSecrets },
  signal,
) {
  const usda = url.hostname === "api.nal.usda.gov";
  const field = usda ? "USDA_API_KEY" : "FOODOSCOPE_API_KEY";
  let key;
  try {
    key = (await secrets(field))[field];
  } catch (e) {
    // Say why: an unreadable or malformed secret looks the same as a missing key to callers.
    console.warn(
      JSON.stringify({ event: "food", stage: "credentials", error: e.message }),
    );
    throw new FoodError(503, "no_key");
  }
  if (typeof key !== "string" || !key.trim())
    throw new FoodError(503, "no_key");
  try {
    const headers = usda
      ? { "X-Api-Key": key }
      : { Authorization: "Bearer " + key };
    const res = await request(url, { headers, redirect: "error", signal });
    if (!res.ok)
      console.warn(
        JSON.stringify({
          event: "food",
          stage: "provider",
          status: res.status,
        }),
      );
    if (!res.ok)
      throw new FoodError(
        res.status === 429 ? 429 : res.status === 404 ? 404 : 502,
        [401, 403].includes(res.status) ? "bad_key" : undefined,
      );
    const data = await res.json();
    requireData(
      data && typeof data === "object" && !JSON.stringify(data).includes(key),
    );
    return data;
  } catch (e) {
    if (e instanceof FoodError) throw e;
    throw new FoodError(
      signal.aborted || ["AbortError", "TimeoutError"].includes(e?.name)
        ? 504
        : 502,
    );
  }
}

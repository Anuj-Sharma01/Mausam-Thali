// What a guest typed, carried across the sign-in redirect. Tab-scoped and read once.
const KEY = "mausam.guest";
export function stash(data, storage) {
  try {
    storage ??= globalThis.sessionStorage;
    storage.setItem(KEY, JSON.stringify(data));
  } catch {
    console.warn(JSON.stringify({ event: "stash", stage: "write" }));
  }
}
export function takeStash(storage) {
  try {
    storage ??= globalThis.sessionStorage;
    const raw = storage.getItem(KEY);
    storage.removeItem(KEY);
    const data = JSON.parse(raw);
    return data?.profile && Array.isArray(data.report?.numbers) && data.options
      ? data
      : null;
  } catch {
    return null;
  }
}

import { UserManager, WebStorageStateStore, Log } from "oidc-client-ts";
import { API_BASE } from "./services.js";

const USER_PREFIX = "mausam.oidc.";
export function hasSession(storage) {
  try {
    return Object.keys(storage ?? globalThis.sessionStorage ?? {}).some((k) =>
      k.startsWith(USER_PREFIX),
    );
  } catch {
    return false;
  }
}
export const defaults = { history: false, reports: false, ai: false };
export function configuration(
  env = {
    VITE_ACCOUNT_ISSUER: import.meta.env?.VITE_ACCOUNT_ISSUER,
    VITE_ACCOUNT_CLIENT: import.meta.env?.VITE_ACCOUNT_CLIENT,
    VITE_ACCOUNT_DOMAIN: import.meta.env?.VITE_ACCOUNT_DOMAIN,
    VITE_ACCOUNT_CALLBACK: import.meta.env?.VITE_ACCOUNT_CALLBACK,
    VITE_ACCOUNT_LOGOUT: import.meta.env?.VITE_ACCOUNT_LOGOUT,
  },
  location = globalThis.location,
  api = API_BASE,
) {
  if (!location || !/^https?:$/.test(location.protocol) || !api) return null;
  const authority = env.VITE_ACCOUNT_ISSUER,
    domain = env.VITE_ACCOUNT_DOMAIN,
    client = env.VITE_ACCOUNT_CLIENT;
  const safe = (url) => /^https:\/\/|^http:\/\/localhost(:\d+)?\//.test(url);
  if (
    !safe(location.href) ||
    !safe(api + "/") ||
    !/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9-]+_[A-Za-z0-9]+$/.test(
      authority,
    ) ||
    !/^https:\/\/[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$/.test(
      domain,
    ) ||
    !client ||
    !/^[a-z0-9]{1,128}$/i.test(client)
  )
    return null;
  const callback = env.VITE_ACCOUNT_CALLBACK || location.origin + "/",
    logout = env.VITE_ACCOUNT_LOGOUT || location.origin + "/";
  if (
    ![callback, logout].every(
      (url) => url.startsWith(location.origin + "/") && !/[?#]/.test(url),
    )
  )
    return null;
  return {
    authority,
    client,
    domain,
    callback,
    logout,
    api: api.replace(/\/$/, ""),
  };
}
export async function createLogin(config) {
  Log.setLevel(Log.NONE);
  const manager = new UserManager({
    authority: config.authority,
    client_id: config.client,
    redirect_uri: config.callback,
    response_type: "code",
    scope: "openid email",
    disablePKCE: false,
    // Tab-scoped: survives a reload, gone when the tab closes.
    userStore: new WebStorageStateStore({
      store: window.sessionStorage,
      prefix: USER_PREFIX,
    }),
    stateStore: new WebStorageStateStore({
      store: window.sessionStorage,
      prefix: "mausam.pkce.",
    }),
    staleStateAgeInSeconds: 600,
    redirectMethod: "replace",
    automaticSilentRenew: false,
    monitorSession: false,
    loadUserInfo: false,
    requestTimeoutInSeconds: 12,
    metadata: {
      issuer: config.authority,
      authorization_endpoint: config.domain + "/oauth2/authorize",
      token_endpoint: config.domain + "/oauth2/token",
      revocation_endpoint: config.domain + "/oauth2/revoke",
      jwks_uri: config.authority + "/.well-known/jwks.json",
    },
  });
  await manager.clearStaleState();
  return manager;
}
// A url completes a sign-in. Without one the stored session is restored.
export async function authenticate(
  manager,
  config,
  url,
  request = globalThis.fetch,
  onExpired = () => {},
) {
  let user;
  const abort = new AbortController();
  function close() {
    user = null;
    abort.abort();
    void manager.removeUser().catch(() => {});
  }
  const usable = (u) =>
    u?.access_token &&
    Number.isFinite(u.expires_at) &&
    u.expires_at * 1000 > Date.now();
  let renewing;
  // Uses the refresh token. A failure ends the session.
  function refresh() {
    renewing ??= Promise.resolve()
      .then(() => manager.signinSilent())
      .then((next) => {
        if (abort.signal.aborted || !usable(next)) throw Error();
        user = next;
      })
      .catch((error) => {
        close();
        throw error;
      })
      .finally(() => {
        renewing = null;
      });
    return renewing;
  }
  try {
    if (url) user = await manager.signinRedirectCallback(url);
    else {
      user = await manager.getUser();
      if (!user) return null;
      if (!usable(user)) await refresh();
    }
    if (!usable(user)) throw Error();
    const token = () => {
      if (!user || user.expires_at * 1000 <= Date.now()) throw Error();
      return user.access_token;
    };
    async function api(path, method = "GET", data, session) {
      if (!path.startsWith("/") || path.startsWith("//")) throw Error();
      if (user && !usable(user)) await refresh();
      const res = await request(config.api + path, {
        method,
        headers: {
          Authorization: "Bearer " + token(),
          ...(session ? { "x-session-id": session } : {}),
          ...(data ? { "Content-Type": "application/json" } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
        cache: "no-store",
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([
          abort.signal,
          AbortSignal.timeout(path === "/account/data" ? 28000 : 10000),
        ]),
      });
      if (res.status === 401) {
        close();
        onExpired();
      }
      if (!res.ok) throw Error();
      const result = await res.json();
      if (!user || (method === "DELETE" && result.deleted !== true))
        throw Error();
      return result;
    }
    const consent = await api("/consent");
    if (!isConsent(consent)) throw Error();
    return {
      api,
      token,
      refresh,
      get expires() {
        return user ? user.expires_at * 1000 : 0;
      },
      consent,
      close,
      async logout() {
        user = null;
        abort.abort();
        const revoke = manager
          .revokeTokens(["refresh_token"])
          .catch(() => {})
          .finally(() => manager.removeUser().catch(() => {}));
        await Promise.race([revoke, new Promise((r) => setTimeout(r, 2000))]);
        location.replace(
          config.domain +
            "/logout?" +
            new URLSearchParams({
              client_id: config.client,
              logout_uri: config.logout,
            }),
        );
      },
    };
  } catch {
    // A restore that failed only for lack of network keeps the stored session.
    if (url) close();
    throw Error("Sign-in could not be verified.");
  }
}
// What the header offers: Log out when signed in, Sign in for a guest, nothing without accounts.
export function accountAction(user, configured) {
  return user ? "Log out" : configured ? "Sign in" : null;
}
export function isConsent(data) {
  return (
    data &&
    Object.keys(data).length === 3 &&
    Object.keys(defaults).every((k) => typeof data[k] === "boolean")
  );
}
export function accessFor(account) {
  if (!account) return null;
  return {
    request: account.api,
    reportToken: account.token,
    canReport: account.consent.reports === true,
    canAssist: account.consent.ai === true,
  };
}

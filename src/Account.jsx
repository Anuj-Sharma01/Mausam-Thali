import { useEffect, useState } from "react";
import { useApp } from "./ui";
import { labs } from "./data.js";
import { selectedProfile, series, snapshot } from "./history.js";
import { isConsent } from "./accountAuth.js";
import "./account.css";

const optIns = {
  history: "Store my selected profile fields and confirmed health history",
  reports: "Allow cloud report processing with separate confirmation per file",
  ai: "Allow cloud AI assistance with separate activation in Studio",
};
const groups = {
  basic: "Age, height, weight and city",
  dietary: "Diet and goal",
  health:
    "Health restrictions and conditions, excluding medicines and supplements",
  meals: "Excluded ingredients and festival",
  budget: "Weekly budget",
};

export function Account() {
  const c = useApp(),
    { user, login, configured, connected, notice, leave, updateConsent } =
      c.account;
  const [selected, select] = useState({}),
    [saved, setSaved] = useState(undefined);
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState("");
  async function run(action) {
    setBusy(true);
    setStatus("");
    try {
      setStatus(await action());
    } catch {
      setStatus("Request unconfirmed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  async function change(key, value) {
    const next = { [key]: value };
    if (!value) {
      if (key === "reports" && c.busy) c.importer.cancel();
      if (key === "ai") c.setAi(false);
      if (key === "history") setSaved(undefined);
    }
    const result = await user.api("/consent", "PUT", next);
    if (!isConsent(result) || result[key] !== value) throw Error();
    updateConsent(result);
    return value
      ? "Permission saved."
      : "Permission withdrawn. Previously saved data remains until deleted.";
  }
  const chosen = selectedProfile(c, selected);
  return (
    <div className="stack account">
      <section className="card stack accountHero">
        <h2>
          {user ? "Your account" : "Guest mode"} ·{" "}
          {connected ? (user ? "Connected" : "Online") : "Offline"}
        </h2>
        <small>
          Health prototype · No diagnostic or clinical interpretation. {notice}
        </small>
        {!user ? (
          <>
            <p>
              Use the whole planner without an account. If you sign in, what you
              entered in this tab comes with you, and is saved only if you
              agree.
            </p>
            <div className="pills">
              <button className="primary" onClick={() => c.go("Start")}>
                Continue as Guest
              </button>
              {configured && (
                <button
                  disabled={!connected || busy}
                  onClick={() => run(login)}
                >
                  Sign in / Create account
                </button>
              )}
              {c.canDemo && (
                <button onClick={c.loadDemo}>
                  Explore with fictional demo data
                </button>
              )}
            </div>
            {configured ? (
              <>
                <h3>With an account</h3>
                <ul className="accountList">
                  <li>A saved profile, only with the fields you choose</li>
                  <li>History of your confirmed measurements</li>
                  <li>Separate consent for storage, reports and AI</li>
                </ul>
                <h3>How sign-in is protected</h3>
                <ul className="accountList">
                  <li>AWS Cognito’s own sign-in page, with PKCE</li>
                  <li>Saved data is encrypted at rest</li>
                  <li>This app never sees or stores your password</li>
                </ul>
                <small>
                  Forgot your password? Reset it by email from the sign-in page.
                </small>
              </>
            ) : (
              <p className="accountState">
                <span className="chip">Sign-in off</span> Accounts are disabled
                in this build. Guest features remain available.
              </p>
            )}
          </>
        ) : (
          <>
            <div className="pills">
              <button onClick={() => c.go("Health History")}>
                Health History
              </button>
              <button onClick={() => leave(false)}>Clear local session</button>
              <button onClick={() => leave(true)}>Sign out</button>
            </div>
            <small>
              Clear local session removes this tab’s information. Sign out also
              opens Cognito logout. Online access is required to end the hosted
              session.
            </small>
          </>
        )}
        <div role="status">{busy ? "Working…" : status}</div>
      </section>
      {user && (
        <>
          <section className="card stack">
            <h2>Privacy and consent</h2>
            <p>
              Nothing is saved to your profile or history until you choose Save.
              Withdrawal stops new use. To erase previous records use the
              deletion controls below.
            </p>
            {Object.entries(optIns).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={user.consent[key]}
                  disabled={busy || !connected}
                  onChange={(e) => {
                    const value = e.target.checked;
                    run(() => change(key, value));
                  }}
                />{" "}
                {label}
              </label>
            ))}
            <small>
              Reports are temporary. History stores confirmed numbers, dates,
              units and source only. AI uses structured requests. Decision
              records expire after 24 hours.
            </small>
          </section>
          <section className="card stack">
            <h2>Saved profile</h2>
            {user.consent.history ? (
              <>
                <p>
                  Select fields to replace the saved profile. Unselected fields
                  will be removed from that copy.
                </p>
                {Object.entries(groups).map(([key, label]) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={!!selected[key]}
                      onChange={(e) =>
                        select({ ...selected, [key]: e.target.checked })
                      }
                    />{" "}
                    {label}
                  </label>
                ))}
                <div className="pills">
                  <button
                    disabled={
                      !connected ||
                      busy ||
                      !Object.keys(chosen).length ||
                      (selected.basic && !chosen.basic.age)
                    }
                    onClick={() =>
                      run(async () => {
                        setSaved(
                          (await user.api("/profile", "PUT", chosen)).profile,
                        );
                        return "Selected profile fields saved.";
                      })
                    }
                  >
                    Save selected fields
                  </button>
                  <button
                    disabled={!connected || busy}
                    onClick={() =>
                      run(async () => {
                        setSaved((await user.api("/profile")).profile);
                        return "Saved profile retrieved.";
                      })
                    }
                  >
                    View saved information
                  </button>
                </div>
                {saved === null && <p>No saved profile.</p>}
                {saved && (
                  <>
                    <dl>
                      {Object.entries(saved).map(([key, value]) => (
                        <div key={key}>
                          <dt>{groups[key]}</dt>
                          <dd>
                            {typeof value === "number"
                              ? "₹" + value
                              : Object.entries(value).map(([name, v]) => (
                                  <div key={name}>
                                    {name} ·{" "}
                                    {Array.isArray(v)
                                      ? v.join(", ") || "None"
                                      : String(v)}
                                  </div>
                                ))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <button onClick={() => c.reviewSaved(saved)}>
                      Review saved settings in Profile →
                    </button>
                  </>
                )}
              </>
            ) : (
              <p>Storage is off. Enable it to save or view your profile.</p>
            )}
            <button
              disabled={!connected || busy}
              onClick={() =>
                c.setModal({
                  button: "Delete profile",
                  title: "Delete saved profile?",
                  body: "Your previous measurements and local plan will remain.",
                  action: () =>
                    run(async () => {
                      await user.api("/profile", "DELETE");
                      setSaved(null);
                      return "Saved profile deleted.";
                    }),
                })
              }
            >
              Delete saved profile
            </button>
          </section>
          <section className="card stack">
            <h2>Delete application data</h2>
            <p>
              Remove saved profile, history, permissions, linked cloud uploads
              and account safety logs across sessions. This keeps your Cognito
              login. Textract results have separate provider retention.
            </p>
            <button
              disabled={busy || !connected}
              onClick={c.account.confirmErase}
            >
              Delete all application health data
            </button>
          </section>
        </>
      )}
    </div>
  );
}
function Trend({ rows, lab }) {
  const [name, unit] = lab;
  const points = series(rows, lab);
  const values = points.filter((p) => p.value !== null);
  const max = Math.max(1, ...values.map((p) => p.value));
  const latest = points.at(-1);
  const display = (n) => (n === null ? "—" : n + " " + unit);
  return (
    <section className="card stack trend">
      <h2>
        {name} · {unit}
      </h2>
      {latest && (
        <div>
          Previous {display(latest.previous)} · Latest {display(latest.value)} ·
          Absolute difference {display(latest.difference)}
        </div>
      )}
      {values.length > 0 ? (
        <svg
          viewBox="0 0 320 96"
          role="img"
          aria-label={
            name + " by report date, oldest first. Exact values follow below."
          }
        >
          {points.map(({ value }, i) =>
            value === null ? null : (
              <rect
                key={i}
                x={(i * 320) / points.length + 1}
                width={Math.max(1, 320 / points.length - 2)}
                y={94 - (value / max) * 90}
                height={Math.max(1, (value / max) * 90)}
                rx="2"
                fill="currentColor"
              />
            ),
          )}
        </svg>
      ) : (
        <p>No compatible measurements.</p>
      )}
      <table>
        <caption>
          {name} · {unit} · oldest first
        </caption>
        <thead>
          <tr>
            <th>Date</th>
            <th>Source</th>
            <th>Value</th>
            <th>Abs. diff.</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.date}</th>
              <td>{p.source}</td>
              <td>{p.value ?? "—"}</td>
              <td>{p.difference ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
export function History() {
  const c = useApp(),
    { user, connected } = c.account;
  const [rows, setRows] = useState([]),
    [cursor, setCursor] = useState(null),
    [date, setDate] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const current = snapshot(c, date);
  const allowed = user?.consent.history;
  async function refresh(after = null, action) {
    setBusy(true);
    setStatus("");
    try {
      if (action) {
        await action();
        setRows([]);
        setCursor(null);
      }
      const page = await user.api(
        "/history?limit=10" +
          (after ? "&cursor=" + encodeURIComponent(after) : ""),
      );
      setRows((old) => (after ? [...old, ...page.items] : page.items));
      setCursor(page.cursor);
      setStatus(action ? "Saved history updated." : "History loaded.");
    } catch {
      setStatus(
        "Could not confirm the latest history. Refresh before retrying a change.",
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (allowed && connected) void refresh();
  }, [allowed, connected]);
  return (
    <div className="account stack">
      <section className="card stack">
        <h2>Confirmed measurements · prototype</h2>
        <p>
          Differences describe numbers only. They do not establish a diagnosis,
          improvement or treatment effect. A dash means missing, incompatible or
          same-day comparison.
        </p>
        <button className="link" onClick={() => c.go("Account")}>
          Account and consent
        </button>
        {allowed ? (
          <>
            <label>
              Measurement date
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            {!c.confirmed || c.demo ? (
              <p>Review and confirm a non-demo report before saving.</p>
            ) : (
              <p>
                {current?.source ?? "Confirmed report"} ·{" "}
                {labs
                  .map(
                    ([name, unit], i) =>
                      name + " " + (c.numbers[i] ?? "—") + " " + unit,
                  )
                  .join(" · ")}
              </p>
            )}
            <div className="pills">
              <button
                disabled={!current || busy || !connected}
                onClick={() =>
                  refresh(null, async () => {
                    await user.api("/history", "POST", current);
                    setDate("");
                  })
                }
              >
                Save confirmed measurements
              </button>
              <button disabled={busy || !connected} onClick={() => refresh()}>
                Refresh history
              </button>
            </div>
            <div role="status">{busy ? "Loading…" : status}</div>
            {rows.map((row) => (
              <div key={row.id} className="row">
                <span>
                  {row.date} · {row.source}
                </span>
                <button
                  className="link"
                  disabled={busy || !connected}
                  aria-label={"Delete " + row.date + " " + row.source}
                  onClick={() =>
                    c.setModal({
                      button: "Delete record",
                      title: "Delete this record?",
                      body: row.date + " · " + row.source,
                      action: () =>
                        refresh(null, () =>
                          user.api("/history/" + row.id, "DELETE"),
                        ),
                    })
                  }
                >
                  Delete
                </button>
              </div>
            ))}
            {cursor && (
              <button
                disabled={busy || !connected}
                onClick={() => refresh(cursor)}
              >
                Load earlier records
              </button>
            )}
          </>
        ) : (
          <p>Sign in and opt into health history to use this screen.</p>
        )}
      </section>
      {allowed && rows.length > 0 && (
        <div className="trendGrid">
          {labs.map((lab) => (
            <Trend key={lab[0]} lab={lab} rows={rows} />
          ))}
        </div>
      )}
    </div>
  );
}

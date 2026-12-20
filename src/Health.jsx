import { reviewReady } from "./reports/markers.js";
import { ReportInput, Evidence } from "./reports/ReportReview";
import { Fragment } from "react";
import { HealthPreferences } from "./HealthPreferences";
import { useState, useEffect } from "react";
import { useApp, Link, Warning, specialist, Chip } from "./ui";
import { labs } from "./data";
import { findDoctors, shareReport } from "./services";
import { cities } from "./planning/cities.js";
import { DEV } from "./dev.js";
import template from "./template.csv?raw";

export function Profile() {
  const { profile, saveProfile, savedDraft, cancelDraft, options } = useApp();
  const [form, setForm] = useState(() => {
    const health = { ...profile.health };
    for (const [key, values] of Object.entries(savedDraft?.health ?? {}))
      health[key] = [...new Set([...(health[key] ?? []), ...values])];
    return savedDraft
      ? { ...profile, ...savedDraft.basic, ...savedDraft.dietary, health }
      : profile;
  });
  const bind = (key) => ({
    name: key,
    value: form[key],
    onChange: (e) => setForm({ ...form, [key]: e.target.value }),
  });
  const fields = [
    ["age", "Age (years)", 20, 120],
    ["height", "Height (cm)", 80, 250],
    ["weight", "Weight (kg)", 20, 400],
  ];
  const tooMany =
    new Set([...options.exclude, ...(savedDraft?.meals?.exclude ?? [])]).size >
    10;
  const valid =
    !tooMany &&
    fields.every(([key, , a, b]) => form[key] >= a && form[key] <= b);
  const bmi = form.weight / (form.height / 100) ** 2;
  const category =
    bmi < 18.5
      ? "Underweight"
      : bmi < 25
        ? "Healthy weight"
        : bmi < 30
          ? "Overweight"
          : "Obesity";
  return (
    <form
      onInvalidCapture={(e) => {
        for (let node = e.target.parentElement; node; node = node.parentElement)
          if (node.tagName === "DETAILS") node.open = true;
      }}
      autoComplete="off"
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!tooMany) saveProfile(form);
      }}
    >
      <h2>About you</h2>
      {savedDraft && (
        <p className="notice">
          Review the saved settings. Saving applies the profile and selected
          meal and budget preferences. Existing health restrictions are
          retained.{" "}
          {tooMany &&
            "Combined exclusions exceed ten. Review your preferences first."}{" "}
          <button type="button" className="link" onClick={cancelDraft}>
            Cancel import
          </button>
        </p>
      )}
      <p>For adults aged 20+. BMI is a screening measure.</p>
      <div className="fields">
        {fields.map(([key, label, a, b]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              {...bind(key)}
              min={a}
              max={b}
              required
              step={key === "age" ? 1 : 0.1}
            />
          </label>
        ))}
        <label>
          City
          <select {...bind("city")}>
            {Object.values(cities).map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select {...bind("diet")}>
            {["Veg", "Eggs", "Non-veg"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Goal
          <select {...bind("goal")}>
            {[
              "General health",
              "Lose weight",
              "Build muscle",
              "Manage cholesterol",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="note" aria-live="polite">
        {valid
          ? "BMI " + bmi.toFixed(1) + " · " + category
          : "Enter valid adult details to see BMI"}
      </div>
      <HealthPreferences
        profile={form}
        onChange={(health) => setForm({ ...form, health })}
      />
      <button disabled={tooMany} className="primary">
        Save profile →
      </button>
      <small>
        This edits the current tab. Cloud saving is separate in Account. Check
        ingredients for allergies.
      </small>
    </form>
  );
}

export function Report() {
  const {
    importer,
    draft,
    busy,
    numbers,
    confirmed,
    confirm,
    message,
    options,
    setOptions,
    results,
  } = useApp();
  const ranges = labs.map((lab, i) => options.ranges[i] || lab.slice(2, 4));
  function edit(i, k, v) {
    const next = ranges.map((r) => r.slice());
    next[i][k] = Number.isFinite(v) ? v : null;
    setOptions((o) => ({ ...o, ranges: next }));
    draft(numbers);
  }
  const { review } = importer;
  const [expanded, setExpanded] = useState(null);
  const resolved = reviewReady(review?.fields, numbers);
  const optional = (i) =>
    review && !review.fields[i].rows.length && numbers[i] === null;
  const collapsed =
    review &&
    expanded !== review &&
    review.fields.some((f) => f.rows.length) &&
    labs.some((_, i) => optional(i));
  return (
    <div className="stack">
      <section className="card stack">
        <ReportInput importer={importer} />
        {DEV && (
          <div className="pills">
            <button disabled={busy} onClick={() => importer.demo()}>
              Load sample report
            </button>
            <button
              disabled={busy}
              onClick={() => importer.demo([14, 32, 420, 88, 91, 2.2])}
            >
              In-range demo
            </button>
            <button
              disabled={busy}
              onClick={() => importer.demo([7, 16, 380, 195, 215, 2.5])}
            >
              Safety demo
            </button>
            <small>Only demo buttons insert fictional values.</small>
          </div>
        )}
        <div className="row">
          <a
            download="winter.csv"
            href={"data:text/csv;charset=utf-8," + encodeURIComponent(template)}
          >
            CSV template ↓
          </a>
        </div>
        {message && <span role="status">{message}</span>}
      </section>
      <Warning />
      {!busy && (
        <form
          className={review ? "card stack reportReview" : "card stack"}
          autoComplete="off"
          onSubmit={(e) => e.preventDefault()}
        >
          <h2>Review values</h2>
          <p className="note">
            {results.measured.length} of {labs.length} supported tests entered.
            Leave untested fields blank. Missing results are unknown and do not
            influence meal suggestions.
          </p>
          {!confirmed && (
            <small role="status">
              Awaiting confirmation · Meals and movement are paused until you
              confirm the results you have.
            </small>
          )}
          {review && (
            <p className="note">
              {review.source} · Compare each row with your report. Detected
              ranges are for reference only. The editable ranges below start
              with planner defaults.
            </p>
          )}
          {review?.other?.length > 0 && (
            <details>
              <summary>
                Other results for review ({review.other.length})
              </summary>
              <p>
                Check these lines against the original report. Some tests may be
                missed. These lines are excluded from planning and saved
                history.
              </p>
              <ul style={{ overflowWrap: "anywhere" }}>
                {review.other.map(({ page, text }, i) => (
                  <li key={i}>
                    {page ? "Page " + page + " · " : ""}
                    {text}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p>
            Check each value and unit. Example ranges vary by lab, age, sex and
            pregnancy. Low Hb alone does not establish iron deficiency.
          </p>
          <table>
            <thead>
              <tr>
                <th>Test</th>
                <th>Value</th>
                <th>Range</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {labs.map(([name, unit, min, max], i) =>
                collapsed && optional(i) ? null : (
                  <Fragment key={name}>
                    <tr>
                      <th scope="row">
                        {name}
                        <br />
                        <small>{unit}</small>
                      </th>
                      <td>
                        <input
                          aria-label={name + " in " + unit}
                          aria-describedby={
                            review?.fields[i].rows.length
                              ? "evidence-" + i
                              : undefined
                          }
                          type="number"
                          step="any"
                          min="0"
                          required={Boolean(review?.fields[i].rows.length)}
                          value={numbers[i] ?? ""}
                          onChange={(e) =>
                            draft(
                              numbers.map((v, j) =>
                                j === i
                                  ? e.target.value === ""
                                    ? null
                                    : e.target.valueAsNumber
                                  : v,
                              ),
                            )
                          }
                        />
                      </td>
                      <td>
                        {ranges[i][0]}
                        {["LDL", "Fasting glucose"].includes(name)
                          ? " to <"
                          : "–"}
                        {ranges[i][1]}
                      </td>
                      <td>
                        <Chip name={name} />
                      </td>
                    </tr>
                    {Boolean(review?.fields[i].rows.length) && (
                      <Evidence
                        index={i}
                        field={review.fields[i]}
                        current={numbers[i]}
                        unit={unit}
                      />
                    )}
                  </Fragment>
                ),
              )}
            </tbody>
          </table>
          {collapsed && (
            <button type="button" onClick={() => setExpanded(review)}>
              Add measurement
            </button>
          )}
          <details className="ranges">
            <summary>Edit lab reference ranges</summary>
            {labs.map(([name, unit], i) => (
              <div key={name}>
                <b>
                  {name} · {unit}
                </b>
                <div className="rangeRow">
                  {["Min", "Max"].map((label, k) => (
                    <label key={label}>
                      {label}
                      <input
                        aria-label={name + " " + label}
                        type="number"
                        min="0"
                        step="any"
                        value={ranges[i][k] ?? ""}
                        onChange={(e) => edit(i, k, e.target.valueAsNumber)}
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                setOptions((o) => ({ ...o, ranges: [] }));
                draft(numbers);
              }}
            >
              Reset ranges
            </button>
          </details>
          <small>
            Use only the units shown. Prototype stop rules are fixed for
            fictional reports and independent of reference ranges.
          </small>
          {!resolved ? (
            <p role="alert">
              Check every detected result and correct any missing values or
              units before confirming.
            </p>
          ) : (
            !results.ready && (
              <p>
                Enter at least one valid result and check the reference ranges.
              </p>
            )
          )}
          <button
            type="button"
            onClick={confirm}
            disabled={!results.ready || !resolved}
            className="primary"
          >
            Confirm values →
          </button>
        </form>
      )}
    </div>
  );
}

export function Doctors() {
  const { results, profile, confirmed, setModal } = useApp();
  const [all, setAll] = useState(false);
  const [clinics, setClinics] = useState([]);
  useEffect(() => {
    findDoctors().then(setClinics);
  }, []);
  async function share() {
    const r = await shareReport();
    setModal({
      title: "Mock link · 24 hours",
      body:
        r.link +
        " · Expires " +
        r.expires.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) +
        " IST. Inactive link. No data was sent.",
    });
  }
  const referrals = [
    ...results.flagged.map((i) => [
      labs[i][0] + " · " + results.byName[labs[i][0]],
      specialist(i, results),
    ]),
    [profile.goal, "Clinical dietitian"],
    ["Exercise pain", "Physiotherapist"],
  ];
  return (
    <>
      <Warning />
      <div className="grid">
        <div className="stack">
          <section className="card">
            <h2>Who should I see?</h2>
            <p className="small">
              Discuss abnormal results with a qualified clinician.
            </p>
            {referrals.map(([why, who]) => (
              <div key={why} className="strip">
                <small>{why}</small>
                <h3>{who}</h3>
              </div>
            ))}
          </section>
          {confirmed ? (
            <button className="primary" onClick={share}>
              Share report with doctor
            </button>
          ) : (
            <Link to="Report">Confirm report before sharing</Link>
          )}
        </div>
        {DEV && (
          <section className="card">
            <h2>Pune clinics</h2>
            <p className="small">
              Fictional examples in no particular order. Distances and calls are
              simulated. Verify credentials, registration and reviews yourself.
              Listings are informational and are not endorsements.
            </p>
            {clinics.slice(0, all ? 6 : 3).map((d) => (
              <article key={d.name} className="strip">
                <span className="tag">Sample, fictional · {d.km} km</span>
                <h3>{d.name}</h3>
                <div className="row">
                  <small>{d.type}</small>
                  <button
                    aria-label={"Sample call to " + d.name}
                    onClick={() =>
                      setModal({
                        title: "Sample call",
                        body: "This fictional clinic has no working phone number.",
                      })
                    }
                  >
                    Call
                  </button>
                </div>
              </article>
            ))}
            <button className="link" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : "Show 3 more samples"}
            </button>
          </section>
        )}
      </div>
    </>
  );
}

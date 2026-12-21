import { useState } from "react";
import { foods } from "../../data.js";
import { allowedFestivals, festivalMenus } from "../festivals.js";
import { lockKey } from "../replan.js";
import MealCard from "./MealCard.jsx";
import { Link } from "../../ui.jsx";
import { ASSUMPTIONS } from "../../pricing.js";
import { requestSubstitute } from "./api.js";

const names = Object.keys(foods);
export const parsePantry = (text) =>
  text
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .flatMap((x) => names.filter((n) => n.toLowerCase() === x));

export const modelBadge = (x) =>
  x.source === "model" ? "AI · Nova Micro" : "Rules (no AI)";

function Substitute({ settings, city, safety, plan }) {
  const used = [
    ...new Set(plan.flatMap((d) => d.meals.flatMap((m) => m.items))),
  ];
  const [food, setFood] = useState("");
  const [pantry, setPantry] = useState("");
  const [answer, setAnswer] = useState(null);
  const [busy, setBusy] = useState(false);
  const chosen = used.includes(food) ? food : used[0];
  async function ask(event) {
    event.preventDefault();
    setBusy(true);
    try {
      setAnswer({
        food: chosen,
        ...(await requestSubstitute({
          food: chosen,
          pantry: parsePantry(pantry),
          profile: settings,
          exclude: settings.exclude,
          safety,
          city,
        })),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card stack" onSubmit={ask}>
      <h3>Swap an ingredient</h3>
      <label>
        Replace
        <select value={chosen} onChange={(e) => setFood(e.target.value)}>
          {used.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        In my pantry
        <input
          value={pantry}
          maxLength={400}
          placeholder="Carrot, Methi"
          onChange={(e) => setPantry(e.target.value)}
        />
      </label>
      <button className="primary" disabled={busy || !chosen}>
        {busy ? "Looking…" : "Substitute"}
      </button>
      <div aria-live="polite" className="stack">
        {answer && (
          <>
            <strong>
              {answer.substitute
                ? answer.food + " → " + answer.substitute
                : "No substitute"}
            </strong>
            <span className="chip">{modelBadge(answer)}</span>
            <p>{answer.reason}</p>
            {answer.recipe && (
              <ol>
                {answer.recipe.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </form>
  );
}

export default function Meals({
  plan,
  result,
  settings,
  update,
  city,
  safety,
  dev,
  onSwap,
  hour,
  date,
  locks,
  toggleLock,
  released,
  notice,
  canUndo,
  undoHint,
  onUndo,
}) {
  const { diff, festival, optimization, seasonal, fetchedAt } = result;
  const locked = plan.reduce(
    (n, d, i) =>
      n +
      d.meals.filter(
        (m) => lockKey(result.inputs?.days[i].date, m.key) in locks,
      ).length,
    0,
  );
  return (
    <div className="stack">
      <section className="card stack">
        <div className="pfields">
          <label>
            Festival Mode
            <select
              name="festival"
              value={settings.festival}
              onChange={(e) => update({ festival: e.target.value })}
            >
              <option value="">Off</option>
              {allowedFestivals(city).map((id) => (
                <option key={id} value={id}>
                  {festivalMenus[id].label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Weekly budget (₹)
            <input
              name="budget"
              type="number"
              min="0"
              max="100000"
              value={settings.budget || ""}
              placeholder="No limit"
              onChange={(e) =>
                update({ budget: Math.max(0, Number(e.target.value) || 0) })
              }
            />
          </label>
        </div>
        {festival && (
          <p role="status">
            {festival.applied
              ? "Today’s snack: " + festival.name
              : festival.reason}
          </p>
        )}
        {festival?.recipe && (
          <details>
            <summary>Recipe · {festival.recipe.prepMinutes} min</summary>
            <ol>
              {festival.recipe.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <small>{festival.recipe.nutritionNote}</small>
          </details>
        )}
        {optimization && (
          <p role="status">
            ₹{optimization.afterCost} this week, was ₹{optimization.beforeCost}.{" "}
            {optimization.withinBudget ? "Within budget." : "Over budget."}{" "}
            Variety score {optimization.varietyScore}/100.
          </p>
        )}
        <p role="status">
          <span className="chip">
            {result.via === "API" ? "Planned by API" : "Planned on this device"}
          </span>{" "}
          {seasonal && <span className="chip">{modelBadge(seasonal)}</span>}{" "}
          {settings.general && <span className="chip">General plan</span>}
        </p>
        {settings.general && <small>Not checked against a blood report.</small>}
        {result.problem && <small>{result.problem}</small>}
        {dev && seasonal?.modelError && (
          <small>Model error: {seasonal.modelError}</small>
        )}
      </section>

      {(notice || canUndo || undoHint) && (
        <section className="card stack">
          <p role="status">{notice}</p>
          {canUndo && (
            <button type="button" onClick={onUndo}>
              Undo last change
            </button>
          )}
          {undoHint && <small>{undoHint}</small>}
        </section>
      )}

      {diff?.changed && (
        <section className="card stack" aria-labelledby="pdiff">
          <h3 id="pdiff">What changed and why</h3>
          <p>{diff.summary}</p>
          <small>
            {fetchedAt
              ? "Forecast fetched " +
                new Date(fetchedAt).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  dateStyle: "medium",
                  timeStyle: "short",
                }) +
                " IST. "
              : "Sample weather. "}
            Checked: diet and exclusions on all 28 meals; {locked} locked meals
            kept
            {optimization
              ? optimization.withinBudget
                ? "; within budget"
                : "; over budget"
              : ""}
            .
          </small>
          <ul>
            {diff.changes.slice(0, 12).map((c, i) => (
              <li key={i}>
                Day {c.day + 1}: {String(c.from)} → {String(c.to)}
                <br />
                <small>{c.why}</small>
              </li>
            ))}
          </ul>
          {diff.changes.length > 12 && (
            <small>And {diff.changes.length - 12} more.</small>
          )}
        </section>
      )}

      <section className="card stack">
        <div className="row">
          <h3>Today’s thali</h3>
          <Link to="Week plan">View week</Link>
        </div>
        {released.length > 0 && (
          <ul role="status">
            {released.map((r) => (
              <li key={r.key}>
                Unlocked {r.name}: {r.reason}.
              </li>
            ))}
          </ul>
        )}
        {plan[0].meals.map((m, slot) => (
          <MealCard
            key={m.key}
            m={m}
            slot={slot}
            day={0}
            date={date}
            locks={locks}
            toggleLock={toggleLock}
            onSwap={onSwap}
            status={
              slot === plan[0].meals.findIndex((x) => x.hour >= hour)
                ? m.hour === hour
                  ? "Now"
                  : "Up next"
                : ""
            }
          />
        ))}
        <small>{ASSUMPTIONS}</small>
      </section>
      <Substitute settings={settings} city={city} safety={safety} plan={plan} />
    </div>
  );
}

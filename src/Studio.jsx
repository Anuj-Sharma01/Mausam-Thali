import { useEffect, useRef, useState } from "react";
import { useApp } from "./ui";
import { festivals, weekCost, diffPlans } from "./adapt";
import { Assistant, useAssistant } from "./Assistant.jsx";
import { foods } from "./data";
import "./studio.css";

export function useStudio(plan, access) {
  const last = useRef(null);
  const [diff, setDiff] = useState(null);
  const assistant = useAssistant(plan, access);
  useEffect(() => {
    const changes = diffPlans(last.current, plan);
    setDiff(
      changes &&
        (changes.changes.length || changes.movement.length || changes.delta)
        ? changes
        : null,
    );
    last.current = plan;
  }, [plan]);
  return {
    diff,
    ...assistant,
  };
}
export function Studio() {
  const { plan, options, safety, setOptions, results, diff } = useApp();
  const [amount, setAmount] = useState(String(options.budget || ""));
  const { budget, festival, exclude, prices } = options;
  const ready = !!plan.length;
  function update(p) {
    setOptions((o) => ({ ...o, ...p }));
  }
  function omit(x) {
    if (x && !exclude.includes(x) && exclude.length < 10)
      update({ exclude: [...exclude, x] });
  }
  const sum = weekCost(plan);
  useEffect(() => {
    setAmount(String(options.budget || ""));
  }, [plan]);
  return (
    <section className="card studio">
      <div className="row">
        <h2>Plan studio</h2>
        {ready && <b>≈ ₹{sum} / week</b>}
      </div>
      {ready && (
        <details>
          <summary>Budget, festivals & ingredients</summary>
          <div className="studioGrid">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                update({ budget: Number(amount) });
              }}
            >
              <label>
                Weekly budget (₹)
                <input
                  type="number"
                  placeholder="No limit"
                  min="1"
                  max="99999"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <button>Apply</button>
            </form>
            <label>
              Festival snack today
              <select
                value={festival}
                onChange={(e) => update({ festival: e.target.value })}
              >
                <option value="">Everyday menu</option>
                {Object.entries(festivals).map(([k, f]) => (
                  <option key={k} value={k}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Exclude an ingredient
              <select
                value=""
                disabled={exclude.length >= 10}
                onChange={(e) => omit(e.target.value)}
              >
                <option value="">Choose up to 10</option>
                {Object.keys(foods)
                  .sort()
                  .filter((x) => !safety.blocked.has(x))
                  .map((x) => (
                    <option key={x}>{x}</option>
                  ))}
              </select>
            </label>
          </div>
          <div className="pills">
            {exclude.map((x) => (
              <button
                key={x}
                onClick={() =>
                  update({ exclude: exclude.filter((n) => n !== x) })
                }
              >
                {x} ×
              </button>
            ))}
          </div>
          <small>
            Ingredient preferences only. Check recipes and cross-contact for
            allergies. Budget uses full portions and preserves manual swaps.
          </small>
          {festival && (
            <p className="notice">
              {!results.complete
                ? "Festival snack unavailable for partial reports. Your everyday snack stays in place."
                : results.flagged.length
                  ? "Ask your clinician about festive sweets. Your everyday snack stays in place."
                  : festivals[festival].items.some((x) => safety.blocked.has(x))
                    ? "Festival snack skipped because of your exclusions."
                    : festivals[festival].name +
                      " · Today’s snack only. Regular meals stay in place."}
            </p>
          )}
        </details>
      )}
      {ready && budget > 0 && (
        <p className="notice">
          {sum > budget
            ? "₹" +
              (sum - budget) +
              " over budget after available swaps. No meals removed."
            : "Within ₹" + budget + " by ₹" + (budget - sum)}{" "}
          <button
            className="link"
            onClick={() => {
              setAmount("");
              update({ budget: 0 });
            }}
          >
            Clear limit
          </button>
        </p>
      )}
      <Assistant />
      {diff && (
        <details className="difference">
          <summary>
            What changed? · {diff.unchanged} of 28 meals unchanged ·{" "}
            {diff.delta > 0 ? "+" : diff.delta < 0 ? "−" : ""}₹
            {Math.abs(diff.delta)}
          </summary>
          {[...diff.movement, ...diff.changes].map((x) => (
            <div className="audit" key={x.day + x.slot}>
              <b>
                Day {x.day + 1} · {x.slot} · {x.contextChange}
              </b>
              <br />
              {x.from} → {x.to}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

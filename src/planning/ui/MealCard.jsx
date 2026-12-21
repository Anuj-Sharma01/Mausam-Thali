import { lockKey } from "../replan.js";
import { Recipes } from "../../Recipes.jsx";
import breakfast from "../../assets/meal0.svg";
import lunch from "../../assets/meal1.svg";
import snack from "../../assets/meal2.svg";
import dinner from "../../assets/meal3.svg";

const art = [breakfast, lunch, snack, dinner];
const serve = {
  cold: "Serve warm",
  rain: "Hot preparation",
  hot: "Fresh sides",
  mild: "Everyday pick",
};

// One meal with its hour's weather, ingredients, recipes, lock and swap. `status` is "Now", "Up next" or "".
export default function MealCard({
  m,
  slot,
  day,
  date,
  locks,
  toggleLock,
  onSwap,
  status = "",
}) {
  const locked = lockKey(date, m.key) in locks;
  return (
    <article className="pmeal">
      <img src={art[slot]} alt="" width="64" height="64" />
      <div className="pbody">
        <span className="tag">
          {m.key} · {m.label}
          {status && <span className="nextMeal"> {status}</span>}
        </span>
        <strong>
          {m.key} · {m.name}
        </strong>
        {m.temp != null && (
          <small>
            {m.temp}°C · {m.weather} · {serve[m.mode] ?? ""}
          </small>
        )}
        <small>{m.why}</small>
        <details className="ingredients">
          <summary>Ingredients · ≈ ₹{m.cost} estimated</summary>
          <p>{m.items.join(" · ")}</p>
        </details>
        <Recipes
          key={day + "-" + slot + "-" + m.name}
          meal={m}
          slot={day + "-" + slot}
        />
        <div className="pills">
          <button
            type="button"
            aria-pressed={locked}
            aria-label={"Lock " + m.key + ": " + m.name}
            onClick={() => toggleLock(m)}
          >
            {locked ? "Locked" : "Lock meal"}
          </button>
          {!m.ruleId.startsWith("festival.") && !locked && (
            <button
              type="button"
              className="swap"
              aria-label={"Swap " + m.key}
              onClick={() => onSwap(day, slot)}
            >
              ↻ Swap <span>{1 + (m.swap || 0)}/3</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

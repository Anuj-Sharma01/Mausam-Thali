import MealCard from "./MealCard.jsx";
import Exercise from "./Exercise.jsx";
import { downloadPlan, fmt } from "../../shopping.js";

// Seven days: pick a day to see its meals, weather and movement.
export default function Week({
  plan,
  day,
  setDay,
  date,
  locks,
  toggleLock,
  onSwap,
  released,
  diet,
  goal,
  source,
  quantities,
}) {
  const meals = plan[day].meals;
  return (
    <div className="stack">
      <section className="card row weekbar">
        <b>
          7 days · {diet} · {goal}
        </b>
        <button
          type="button"
          onClick={() => downloadPlan(plan, new Set(), source, quantities)}
        >
          Download weekly plan ↓
        </button>
      </section>
      <div className="days" role="group" aria-label="Choose a day">
        {plan.map((_, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={day === i}
            onClick={() => setDay(i)}
          >
            {fmt(i, { weekday: "short" })}
            <b>{fmt(i, { day: "numeric" })}</b>
          </button>
        ))}
      </div>
      <section className="card stack">
        <div className="row">
          <h2>{day === 0 ? "Today’s thali" : "Daily thali"}</h2>
          <b aria-live="polite">
            ≈ ₹{meals.reduce((n, m) => n + m.cost, 0)} for the day
          </b>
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
        {meals.map((m, slot) => (
          <MealCard
            key={m.key}
            m={m}
            slot={slot}
            day={day}
            date={date}
            locks={locks}
            toggleLock={toggleLock}
            onSwap={onSwap}
          />
        ))}
      </section>
      <Exercise today={plan[day]} />
    </div>
  );
}

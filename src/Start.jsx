// One choice after sign-in: report, health details, or plan straight away.
import { useState } from "react";
import { useApp } from "./ui";
import { cities } from "./planning/cities.js";
import { parsePantry } from "./planning/ui/Meals.jsx";

export function Start() {
  const { go, profile, skip } = useApp();
  const [form, setForm] = useState({
    diet: profile.diet,
    city: profile.city,
    avoid: "",
    restricted: false,
  });
  const [open, setOpen] = useState(false);
  const bind = (key) => ({
    name: key,
    value: form[key],
    onChange: (e) => setForm({ ...form, [key]: e.target.value }),
  });
  const known = parsePantry(form.avoid);
  const unknown = form.avoid
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && !parsePantry(x).length);
  return (
    <div className="stack">
      <section className="card stack">
        <h2>How would you like to start?</h2>
        <div className="pills">
          <button className="primary" onClick={() => go("Report")}>
            Use my blood report
          </button>
          <button onClick={() => go("Profile")}>Enter my health details</button>
          <button aria-expanded={open} onClick={() => setOpen(true)}>
            Skip and plan my meals
          </button>
        </div>
        <small>
          To build a plan, your diet, report values and health restrictions are
          sent to our planning service. They are not logged there or sent to the
          AI model.
        </small>
      </section>
      {open && (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!unknown.length) skip({ ...form, exclude: known.slice(0, 10) });
          }}
        >
          <h2>General plan</h2>
          <p>Not checked against any blood report.</p>
          <label>
            Diet
            <select {...bind("diet")}>
              {["Veg", "Eggs", "Non-veg"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            City
            <select {...bind("city")}>
              {Object.values(cities).map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
          </label>
          <label>
            Foods to avoid
            <input
              {...bind("avoid")}
              maxLength={300}
              placeholder="Peanuts, Til"
            />
          </label>
          {unknown.length > 0 && (
            <p role="alert">
              Not in our food list: {unknown.join(", ")}. Correct or remove
              these. For an allergy, tick the box below.
            </p>
          )}
          <label className="pinline">
            <input
              type="checkbox"
              name="restricted"
              checked={form.restricted}
              onChange={(e) =>
                setForm({ ...form, restricted: e.target.checked })
              }
            />
            I have a medical condition, allergy, injury or pregnancy
          </label>
          <button className="primary" disabled={unknown.length > 0}>
            Show my plan
          </button>
        </form>
      )}
    </div>
  );
}

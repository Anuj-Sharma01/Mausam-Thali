import { labs } from "../../data.js";
import { Chip, Link, useApp } from "../../ui.jsx";

// Report values that need attention, with the Doctors link. Nothing to show without a report.
export default function Highlights() {
  const {
    results: { flagged, byName, measured, complete },
    numbers,
  } = useApp();
  if (!measured.length) return null;
  const tips = [
    byName["Vitamin D"] === "Low" &&
      "Low vitamin D · Morning sun exposure varies. Avoid sunburn and discuss your result with a clinician.",
    byName["Fasting glucose"] === "High" &&
      "High glucose · Choose unsweetened drinks and whole fruit.",
    ["High", "Low"].includes(byName.TSH) &&
      "Discuss your TSH result with an endocrinologist before changing your diet.",
  ].filter(Boolean);
  return (
    <section className="card stack">
      <div className="row">
        <h2>Report highlights</h2>
        <Link to="Report">Edit</Link>
      </div>
      {!complete && (
        <p>
          Partial report · Only {measured.map((i) => labs[i][0]).join(", ")}{" "}
          reviewed. Other results are unknown.
        </p>
      )}
      {(flagged.length ? flagged : measured.slice(0, 3)).map((i) => (
        <div className="row strip" key={i}>
          <b>{labs[i][0]}</b>
          <div className="tools">
            <small>
              {numbers[i]} {labs[i][1]}
            </small>
            <Chip name={labs[i][0]} />
          </div>
        </div>
      ))}
      {tips.map((t) => (
        <p key={t}>{t}</p>
      ))}
      <Link to="Doctors">Who should I see?</Link>
    </section>
  );
}

const reading = (value, unit) =>
  Number.isFinite(value) ? value + unit : "Unavailable";

export default function Dashboard({ feed, today, city }) {
  const rows = [
    ["Temperature", reading(today.temp, "°C")],
    ["Humidity", reading(today.humidity, "%")],
    ["Rainfall", reading(today.rainfall, " mm")],
    ["AQI (US)", reading(today.aqi, "")],
    ["Sunrise", today.sunrise],
    ["Sunset", today.sunset],
  ];
  return (
    <section className="card stack" aria-labelledby="pdash">
      <div className="row">
        <h2 id="pdash">{city} now</h2>
        <span className="chip">
          {feed.source === "Sample"
            ? "Sample weather (live feed unavailable)"
            : feed.stale
              ? "Stale forecast"
              : "Live forecast"}
        </span>
      </div>
      <dl className="pstats">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <small>
        {feed.fetchedAt
          ? "Source: Open-Meteo, fetched " +
            new Date(feed.fetchedAt).toLocaleString("en-IN", {
              timeZone: "Asia/Kolkata",
              dateStyle: "medium",
              timeStyle: "short",
            }) +
            " IST"
          : "Example numbers, not a forecast for " + city + "."}
      </small>
    </section>
  );
}

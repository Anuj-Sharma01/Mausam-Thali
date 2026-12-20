import { labs } from "./data.js";
export function snapshot({ confirmed, numbers, busy, demo, importer }, date) {
  if (!confirmed || demo || busy || !date) return null;
  const measurements = {};
  labs.forEach(([name, unit], i) => {
    if (Number.isFinite(numbers[i]) && numbers[i] >= 0)
      measurements[name] = { unit, value: numbers[i] };
  });
  return Object.keys(measurements).length
    ? {
        confirmed: true,
        measurements,
        date,
        source: importer.review?.source || "Manual",
      }
    : null;
}
export function series(rows, [name, unit]) {
  return rows
    .filter((x) => x.confirmed === true)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x, i, all) => {
      function read(record) {
        const m = record?.measurements?.[name];
        return m?.unit === unit && Number.isFinite(m.value) && m.value >= 0
          ? m.value
          : null;
      }
      const value = read(x),
        previous = read(all[i - 1]);
      return {
        date: x.date,
        source: x.source,
        value,
        previous,
        difference:
          value === null || previous === null || x.date === all[i - 1]?.date
            ? null
            : Number(Math.abs(value - previous).toPrecision(10)),
      };
    });
}
export function selectedProfile({ profile, options }, selected) {
  const { age, height, weight, city, goal, diet, health = {} } = profile;
  const { exclude, festival, budget } = options;
  const groups = {
    basic: {
      age: Number(age),
      height: Number(height),
      weight: Number(weight),
      city,
    },
    dietary: { goal, diet },
    health: Object.fromEntries(
      Object.entries(health).filter(
        ([k]) => !["medications", "supplements"].includes(k),
      ),
    ),
    // Accounts store only these two festivals.
    meals: {
      exclude,
      festival: ["lohri", "sankranti"].includes(festival) ? festival : "",
    },
    budget,
  };
  return Object.fromEntries(
    Object.entries(groups).filter(([k]) => selected[k]),
  );
}

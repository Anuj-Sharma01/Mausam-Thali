// Copies the planner core into this Lambda package, mirroring repo paths so imports still resolve.
// Run before `sam build`.
const fs = require("node:fs");
const path = require("node:path");

const same = (file) => [file, file];
const files = [
  ...[
    "bedrockClient.js",
    "planner.js",
    "pricing.js",
    "healthSafety.js",
    "clinical-policy.json",
    "mealRules.js",
    "data.js",
    "conditions.js",
    "adapt.js",
    "services.js",
    "safety-policy.json",
    "planning/cities.js",
    "planning/pricesAdapter.js",
    "planning/safetyAdapter.js",
    "planning/replan.js",
    "planning/optimizer.js",
    "planning/regionalFoods.js",
    "planning/festivals.js",
    "planning/exercise.js",
    "planning/substituteRules.js",
  ].map((name) => same("src/" + name)),
  same("aws/weather/provider.mjs"),
  ["src/planning/cities.js", "aws/weather/cities.mjs"],
];

// `--check` changes nothing and fails if a copy is missing or out of date.
if (require.main === module) {
  const check = process.argv.includes("--check");
  const text = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const drift = [];
  for (const [from, to] of files) {
    const source = path.join(__dirname, "../..", from);
    const target = path.join(__dirname, "core", to);
    if (!check) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    } else if (!fs.existsSync(target) || text(source) !== text(target))
      drift.push(to);
  }
  if (drift.length) {
    console.error("aws/plan/core is out of date: " + drift.join(", "));
    process.exit(1);
  }
}

module.exports = { files };

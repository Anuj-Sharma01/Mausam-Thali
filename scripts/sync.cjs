// Only copy public deterministic modules into the deployment package.
const fs = require("node:fs");
fs.mkdirSync("aws/api/core", { recursive: true });
for (const file of [
  "bedrockClient.js",
  "planner.js",
  "pricing.js",
  "healthSafety.js",
  "clinical-policy.json",
  "mealRules.js",
  "data.js",
  "conditions.js",
  "adapt.js",
  "guard.js",
  "assistantPolicy.js",
  "safety-policy.json",
]) {
  fs.writeFileSync(
    "aws/api/core/" + file,
    fs
      .readFileSync("src/" + file, "utf8")
      .replace("../aws/weather/provider.mjs", "../provider.mjs"),
  );
}
fs.copyFileSync("aws/weather/provider.mjs", "aws/api/provider.mjs");
// provider.mjs imports ./cities.mjs, so both deployment folders need it.
for (const dir of ["aws/weather", "aws/api"])
  fs.copyFileSync("src/planning/cities.js", dir + "/cities.mjs");

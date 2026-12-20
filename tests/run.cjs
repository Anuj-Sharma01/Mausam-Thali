require("./food.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { JSDOM } = require("jsdom");
const { sample, foods } = require("../src/data.js");
const { buildPlan, assess } = require("../src/planner.js");
const { parseReportCSV, sampleWeather } = require("../src/services.js");
const { planText, shoppingCart } = require("../src/shopping.js");
const read = (f) => fs.readFileSync(f, "utf8");
const csv = read("public/samples/winter.csv");
assert.deepEqual(parseReportCSV(csv), sample);
for (const invalid of [
  csv.replace("g/dL", "x"),
  csv.replace("11.2", "-2"),
  csv.replace("LDL", "TSH"),
  csv.replace("380", "=5"),
  csv.trim().split("\n").slice(1).join("\n"),
])
  assert.throws(() => parseReportCSV(invalid));
assert.deepEqual(
  assess(parseReportCSV(read("public/samples/safety.csv"))).serious,
  [0, 3, 4],
);
for (const [i, v] of [
  [0, 7],
  [1, 130],
  [2, 72],
  [3, 190],
  [4, 200],
  [5, 15],
]) {
  const values = sample.slice();
  values[i] = v;
  assert.equal(buildPlan({}, values, sampleWeather()).length, 0);
}
console.log("PASS · CSV and six safety cutoffs");
for (const diet of ["Veg", "Eggs", "Non-veg"])
  for (const goal of [
    "General health",
    "Manage cholesterol",
    "Lose weight",
    "Build muscle",
  ])
    for (const values of [
      sample,
      [14, 30, 650, 70, 90, 3],
      [14, 12, 160, 75, 130, 6],
    ]) {
      const plan = buildPlan({ diet, goal }, values, sampleWeather());
      assert.equal(plan.length, 7);
      for (const d of plan) {
        assert.equal(d.meals.length, 4);
        for (const m of d.meals)
          for (const f of m.items)
            assert(foods[f].diet === "Veg" || foods[f].diet === diet);
      }
      assert(shoppingCart(plan).every((x) => Number.isFinite(x.cost)));
      const text = planText(plan, new Set(), "Sample");
      assert.equal(text.split("Breakfast:").length, 8);
      assert.doesNotMatch(text, /Hemoglobin|LDL|TSH/);
    }
console.log("PASS · 36 planner combinations, cart and export");

async function ui() {
  // Run the actual bundled React code in a DOM. jsdom does not load module scripts.
  const html = read("Mausam-Thali-Offline.html");
  const dom = new JSDOM(html, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://app.invalid/?dev=1",
  });
  const w = dom.window;
  w.scrollTo = () => {};
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const $ = (s) => w.document.querySelector(s);
  const all = (s) => [...w.document.querySelectorAll(s)];
  const tick = () => new Promise((resolve) => setTimeout(resolve, 45));
  const click = async (el) => {
    assert(el);
    el.click();
    await tick();
  };
  const btn = (text, parent = "") =>
    all(parent + " button").find((x) => x.textContent.trim().startsWith(text));
  const go = (name) => click(btn(name, "nav"));
  const check = (pattern) => assert.match($("main").textContent, pattern);
  try {
    w.eval($("script").textContent);
    await tick();
    // A first visit lands on sign-in. Fictional data needs an explicit click.
    check(/Guest mode/);
    // No sign-in button in a build without account settings.
    assert.equal(btn("Sign in"), undefined);
    check(/Accounts are disabled in this build/);
    assert.equal($(".pmeal"), null);
    await go("Profile");
    assert.deepEqual(
      ["age", "height", "weight"].map((n) => $(`input[name=${n}]`).value),
      ["", "", ""],
    );
    await go("Today");
    check(/Finish setting up your plan/);
    await click(btn("Explore with fictional demo data"));
    assert.equal($("aside .chip").textContent, "Demo");
    assert.equal(all(".pmeal").length, 4);
    const pick = async (el, value) => {
      const proto =
        el.tagName === "SELECT"
          ? w.HTMLSelectElement.prototype
          : w.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
      el.dispatchEvent(
        new w.Event(el.tagName === "SELECT" ? "change" : "input", {
          bubbles: true,
        }),
      );
      await tick();
    };
    await pick($("#clockPreview"), 22);
    assert.equal(w.document.documentElement.dataset.scene, "night");
    await pick($("#clockPreview"), 10);
    assert.equal(w.document.documentElement.dataset.scene, "sun");
    const root = w.document.documentElement;
    const original = $(".pmeal").textContent;
    for (const name of ["sun", "rain", "snow", "mist", "night"]) {
      await pick($('select[aria-label="Weather scene"]'), name);
      assert.equal(root.dataset.scene, name);
      assert.equal(all("canvas.weatherFilm").length, 1);
      assert.equal($(".pmeal").textContent, original);
    }
    await click($(".pause"));
    assert.equal(root.dataset.motion, "off");
    await click($(".pause"));
    assert.equal(root.dataset.motion, "on");
    console.log("PASS · Scenes, pause and plan isolation");
    await go("Move");
    check(/Why this today/);
    await go("Shopping");
    const remaining = () =>
      $("[data-total]").parentElement.parentElement.textContent;
    const before = remaining();
    await click($('.pitem input[type="checkbox"]'));
    assert.notEqual(remaining(), before);
    await go("Profile");
    check(/BMI 22.0/);
    await click(btn("Save profile"));
    await go("Report");
    await click(btn("Safety demo"));
    check(/Please see a doctor soon/);
    await click(btn("Confirm values"));
    for (const screen of ["Today", "Shopping", "Move"]) {
      await go(screen);
      check(/Please see a doctor soon/);
      assert(!$(".pmeal,.pitem"));
    }
    await go("Doctors");
    await click(btn("Share report"));
    assert.match($("dialog").textContent, /24 hours/);
    await click(btn("Close"));
    await go("Report");
    const input = $("input[type=file]");
    Object.defineProperty(input, "files", {
      value: [{ name: "winter.csv", size: csv.length, text: async () => csv }],
    });
    input.dispatchEvent(new w.Event("change", { bubbles: true }));
    await tick();
    check(/Six values imported/);
    await go("Today");
    assert(!$(".pmeal"), "CSV import needs confirmation");
    await go("Report");
    await click(btn("Confirm values"));
    assert.equal(all(".pmeal").length, 4);
    await go("Report");
    const partial = "test,value,unit\nVitamin D,23,ng/mL";
    const upload = $("input[type=file]");
    Object.defineProperty(upload, "files", {
      value: [
        { name: "single.csv", size: partial.length, text: async () => partial },
      ],
    });
    upload.dispatchEvent(new w.Event("change", { bubbles: true }));
    await tick();
    check(/Partial CSV imported/);
    assert.equal(all("tbody input").length, 1);
    assert.equal($("tbody input").value, "23");
    await click(btn("Add measurement"));
    assert.equal(all("tbody input").length, 6);
    assert.equal(all("tbody input").filter((x) => x.value === "").length, 5);
    await click(btn("Confirm values"));
    assert.equal(all(".pmeal").length, 4);
    console.log("PASS · Single-result import, expansion and confirmed plan");
    await click(btn("Delete my data", "footer"));
    await click(btn("Delete my data", "dialog"));
    await go("Profile");
    assert.equal($("[name=age]").value, "");
    await go("Today");
    assert(!$(".pmeal"));
    console.log(
      "PASS · Bundled React screens, toggles, safety gate, CSV upload, sharing and deletion",
    );
  } finally {
    w.close();
  }
}
require("./weather.cjs")()
  .then(ui)
  .catch((e) => {
    console.error(e.message.slice(0, 600));
    process.exitCode = 1;
  });

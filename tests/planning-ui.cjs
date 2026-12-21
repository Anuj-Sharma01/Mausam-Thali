// Runs the built offline bundle in jsdom: guest, general plan and planner views. Run `npm run build` first.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { JSDOM } = require("jsdom");

async function open(query) {
  const dom = new JSDOM(fs.readFileSync("Mausam-Thali-Offline.html", "utf8"), {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "https://app.invalid/" + query,
  });
  const w = dom.window;
  w.scrollTo = () => {};
  // jsdom has no fetch. Offline: every request fails.
  w.fetch = () => Promise.reject(new Error("offline"));
  w.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  w.eval(w.document.querySelector("script").textContent);
  // Wait until the page stops changing: a fixed delay is too short on a slow runner.
  const tick = async () => {
    let before;
    for (let i = 0; i < 100; i++) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      const now = w.document.body.innerHTML;
      if (now === before) return;
      before = now;
    }
  };
  await tick();
  const all = (s) => [...w.document.querySelectorAll(s)];
  const $ = (s) => w.document.querySelector(s);
  const text = () => $("main").textContent;
  const click = async (el) => {
    assert(el);
    el.click();
    await tick();
  };
  const button = (label) =>
    all("button").find((b) => b.textContent.trim() === label);
  const set = async (el, value) => {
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
  return { dom, w, $, all, text, click, button, set };
}

(async () => {
  const app = await open("");
  const { w, $, all, text, click, button, set } = app;
  const skip = async (city, restricted) => {
    await click(button("Start"));
    await click(button("Skip and plan my meals"));
    await set($('select[name="city"]'), city);
    if (restricted) await click($('input[name="restricted"]'));
    await click(button("Show my plan"));
  };
  try {
    assert.match(text(), /Guest mode/);
    assert.equal(button("Explore with fictional demo data"), undefined);
    await click(button("Continue as Guest"));
    assert.match(text(), /How would you like to start/);
    await skip("Pune");
    assert(w.document.documentElement.dataset.scene);
    assert.match(text(), /Pune now/);
    assert.match(text(), /Sample weather/);
    assert.match(text(), /Sunrise/);
    assert.match(text(), /Today’s thali/);
    assert.match(text(), /Planned on this device/);
    assert.match(text(), /General plan/);
    assert.doesNotMatch(text(), /adversarial fixtures|Plan studio/);
    console.log(
      "PASS · Guest lands on sign-in and gets a labelled general plan",
    );

    await skip("Delhi");
    assert.match(text(), /What changed and why/);
    assert.match(text(), /City changed|less available in Delhi/);
    const options = () =>
      all('select[name="festival"] option').map((o) => o.value);
    assert(options().includes("lohri") && !options().includes("sankranti"));
    await set($('select[name="festival"]'), "lohri");
    assert.match(text(), /Today’s snack/);
    await set($('input[name="budget"]'), "600");
    assert.match(text(), /Variety score \d+\/100/);
    await click(button("Substitute"));
    assert.match(text(), /Rules \(no AI\)/);
    assert.match(text(), /→/);
    console.log("PASS · Meals: city diff, festival, budget and substitute");

    // Swap changes the displayed dish, ingredients or cost, and cycles back after three swaps.
    const lunch = () => all(".pmeal")[1];
    const shown = () =>
      lunch().querySelector("strong").textContent +
      lunch().querySelector("details p").textContent;
    const original = shown();
    const seen = new Set([original]);
    for (let i = 0; i < 2; i++) {
      await click(lunch().querySelector("button.swap"));
      seen.add(shown());
    }
    assert(seen.size > 1, "Swap changed nothing");
    await click(lunch().querySelector("button.swap"));
    assert.equal(shown(), original);
    console.log(
      "PASS · Swap changes the meal and cycles through three options",
    );
    assert.match(lunch().textContent, /Swap\s*[123]\/3/);

    // Week plan: seven days, each with its own meals, swap and ingredients.
    await click(button("Week plan"));
    const days = () => all(".days button");
    assert.equal(days().length, 7);
    assert.equal(all(".pmeal").length, 4);
    const day1 = all(".pmeal strong").map((x) => x.textContent);
    await click(days()[3]);
    assert.equal(days()[3].getAttribute("aria-pressed"), "true");
    assert.equal(all(".pmeal").length, 4);
    assert.notDeepEqual(
      all(".pmeal strong").map((x) => x.textContent),
      day1,
    );
    assert.match(text(), /Download weekly plan/);
    assert.match(text(), /°C ·/);
    assert(
      all(".pmeal details summary")[0].textContent.includes("Ingredients"),
    );
    const dish3 = () => all(".pmeal")[0].querySelector("details p").textContent;
    const before3 = dish3();
    for (let i = 0; i < 2 && dish3() === before3; i++)
      await click(all(".pmeal")[0].querySelector("button.swap"));
    assert.notEqual(dish3(), before3);
    assert.match(text(), /Why this today/);
    await click(button("Today"));
    console.log(
      "PASS · Week plan: 7 days, weather line, ingredients, swap and movement",
    );

    // A locked dinner survives a budget change.
    const dinner = () => all(".pmeal")[3];
    const dish = () => dinner().querySelector("strong").textContent;
    await click(dinner().querySelector("button"));
    const locked = dish();
    assert.equal(
      dinner().querySelector("button").getAttribute("aria-pressed"),
      "true",
    );
    await set($('input[name="budget"]'), "1");
    assert.equal(dish(), locked);
    await set($('input[name="budget"]'), "600");
    assert.equal(dish(), locked);
    console.log("PASS · A locked meal survives budget changes");

    // Undo brings back exactly the plan from before the last change.
    await click(dinner().querySelector("button"));
    const week = () => all(".pmeal").map((m) => m.textContent);
    await set($('input[name="budget"]'), "0");
    const before0 = week();
    await set($('input[name="budget"]'), "1");
    assert.notDeepEqual(week(), before0);
    await click(button("Undo last change"));
    assert.deepEqual(week(), before0);
    assert.match(text(), /Previous plan restored/);
    console.log("PASS · Undo restores the exact previous plan");
    await set($('input[name="budget"]'), "600");

    await click(button("Move"));
    assert.match(text(), /Routine library/);
    assert.match(text(), /Why this today/);
    assert.match(text(), /Warm-up/);
    console.log("PASS · Exercise view explains today's routine");

    await click(button("Shopping"));
    const total = () => Number($("[data-total]").textContent);
    const before = total();
    assert(before > 0);
    assert.match(text(), /your ₹600|of ₹600/);
    const grams = () => $('input[aria-label$="grams to buy"]').value;
    const amount = grams();
    await click($('button[aria-label^="More "]'));
    assert(Number(grams()) > Number(amount) && total() > before);
    await click($('button[aria-label^="Less "]'));
    assert.equal(grams(), amount);
    await click($('.pitem input[type="checkbox"]'));
    assert(!text().includes("Still to buy ≈ ₹" + total()));
    console.log("PASS · Shopping steppers, purchased ticks and totals");

    await skip("Delhi", true);
    assert.match(text(), /Your plan is paused/);
    assert(!text().includes("Week planner"));
    console.log("PASS · A health declaration pauses the planner");
  } finally {
    w.close();
  }
})().catch((error) => {
  console.error(error);
  // CI logs need a sign-in; annotations are visible to anyone.
  if (process.env.GITHUB_ACTIONS)
    console.log(
      "::error::" +
        String(error.stack ?? error)
          .slice(0, 900)
          .replace(/\n/g, "%0A"),
    );
  process.exit(1);
});

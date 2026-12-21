import { Account, History } from "./Account.jsx";
import { useAccount } from "./useAccount.js";
import { accessFor } from "./accountAuth.js";
import { useReportImport } from "./reports/useReportImport";
import { HealthSummary } from "./HealthPreferences";
import { evaluateHealth } from "./healthSafety";
import { createBrowser } from "./Recipes";
import { applyRecipes } from "./recipePlan";
import { getPrices } from "./planning/pricesAdapter.js";
import { loadWeather } from "./planning/ui/api.js";
import { usePlanner } from "./planning/ui/usePlanner.js";
import Dashboard from "./planning/ui/Dashboard.jsx";
import Evidence from "./planning/ui/Evidence.jsx";
import Exercise, { RoutineLibrary } from "./planning/ui/Exercise.jsx";
import Week from "./planning/ui/Week.jsx";
import Highlights from "./planning/ui/Highlights.jsx";
import Meals from "./planning/ui/Meals.jsx";
import Shopping from "./planning/ui/Shopping.jsx";
import "./planning/ui/planning.css";
import { allowedFestivals } from "./planning/festivals.js";
import { Studio, useStudio } from "./Studio";
import { Assistant } from "./Assistant.jsx";
import { Start } from "./Start.jsx";
import { DEV } from "./dev.js";
import { stash, takeStash } from "./guestStash.js";
import { selectedProfile } from "./history.js";
import { isConsent } from "./accountAuth.js";
import { atHour, puneClock } from "./conditions";
import { dateAt } from "../aws/weather/provider.mjs";
import { createRoot } from "react-dom/client";
import { useState, useEffect, useRef, useMemo } from "react";
import { Context, Icon, Warning, Modal } from "./ui";
import { Doctors, Profile, Report } from "./Health";
import { reviewReady } from "./reports/markers.js";
import { assess, buildPlan } from "./planner";
import { sample } from "./data";
import { fmt } from "./shopping";
import { accountAction } from "./accountAuth.js";
import { API_BASE, sampleWeather } from "./services";
import logo from "./assets/logo.svg";
import "./styles.css";
import "./seasons.css";
import WeatherCanvas from "./WeatherCanvas";
import { useSeasons, SeasonPicker } from "./Seasons";
const screens = { Report, Doctors, Profile, Start };
const planPages = ["Today", "Week plan", "Shopping", "Move"];
const nav = ["Start", ...planPages, "Report", "Doctors", "Profile"];
// Fictional values. They enter the app only through loadDemo.
const fictional = {
  age: 32,
  height: 165,
  weight: 60,
  diet: "Veg",
  goal: "General health",
  city: "Pune",
};
const noOptions = {
  ranges: [],
  budget: 0,
  festival: "",
  exclude: [],
  prices: {},
};
const declared = { conditions: ["declared"] };
const noPlan = [];
const emptyCart = { quantities: {}, pantry: {}, purchased: [] };
const empty = { ...fictional, age: "", height: "", weight: "" };

function useForecast(city) {
  const [stamp, setStamp] = useState(() => dateAt(Date.now()));
  const [version, setVersion] = useState(0);
  const [feed, setFeed] = useState(() => ({
    days: sampleWeather(),
    source: "Sample",
    city: null,
  }));
  useEffect(() => {
    const midnight = setInterval(() => setStamp(dateAt(Date.now())), 30000);
    const refresh = setInterval(() => setVersion((v) => v + 1), 30 * 60000);
    function resume() {
      if (!document.hidden) {
        setStamp(dateAt(Date.now()));
        setVersion((v) => v + 1);
      }
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(midnight);
      clearInterval(refresh);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  useEffect(() => {
    let active = true;
    loadWeather(city).then((result) => active && setFeed({ ...result, city }));
    return () => {
      active = false;
    };
  }, [city, version, stamp]);
  return feed;
}

function App({ onReset, account }) {
  const access = accessFor(account.user);
  const [restored] = useState(takeStash);
  const [savedDraft, setSavedDraft] = useState(null);
  const [setup, setSetup] = useState(restored?.setup ?? false);
  const [page, setPage] = useState(
    account.notice
      ? "Account"
      : restored?.setup
        ? "Today"
        : account.user
          ? "Start"
          : "Account",
  );
  const [profile, setProfile] = useState(restored?.profile ?? empty);
  const [report, setReport] = useState(
    restored?.report ?? {
      numbers: Array(6).fill(null),
      confirmed: false,
      demo: false,
    },
  );

  const [message, setMessage] = useState("");
  // Weather what-ifs, offered only in Dev mode.
  const [scenario, setScenario] = useState("forecast");
  const [swaps, setSwaps] = useState({});
  const [cart, setCart] = useState(emptyCart);
  const [readFood] = useState(() => createBrowser());
  const [picks, setPicks] = useState({});
  function chooseRecipe(slot, recipe) {
    setPicks((prev) => ({ ...prev, [slot]: recipe }));
  }
  function swap(day, slot) {
    const id = day + "-" + slot;
    chooseRecipe(id, null);
    setSwaps((prev) => ({
      ...prev,
      [id]: ((plan[day].meals[slot].swap || 0) + 1) % 3,
    }));
  }
  const [day, setDay] = useState(0);
  const [dark, setDark] = useState(false),
    [modal, setModal] = useState(null);
  const heading = useRef(null);
  const city = profile.city || "Pune";
  const feed = useForecast(city);
  const [clock, setClock] = useState(puneClock);
  useEffect(() => {
    const tick = () => setClock(puneClock());
    const timer = setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const [preview, setPreview] = useState(null);
  const time =
    preview === null ? clock : String(preview).padStart(2, "0") + ":00";
  const hour = time.slice(0, 2);
  const days = useMemo(
    () =>
      atHour(
        feed.days,
        hour,
        scenario === "smog",
        scenario === "cold",
        scenario,
      ),
    [feed, hour, scenario],
  );

  const { numbers, confirmed, demo } = report;
  const [options, setOptions] = useState({
    ...noOptions,
    ...restored?.options,
  });
  useEffect(() => {
    let active = true;
    async function load() {
      const next = await getPrices(city, { base: API_BASE });
      if (active)
        setOptions((o) => ({
          ...o,
          prices: next.prices,
          priceStatus: next.priceStatus,
          priceSource: next.source,
          priceReason: next.reason,
        }));
    }
    load();
    const timer = setInterval(load, 30 * 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [city]);
  const results = useMemo(
    () => assess(numbers, options.ranges),
    [numbers, options.ranges],
  );
  const source = scenario !== "forecast" ? "Simulation" : feed.source;
  const importer = useReportImport(draft, setOptions, access);
  const busy = !!importer.stage;
  // A general plan needs an entirely empty report; anything typed must be confirmed.
  const general = numbers.every((n) => n === null);
  const planOptions = useMemo(
    () => ({ ...options, general }),
    [options, general],
  );
  const safety = useMemo(
    () => evaluateHealth(profile.health, profile.diet, options.exclude),
    [profile.health, profile.diet, options.exclude],
  );
  const ready =
    setup &&
    !busy &&
    !results.serious.length &&
    (general || (confirmed && results.ready));
  const planner = usePlanner({
    ready,
    feed,
    days,
    city,
    profile,
    values: numbers,
    swaps,
    options: planOptions,
    safety,
    flagged: results.flagged.length > 0,
  });
  const basePlan = planner.result?.plan ?? noPlan;
  const plan = useMemo(
    () =>
      applyRecipes(
        basePlan,
        picks,
        profile.diet,
        planOptions,
        results,
        profile.health,
      ),
    [basePlan, picks, profile.diet, planOptions, results, profile.health],
  );
  const studio = useStudio(plan, access);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [page]);
  function draft(numbers, demo = false, note = "") {
    if (demo) setOptions((o) => ({ ...o, ranges: [] }));
    setReport({ numbers, confirmed: false, demo });
    setMessage(note);
    setCart(emptyCart);
    setSwaps({});
    setPicks({});
    setDay(0);
  }
  // Offered to guests who have typed nothing, so it never replaces or uploads real data.
  const canDemo = DEV && !account.user && profile.age === "" && general;
  function loadDemo() {
    setProfile(fictional);
    setReport({ numbers: sample, confirmed: true, demo: true });
    setMessage("");
    setSetup(true);
    setPage("Today");
  }
  function skip({ diet, city, exclude, restricted }) {
    setProfile((p) => ({
      ...p,
      diet,
      city,
      goal: p.goal || "General health",
      // Declaring anything pauses the plan. Unticking removes only this placeholder.
      health: restricted
        ? declared
        : JSON.stringify(p.health) === JSON.stringify(declared)
          ? undefined
          : p.health,
    }));
    setOptions((o) => ({ ...o, exclude }));
    setSetup(true);
    setPage("Today");
  }
  // Saved settings come back after a reload, unless this tab already has its own.
  useEffect(() => {
    if (!account.user?.consent.history || restored?.setup) return;
    let active = true;
    account.user
      .api("/profile")
      .then(({ profile: saved }) => {
        if (!active || !saved?.dietary) return;
        setProfile((p) => ({
          ...p,
          ...saved.basic,
          ...saved.dietary,
          health: saved.health,
        }));
        setOptions((o) => ({
          ...o,
          ...saved.meals,
          budget: saved.budget ?? o.budget,
        }));
        setSetup(true);
        setPage("Today");
      })
      .catch(() =>
        console.warn(JSON.stringify({ event: "profile", stage: "restore" })),
      );
    return () => {
      active = false;
    };
  }, []);
  // Guest details move to the account only after the user agrees.
  useEffect(() => {
    if (!account.user || !restored?.setup) return;
    const user = account.user;
    setModal({
      title: "Save your details to your account?",
      body: "This turns on history storage and saves your diet, goal, restrictions, excluded foods and budget. Report values are saved only when you add them in Health History.",
      button: "Save",
      action: async () => {
        try {
          const consent = await user.api("/consent", "PUT", { history: true });
          if (!isConsent(consent)) throw Error();
          account.updateConsent(consent);
          await user.api(
            "/profile",
            "PUT",
            selectedProfile(
              { profile, options },
              {
                basic: Boolean(profile.age),
                dietary: true,
                health: Boolean(profile.health),
                meals: true,
                budget: true,
              },
            ),
          );
        } catch {
          setModal({
            title: "Not saved",
            body: "Your details are still here. Try Save again from Account.",
          });
        }
      },
    });
  }, []);
  function confirm() {
    if (
      !results.ready ||
      busy ||
      !reviewReady(importer.review?.fields, numbers)
    )
      return;
    importer.release();
    setReport({ ...report, confirmed: true });
    setMessage("");
    setPage(setup ? "Today" : "Profile");
  }
  const seasons = useSeasons(days[0], time);
  function confirmErase() {
    setModal({
      title: "Delete all application data?",
      body: "This deletes profile, history, permissions, linked uploads and account decisions. The login stays active. Textract results have separate seven-day retention.",
      action: async () => {
        setModal({
          title: "Deleting data…",
          body: "Waiting for cloud confirmation.",
        });
        if (busy) importer.cancel();
        try {
          await account.erase();
        } catch {
          setModal({
            title: "Deletion unconfirmed",
            body: "Some records may remain. Reconnect and retry Delete all application health data.",
          });
        }
      },
    });
  }
  const api = {
    account: {
      ...account,
      confirmErase,
      login: () => {
        const { budget, festival, exclude, ranges } = options;
        stash({
          profile,
          report,
          options: { budget, festival, exclude, ranges },
          setup,
        });
        return account.login();
      },
    },
    skip,
    access,
    savedDraft,
    cancelDraft: () => {
      setSavedDraft(null);
      setPage("Account");
    },
    reviewSaved: (saved) => {
      setSavedDraft(saved);
      setPage("Profile");
    },
    ...studio,
    canDemo,
    loadDemo,
    picks,
    safety,
    readFood,
    chooseRecipe,
    basePlan,
    options,
    setOptions,
    swap,
    swaps,
    days,
    time,
    seasons,
    page,
    go: setPage,
    profile,
    saveProfile: (p) => {
      if (savedDraft) {
        setOptions((o) => ({
          ...o,
          ...savedDraft.meals,
          exclude: [
            ...new Set([...o.exclude, ...(savedDraft.meals?.exclude ?? [])]),
          ],
          budget: savedDraft.budget ?? o.budget,
        }));
        setSavedDraft(null);
      }
      setProfile(p);
      setSetup(true);
      setSwaps({});
      setPicks({});
      setPage(general || confirmed ? "Today" : "Report");
    },
    numbers,
    confirmed,
    demo,
    results,
    draft,
    importer,
    confirm,
    busy,
    message,
    modal,
    setModal,
    feed,
    source,
    day,
    setDay,
    quantities: cart.quantities,
    options: planOptions,
    plan,
  };
  const Screen =
    page === "Account"
      ? Account
      : page === "Health History"
        ? History
        : screens[page];
  const planPage = planPages.includes(page);
  const result = planner.result;
  const today = feed.days[0];
  const now = today && { ...today, ...today.hours?.[+hour] };
  function updateOptions(change) {
    setOptions((o) => ({ ...o, ...change }));
  }
  function planScreen() {
    if (page === "Move")
      return (
        <div className="stack">
          <Exercise today={plan[0]} />
          <RoutineLibrary
            inside={plan[0].weather?.inside}
            lowHemoglobin={results.byName.Hemoglobin === "Low"}
          />
        </div>
      );
    if (page === "Week plan")
      return (
        <Week
          plan={plan}
          day={day}
          setDay={setDay}
          date={days[day].date}
          locks={planner.locks}
          toggleLock={(meal) => planner.toggleLock(days[day].date, meal)}
          onSwap={swap}
          released={planner.released}
          diet={profile.diet}
          goal={profile.goal}
          source={source}
          quantities={cart.quantities}
        />
      );
    if (page === "Shopping")
      return (
        <Shopping
          plan={plan}
          cart={cart}
          setCart={setCart}
          prices={{
            prices: options.prices,
            priceStatus: options.priceStatus,
            source: options.priceSource,
            reason: options.priceReason,
          }}
          budget={options.budget}
          source={source}
        />
      );
    return (
      <>
        <Dashboard feed={feed} today={now} city={city} />
        {DEV && (
          <div className="pills">
            <label>
              Preview hour
              <input
                type="range"
                id="clockPreview"
                min="0"
                max="23"
                value={Number(hour)}
                aria-valuetext={time + " IST"}
                onChange={(e) => setPreview(+e.target.value)}
              />
            </label>
            <label>
              Simulate today
              <select
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
              >
                {["forecast", "cold", "rain", "hot", "smog"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        <Meals
          plan={plan}
          result={result}
          settings={{
            festival: allowedFestivals(city).includes(options.festival)
              ? options.festival
              : "",
            budget: options.budget,
            diet: profile.diet,
            health: profile.health,
            exclude: options.exclude,
            general,
          }}
          update={updateOptions}
          city={city}
          safety={safety}
          dev={DEV}
          onSwap={swap}
          hour={Number(hour)}
          date={days[0].date}
          locks={planner.locks}
          toggleLock={(meal) => planner.toggleLock(days[0].date, meal)}
          released={planner.released}
          notice={planner.notice}
          canUndo={planner.canUndo}
          undoHint={planner.undoHint}
          onUndo={planner.undo}
        />
        <Exercise today={plan[0]} />
        <Highlights />
        {confirmed && <Assistant />}
        {DEV && (
          <>
            <Studio />
            <Evidence />
          </>
        )}
      </>
    );
  }
  function gate() {
    if (results.serious.length) return <Warning />;
    if (result?.suppressed || (setup && safety.paused))
      return (
        <section className="card stack" role="alert">
          <h2>Your plan is paused</h2>
          <p>
            {result?.review?.[0] ??
              "Ask a clinician before following a personalised food or exercise plan."}
          </p>
          <button onClick={() => setPage("Profile")}>Review profile</button>
          {options.exclude.length > 0 && (
            <button onClick={() => updateOptions({ exclude: [] })}>
              Clear excluded foods
            </button>
          )}
        </section>
      );
    if (ready)
      return (
        <p className="card" role="status">
          Planning your week in {city}…
        </p>
      );
    return (
      <section className="card stack">
        <h2>{busy ? "Processing report…" : "Finish setting up your plan"}</h2>
        <div className="pills">
          <button className="primary" onClick={() => setPage("Start")}>
            Choose how to start
          </button>
          {setup && !general && !confirmed && (
            <button onClick={() => setPage("Report")}>
              Review and confirm values →
            </button>
          )}
          {canDemo && (
            <button onClick={loadDemo}>Explore with fictional demo data</button>
          )}
        </div>
      </section>
    );
  }
  return (
    <Context.Provider value={api}>
      <WeatherCanvas
        theme={seasons.theme}
        page={page}
        paused={seasons.paused}
      />
      <aside>
        <div className="brand">
          <img width="41" height="41" src={logo} alt="" />
          Mausam Thali
        </div>
        <span className="chip">
          {demo
            ? "Demo"
            : confirmed
              ? "Confirmed"
              : setup
                ? "General"
                : "Setup"}
        </span>
        <nav aria-label="Main">
          {nav.map((name) => (
            <button
              key={name}
              aria-current={page === name ? "page" : undefined}
              onClick={() => setPage(name)}
            >
              <Icon name={name} />
              {name}
            </button>
          ))}
        </nav>
        <div className="sidefoot">{city}</div>
      </aside>
      <div id="shell">
        <main>
          <header className="row">
            <div>
              <div className="eyebrow">
                {fmt(0, { weekday: "long", day: "numeric", month: "long" })}
              </div>
              <h1 ref={heading} tabIndex={-1}>
                {page === "Today" ? "Today’s plan" : page}
              </h1>
            </div>
            <div className="tools">
              <button
                className="link accountLink"
                onClick={() => setPage("Account")}
              >
                {account.user ? "Account" : "Guest"} ·{" "}
                {account.connected ? "Online" : "Offline"}
              </button>
              {accountAction(account.user, account.configured) && (
                <button
                  type="button"
                  className="chip"
                  onClick={async () => {
                    if (account.user) return account.leave(true);
                    // Anything but a started redirect sends them to the Account page for the reason.
                    const started = await account.login().catch(() => "");
                    if (started !== "Opening sign-in…") setPage("Account");
                  }}
                >
                  {accountAction(account.user, account.configured)}
                </button>
              )}
              {setup && (
                <button className="chip" onClick={() => setPage("Report")}>
                  <Icon name="Report" size={16} />
                  {demo
                    ? "Sample report"
                    : confirmed
                      ? "Confirmed report"
                      : general
                        ? "No report"
                        : "Review report"}
                </button>
              )}
              <button
                className="icon"
                aria-label="Toggle dark mode"
                aria-pressed={dark}
                onClick={() => setDark(!dark)}
              >
                <Icon name="moon" />
              </button>
            </div>
          </header>
          <SeasonPicker />
          {(page === "Report" || (planPage && setup)) && (
            <HealthSummary
              health={profile.health}
              diet={profile.diet}
              exclude={options.exclude}
            />
          )}
          {!planPage ? <Screen /> : plan.length ? planScreen() : gate()}
        </main>
        <footer>
          Food and fitness guidance, not medical advice.
          <button
            className="link"
            onClick={
              account.user
                ? confirmErase
                : () =>
                    setModal({
                      title: "Delete my data?",
                      body: "Clear this tab’s profile, report and shopping list. Cloud cleanup is requested if needed. Textract retains results for seven days. Optional decision logs expire after 24 hours.",
                      action: () => {
                        void studio.deleteAudit();
                        importer.clear();
                        onReset();
                      },
                    })
            }
          >
            Delete my data
          </button>
        </footer>
      </div>
      {modal && <Modal />}
    </Context.Provider>
  );
}
// Remounting discards all personal state and isolates late async responses.
function Session() {
  const account = useAccount();
  if (account.loading) return <main role="status">Verifying sign-in…</main>;
  return (
    <App key={account.revision} account={account} onReset={account.reset} />
  );
}
createRoot(document.getElementById("root")).render(<Session />);

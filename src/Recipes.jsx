import { recipeConflict, mentionsConflict } from "./healthSafety";
import { useState } from "react";
import { useApp } from "./ui";
import { API_BASE } from "./services";
import { perServing, recipeCost, restriction } from "./recipePlan";

const PROBLEMS = {
  noKey: "Recipe service is not set up: no API key on the server.",
  badKey: "The recipe provider rejected our API key.",
  limit: "Request limit reached. Try later.",
  none: "No verified match.",
  down: "Recipe provider is unavailable. Try later.",
};
export function createBrowser(request = globalThis.fetch) {
  const session = new Map();
  return function read(path) {
    if (!session.has(path)) {
      const pending = request(API_BASE.replace(/\/$/, "") + path, {
        signal: AbortSignal.timeout(12000),
        cache: "no-store",
      })
        .then(async (r) => {
          if (!r.ok) {
            const { reason } = await r.json().catch(() => ({}));
            throw Error(
              reason === "no_key"
                ? PROBLEMS.noKey
                : reason === "bad_key"
                  ? PROBLEMS.badKey
                  : r.status === 429
                    ? PROBLEMS.limit
                    : r.status === 404
                      ? PROBLEMS.none
                      : PROBLEMS.down,
            );
          }
          const data = await r.json();
          if (data?.status === "unavailable") throw Error(PROBLEMS.down);
          if (
            path.startsWith("/recipes?")
              ? !Array.isArray(data?.items)
              : path.startsWith("/recipes/")
                ? !data?.ingredients?.length
                : !data?.nutrients
          )
            throw Error();
          return data;
        })
        .catch((e) => {
          session.delete(path);
          throw e;
        });
      session.set(path, pending);
    }
    return session.get(path);
  };
}
function Values({ values }) {
  return (
    <p>
      {Object.entries(values)
        .map(
          ([name, v]) =>
            name +
            " " +
            (v
              ? Number(v.amount.toPrecision(4)) + " " + v.unit
              : "unavailable"),
        )
        .join(" · ")}
    </p>
  );
}
export function Recipes({ meal, slot }) {
  const {
    profile,
    options,
    results,
    chooseRecipe,
    readFood,
    safety,
    setOptions,
  } = useApp();
  const [list, setList] = useState(null);
  const [detail, setDetail] = useState(null);
  const [records, setRecords] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!API_BASE) return null;
  const previews =
    list?.items.filter((item) => !mentionsConflict(item.title, safety)) ?? [];
  const recipe = detail ?? meal.recipe;
  const cost = recipe && recipeCost(recipe, options.prices);
  const reason =
    recipe &&
    restriction(recipe, profile.diet, options, results, meal, profile.health);
  const blocked = recipe && recipeConflict(recipe, safety);
  const totals = recipe && perServing(recipe, records);
  async function load(path, set) {
    setBusy(true);
    setError("");
    try {
      set(await readFood(path));
    } catch (e) {
      setError(
        Object.values(PROBLEMS).includes(e.message)
          ? e.message + " Your plan is unchanged."
          : "Could not load data. Your plan is unchanged.",
      );
    } finally {
      setBusy(false);
    }
  }
  const names = blocked
    ? []
    : [
        ...new Set(
          recipe
            ? recipe.ingredients.map((i) => i.food).filter(Boolean)
            : meal.items,
        ),
      ];
  return (
    <details
      className="ingredients"
      style={{ maxWidth: "100%", overflowWrap: "anywhere" }}
    >
      <summary>Recipes & nutrition</summary>
      <small>
        Indian recipes from Foodoscope. Known title conflicts are hidden.
        Allergen status is unknown.
      </small>
      {!list ? (
        <button
          disabled={busy}
          onClick={() => load("/recipes?page=1", setList)}
        >
          Browse recipes
        </button>
      ) : (
        <>
          <select
            aria-label={"Preview recipe for " + meal.key}
            style={{ maxWidth: "100%" }}
            disabled={busy}
            value={detail?.id ?? ""}
            onChange={(e) => {
              const id = e.target.value;
              if (id) load("/recipes/" + id, setDetail);
              else setDetail(null);
            }}
          >
            <option value="">Choose a preview</option>
            {previews.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
          {!previews.length && <small>No matching titles on this page.</small>}
          {[list.page - 1, list.page + 1]
            .filter((n) => n > 0 && (n < list.page || list.more))
            .map((n) => (
              <button
                key={n}
                disabled={busy}
                onClick={() =>
                  load("/recipes?page=" + n, (v) => {
                    setList(v);
                    setDetail(null);
                  })
                }
              >
                Page {n}
              </button>
            ))}
        </>
      )}
      {blocked && (
        <small role="status">
          Preview blocked. An ingredient is unresolved or conflicts with your
          diet or restrictions.
        </small>
      )}
      {recipe && !blocked && (
        <>
          <h4>{recipe.title}</h4>
          <small>
            Foodoscope · {recipe.diet || "Diet unknown"} · Prep{" "}
            {recipe.prep || "unavailable"} · Cook {recipe.cook || "unavailable"}
          </small>
          <p>
            {recipe.servings ?? "Unknown"} servings ·{" "}
            {cost
              ? "≈ ₹" + cost.cost + " per serving (catalogue or mandi)"
              : "Cost unavailable"}
          </p>
          <ul>
            {recipe.ingredients.map((x, i) => (
              <li key={i}>
                {x.raw || "Quantity unknown"} {x.unit} {x.name} {x.state}
                {!x.food && " · unresolved"}
              </li>
            ))}
          </ul>
          {recipe.steps.length ? (
            <ol>
              {recipe.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          ) : (
            <p>Instructions unavailable</p>
          )}
          {!!recipe.reported.length && (
            <p>
              Foodoscope · basis unverified ·{" "}
              {recipe.reported.map((x) => x.key + " " + x.value).join(" · ")}
            </p>
          )}
          {reason ? (
            <small>Preview only · {reason}</small>
          ) : (
            meal.recipe?.id !== recipe.id && (
              <button
                disabled={busy}
                onClick={() => chooseRecipe(slot, recipe)}
              >
                Swap in this recipe
              </button>
            )
          )}
          {totals ? (
            <>
              <b>USDA estimate per serving before cooking</b>
              <Values values={totals} />
            </>
          ) : (
            <small>
              Per-serving nutrition unavailable until all weights, servings and
              USDA matches are known.
            </small>
          )}
        </>
      )}
      <p>USDA FoodData Central · per 100 g · select an ingredient</p>
      {names.map((food) =>
        records[food] ? (
          <details key={food}>
            <summary>
              {records[food].description} · FDC {records[food].fdcId}
            </summary>
            <Values values={records[food].nutrients} />
            <button
              type="button"
              disabled={
                !options.nutrition?.[food] &&
                Object.keys(options.nutrition ?? {}).length >= 6
              }
              onClick={() =>
                setOptions((o) => {
                  const nutrition = { ...o.nutrition };
                  if (nutrition[food]) delete nutrition[food];
                  else nutrition[food] = records[food];
                  return { ...o, nutrition };
                })
              }
            >
              {options.nutrition?.[food]
                ? "Remove from substitution ranking"
                : "Use USDA data for substitutions"}
            </button>
            <small>
              Up to six ingredients. This may change your weekly alternatives.
              Nutrient presence alone cannot establish clinical suitability.
            </small>
          </details>
        ) : (
          <button
            key={food}
            disabled={busy}
            onClick={() =>
              load("/nutrition?food=" + encodeURIComponent(food), (v) =>
                setRecords((prev) => ({ ...prev, [food]: v })),
              )
            }
          >
            {food}
          </button>
        ),
      )}
      <small role="status">{busy ? "Loading…" : error}</small>
    </details>
  );
}

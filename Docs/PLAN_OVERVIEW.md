# Plan overview: Dynamic Planning, Optimization, Live Data & Cloud Deployment

Branch `feature/dynamic-planning-cloud`. Teammate branch: `feature/ai-health-infrastructure` (Amla). Both merge into `main` at the end.

## Scope

| Item | On `main` today | Work |
| --- | --- | --- |
| Cities: Pune, Mumbai, Delhi | Pune only, hard-coded | New |
| Regional and seasonal food availability | One winter catalogue | New |
| Weather refresh into DynamoDB every 30 min | Cache with 3 h schedule | Extend |
| Re-plan when weather, AQI or prices change, showing what changed | UI recomputes; `diffPlans` exists | Extend |
| Cost and variety optimization | Largest-saving-first budget swaps | Extend |
| Festival Mode with regional festivals | Sankranti, Lohri | Extend |
| Bedrock pantry and meal substitutions | None | New |
| Weather and time-of-day animations | Seasonal scenes and canvas | Extend |
| Weather-based exercise recommendations | Indoor/outdoor routine choice | Extend |
| Shopping list quantity management | ±50 g and remove | Extend |
| API performance, caching and failure tests | Weather cache tests | New |
| AWS deployment | Planning stack live (CORS needs the site address); main stack not deployed (managed login ready, lint only) | Extend and verify |

**Not ours:** chatbot/Strands agent, Textract OCR, doctor recommendations, Agmarknet scraping, clinical safety rules, `/agent`, `/reports`, `/prices`, `/safety-log`.

## Folder layout

| Path | Contents |
| --- | --- |
| `aws/weather/` | City support, 30 min refresh. `forecast(now, request, city = "pune")` stays backward compatible |
| `aws/plan/` | New Lambda for `POST /plan` and `POST /plan/substitute`; its own `sync.cjs` copies the planner core |
| `aws/planning-cloud.yaml` | Standalone SAM stack, folded into `aws/template.yaml` at merge |
| `src/planning/` | Adapters, mocks, city/food/festival data, optimizer |
| `tests/planning-cloud.mjs` | Run with `node tests/planning-cloud.mjs` |
| `Docs/` | All documentation |

Built so far: `src/planning/`, `tests/planning-cloud.mjs`, the three-city `aws/weather/`, `aws/plan/` (`POST /plan` only) and `aws/planning-cloud.yaml`.

## API contracts (planning routes deployed)

### `GET /weather?city=pune|mumbai|delhi`

Default `pune`.

```json
{ "city": "Pune", "scale": "US AQI", "fetchedAt": "ISO-8601", "stale": false, "aqiAvailable": true,
  "days": [ { "date": "YYYY-MM-DD", "sunrise": "HH:MM", "sunset": "HH:MM",
              "temp": 22, "code": 0, "aqi": 80,
              "hours": [ { "temp": 22, "code": 0, "aqi": 80, "humidity": 55, "rainfall": 0,
                           "wind": 9, "pm25": 30, "pm10": 60 } ] } ] }
```

7 days, 24 hours each. Day-level `temp`, `code`, `aqi` and the other readings are the 10:00 values.

- `temp` (°C) and `code` are always present. `rainfall` is mm, `wind` km/h, `pm25` and `pm10` µg/m³. Any reading except `temp` and `code` may be `null`.
- `aqiAvailable` is `false` when the air feed fails or returns no usable US AQI. AQI is never filled in. It usually covers about 5 of the 7 days.
- Cache under 30 min old is served as is. Older is refetched; if that fails, a same-day cache under 3 h old is served with `stale: true`.
- Unknown or empty `city`: 400. Nothing usable: 503.
- EventBridge refreshes all three cities every 30 min and fails the invocation if any city fails.

### `POST /plan`

Same request and response as `main`, so existing clients keep working.

```json
{ "confirmed": true, "values": [11.2, 16, 380, 146, 92, 2.5],
  "profile": { "diet": "Veg", "goal": "General health", "city": "Pune" },
  "days": ["7 weather days"], "swaps": {}, "options": {} }
```

Response: `{ "plan": [], "suppressed": false, "review": [] }` (`review` only when suppressed). Invalid input: 400. Other routes: 404. Unexpected failure: 500.

- `profile.city` is optional (default Pune). Any unknown key, including a safety flag, is a 400.
- Safety is computed server-side. Until merge, sending any `profile.health` restriction suppresses the plan.
- `options.prices` is validated, then ignored. The server uses `PRICES_API_URL` or catalogue estimates, so a client holding other prices will see a different plan.

#### City, season and Festival Mode

- Without `profile.city` there are no regional rules, and `sankranti` and `lohri` both work, as on `main`.
- With a city, produce and grains that are out of season there are replaced, using the first forecast day's date (winter Nov-Feb, summer Mar-May, monsoon Jun-Sep, transitional Oct). Changed meals carry `regional` with the reason. **The availability table in `src/planning/regionalFoods.js` is an illustrative estimate, not market data.**
- `options.festival`: `sankranti`, `gudi-padwa`, `ganesh-chaturthi`, `diwali`, `navratri`, `lohri`, `holi`. Unknown id: 400. The response gains `festival: { id, name, applied, reason, day, slot }`.
- A festival replaces today's snack only. It is skipped (`applied: false`) if the city does not list it, any report value is out of range, or an item is excluded or blocked.

#### Generated seasonal foods and festive recipes (Nova 2 Lite)

- Used only when `profile.city` is set, the weather days are dated and the plan is not paused.
- Sends the model **city, season, festival and diet only**. From `ap-south-1` this model is global routing only, so processing can happen outside India.
- A validated in-season list replaces the table for vegetables and fruit. A generated dish replaces the fixed festival menu, and `festival` gains `source` and `recipe: { ingredients, steps, prepMinutes, nutritionNote }`.
- The response gains `seasonal: { season, inSeason, source: "nova-2-lite" | "fallback-rules" }`.
- Safety gate (`aws/plan/guard.js`): catalogue ingredients only; diet, exclusions and blocked foods re-checked; text rejected for medical claims, non-English script, unlisted catalogue foods or off-catalogue allergen and animal words. **A word list cannot catch everything.**
- One attempt, 4 s timeout, then the rules. On `release/winning-roadmap`, `/plan` also accepts `locks` (date|meal to dish) and partial reports (`null` values). DynamoDB calls abort after 2 s. Deploy and merge steps: [DEPLOY_AND_MERGE.md](DEPLOY_AND_MERGE.md). Results cached 24 h in memory and the `Forecasts` table; the expiry is stored with the value, not left to TTL deletion. A fresh cached answer a user cannot have gives them the rules, with no new call. Substitution results are keyed by the exclusions too.
- Cost: the endpoint is public and calls a paid model. Caching and 5 rps throttling bound it; there is no per-user limit.
- The browser does not use generated data, so its plan can differ from the API's.

#### `POST /plan/substitute`

```json
{ "food": "Spinach", "pantry": ["Carrot"], "profile": { "diet": "Veg", "exclude": [] },
  "safety": { "safetyBlocked": false, "blockedFoods": [] }, "city": "Pune" }
```

Returns `{ substitute, recipe, reason, source: "nova-2-lite" | "rules" }`. Candidates share the food's category and pass diet and block checks; pantry items win. Safety is recomputed on the server and the client's `safety` can only add restrictions. If it is missing, malformed or paused, `substitute` is `null`.

#### Shopping quantities

`src/planning/shoppingQuantities.js`: `shoppingList(plan, { quantities, pantry, purchased, prices })` returns category `groups`, `total` and `remaining`; `changeQuantity()` sets or steps grams or units. A typed quantity wins over the pantry deduction. No UI yet.

#### Weather-aware exercise

With `profile.city`, each day's `routine` comes from `src/planning/exercise.js` and the day gains `exercise: { reasons, warmUp, coolDown, paused }`. It only keeps the planner's routine, makes it gentler or moves it indoors: AQI above 100, rain, mist, heat from 32 °C, missing AQI (days 6-7) or stale data mean indoors; AQI above 150 or 35 °C mean easy only; below 14 °C adds a longer warm-up.

#### Planner views (`#planner`)

A separate entry in the same bundle with Dashboard, Meals, Exercise and Shopping views and an animated sky (`scene.js`). It uses **demo inputs** (diet, goal, foods to avoid, two sample reports, a health-restriction box that pauses the plan) until the real Profile and Report screens are merged. API base: `VITE_PLAN_API_BASE`, else `VITE_API_BASE`; without one, the same rules run on the device. Nothing is stored.

#### Weekly budget

`options.budget` (rupees for the week, above 0) runs the budget and variety optimizer, and the response gains `optimization`:

```json
{ "optimized": true, "budgetTarget": 767, "beforeCost": 787, "afterCost": 764,
  "withinBudget": true, "varietyScore": 100,
  "swaps": [ { "day": 0, "slot": "Lunch", "from": "...", "to": "...", "saving": 9,
               "reason": "Saves ₹9 to fit your weekly budget" } ] }
```

- Sum of `saving` equals `beforeCost - afterCost`. A variety swap can have a negative saving.
- Unreachable budget: the cheapest safe week and `withinBudget: false`.
- Locked: client `swaps` and festival meals. Diet, exclusions and blocked foods apply to every candidate.
- The browser still uses its own cheapest-first swaps, so with a budget the two plans can differ.

#### Optional re-plan comparison

Send the inputs behind the plan the user last saw:

```json
{ "previous": { "city": "Pune", "days": ["7 weather days"], "prices": {}, "festival": "" } }
```

`city` or `festival` omitted means unchanged; `prices` omitted means prices are not compared. The server rebuilds the old plan with the current profile, values, swaps and options. The response then also has `diff`:

```json
{ "changed": true, "costDelta": 0, "summary": "0 meal, 1 movement and 0 cost-only changes. ...",
  "triggers": [ { "type": "aqi", "day": 0, "message": "AQI rose to 180, above the indoor limit" } ],
  "changes": [ { "kind": "movement", "day": 0, "slot": "Move", "from": "Winter walk",
                 "to": "Indoor stroll", "trigger": "aqi", "why": "AQI rose to 180, above the indoor limit" } ],
  "snapshot": { "city": "Pune", "festival": "", "prices": {} } }
```

- Trigger types: `city`, `festival`, `date`, `aqi`, `weather`, `price`. A trigger can appear with no change.
- `kind`: `meal`, `movement` or `cost` (same dish, new price). `meal` and `cost` carry `costFrom` and `costTo`.
- Store `snapshot` and send it back as `previous` next time, with the `days` used.
- Changes to report values, profile, swaps or options are not compared.
- Suppressed: `changed: false` and no changes.

## Expected from Amla's branch at merge

Read from `origin/feature/ai-health-infrastructure` at `3d07adc`. Prices and safety have adapters and mocks in `src/planning/`; profile and confirmed markers are validated by the `/plan` Lambda.

| Input | Shape | Adapter rule |
| --- | --- | --- |
| `GET /prices` | `{source, status: "live"\|"cached"\|"estimate", prices: {Food: {date, rate, marketCount, unitAssumed}}, records, fetchedAt, expiresAt}`; `rate` is INR/kg | `pricesAdapter.js`: any expired, invalid or unknown quote rejects the snapshot and uses catalogue estimates |
| User profile | `{diet, goal, city, age, weight, height, health}` | `city` must allow all three |
| Confirmed markers | `confirmed === true` and six numbers in `labs` order (`src/data.js`) | Anything else: no plan |
| Safety | `evaluateHealth(health, diet, exclude)` returns `{paused, blocked: Set, holdMovement, reasons}` | `safetyAdapter.js`: map to `{safetyBlocked: paused, blockedFoods: [...blocked], holdMovement}`; malformed input blocks every food and holds movement |

**`safetyBlocked` does not exist on Amla's branch.** It is this branch's internal name for `paused`. Missing or malformed safety data counts as blocked.

### Changes we need in Amla's code

- `GET /prices?city=pune|mumbai|delhi` for Mumbai and Delhi (it filters to Pune district today), echoing `city` in the response. Without a matching `city`, our adapter rejects Mumbai and Delhi prices.
- `validProfile` (`aws/api/account.js`) accepts only `city: "Pune"`.
- Her `/plan` validator rejects unknown keys in the body, `profile` and `options`; any new field needs adding there.

## Update 2026-12-20

On `release/winning-roadmap` the planner and main app are merged, by owner request including `/prices` and `/agent` configuration listed above as not ours. See [IMPLEMENTED.md](IMPLEMENTED.md).

# Implemented

## This branch

### Sign-in gateway and managed login (2026-12-20)

- Guest card: guest first, sign-in only when configured, short list of what an account adds and how sign-in is protected.
- `aws/template.yaml` (shared): Essentials tier, `ManagedLoginVersion: 2`, a default `ManagedLoginBranding`. `cfn-lint` passes; not deployed.
- Fixed the assistant's "Ask" button wrapping (`src/studio.css`). Health form, assistant, signed-in account and history checked in headless Edge with Cognito and the API faked.

### Release audit (2026-12-20)

- The app opens empty. Fictional profile and report load only from "Explore with fictional demo data" or the Report demo buttons.
- Account card polish; MIT `LICENSE`; `customHttp.yml` security headers; README and guides updated for the deployed planning API.
- Shared files edited: `src/main.jsx`, `src/Account.jsx`, `src/account.css`, `tests/run.cjs`.

### Winning roadmap on `release/winning-roadmap` (2026-12-20)

Branched from `feature/ai-health-infrastructure` (`5691d58`) with `feature/dynamic-planning-cloud` merged in. `backup/acer-health-engine` was not touched.

- **Integration:** plan Lambda ships the health safety files and uses `evaluateHealth`; meal swaps keep `rates`; partial reports; three-city local server and account profile.
- **Evaluator:** `tests/adversarial-eval.mjs`, 37/37, results in `eval-results.json`, shown on the planner dashboard.
- **Lock and undo:** `src/planning/replan.js` (locks), `src/planning/history.js` (undo, last valid plan).
- **Telemetry:** `observe()` in both planning Lambdas.
- **CI:** `.github/workflows/ci.yml`; `node aws/plan/sync.cjs --check`.
- **README:** rewritten for judges.
- **Checks:** `npm test` 16, `planning-cloud` 33, `planning-perf` 10, `planning-ui` 8, evaluator 37/37, build. All local with mocks. Nothing deployed.

### Task 10: pre-deploy hardening and deploy guide (2026-12-20)

- **DynamoDB timeouts:** get and put abort after 2 s in `aws/weather/index.js` and `aws/plan/cache.js`. A hung table costs about 4 s and the request still answers (tested with a stand-in SDK).
- **Weather Lambda would not have started:** it `require`d ES modules, which Lambda disables by default. It now uses `import()` and has a `package.json`. Reproduced and checked with `node --no-experimental-require-module`.
- **New:** `amplify.yml`, `Docs/DEPLOY_AND_MERGE.md` (deploy, smoke checks, merge runbook). No shared files changed.
- **Checked:** core copy has no drift; `cfn-lint` on `planning-cloud.yaml` passes; `planning-cloud` 30, `planning-perf` 9, `planning-ui` 6, `npm test` 9, build. The smoke-check payloads work against the local routes.
- **Trial merge** with Amla's `3d07adc` on a scratch copy: no conflicts, but five fixes are needed at merge; see the runbook.
- **Not run:** `sam validate`, `sam build`, any AWS deploy, the Amplify build.

### Task 9: performance, caching and failure tests (2026-12-20)

`tests/planning-perf.mjs` (`node tests/planning-perf.mjs`, about 15 s, mostly three real timeouts). Median on the development machine (Windows, Node 26, mocked AWS and feeds):

| Case | Median | Budget |
| --- | --- | --- |
| Cached `GET /weather` | 0.02 ms | 20 ms |
| `POST /plan` plain / cached model | 0.4 ms | 150 / 200 ms |
| `POST /plan` weekly budget | 6.6 ms | 500 ms |
| `POST /plan` re-plan diff | 0.6 ms | 400 ms |
| `POST /plan/substitute` rules | 0.04 ms | 50 ms |
| 30 concurrent `/plan`, three cities | 12 ms | 4000 ms |
| Open-Meteo / price / model timeouts | 5.5 / 5.0 / 4.0 s | |

These say nothing about Lambda cold starts or network time.

Fixed, all in `aws/plan/`:

- Expired model results in DynamoDB were still served until TTL deletion.
- One re-plan request could call the model twice.
- A user with exclusions could trigger a new paid call every 5 minutes.
- An object in place of a number or text in `/plan` input returned 500 instead of 400.

### Task 8: exercise, sky scene and planner views (2026-12-20)

| File | What it does |
| --- | --- |
| `src/planning/exercise.js` | Weather-aware routine, warm-up, cool-down and reasons |
| `src/planning/scene.js`, `ui/WeatherScene.jsx` | Theme, dawn/day/dusk/night and smog over the existing canvas |
| `src/planning/ui/` | `#planner` views and API client with on-device fallback |
| `src/planning/substituteRules.js` | Substitution rules shared by the Lambda and the browser |
| `src/planning/replan.js` | Applies exercise when a city is given |
| `tests/planning-ui.cjs` | Views in jsdom against the built bundle (run `npm run build` first) |

**Shared file edited:** `src/main.jsx` (import, hash check and reload, one footer link). No Vite config or `package.json` change.

### Nova 2 Lite generation and Task 7: substitution and quantities (2026-12-20)

| File | What it does |
| --- | --- |
| `aws/plan/bedrock.js` | Converse call with a forced tool, 4 s timeout, returns null on failure |
| `aws/plan/guard.js` | Checks model ingredients and text |
| `aws/plan/generate.js`, `substitute.js`, `cache.js` | Seasonal foods and festive recipe; food substitution; 24 h cache |
| `aws/plan/index.js` | `POST /plan/substitute`; generated data in `POST /plan` |
| `src/planning/` | Accept generated data; new `shoppingQuantities.js` |
| `aws/planning-cloud.yaml` | Route, `BedrockModelId`, IAM, cache access, 15 s timeout |
| `tests/planning-cloud.mjs` | Mocked-model, fallback, safety, substitute and quantity cases |

No shared files changed. **Never run against real Bedrock, DynamoDB or SAM.**

### Task 6: regional foods and Festival Mode (2026-12-20)

| File | What it does |
| --- | --- |
| `src/planning/regionalFoods.js` | Illustrative availability by region and season; `regionFoods()`, `applyRegion()` |
| `src/planning/festivals.js` | Seven festival menus; `allowedFestivals()`, `applyFestival()` |
| `src/planning/replan.js`, `optimizer.js` | Apply both to plain and optimized plans; `festival` trigger and regional reasons in diffs |
| `aws/plan/index.js` | Accepts all seven festivals and `previous.festival` |
| `aws/plan/sync.cjs`, `aws/plan/core/` | Include the two new modules |
| `tests/planning-cloud.mjs` | Availability, festival, safety, diff and route cases |

No shared files changed. The app UI still offers only Sankranti and Lohri and has no city selector.

### Task 5: budget and variety optimizer (2026-12-20)

| File | What it does |
| --- | --- |
| `src/planning/optimizer.js` | `optimize()` and `varietyPenalty()`; candidates come from `buildPlan` |
| `src/planning/replan.js` | `makePlan` uses the optimizer when a budget is set; price-driven swaps are attributed to price |
| `aws/plan/sync.cjs`, `aws/plan/core/` | Include `optimizer.js` |
| `tests/planning-cloud.mjs` | Budget, variety, safety, price-spike and route cases |

No shared files changed. `aws/plan/index.js` needed no edit.

### Task 4: re-planning and "what changed" (2026-12-20)

| File | What it does |
| --- | --- |
| `src/planning/replan.js` | `makePlan()` (moved from the Lambda) and `replan()`: triggers, reasons and cost changes on top of `diffPlans` |
| `aws/plan/index.js` | Optional `previous` in the request, `diff` in the response |
| `aws/plan/sync.cjs`, `aws/plan/core/` | Include `replan.js` |
| `tests/planning-cloud.mjs` | No-op, AQI, rain, temperature, price, city, date, suppressed and route cases |

No shared files changed. The app's "What changed?" panel still uses `diffPlans` in the browser.

### Task 3: standalone `/plan` Lambda (2026-12-20)

| File | What it does |
| --- | --- |
| `aws/plan/index.js` | `route(event, deps)` and `handler` for `POST /plan`; validation, server-side safety, server-side prices |
| `aws/plan/sync.cjs` | Copies the planner core into `aws/plan/core/`. Run before tests after editing `src/`, and before `sam build` |
| `aws/plan/core/`, `aws/plan/package.json` | Generated copies (commit them) and ESM package file |
| `aws/planning-cloud.yaml` | `PlanFunction`, `POST /plan`, `PricesApiUrl` parameter |
| `tests/planning-cloud.mjs` | Three-city, 400, suppression, price and file-parity cases |

No shared files changed. The frontend does not call this Lambda yet.

### Task 2: three-city weather (2026-12-20)

| File | What it does |
| --- | --- |
| `aws/weather/provider.mjs` | `forecast(now, request, city = "pune")`; adds humidity, rainfall, wind, PM2.5, PM10, `aqiAvailable` |
| `aws/weather/index.js` | 30 min fresh cache, 3 h stale fallback, `route()` with 400/503, refresh of all cities |
| `aws/planning-cloud.yaml` | Standalone stack: table, Lambda, `GET /weather`, 30 min schedule |
| `aws/weather/cities.mjs`, `aws/api/cities.mjs` | Generated copies of `src/planning/cities.js` |
| `aws/api/provider.mjs` | Generated copy of the provider |
| `scripts/sync.cjs` (shared) | Copies `cities.js` to both folders |
| `tests/weather.cjs` (shared) | Mock now matches the longer air-quality query |
| `tests/planning-cloud.mjs` | Forecast, cache, route and schedule cases |

`aws/template.yaml` is unchanged. It packages the same `weather/` folder, so it gets this code but keeps its 3 h schedule.

### Task 1: integration adapters (2026-12-20)

| File | What it does |
| --- | --- |
| `src/planning/cities.js` | Pune, Mumbai, Delhi: coordinates, region, time zone, festival ids; `getCity()` |
| `src/planning/pricesAdapter.js` | `getPrices(city)` with 5 s timeout, validation and catalogue fallback |
| `src/planning/safetyAdapter.js` | `toSafety(evaluation)`, fails closed |
| `src/planning/mocks.js` | `mockPrices()`, `mockEvaluation()` for tests and standalone runs |
| `tests/planning-cloud.mjs` | City, price and safety cases, including failures |

Not wired into the app or any Lambda yet. No shared files changed.

### Setup

| File | Change |
| --- | --- |
| `CLAUDE.md` | New: branch working rules |
| `Docs/PLAN_OVERVIEW.md`, `Docs/IMPLEMENTED.md`, `Docs/NEXT_STEPS.md` | New: tracking docs |
| `.gitignore` (shared) | Added `graphify-out/` |

## Inherited from `main` (`88795e1`)

| Area | Paths |
| --- | --- |
| Weather Lambda and provider | `aws/weather/index.js`, `aws/weather/provider.mjs` |
| Plan, agent, safety log, prices API | `aws/api/index.js`, `aws/api/prices.js` |
| Planner and meal rules | `src/planner.js`, `src/mealRules.js`, `src/data.js` |
| Budget, festivals, plan diff | `src/adapt.js` |
| Weather classification and scenes | `src/conditions.js`, `src/Seasons.jsx`, `src/WeatherCanvas.jsx`, `src/weatherEngine.js` |
| Shopping list | `src/shopping.js` |
| App shell and screens | `src/main.jsx`, `src/Start.jsx`, `src/Studio.jsx`, `src/planning/ui/` |
| Cloud | `aws/template.yaml`, `aws/local.cjs`, `scripts/sync.cjs` |

## Test status

2026-12-20, Windows, Node 26.14.0 (the README and Lambda runtime use Node 24).

- `node tests/planning-cloud.mjs`: **pass**, 30 PASS lines; `node tests/planning-ui.cjs` passes 6; `node tests/planning-perf.mjs` passes 8 (not part of `npm test` until merge).
- `aws/plan/` copied on its own outside the repo loads and answers.
- Live Open-Meteo call for all three cities: 7 days each with the new fields.
- `npm test`: **pass**, exit 0, 9 PASS lines.

Not run: Python browser tests (`tests/*.py`), any AWS deployment, the DynamoDB adapter. `aws/planning-cloud.yaml` is not validated: `sam`, `cfn-lint` and `aws` are not installed here.

## Architecture document (2026-12-20)

`Docs/ARCHITECTURE.md` added and linked from `README.md`. `README.md` and `SUBMISSION.md` no longer say the main stack is undeployed. Documentation only; nothing redeployed.

## Consumer app refactor (2026-12-20, branch `release/winning-roadmap`)

- One flow: sign-in or guest, a three-option start screen, one planner. `Plans.jsx`, `PlanningApp.jsx` and `WeatherScene.jsx` removed.
- Session survives reload (`sessionStorage` plus refresh); guest details cross the sign-in redirect.
- Retail price estimate and staples allowance in `src/pricing.js`; every price labelled.
- `.env` keys for local runs; recipe errors say why; model answers labelled `model` or `fallback-rules`.
- Demo tools need `?dev=1`.
- Dropped with the old screens: the routine library, the "suggested outdoor hour", report highlights and tips, the "Use sample weather" button, and Studio's "Check plan with API".
- Shared files changed (merge risk): `aws/api/{index,secrets,foodProvider}.js`, `aws/template.yaml`, `aws/local.cjs`, `scripts/sync.cjs`, `package.json`, and most of `src/`.

### AWS use

| Service | State |
| --- | --- |
| Amplify, API Gateway, Lambda | Live; the site calls both deployed APIs |
| Cognito, AccountData | Deployed and in the site build; sign-up not tested |
| DynamoDB, EventBridge | Live |
| Secrets Manager | Code reads it; secret or food keys missing (live `/recipes` returned 503) |
| Bedrock | Wired; the account block means rules answer |
| S3, Textract, ReportJobs, report Lambda | Declared only; off |
| Duplicates | Two weather Lambdas, two Forecasts tables, two `POST /plan` |

## Cross-account Bedrock wiring (2026-12-21)

- `src/bedrockClient.js`: assumes `BEDROCK_ROLE_ARN` with the external ID, caches the client and renews it 5 minutes before expiry. Used by both Lambdas.
- Model is `apac.amazon.nova-micro-v1:0` from ap-south-1. Both stacks deployed.
- Main template skips its own Bedrock IAM statements when a role ARN is set, and no longer emits an empty resource list.
- Shared files changed: `aws/api/agent.js`, `aws/api/package.json`, `aws/template.yaml`, `scripts/sync.cjs`, `src/planning/ui/Meals.jsx` (label), `tests/assistant.mjs`.
- **Live model answers do not work yet.** `sts:AssumeRole` returns `AccessDenied` for both Lambda roles, so rules answer. Our role policies simulate as allowed.

## Food API keys fixed (2026-12-21)

- Cause of the 503s: the secret `mausam-thali/api-keys` was not valid JSON (unquoted keys), so every key read failed and showed as `no_key`. Rewritten as JSON; the previous text is `AWSPREVIOUS`.
- `/recipes` now returns live Foodoscope data (Bearer header confirmed).
- USDA FoodData Central answers HTTP 400 to every data request, even for `DEMO_KEY`, while the key is accepted (a wrong key gets 403). `/nutrition` therefore returns 200 `{"status":"unavailable","reason":"provider_error","nutrients":null}`, which `Recipes.jsx` shows as "provider is unavailable".
- `Mint` has no exact USDA description in `aws/api/nutrition.js`, so it stays 404 until one is verified.
- Provider and secret failures are now logged (`event":"food"`). Shared files: `aws/api/foodProvider.js`, `aws/api/index.js`, `src/Recipes.jsx`, `tests/recipes.mjs`.

## Prices wired, swap tested (2026-12-21)

- `PricesApiUrl` on `mausam-thali-planning` = the main API base URL (no `/prices`). Plans still show estimates: data.gov.in has no Pune rows today (9 Maharashtra rows, 240 in all), so `/prices` returns `no_usable_quotes`. The key and filters are fine.
- USDA search still answers 400 for GET and POST alike (key accepted; even `DEMO_KEY` fails), so `nutrition.js` stays on GET and Mint stays 404.
- `tests/planning-ui.cjs` now covers the Swap button: the meal changes and cycles after three swaps. The button reads "↻ Swap"; there is no "1/3" counter.
- Main stack not redeployed: no code change since the last deploy.
- Hosting: the repo has only `amplify.yml` (Gen 1 build), no `amplify.jsonc`. No Amplify app exists in this AWS account, so the site is hosted from another account.

## Restored after the consumer refactor (2026-12-21)

The refactor had removed these old-app features. Compared with `5a6f620`:

- **Week plan** page and sidebar tab: 7-day strip, the chosen day's meals with hourly weather line, ingredients expander, recipes and nutrition, lock, `Swap n/3`, that day's movement, and Download weekly plan (`src/planning/ui/Week.jsx`).
- **Meal cards** (`MealCard.jsx`) shared by Today and Week plan: illustration, weather and serving line, Now / Up next, ingredients with price, recipes, lock, swap counter.
- **Today:** today's movement card and **Report highlights** with tips and "Who should I see?" (`Highlights.jsx`), plus "View week".
- **Move:** the **Routine library** (outdoor routines held back in poor air or weather).
- **Shopping:** Hindi and Marathi names, "x of y items bought" progress, Restore planned quantities.
- **Shopping row layout:** `planning.css` scoped its inputs under `.planner`, which the unified app no longer has. The rules are now global, with a one-row grid (name, stepper, Have, price) that wraps on phones.
- Still intentionally hidden (use `?dev=1`): preview hour, Simulate today, Plan studio, Evidence, demo data.
- Shared files touched: `src/main.jsx`, `Meals.jsx`, `Exercise.jsx`, `Shopping.jsx`, `planning.css`, `tests/planning-ui.cjs`.

## Log out (2026-12-21)

- Header shows **Log out** when signed in and **Sign in** for a guest (nothing in builds without accounts). Account view: the old "Sign out" is now "Log out".
- Log out revokes the refresh token, removes the stored user, remounts the app (clears in-memory state) and redirects through Cognito `/logout`, so the hosted session cookie ends too. Covered in `tests/account.mjs`.
- The live app client allows logout to `https://mausam-thali.amplify.app/`. `http://localhost:5173/` is not listed, so hosted logout from a local build would show a Cognito error page; add it to `LogoutUrl` only if local sign-in is needed.

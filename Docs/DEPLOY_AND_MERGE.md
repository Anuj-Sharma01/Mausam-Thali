# Deploy and merge guide

State on 2026-12-20: the planning stack answers at `https://9u1ao8c42c.execute-api.ap-south-1.amazonaws.com` (deployed by the team from another machine). It returned **no `Access-Control-Allow-Origin` header**, so a browser cannot call it until it is redeployed with `WebOrigin` set to the site address. The main app stack is not deployed.

## Before you deploy

- **The API has no login.** `/weather`, `/plan` and `/plan/substitute` are public. `/plan` can call Bedrock, which costs money. The stack limits it to 5 requests a second (burst 10). Set an AWS Budgets alert first, and delete the stack when the demo is over (`sam delete --stack-name mausam-thali-planning --region ap-south-1`).
- The model is `apac.amazon.nova-micro-v1:0`, called from ap-south-1 and possibly served elsewhere in APAC. No health values are sent to it.
- **Deploy both stacks before rebuilding the site.** An old planner rejects general (no report) plans, and the app then plans on the device.
- For the main stack pass `InferenceProfileId=apac.amazon.nova-micro-v1:0 ModelId= BedrockRegion=ap-south-1`: an existing stack keeps its previous parameter values. Both stacks take `BedrockRoleArn` and `BedrockExternalId`.
- Put `MANDI_KEY`, `USDA_API_KEY` and `FOODOSCOPE_API_KEY` in the secret `mausam-thali/api-keys`.
- You need SAM CLI and AWS credentials. The role's trust policy must name both Lambda execution roles.

## Deploy the backend (ap-south-1)

Run from the repository root.

```bash
node aws/plan/sync.cjs
sam validate --lint -t aws/planning-cloud.yaml --region ap-south-1
sam build -t aws/planning-cloud.yaml
sam deploy --guided --stack-name mausam-thali-planning --region ap-south-1
```

`sam deploy` takes no `-t`: it must use the built template in `.aws-sam/`. In the prompts, allow IAM role creation, and answer `y` to each "has no authentication" question.

| SAM parameter | Value |
| --- | --- |
| `WebOrigin` | The exact site origin, such as `https://main.d123.amplifyapp.com`, no trailing slash. The default is `http://localhost:5173`. |
| `PricesApiUrl` | The main stack's `ApiBase`, which serves `GET /prices`. Empty means estimates. |
| `BedrockModelId` | Keep `apac.amazon.nova-micro-v1:0`. It sets the Lambda's `BEDROCK_MODEL_ID`. |

## Smoke checks

Git Bash. `API` is the `ApiBase` output of the deploy.

```bash
API=https://xxxx.execute-api.ap-south-1.amazonaws.com
for c in pune mumbai delhi; do
  curl -s -o /dev/null -w "$c %{http_code} %{time_total}s\n" "$API/weather?city=$c"
done

curl -s "$API/weather?city=pune" > weather.json
node -e 'const w=require("./weather.json");console.log(JSON.stringify({confirmed:true,profile:{diet:"Veg",goal:"General health",city:"Pune"},values:[14,30,650,70,90,3],days:w.days}))' > plan.json
curl -s -X POST "$API/plan" -H "content-type: application/json" -d @plan.json |
  node -e 'const r=JSON.parse(require("fs").readFileSync(0));console.log("suppressed",r.suppressed,"days",r.plan.length,"seasonal",r.seasonal?.source)'

curl -s -X POST "$API/plan/substitute" -H "content-type: application/json" \
  -d '{"food":"Spinach","pantry":["Carrot"],"profile":{"diet":"Veg"},"safety":{"safetyBlocked":false,"blockedFoods":[]},"city":"Pune"}'
rm weather.json plan.json
```

Expect three `200` lines, `suppressed false days 7 seasonal model`, and a substitute. `fallback-rules` means the Bedrock call failed: look for `Bedrock call failed` in the Lambda logs (model access or IAM). Also check that the `Forecasts` table gains items, and that the weather schedule runs after 30 minutes.

## Deploy the site (Amplify Hosting)

1. Connect the repository and branch. Amplify reads `amplify.yml` (Node 22, `npm ci`, `npm run build`, `dist/`).
2. Set the environment variable `VITE_PLAN_API_BASE` to `ApiBase`, then build. Vite bakes it in, so a change needs a rebuild.
3. Redeploy the stack with `WebOrigin` set to the Amplify URL.
4. Open the site, continue as guest, skip, and check the plan shows "Planned by API".

No SPA rewrite is needed: the app routes with `#`. If path routes are added later, add a `200 (Rewrite)` rule to `/index.html` under **Hosting → Rewrites and redirects** (a console setting, not part of `amplify.yml`).

| Frontend variable | Meaning |
| --- | --- |
| `VITE_PLAN_API_BASE` | API for the planner views. Falls back to `VITE_API_BASE`. Empty means on-device rules. |
| `VITE_API_BASE` | The **main** stack's API only. Leave it unset until that stack is deployed. |

## Accounts (optional, `aws/template.yaml`)

Sign-in uses Cognito managed login (Essentials tier). Deploy with `EnableAccounts=true`, a region-unique `LoginPrefix`, `WebOrigin` as the site origin, and `CallbackUrl` and `LogoutUrl` as that origin plus `/`. Then set `VITE_API_BASE` and the `VITE_ACCOUNT_*` variables in Amplify and rebuild. Variable names are in [`aws/README.md`](../aws/README.md). Colours are edited under Cognito → Managed login → branding editor.

## Merge runbook

**Done on 2026-12-20 on `release/winning-roadmap`** for steps 1 to 6 (branched from `feature/ai-health-infrastructure` at `5691d58`), so merge that branch into `main` instead. Step 7 is unchanged and step 8, one template, is still open. The text below records what was needed.

Trial run on 2026-12-20 against `3d07adc`, on a scratch copy: git reported **no conflicts**, `npm test` and `planning-ui` passed, and the planning tests **failed** until steps 2–5 were applied. With them, all 30 passed.

### 1. Merge

```bash
git switch main && git pull
git merge --no-ff feature/dynamic-planning-cloud
npm ci
```

### 2. Add her safety files to the plan Lambda (the Lambda will not start without them)

`src/planner.js` now imports `healthSafety.js`. In `aws/plan/sync.cjs`, add to the file list, then run it and commit `aws/plan/core/`:

```js
    "healthSafety.js",
    "clinical-policy.json",
```

```bash
node aws/plan/sync.cjs
```

`npm test` does not run this script.

### 3. Carry her `rates` field through our meal swaps (otherwise shopping costs are wrong)

Her planner prices each ingredient in `meal.rates`, by position. Our swaps replace the ingredients and leave the old rates.

`src/planning/regionalFoods.js`, in the returned meal, after `cost:`:

```js
        ...(meal.rates && { rates: items.map((n) => prices[n]?.rate ?? foods[n].price) }),
```

`src/planning/festivals.js`, in `meals[2]`, after `cost:`:

```js
    ...(snack.rates && { rates: items.map((n) => prices[n]?.rate ?? foods[n].price) }),
```

Run `node aws/plan/sync.cjs` again.

### 4. Wire `evaluateHealth`

In `aws/plan/index.js`, import it, delete `noClinicalRules`, and use it as the default in `plan()` and `swapFood()`:

```js
import { evaluateHealth } from "./core/src/healthSafety.js";
// ({ evaluate = evaluateHealth, ...deps })
```

The planner views still send `health: { conditions: ["declared"] }` for their single "health restriction" checkbox, which pauses the plan. Replace that with her health form when the screens are joined.

### 5. Update three test expectations

The stand-in paused on any declared restriction. Her rules block the food and keep planning, which is correct. In `tests/planning-cloud.mjs`, replace the two `allergies: ["peanut"]` and the one `allergies: ["sesame"]` that expect a suppressed plan with `["unmappable item"]`, which her rules also pause on.

### 6. Three cities in her code

- **`aws/local.cjs`**: `/weather` is matched exactly, so `?city=` misses it. Replace the `/weather` branch with:

  ```js
  const at = new URL(req.url, "http://127.0.0.1");
  if (at.pathname === "/weather")
    return res.end(JSON.stringify(await resolveWeather({ cache, city: at.searchParams.get("city") || "pune" })));
  ```

- **`validProfile`** (`aws/api/account.js`): `b.city !== "Pune"` rejects Mumbai and Delhi accounts. Use `!["Pune", "Mumbai", "Delhi"].includes(b.city)`.
- **`GET /prices`** ignores `?city=` and returns Pune prices with no `city` field. Our adapter therefore uses estimates for Mumbai and Delhi. For real prices there, `aws/api/prices.js` must fetch that city and echo `city` in the reply. Echoing `"Pune"` alone changes nothing.

### 7. The shared type check

`assess()` in `src/planner.js` compares a value before checking its type, so an object in `values` throws (500). Our `/plan` rejects non-numbers first. Her `/plan` catches it and returns 400, so nothing is broken today. If you fix the core, test `typeof value !== "number"` before the comparisons, then sync.

### 8. One template

Fold `aws/planning-cloud.yaml` into `aws/template.yaml`:

- `Forecasts` and `Api` already exist there. Keep one of each. Her `Api` adds auth and more CORS methods; keep hers.
- Replace `PuneWeather`'s schedule `rate(3 hours)` with `rate(30 minutes)`.
- Copy `PlanFunction` and the `PricesApiUrl` and `BedrockModelId` parameters. Delete the `Plan` event from `Planner`, so only one function owns `POST /plan`.
- Do not set `PricesApiUrl` with `!Ref Api` inside the template: that makes a circular dependency. Pass it as a parameter on a second deploy.
- Deploy this as the one stack and delete `mausam-thali-planning`.

**Decide first:** her `/plan` loads cached USDA nutrition records for `options.nutritionFoods` and passes them to the planner. Ours accepts the field but does not load them, so taking over `/plan` drops nutrient-backed swaps. Either port that block (her `cachedNutrition` needs her table and a read permission) or leave `/plan` with `Planner` and move only `/plan/substitute`.

### 9. Check and finish

```bash
node aws/plan/sync.cjs
git status --short          # commit any core/ changes
npm test
node tests/planning-cloud.mjs
node tests/planning-perf.mjs
node tests/planning-ui.cjs
sam validate --lint -t aws/template.yaml
```

Then add the three `planning-*` tests and `node aws/plan/sync.cjs` to `npm test`.

# Mausam Thali | Winter Hacks 2026

Weather-aware Indian meal planning that explains its changes and fails closed on health information.

**Live demo:** https://mausam-thali.amplify.app/

**Live planning API:** `https://9u1ao8c42c.execute-api.ap-south-1.amazonaws.com` (try [`/weather?city=pune`](https://9u1ao8c42c.execute-api.ap-south-1.amazonaws.com/weather?city=pune))

**Food and fitness guidance, not medical advice.** Prototype only. Use fictional data. Sample reports, clinic listings and catalogue prices are fictional or illustrative.

## Problem

A household's food plan has to cope with the day's weather and air, what is in season, a budget, allergies and festivals. Recipe lists ignore most of that, and a chatbot that invents an answer can put a forbidden ingredient on the plate.

## Solution

- A seven-day plan built by **deterministic rules** for Pune, Mumbai and Delhi, with portions, a shopping list, budget fitting and weather-aware movement.
- **Amazon Bedrock (Nova Micro) only proposes** seasonal produce, a festival dish or a substitute. Every answer is checked against the food catalogue, diet and exclusions; anything else is discarded and the rules answer instead. No health value is sent to the model.
- A re-plan shows **what changed and why**. Meals can be **locked**, and the last change can be **undone**.
- Allergies, exclusions and safety pauses outrank preferences, budgets, festivals and locks.

The app opens on sign-in, with **Continue as Guest**. Then choose: use a blood report, enter health details, or skip and plan. Add `?dev=1` to the address for fictional demo data, sample reports and diagnostics.

There is one planner, for Pune, Mumbai and Delhi. The old `/#planner` page is gone.

## Architecture

Two SAM stacks, both deployed in ap-south-1. Full workflows, AWS topology, endpoints, data boundaries and cost guardrails: [`Docs/ARCHITECTURE.md`](Docs/ARCHITECTURE.md).

```mermaid
flowchart LR
  U[Browser: React on Amplify Hosting]
  subgraph planning[Stack: aws/planning-cloud.yaml]
    A[HTTP API] --> W[Weather Lambda]
    A --> P[Plan Lambda: rules and safety checks]
    E[EventBridge: every 30 min] --> W
    W --> D[(DynamoDB: forecasts and model cache)]
    P --> D
    P -- checked proposals only --> B[Amazon Bedrock Nova Micro APAC, ap-south-1]
  end
  subgraph main[Stack: aws/template.yaml]
    M[HTTP API] --> F[Planner Lambda: plan, assistant, prices, recipes, nutrition]
    M --> R[Report processing with Textract, optional]
    C[Cognito, optional]
  end
  U --> A
  U --> M
  W --> O[Open-Meteo forecast and air quality]
  F --> G[Agmarknet, USDA, Foodoscope]
  planning --> L[CloudWatch Logs: one telemetry line per request]
```

Each request logs `requestId, route, statusCode, durationMs, source, errorCode`, and nothing from the request body.

## Data sources and attribution

| Data | Source | Notes |
| --- | --- | --- |
| Weather | [Open-Meteo](https://open-meteo.com/) ([terms](https://open-meteo.com/en/terms)) | Fetch time shown. Stale after 45 minutes, refused after 3 hours. |
| Air quality | Open-Meteo, from [CAMS](https://atmosphere.copernicus.eu/) | Shown as unavailable when missing. |
| Wholesale prices | [Agmarknet via OGD India](https://data.gov.in/apis/9ef84268-d588-465a-a308-a864a43d0070), [government data licence](https://data.gov.in/government-open-data-license-india) | Pune only. Needs an API key. Otherwise catalogue estimates, labelled as such. |
| Nutrients | [USDA FoodData Central](https://fdc.nal.usda.gov/) | Main app only, needs an API key. |
| Recipes | Foodoscope | Optional, needs an API key. |
| Allergen and product wording | [FDA](https://www.fda.gov/food/buy-store-serve-safe-food/food-allergies-what-you-need-know), [NIH ODS](https://ods.od.nih.gov/factsheets/WYNTK-Consumer/), [NIDDK](https://www.niddk.nih.gov/health-information/kidney-disease/chronic-kidney-disease-ckd/healthy-eating-adults-chronic-kidney-disease) | Context for conservative limits, **pending clinician review**. |
| Food catalogue, dishes, prices, weights, festival menus | Written by the team | Illustrative, not verified nutrition data. |

Bundled dependency licences are in `THIRD-PARTY-NOTICES.txt`. This repository is released under the [MIT Licence](LICENSE).

## Measured evidence

From [`Docs/eval-results.json`](Docs/eval-results.json), recorded 2026-12-20: a **local run with Bedrock and data feeds mocked**. Reproduce with `node tests/adversarial-eval.mjs`.

| Measure | Result |
| --- | --- |
| Adversarial fixtures passed | 37 / 37 |
| Hard-constraint violations | 0 |
| Accepted plans passing the schema check | 18 / 18 |
| Fixture latency, median / slowest | 1.1 ms / 28 ms |

The fixtures cover allergies (5), contradictory preferences (5), weather data (5), budgets (3), bad model output (6), prompt injection (5) and clinical requests (8). Writing them showed that a declared medication does not pause planning: by policy the plan is left unchanged and the health form says interactions are unknown.

Local handler timings from `node tests/planning-perf.mjs` (same day, mocked): `/plan` about 1 ms, with a weekly budget about 9 ms, 30 simultaneous plans about 23 ms. Model, weather and database timeouts cut off at about 4, 5.5 and 2 seconds. **None of these are deployed latencies**, and no user testing has been done.

### From the deployed stack

Excerpt of one CloudWatch telemetry line, as recorded by the team on 2026-12-20:

```json
{"durationMs": 2424, "source": "fallback-rules"}
```

The model did not supply that answer, so the deterministic rules did. The log line carries no health values, report data or prompt.

## Deploy and tear down

Needs SAM CLI and AWS credentials. The model is called through a role in a second AWS account (`BedrockRoleArn`, `BedrockExternalId`). **The planning API has no login and `/plan` can call a paid model: set an AWS Budgets alert first.**

```bash
# Planning stack. WebOrigin is the site's exact address, no trailing slash.
node aws/plan/sync.cjs
sam build -t aws/planning-cloud.yaml
sam deploy --stack-name mausam-thali-planning --region ap-south-1 --resolve-s3 \
  --capabilities CAPABILITY_IAM --parameter-overrides WebOrigin=https://YOUR-APP.amplifyapp.com

# Main app stack (parameters in aws/README.md)
npm run sync
sam build -t aws/template.yaml
sam deploy --guided --stack-name mausam-winter-demo --region ap-south-1

# Tear down
sam delete --stack-name mausam-thali-planning --region ap-south-1
sam delete --stack-name mausam-winter-demo --region ap-south-1
```

Set `VITE_PLAN_API_BASE` to the planning stack's `ApiBase` before building the site. Set `VITE_API_BASE` only to the **main** stack's `ApiBase`: the planning stack has no prices, assistant or recipe routes. Parameters, smoke checks and Amplify steps: [`Docs/DEPLOY_AND_MERGE.md`](Docs/DEPLOY_AND_MERGE.md).

## Honest limitations

- **No real Nova Micro answer has been confirmed**; the live log above shows the fallback. The main app stack is deployed; a full sign-up, the cloud assistant and cloud report processing have not been verified. When the model is not enabled, throttled, slow or wrong, the deterministic rules answer and the response says `fallback-rules` or `rules`.
- The APAC inference profile may serve model requests from outside India.
- Meal costs are estimates for one person. Live mandi rates (Pune only) are wholesale, so 50% is added; each cooked meal adds ₹5 for oil, salt and spices. Both figures are assumptions in `src/pricing.js`.
- Undo goes back one step within a city. Locks and undo are not saved across a reload.
- `POST /plan` exists in both stacks. Only the main stack's version uses USDA evidence for swaps.
- No household size, cooking time or leftovers planning.
- Allergy filtering works on named catalogue ingredients. It cannot guarantee safety.

## Start here

Double-click Mausam-Thali-Offline.html for a self-contained copy that runs on sample weather. It opens empty; `?dev=1` offers fictional data. Delete my data clears the tab.

For development use Node 24 and npm. From the folder containing package.json run these commands.

```sh
npm ci
npm test
npm run dev
```

Open the Vite URL. Weather comes from the API, else Open-Meteo, else sample data labelled as sample. Preview hour and Simulate today appear only with `?dev=1`.

For a local API, copy `.env.example` to `.env`, add any provider keys, and run `npm run api`. In a second terminal set `VITE_API_BASE=http://127.0.0.1:8787` in `.env.local` and run `npm run dev`. The local server's cache is in memory and clears on restart. See [AWS setup](aws/README.md) for deployment.

## Optional accounts and history

Open Guest in the header to continue locally or sign in through Cognito. Guest reports do not transfer into an account. The account screen has separate permissions for profile and history storage, report processing and AI. No permission is granted by signing in. After opting in, select profile sections to save or open Health History, enter a measurement date and save confirmed values. History excludes demo reports. The six charts show measurements in the planner’s canonical units. A change in a number carries no clinical interpretation.

Withdrawal blocks future use without erasing earlier records. Delete individual entries or use Delete all application health data. A failed deletion can be retried after signing back in. Clear local session forgets the current tab. Sign out also requests hosted logout. Refresh returns to guest mode. See [account configuration](aws/README.md#optional-cognito-accounts).

## Main app internals

![Main app cloud architecture](architecture.svg)

| Area | Ownership and behavior |
| --- | --- |
| UI | React and Vite, JavaScript, CSS, inline SVG assets and Canvas. src/main.jsx owns ephemeral state. src/Studio.jsx hosts the assistant. src/assistant.js checks planner eligibility and produces previews. |
| Rules | src/planner.js checks the report values; a partial report plans from what it has. src/mealRules.js selects each scheduled dish. src/adapt.js applies exclusions, festival choices and a weekly spending limit. src/shopping.js builds a cart and text export. |
| Cloud | scripts/sync.cjs copies the deterministic modules into aws/api/core before tests or deployment. Edit src, then sync. aws/weather and aws/api contain Lambda entry points. |
| Safety | src/safety-policy.json contains prototype cutoffs for the canonical units in src/data.js. They are PROTOTYPE, NOT CLINICAL. User ranges change status labels independently. Invalid values, a report with no values and serious demo flags stop planning. |
| Assistant | Studio uses eleven read-only planner tools. Local phrase matching supports English and selected Hindi, Marathi and Hinglish phrases. It can miss risks and is unsuitable for triage. Optional Amazon Bedrock Converse selects one tool from structured arguments. Planner rules supply the answer even on access denial. Changes require a fresh preview and confirmation. |

## How to test the logic

An ordinary sample with high AQI should keep 28 of 28 meals. A cold morning at the sample breakfast should preserve 27. An in-range report plus Lohri replaces today's snack only. Any flagged report blocks festival sweets. The escalation demo suppresses meals, movement and shopping even when a festival is selected. A medication question produces a fixed response without Bedrock.

Each editable meal has three candidate preparations. The planner computes the cheapest allowed alternative for each slot, sorts the savings and changes only as many slots as necessary. For example, a ₹12 shortfall with potential savings of ₹9, ₹5 and ₹2 uses the first two swaps. This minimizes edits against the default plan for independent slots. Manual swaps stay pinned. It does not optimize nutrition, package sizes or the exact remaining change. For M slots and fixed menu sizes this uses O(M log M) time and O(M) extra space. The comparison scans O(M) slots. It compares successive complete plans, skipping unconfirmed reports.

The shopping list estimates one person's quantities. Prices round up per ingredient per meal. Manual quantity edits scale that estimate in the cart and export. They do not change portions or the full-week budget target. A meal change resets cart overrides. Catalogue prices are illustrative. Matched wholesale observations show their dates. Nutrients, dishes and weights are hand-authored examples. Ingredient exclusions filter named items only and cannot guarantee allergy safety. The catalogue is a winter demo with weather-driven preparations, not a year-round inventory.

## Validation

npm test syncs the Lambda core, builds dist and the portable HTML, then runs Node and bundled React tests. CI also runs `node aws/plan/sync.cjs --check`, `tests/planning-cloud.mjs`, `tests/planning-perf.mjs`, `tests/planning-ui.cjs` and `tests/adversarial-eval.mjs`. Browser checks require Python Playwright with Chromium. Set CHROMIUM_PATH to use a specific Chromium executable.

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
python tests/meals.py
python tests/studio.py
```

With both local servers running, set DEMO_URL to the Vite URL and rerun tests/studio.py for connected checks. scripts/walkthrough.py uses Playwright and ffmpeg to generate a one-minute captioned local walkthrough in the parent folder.

## Limits and credits

Choose local text processing for digital PDFs and local English OCR for scans or JPEG/PNG photographs. Files are limited to 8 MB, ten pages and 20 megapixels per photo. Review the source lines and confirm the values; results that were not found stay blank. Ambiguous results require manual entry. The portable build embeds the OCR assets, which increases its size. Optional [authenticated Textract processing](aws/reports/README.md) is disabled by default. CSV requires the exact headers and units in public/samples/winter.csv. Reference ranges are editable, units are fixed to avoid silent conversions. Six illustrative clinics are available, three shown initially. Call and 24-hour share are inactive simulations. The offline guest build keeps planner data in memory. The optional Cognito hosted login has its own session cookies. This prototype requires clinical, privacy and security review before any real use.

Weather and air quality use [Open-Meteo](https://open-meteo.com/) and [CAMS](https://atmosphere.copernicus.eu/) when enabled. Review [terms and attribution](https://open-meteo.com/en/terms) before publishing. Optional price feed uses [Agmarknet via OGD India](https://data.gov.in/apis/9ef84268-d588-465a-a308-a864a43d0070) under the applicable [government data licence](https://data.gov.in/government-open-data-license-india). Verify commodity spellings, date, units and coverage against actual Pune records before presenting live prices. See THIRD-PARTY-NOTICES.txt for bundled dependencies.

See [DEMO.md](DEMO.md) and [SUBMISSION.md](SUBMISSION.md) for the recording plan and a draft writeup.

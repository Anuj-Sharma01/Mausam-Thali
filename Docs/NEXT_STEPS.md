# Next steps

## Tasks, in order

- [x] 1. Adapters, mocks and test harness (`src/planning/`, `tests/planning-cloud.mjs`)
- [x] 2. City support, 30 min refresh, stale fallback (`aws/weather/`; copy `src/planning/cities.js` in, as the Lambda packages only its own folder)
- [x] 3. `/plan` Lambda and standalone stack (`aws/plan/`, `aws/planning-cloud.yaml`)
- [x] 4. Re-plan on weather, AQI or price change, with "what changed"
- [x] 5. Cost and variety optimizer
- [x] 6. Regional and seasonal foods, regional festivals
- [x] 7. Pantry substitution (Bedrock with rules fallback) and quantity management
- [x] 8. Exercise recommendations and animations
- [x] 9. Performance, caching and failure tests
- [x] 10. Deployment readiness and merge guide ([DEPLOY_AND_MERGE.md](DEPLOY_AND_MERGE.md))
- [ ] 11. Deploy and run the smoke checks (needs AWS CLI, SAM CLI and credentials)

## Before submission

- [ ] Deploy and run the smoke checks (task 11), then put the URL in `README.md`
- [ ] Confirm one real Nova 2 Lite call (`source: nova-2-lite` in the telemetry line)
- [ ] Set an AWS Budgets alert
- [ ] Ask Amla whether a declared medication should pause planning
- [x] Add a LICENSE file (MIT, added 2026-12-20)
- [ ] Redeploy the planning stack with `WebOrigin` set to the Amplify URL (no CORS header on 2026-12-20)
- [ ] Optional: deploy accounts (`aws/template.yaml`) and set the branding colours
- [ ] Put the Amplify URL in place of `LIVE_APP_URL` in README.md
- [ ] Record the demo video and submit

## Merge checklist

- [ ] Merge `feature/ai-health-infrastructure` into `main` first
- [ ] Merge `main` into this branch (no rebase: the branch is already on the remote)
- [ ] Move the `POST /plan` route to `aws/plan/`, keeping all of Amla's input validation, rate limits and health checks
  - [ ] Add `src/healthSafety.js` and `src/clinical-policy.json` to `aws/plan/sync.cjs`
  - [ ] Pass `evaluateHealth` as `evaluate` (replaces `noClinicalRules`); check the profile with `validHealth`
  - [ ] Port her cached nutrition lookup for `options.nutritionFoods` (accepted and unused today)
  - [ ] Rate limiting: the new stack has only API Gateway throttling
- [ ] Fold `aws/planning-cloud.yaml` into `aws/template.yaml`
- [ ] `src/services.js` does not send `?city=`, rejects any city but Pune and ignores `stale`; add city selection and show staleness
- [ ] Point the app's budget control at the optimizer (today "Check plan with API" reports a mismatch when a budget is set)
- [ ] Offer the seven city festivals and show `regional` reasons in the UI; verify the availability table against a real source
- [ ] Replace the `#planner` demo inputs with the real Profile, report and `evaluateHealth`; keep the `main.jsx` hash check and footer link when resolving conflicts
- [ ] Add `tests/planning-ui.cjs` and `tests/planning-perf.mjs` to `npm test`
- [ ] At merge: follow the runbook in [DEPLOY_AND_MERGE.md](DEPLOY_AND_MERGE.md); five fixes are needed before the planning tests pass
- [ ] `assess()` in `src/planner.js` compares a value before checking its type; her routes need the same guard or the core fix
- [ ] After deploy: confirm Bedrock model access, the IAM policy and one real generation; have someone review generated recipes
- [ ] `aws/local.cjs` matches `/weather` only without a query string; route it through `route()` in `aws/weather/`
- [ ] Accept all three cities in `validProfile`, price filtering and `src/services.js`
- [ ] Replace mocks with her `/prices`, profile, markers and `evaluateHealth()`
- [ ] Add `node tests/planning-cloud.mjs` to `npm test`
- [ ] Reconcile Amla's meal swap and recipe features with pantry substitution
- [ ] Run `npm test` with both branches' tests, then check the UI by hand

## After the consumer app refactor (2026-12-20)

- [ ] Add the three provider keys to Secrets Manager
- [ ] Deploy both stacks, then rebuild the site
- [ ] AWS Support case for the Bedrock `Operation not allowed` block
- [ ] On the live site: sign up, reload, wait past 30 minutes, sign out
- [ ] Check the 50% retail markup and ₹5 staples figures against local shop prices
- [ ] Confirm Foodoscope accepts the `Bearer` header once a key exists

## Bedrock role (2026-12-21)

- [ ] Amla: the trust policy of `arn:aws:iam::926827998209:role/MausamThaliBedrockRole` must allow these principals with `sts:ExternalId` = `mausam-thali-bedrock-2026`:
  - `arn:aws:iam::513774290365:role/mausam-thali-planning-PlanFunctionRole-9cQQu5BZS322`
  - `arn:aws:iam::513774290365:role/mausam-winter-demo-PlannerRole-XVzdBPcSZUpd`
- [ ] Then re-test `/plan`, `/plan/substitute` and `/agent`. No redeploy is needed.
- [ ] Set `PricesApiUrl` on the planning stack (empty now, so plan costs are estimates)
- The AWS Support case for this account's Bedrock block is only needed if the cross-account route is dropped.

- [ ] Retry USDA `/nutrition` later (upstream 400s on 2026-12-21). Then verify a Mint description (likely `Spearmint, fresh`) and add it to `aws/api/nutrition.js`.

- [ ] Re-check `/prices` later in the day: Pune rows may appear in the data.gov.in feed
- [ ] Find which AWS account hosts the Amplify app, to set `VITE_*` variables there

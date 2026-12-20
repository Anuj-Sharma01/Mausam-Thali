# Mausam Thali: architecture

Branch `release/winning-roadmap`, 2026-12-20. Source of truth: [`aws/template.yaml`](../aws/template.yaml), [`aws/planning-cloud.yaml`](../aws/planning-cloud.yaml), `aws/` and `src/`.

Live site: https://mausam-thali.amplify.app/

## Status

| Part | State on 2026-12-20 |
| --- | --- |
| Planning stack `mausam-thali-planning` (ap-south-1) | Deployed. `/weather` and `/plan` answered for Pune, Mumbai and Delhi, with CORS for the live site. |
| Main stack `mausam-winter-demo` (ap-south-1) | Deployed. `/weather` and `/prices` answer, `/profile` refuses callers without a token, and the site build carries its Cognito settings. A full sign-up and sign-in was not tested for this document. |
| Amazon Bedrock (Nova Lite, us-east-1) | **Wired, but no real model answer yet.** Calls fail with `ValidationException: Operation not allowed`, an account-level block, so the deployed planner answers with `fallback-rules`. |
| Cloud report processing | Optional in the template. The live site build has no report API address. |
| Live mandi prices | `/prices` currently returns catalogue estimates. |

# 1. Workflow architecture

## 1.1 First visit

```mermaid
flowchart TD
  A["Sign-in screen"] -->|"Continue as Guest"| C{"How would you like to start?"}
  A -->|"Sign in: Cognito Managed Login, PKCE"| C
  C -->|"A"| R["Blood report: upload or type, then confirm"]
  C -->|"B"| P["Health details and preferences"]
  C -->|"C"| G["Diet, city, foods to avoid, condition tick"]
  R --> PL["One planner"]
  P --> PL
  G --> PL
```

- Sign-in tokens are kept in `sessionStorage`: a reload keeps the session, closing the tab ends it. Expired access tokens are renewed with the refresh token.
- What a guest typed is carried through the sign-in redirect and saved to the account only after they agree.
- With no report values the plan is labelled **General plan**. Partial or unconfirmed values, serious values and declared restrictions that pause planning still give no plan.
- Guest data does not survive a reload.

## 1.2 Weather-aware planning

```mermaid
flowchart TD
  A["Choose city: Pune, Mumbai or Delhi"] --> B["GET /weather"]
  B --> C{"Cache for today"}
  C -->|"under 30 min"| D["Return cached forecast"]
  C -->|"older"| E["Fetch Open-Meteo"]
  E -->|"fails, cache under 3 h"| S["Return cache marked stale"]
  D --> F["Browser posts forecast and confirmed inputs to POST /plan"]
  E --> F
  S --> F
  F --> G{"Health and safety check"}
  G -->|"paused or invalid"| H["No personalised plan: review reasons shown"]
  G -->|"clear"| I["Season, region, diet and exclusion rules"]
  I --> J{"Bedrock Nova Lite proposal"}
  J -->|"passes every check"| K["Use seasonal produce and festival dish"]
  J -->|"error, timeout or unsafe"| L["fallback-rules"]
  K --> M["Seven-day plan, budget fit, movement, shopping list"]
  L --> M
  M --> N["Lock a meal, substitute a food, change inputs"]
  N -->|"re-plan with a list of changes"| F
  N -->|"Undo last change"| M
```

- The browser fetches the forecast and sends it to `/plan`; the Plan Lambda does not call the weather service.
- If the weather API fails, the browser tries Open-Meteo directly, then clearly labelled sample data. If `/plan` fails, the same rules run on the device.
- `POST /plan/substitute` follows the same pattern: rules pick the safe candidates, the model may only choose among them.
- Undo goes back one step within a city, and is refused if it would break a current restriction. Locks and Undo are not kept across a reload.
- The app sends the profile, health restrictions (never medicines or supplements) and report values to `POST /plan`. A profile that pauses planning is never sent.
- Recipes are a per-meal swap applied in the browser. The main stack's `POST /plan` is no longer called by the app.

## 1.3 Safety and verification

Safety **fails closed**: missing or malformed safety data means no personalised plan.

```mermaid
flowchart LR
  subgraph runtime["At run time, on every request"]
    V["Schema and size validation"] --> H["evaluateHealth: allergies, exclusions, diet, pauses"]
    H --> R["Deterministic plan from the food catalogue"]
    M["Model output"] --> G["Guard: catalogue ingredients only, diet, exclusions, no health claims"]
    G -->|"rejected"| R
    G -->|"accepted"| R
    R --> U["Shown to the user"]
  end
  subgraph tests["Before release, offline"]
    T["37 adversarial fixtures, mocked model and feeds"] -->|"attack the real handlers"| V
  end
```

A rejected proposal is discarded and the rules alone decide.

- **Hard constraints** (allergies, exclusions, diet, safety pauses) outrank preference, budget, festival and locks.
- **Model text** must be plain English, name no food outside its checked ingredient list, and make no medical claim. Limits: 8 ingredients, 6 steps.
- **Prompts** carry city, season, festival, diet and food names. No report value or health entry is sent by the planning stack.
- **The 37/37 result is a test run, not a runtime filter.** `node tests/adversarial-eval.mjs` reports 37/37 fixtures passed, 0 hard-constraint violations and 18/18 accepted plans schema-valid, with Bedrock and data feeds mocked. Details: [`eval-results.json`](eval-results.json).
- The clinical limits are conservative prototype rules, **pending clinician review**. This is food and fitness guidance, not medical advice.

# 2. Technical architecture

## 2.1 System topology

```mermaid
flowchart TB
  subgraph web["AWS Amplify Hosting"]
    SPA["React + Vite SPA: mausam-thali.amplify.app"]
  end
  subgraph plan["mausam-thali-planning, ap-south-1"]
    PAPI["HTTP API: public"]
    PW["Weather Lambda"]
    PF["PlanFunction Lambda"]
    PT[("Forecasts: weather and model cache")]
    PE["EventBridge: every 30 min"]
  end
  subgraph main["mausam-winter-demo, ap-south-1"]
    MAPI["HTTP API with JWT authorizer"]
    AS["AccountService Lambda"]
    PL["Planner Lambda"]
    MW["PuneWeather Lambda"]
    AD[("AccountData")]
    DD[("DemoData")]
    MT[("Forecasts")]
    E3["EventBridge: every 3 h"]
    E1["EventBridge: daily"]
    COG["Cognito user pool: Essentials, Managed Login v2"]
    SM["Secrets Manager: provider keys"]
  end
  NOVA["Amazon Bedrock Nova Lite, us-east-1"]
  OM["Open-Meteo"]
  EXT["Agmarknet, USDA, Foodoscope"]

  SPA -->|"VITE_PLAN_API_BASE"| PAPI
  SPA -->|"VITE_API_BASE"| MAPI
  SPA -->|"VITE_ACCOUNT_*: OAuth2 and OIDC with PKCE"| COG
  PAPI --> PW
  PAPI --> PF
  PE --> PW
  PW --> PT
  PW --> OM
  PF --> PT
  PF --> NOVA
  MAPI -.->|"validates tokens from"| COG
  MAPI --> AS
  MAPI --> PL
  MAPI --> MW
  AS --> AD
  PL --> DD
  PL --> AD
  PL --> SM
  PL --> EXT
  MW --> MT
  MW --> OM
  E3 --> MW
  E1 --> PL
```

All Lambdas run Node.js 24. The two stacks have separate `Forecasts` tables. Both write logs to CloudWatch.

**Optional parts of the main template**, not shown above:
- **Cloud assistant:** Planner calls Bedrock only if `ModelId` or `InferenceProfileId` is set (default empty; the deployed value is not recorded in the repo). The model only picks one of the planner's tools; it does not write recommendations.
- **Cloud reports** (`EnableCloudReports=true`): a second HTTP API, `ReportProcessor` Lambda, private encrypted S3 bucket, `ReportJobs` table and Textract. By default reports are read in the browser.

### Frontend build variables

Vite bakes these in, so a change needs an Amplify rebuild.

| Variable | Points to | If empty |
| --- | --- | --- |
| `VITE_PLAN_API_BASE` | Planning stack `ApiBase` | Uses `VITE_API_BASE`, else rules on the device |
| `VITE_API_BASE` | Main stack `ApiBase` | Main app runs on the device |
| `VITE_ACCOUNT_ISSUER`, `VITE_ACCOUNT_CLIENT`, `VITE_ACCOUNT_DOMAIN` | Stack outputs for Cognito | Sign-in is hidden |
| `VITE_ACCOUNT_CALLBACK`, `VITE_ACCOUNT_LOGOUT` | Site origin plus `/` | The site origin |
| `VITE_REPORT_API` | `ReportApiBase` | No cloud report processing |

## 2.2 API endpoints and authentication

**Public** means no login: anyone who has the address can call it.

| Stack | Method and route | Lambda | Auth |
| --- | --- | --- | --- |
| Planning | `GET /weather` | Weather | Public |
| Planning | `POST /plan`, `POST /plan/substitute` | PlanFunction | Public |
| Main | `GET /weather` | PuneWeather | Public |
| Main | `POST /plan` | Planner | Public |
| Main | `GET /prices`, `GET /recipes`, `GET /recipes/{id}`, `GET /nutrition` | Planner | Public |
| Main | `POST /agent`, `GET` and `DELETE /safety-log` | Planner | Public; needs a random session ID as bearer value |
| Main | `POST /account/agent`, `GET` and `DELETE /account/safety-log` | Planner | JWT; AI consent for the assistant call |
| Main | `GET`, `PUT`, `DELETE /profile` | AccountService | JWT |
| Main | `GET`, `POST /history`, `DELETE /history/{id}` | AccountService | JWT |
| Main | `GET`, `PUT /consent` | AccountService | JWT |
| Main | `DELETE /account/data` | AccountService | JWT |
| Report API (optional) | `POST /reports`, `POST /reports/{id}/start`, `GET`, `DELETE /reports/{id}` | ReportProcessor | JWT |

JWT routes need the `openid` scope from the Cognito app client. AccountService also checks issuer, client, token type and expiry itself. Saving or reading profile and history also needs history consent.

## 2.3 DynamoDB tables and data boundaries

All tables are on-demand (`PAY_PER_REQUEST`).

| Table (stack) | Holds | Owner and boundary | Expiry |
| --- | --- | --- | --- |
| `Forecasts` (planning) | City forecasts; checked model answers | Shared public data, no user identifiers | Forecasts 3 h; model answers 24 h |
| `Forecasts` (main) | City forecasts | Shared public data | 3 h |
| `DemoData` (main) | Price and nutrition cache, rate counters, anonymous assistant decisions | Sessions are stored as a hash; no prompt text in counters | Set per item; decisions 24 h |
| `AccountData` (main) | Consent, chosen profile fields, confirmed measurements, decision records | Partition key is a hash of the token's issuer and subject, never a value sent by the client. Encryption on. IAM limits Planner and ReportProcessor to their own key prefixes. | Decisions 24 h; profile and history until deleted |
| `ReportJobs` (optional) | Report processing jobs | Cloud reports only; uploaded files leave S3 after 1 day | TTL |

DynamoDB removes expired items late, so the code also checks expiry where freshness matters.

## 2.4 Security, CORS and cost guardrails

| Area | In the code or templates |
| --- | --- |
| CORS | Each API allows only its `WebOrigin`, deployed as the live site. CORS restricts browsers only; it is not access control. |
| Throttling | 5 requests a second, burst 10, on the planning and main APIs; 2 and 4 on the report API. Assistant: 8 selections a minute per session. |
| Input limits | Size caps and strict field lists; unknown fields are rejected. |
| Logs | Weather and Plan log one line: request ID, route, status, duration, source, error code. No request body. |
| Sign-in | 12-character password rule, no user-existence hints, token revocation, 30-minute access tokens. No client secret in the browser. |
| Site headers | HSTS, `X-Frame-Options: DENY`, `nosniff`, referrer policy ([`customHttp.yml`](../customHttp.yml)). |
| Model spend | One attempt per call, 900 output tokens (planner) or 160 (assistant), 24-hour cache, IAM limited to named models. |
| Standing cost | No servers, NAT gateway, WAF or provisioned capacity. Cognito Essentials has a free monthly allowance ([pricing](https://aws.amazon.com/cognito/pricing/)). A Secrets Manager secret, if created, is billed monthly. |
| Budget alarm | **Not defined in either template.** A $1 zero-spend budget in AWS Budgets is recommended; it was not verified from the repo. A budget alerts, it does not stop spending. |

## Known limits

- The public planning routes have no login; throttling is the only brake on abuse.
- `/plan` answers carry `source` (`model` or `fallback-rules`), with `modelId` or `modelError`.
- Live mandi prices cover Pune only, and the retail markup and staples allowance are assumptions.

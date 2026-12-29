# Power Apps code-app demo

A minimal, self-contained test project that demonstrates how the GTM prospecting
app's **frontend** could run inside Power Apps using the `@microsoft/power-apps`
SDK, plus a small **sample backend** showing where the FastAPI API would fit.

This is a proof of concept only — it is not wired to the real GTM database,
Apollo, Bedrock, or mail integrations.

## Layout

```
powerapps-demo/
  app/       Vite + React + TypeScript code app (@microsoft/power-apps SDK)
  backend/   Sample FastAPI service (GET /companies, GET /health, OpenAPI at /openapi.json)
```

## Prerequisites

- Node.js LTS and Git
- Python 3.11+ for the sample backend (any FastAPI-capable venv works)
- For actual Power Apps deployment: a Power Platform environment with **code
  apps** enabled and a Power Platform account

## 1. Run the sample backend locally

```powershell
cd powerapps-demo\backend
python -m pip install -r requirements.txt
python -m uvicorn main:app --port 8100
```

Verify: `http://localhost:8100/health` and `http://localhost:8100/companies`.
The OpenAPI document at `http://localhost:8100/openapi.json` is what a Power
Platform **custom connector** would consume in production.

## 2. Run the code app locally

```powershell
cd powerapps-demo\app
npm install
npm run dev
```

Open the printed Vite URL. You will see:

- **Host context card** — reports "Local dev" because there is no Power Apps
  host bridge outside the player.
- **Sample backend card** — live data from the FastAPI service on port 8100.
- **Dataverse card** — disabled until the app is linked to an environment.

To point at a different backend, copy `.env.example` to `.env.local` and set
`VITE_SAMPLE_API_URL`.

## 3. Link to a Power Platform environment (requires tenant access)

```powershell
cd powerapps-demo\app
npx power-apps init --display-name "GTM Prospecting Demo" --environment-id <your-environment-id>
```

This creates `power.config.json` and authenticates via browser sign-in.

Add a Dataverse table as a data source (generates typed services and the real
`dataSourcesInfo` registry that replaces the stub in
`.power/schemas/appschemas/`):

```powershell
npx power-apps add-data-source --api-id dataverse --resource-name account
```

Run locally inside the Power Apps player:

```powershell
npm run dev
```

The Vite plugin prints a **Local Play** URL — open it in the same browser
profile signed in to your Power Platform tenant.

## 4. Build and deploy

```powershell
npm run build      # outputs dist/
npx power-apps push
```

The app then appears in Power Apps and runs with real host context
(`getContext()` returns the signed-in user, environment, and app ID).

## How this maps to the real GTM app

| Demo piece | Real-app equivalent |
| --- | --- |
| `src/lib/powerApps.ts` `getContext()` | Same — gives user identity for authz/audit |
| `src/lib/sampleApi.ts` fetch to FastAPI | Would become a **custom connector** (OpenAPI) or connector-runtime call; the Power Apps player blocks direct cross-origin calls to arbitrary hosts |
| `src/services/dataverse.ts` `getClient(...)` | Same pattern; real `dataSourcesInfo` + generated services come from `add-data-source` |
| Sample FastAPI `main.py` | The existing `backend/app` FastAPI service — but it needs auth, HTTPS hosting, managed Postgres/Redis, and workers before exposure |

## Known limitations of this demo

- No authentication or authorization; the sample backend is open.
- Dataverse card only works after environment linking; the shipped
  `dataSourcesInfo` is an empty stub.
- The sample backend holds data in memory; nothing persists.
- Direct `fetch` to the backend will not work inside the deployed Power Apps
  player — use a custom connector in a real deployment.

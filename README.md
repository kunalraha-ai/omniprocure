<img src="docs/omniprocure-mark.svg" alt="OmniProcure logo" width="80" height="80">

# OmniProcure

Source electronic components from a bill of materials (BOM). Upload a CSV or TXT file, review live distributor stock and pricing, and save parts to a guest workspace. Use chat to look up a specific part or review parts and alerts you’ve saved.

[Quick start](#quick-start) · [How to use](#how-to-use) · [Architecture](#architecture) · [Configuration](#configuration) · [Deploy](#deploy)

## Tech stack

**Frontend**

![React](https://img.shields.io/badge/React-1c202a?logo=react&logoColor=61DAFB)
![Next.js](https://img.shields.io/badge/Next.js-1c202a?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-1c202a?logo=typescript&logoColor=79B8FF)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-1c202a?logo=tailwindcss&logoColor=38BDF8)

**Backend and data**

![Python](https://img.shields.io/badge/Python-1c202a?logo=python&logoColor=FFD343)
![FastAPI](https://img.shields.io/badge/FastAPI-1c202a?logo=fastapi&logoColor=50CDC0)
![SQLite](https://img.shields.io/badge/SQLite-1c202a?logo=sqlite&logoColor=79B8FF)
![Supabase Postgres](https://img.shields.io/badge/Supabase_Postgres-1c202a?logo=supabase&logoColor=3ECF8E)

**Integrations**

![Anthropic](https://img.shields.io/badge/Anthropic-1c202a?logo=anthropic&logoColor=F0B99D)

Claude answers sourcing questions and parses free-form BOM text. OEMsecrets supplies distributor stock, prices, and lead times.

## Quick start

Install **Node.js 20.9 or newer**, **npm**, and **Python 3.11 or newer**, then clone the repository.

```bash
git clone https://github.com/kunalraha-ai/Omniprocure.git
cd Omniprocure
```

Start FastAPI in one terminal.

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn backend.main:app --reload
```

Start the frontend in another terminal.

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The frontend forwards API requests to FastAPI on port **8000**. Structured BOM imports and saved parts work immediately. Add [provider keys](#configuration) to enable live distributor lookup and Claude chat.

## How to use

1. Open the **BOM sandbox** on the home page. Paste a list of manufacturer part numbers or upload a CSV or TXT file. You can also attach a file directly in **Chat**.
2. Select **Process BOM** to stream the results. Review the suggested supplier, USD unit price, lead time, and stock status. Select **Save to My Parts** to add the rows to your workspace.
3. Open **Saved Parts** to search your list, or ask **Chat** a question such as “Which distributors have 10 units of STM32F103C8T6 in stock?”
4. Open **Alerts** to review sourcing issues recorded by the assistant. **Overview** displays recent activity and **Settings** lets you manage workspace data.

A CSV can use the following format. For a plain-text upload, put one part number on each line.

```csv
MPN,Description,Qty
STM32F103C8T6,ARM microcontroller,10
ESP32-WROOM-32,Wi-Fi module,8
```

Uploads are limited to **128 KiB** and **100 distinct part numbers**. Duplicate part numbers within one upload are combined. Importing an existing part updates its saved quantity.

The estimated total covers rows with an exact-match supplier that can fill the requested quantity and meets the supplier's minimum order. It uses the applicable USD price tier and excludes shipping and taxes.

The app opens a guest workspace automatically. Your browser cookie reconnects you to the same workspace. Clearing the cookie starts a new one.

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>BOM sandbox and guest dashboard"]
    Next["Next.js + React<br/>UI and API proxy"]
    API["FastAPI<br/>BOM processing, chat, and workspace API"]
    SQLite[("SQLite<br/>Default workspace storage")]
    Postgres[("Supabase Postgres<br/>Optional workspace storage")]
    Claude["Anthropic Claude<br/>Chat and free-form BOM parsing"]
    Suppliers["OEMsecrets<br/>Distributor stock and prices"]

    Browser <-->|Pages and streamed results| Next
    Next <-->|Same-origin API requests| API
    API <--> SQLite
    API <--> Postgres
    API <--> Claude
    API <--> Suppliers
```

FastAPI validates the BOM, combines duplicate part numbers, and streams each lookup result back to the browser. It keeps provider credentials server-side and writes saved parts, chat history, and alerts to the guest workspace.

| Location | What it contains |
| --- | --- |
| [`app/`](app/) and [`components/`](components/) | Pages, dashboard, and React components |
| [`lib/`](lib/) | API client and BOM stream handling |
| [`backend/`](backend/) | FastAPI routes, supplier lookup, Claude tools, and storage |
| [`tests/`](tests/) | API and guest workspace tests |

## Configuration

Create `.env.local` at the repo root and replace the mock values for the integrations you want to use. Restart FastAPI after editing the file.

```dotenv
APP_ORIGIN=http://localhost:3000
FASTAPI_URL=http://127.0.0.1:8000
OEM_SECRETS_API_KEY=replace_with_oem_secrets_api_key
ANTHROPIC_API_KEY=replace_with_anthropic_api_key
# SUPABASE_DATABASE_URL=replace_with_supabase_database_url
```

| Variable | Purpose |
| --- | --- |
| `APP_ORIGIN` | Exact frontend origin. If you run Next.js with `npm run dev -- --port 3001`, set this to `http://localhost:3001`. |
| `FASTAPI_URL` | Backend URL used by the Next.js rewrite. Set it before the frontend build if you deploy the services separately. |
| `OEM_SECRETS_API_KEY` | Enables live distributor lookup. |
| `ANTHROPIC_API_KEY` | Enables Claude chat and free-form BOM parsing. |
| `ANTHROPIC_CHAT_MODEL`, `ANTHROPIC_BOM_MODEL` | Choose the Claude models for chat and free-form parsing. Use model IDs available to your API account. |
| `OMNIPROCURE_DB_PATH` | Changes the SQLite path from `.omniprocure/workspaces.sqlite3`. |
| `SUPABASE_DATABASE_URL` | Switches guest workspace storage to Supabase Postgres. |
| `OEM_SECRETS_REQUESTS_PER_MINUTE`, `ANTHROPIC_REQUESTS_PER_MINUTE` | Provider request limits per FastAPI process. Defaults are 240 and 40 respectively. |

Keep credentials in the ignored `.env.local` file or in your host’s server-side secret settings.

### Use Supabase Postgres

In the Supabase dashboard, open **Connect → Session pooler**. Copy the Postgres URI, fill in your database password, and set `SUPABASE_DATABASE_URL`. Restart FastAPI to use Postgres. The database role needs permission to initialize the `omniprocure_workspace` schema. Guest workspace storage uses this URI alone. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)

Each storage backend has its own workspace data. Switching from SQLite to Supabase starts with the data in the chosen Postgres schema. Existing SQLite rows and older Supabase `public` tables require a separate migration if you want to move their data into that schema.

## API reference

With FastAPI running, open [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs) for the interactive OpenAPI reference.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Check that the backend is reachable. |
| `POST /api/bom` | Read a BOM and stream sourcing results. |
| `GET /api/chat` · `POST /api/chat` | Read chat history or send a message. |
| `GET /api/dashboard` | Read workspace totals and recent activity. |
| `/api/parts` · `/api/alerts` | Manage saved parts and in-app alerts. |
| `GET /api/audit` | Read recorded workspace activity. |

## Deploy

Build the frontend with `npm ci && npm run build` and serve it with `npm start`. Run Uvicorn as a supervised process on a private address reachable by Next.js. Serve the frontend over HTTPS, point `APP_ORIGIN` at its public origin, and allow streaming on `/api/bom` at the reverse proxy.

Use a persistent volume for SQLite or configure `SUPABASE_DATABASE_URL` for hosted Postgres. Schedule database backups. For internet-facing guest access, configure per-client rate limits on chat and BOM routes and budget limits with the providers.

## Checks

```bash
npm run lint
npm run build
python -m unittest discover -s tests
```

To check the browser-to-backend path, run `curl -fsS http://localhost:3000/api/health` with both services running.

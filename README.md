# OmniProcure

OmniProcure sources electronics components by manufacturer part number. The React dashboard runs on Next.js, and FastAPI handles supplier and Claude requests, BOM uploads, saved parts, chat history, and in-app alerts.

Each browser opens a guest workspace automatically. FastAPI stores guest data in a local SQLite database, and a browser cookie reconnects you to your workspace. Clearing that cookie starts a new workspace. Data from the previous Supabase setup stays in Supabase and is separate from guest workspaces.

## Local setup

Use Python 3.11 or newer and a Node.js version supported by the pinned Next.js release.

1. Start FastAPI.

   ```bash
   python -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn backend.main:app --reload
   ```

2. In a second terminal, start React.

   ```bash
   npm ci
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000). Next.js rewrites `/api/*` to FastAPI at `http://127.0.0.1:8000`. Set `FASTAPI_URL` in the Next.js environment before building to use a different API address. Set `APP_ORIGIN` in the FastAPI environment if the frontend runs at a different origin.

FastAPI creates `.omniprocure/workspaces.sqlite3` automatically. Set `OMNIPROCURE_DB_PATH` to store it elsewhere. Set `OEM_SECRETS_API_KEY` for live supplier lookup and `ANTHROPIC_API_KEY` for AI chat and free-form BOM parsing. `ANTHROPIC_CHAT_MODEL` and `ANTHROPIC_BOM_MODEL` can override the defaults in [backend/config.py](backend/config.py).

Put local settings in `.env.local` at the repo root. FastAPI loads the file at startup, and environment variables supplied to the server take precedence. Restart FastAPI after editing provider keys. To use frontend port 3001, set `APP_ORIGIN=http://localhost:3001` in the file and run `npm run dev -- --port 3001`.

## BOM uploads

Paste text or pick or drop a CSV or TXT file in the public sandbox. **Save to My Parts** opens Chat and saves the BOM in your guest workspace. You can also upload a BOM directly from Chat. A CSV with `MPN`, `Qty`, and `Description` headers or a text file with one MPN per line can be imported without provider credentials. Supplier lookup failures, skipped lookups, and no matching offers appear separately.

Files are limited to 128 KiB and 100 distinct part numbers. Duplicate part numbers within one BOM are combined. An imported quantity updates the saved quantity for that part.

## Verification

```bash
npm run lint
npm run build
python -m unittest discover -s tests
```

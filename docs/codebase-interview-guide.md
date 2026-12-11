# OmniProcure codebase and interview guide

OmniProcure turns an electronics bill of materials into a list of supplier options and saved parts. A bill of materials, or BOM, lists the components needed for a build. An MPN is the manufacturer's part number. Those two concepts explain most of the domain logic in the app.

[Project pitch](#project-pitch) · [Architecture](#architecture) · [BOM walkthrough](#bom-walkthrough) · [Chat walkthrough](#chat-walkthrough) · [Workspace and database](#workspace-and-database) · [Function reference](#function-reference) · [Testing and demo](#testing-and-demo) · [Recruiter questions](#recruiter-questions)

## Project pitch

**30-second version**

> OmniProcure helps electronics teams check stock and prices for parts in a bill of materials. The React interface sends the BOM to FastAPI, which validates it, looks up exact part numbers with OEMsecrets, and streams results as they arrive. A quote is eligible for the estimate only if the supplier can fill the requested quantity at the applicable price tier. Users can save parts and ask a Claude assistant about live stock, their watchlist, or sourcing alerts in a browser-based guest workspace.

**Two-minute version**

> A user pastes a part list or uploads a CSV. The backend handles structured input with Python and uses Claude for free-form extraction. It normalizes duplicate part numbers before querying suppliers. The app checks exact part identity, stock, and minimum order quantities so that a cheap offer for a different package or a short shipment stays out of the estimate.
>
> Each lookup result reaches the browser as it completes. Saving writes the upload, parts, and activity records in one transaction. A unique upload ID lets the same guest retry a save without duplicating those records. The browser reconnects to its workspace using an HTTP-only cookie, and the database layer scopes every operation to that workspace. SQLite makes local demos easy. A deployment can select Supabase Postgres through a connection URI.
>
> Chat uses Claude to choose from a fixed set of tools. FastAPI runs the tools, validates their inputs, and scopes their data access. OEMsecrets supplies the actual stock and price figures. The code separates the model's interpretation from the supplier data and the rules used to calculate estimates.

Use first-person claims for parts you can personally explain and defend. A good technical answer names the user problem, traces a request through two or three functions, and gives a trade-off or a test that illustrates the decision.

## Architecture

```mermaid
flowchart LR
    User["Browser<br/>React pages and guest cookie"]
    Next["Next.js<br/>App Router and same-origin API rewrite"]
    API["FastAPI<br/>Validation, sourcing rules, chat tools"]
    OEM["OEMsecrets<br/>Distributor stock, prices, and lead times"]
    AI["Anthropic Claude<br/>Chat and free-form BOM extraction"]
    Local[("SQLite<br/>Local default")]
    Hosted[("Supabase Postgres<br/>Optional workspace storage")]

    User <-->|Page, JSON, and streamed BOM results| Next
    Next <-->|Requests under /api| API
    API <-->|Part lookup| OEM
    API <-->|Messages and tool results| AI
    API <-->|Workspace data| Local
    API <-->|Workspace data| Hosted
```

- **Browser.** React manages input, results, loading states, conversation history, and dashboard interactions. Components call relative paths such as `/api/bom`.
- **Frontend server.** Next.js serves pages and rewrites `/api/*` to `FASTAPI_URL`, with `http://127.0.0.1:8000` as the default. The browser uses a single origin for pages and API calls, including its workspace cookie.
- **Application server.** FastAPI validates payloads, runs the procurement rules, calls providers with server-side credentials, and owns access to stored workspace data. Uvicorn serves this Python application.
- **External services.** OEMsecrets is the supplier data source. Claude interprets requests and assists with unstructured extraction. Supabase hosts Postgres when that storage option is configured. Supabase MCP can administer the project during development and does not participate in application requests.
- **Storage.** The same `Workspace` interface is used with SQLite or Postgres. FastAPI selects one backend at startup.

### Where to start reading

| If you want to trace… | Start here | Follow it to |
| --- | --- | --- |
| URLs and layout | [`app/`](../app/) | [`components/`](../components/) and [`next.config.ts`](../next.config.ts) |
| A browser API call | [`lib/api.ts`](../lib/api.ts) | [`backend/main.py`](../backend/main.py) or the [chat router](../backend/chat.py) |
| A BOM from upload to estimate | [`components/landing.tsx`](../components/landing.tsx) | [`lib/bom.ts`](../lib/bom.ts), [`backend/sourcing.py`](../backend/sourcing.py), and [`backend/workspace.py`](../backend/workspace.py) |
| An assistant response | [`components/chat.tsx`](../components/chat.tsx) | [`backend/chat.py`](../backend/chat.py) and the [provider adapters](../backend/sourcing.py) |
| Guest workspace isolation | [`backend/workspace.py`](../backend/workspace.py) | [`backend/main.py`](../backend/main.py) and the [API tests](../tests/test_api.py) |
| Appearance and responsive layout | [`app/globals.css`](../app/globals.css) | [`components/ui-shared.tsx`](../components/ui-shared.tsx) |

### Pages and observable behavior

| URL | Function chain | What the user can do |
| --- | --- | --- |
| `/` | `Page` → `LandingPage` | Try a sample BOM, paste text, drop a file, preview suppliers, and hand a completed draft to Chat for saving. |
| `/dashboard` | `DashboardPage` → `OverviewPage` | See saved parts, unread alerts, and recorded lookups for the current UTC day. Add or remove watchlist parts. |
| `/dashboard/chat` | `SourcingChatPage` → `ChatPage` | Ask about stock, manage a conversation, and upload or retry a BOM. |
| `/dashboard/monitor` | `SavedPartsRoute` → `SavedPartsPage` | Search and remove saved parts. The URL retains its historical name. |
| `/dashboard/alerts` | `AlertsRoute` → `AlertsPage` | Search or filter alerts, toggle read state, mark all as read, and remove alerts. |
| `/dashboard/settings` | `SettingsRoute` → `SettingsPage` | Understand guest storage and clear this workspace's parts or alerts. |
| `/auth/login` | `redirects` in Next.js | Send old sign-in links to the dashboard. |
| Unmatched page | `NotFound` | Show a branded error page with a route back to the workspace. |

The alerts inbox is populated by assistant tool calls during user requests. The deployed request path has no scheduler, periodic supplier checks, email, or Slack delivery. The static hero preview uses illustrative data. Live results begin in the BOM sandbox after processing.

## BOM walkthrough

### From file to validated parts

1. `LandingPage.loadFile` or `ChatPage.handleFile` calls `readBom`. The browser checks the file extension, file size, and empty content, then returns a text draft with a UUID.
2. `sourceBom` checks the text's UTF-8 byte length. It sends JSON containing `raw`, `filename`, `uploadId`, and the optional `sessionId` to `POST /api/bom`. When a session ID is supplied, the browser helper sends `save: true`. This is a text-in-JSON upload and does not require a multipart file endpoint.
3. `RequestBodyLimit` caps the HTTP body at 1 MiB. `BomInput` validates the request fields before the route opens the stream. `parse_bom` enforces the 128 KiB raw-input limit using UTF-8 bytes and rejects blank input and null characters.
4. `parse_structured` strips an optional Unicode byte order mark at the start of the file (also called a BOM). It tries comma, tab, and semicolon delimiters with Python's CSV reader, which supports quoted fields. It normalizes headings such as `Manufacturer Part Number` and accepts a plain list of one MPN per line. Missing quantities default to one. An invalid row in recognized CSV yields a line-specific validation error.
5. Unrecognized structure reaches the Claude fallback. `parse_bom` asks for a JSON array, removes optional code fences, rejects a truncated or non-array response, and validates every row against `PartInput`.
6. `PartInput` trims and uppercases the MPN through `normalize_mpn` and checks the supported characters and length. Quantity must be between one and 100 million. The parser merges duplicates by MPN, sums their quantities, retains the first non-empty description, and limits the result to 100 distinct part numbers.

### How sourcing chooses a quote

`bom_events` schedules a lookup per normalized row. A shared semaphore allows up to eight OEMsecrets calls in flight per FastAPI process. `suppliers` requests USD pricing, keeps exact matches against returned part numbers or aliases, and deduplicates offers by normalized distributor name. An OEMsecrets `404` maps to an empty offer list. Other provider errors can produce a per-row lookup failure.

For each offer, `price_usd` picks the largest quantity break at or below the requested quantity. At the same break, the lower valid unit price wins. It uses `Decimal` when checking and comparing tier values, then returns a float. `supplier_rank` sorts by minimum-order eligibility, sufficient stock, presence of a price, unit price, and available stock. `source_part` selects a quote from offers that have enough stock for the whole row, allow the order size, and have a price.

| Status in response | What happened |
| --- | --- |
| `sourced` · In Stock | An exact-match offer can fill the line at a quoted unit price. |
| `partial` · Price on Request | A supplier can fill the requested quantity and accepts the order size, with no eligible price returned. |
| `partial` · Below Minimum Order | At least one supplier has sufficient stock, and every sufficient-stock offer requires a larger order. |
| `partial` · Low Stock | Some stock is available, and every offer is short of the requested quantity. |
| `partial` · Out of Stock | Exact matches were returned with zero usable stock. |
| `unfound` · Not Found | There are no usable exact-match offers. |
| `failed` · Lookup Failed | The lookup returned an error, including a provider limit or an upstream failure. |
| `unchecked` · Not Checked | A structured or extracted BOM was parsed and the OEMsecrets key is absent. |

**Worked example.** With 10 units requested, a supplier has 100 in stock, a minimum order of 1, and tiers of $0.45 at 1, $0.30 at 10, and $0.20 at 100. The line uses the 10-unit tier for a $3.00 estimate. An offer at $0.01 with 5 units in stock cannot fill the order. An offer with a minimum of 20 also fails eligibility. A similar part number with a different suffix is excluded unless the provider identifies an exact match through one of the supported part-number fields.

`summarize` counts the result categories and adds unit price × quantity for eligible lines. That is an estimate for the priced lines and excludes taxes, shipping, order placement, and splitting demand across suppliers.

### How results stream and saves work

The browser starts a single POST and reads a `text/event-stream` response as it arrives. The server uses newline-delimited `data: <JSON>` records followed by blank lines. The event payload's `type` drives the UI.

| Event | Meaning |
| --- | --- |
| `started` | The route has opened the stream and is starting to parse. |
| `parsed` | The number of distinct validated parts is known. |
| `searching` | Live supplier search is under way. This event is skipped without an OEMsecrets key. |
| `line_item_result` | One row is ready for display. The streaming response leaves out the full supplier list. |
| `complete` | Summary counts, estimated cost, and the `saved` flag are final. |
| `error` | The route encountered a handled application error after the stream opened. The client throws with the event message. |

`asyncio.as_completed` lets a fast lookup appear before a slow one. The backend tracks original indexes to assemble the internal `BomResult` in input order. The browser's landing results appear in completion order. The internal result retains the offers for the upload archive. In `finally`, the generator cancels and awaits its tasks. The frontend buffers partial text lines across chunks and releases the reader on completion, cancellation, or error.

The sandbox preview has `save: false`. **Save to My Parts** moves the draft to same-tab `sessionStorage` and opens Chat. Chat resubmits the draft with the same upload ID and a session ID. Uploading directly in Chat also saves. This path can repeat supplier calls because the preview currently keeps no reusable server-side result.

`Workspace.save_bom` uses the unique pair of workspace ID and upload ID to make the database write idempotent. Its transaction archives the BOM, upserts the saved parts, inserts lookup and audit records, and adds two chat messages when a session ID is present. Retrying can rerun the lookups while the database side effects are applied only once. An import sets the saved quantity to the amount in that BOM. A duplicate MPN within one upload is summed before the write. Those are two different quantity rules.

## Chat walkthrough

```mermaid
sequenceDiagram
    participant UI as ChatPage
    participant API as FastAPI chat
    participant DB as Workspace storage
    participant LLM as Claude
    participant OEM as OEMsecrets

    UI->>API: POST /api/chat with message and optional session ID
    API->>DB: Read up to 40 previous messages for this guest
    API->>LLM: Send history, instructions, and tool definitions
    LLM-->>API: tool_use query_stock
    API->>OEM: Fetch offers for the exact MPN
    OEM-->>API: Stock and price tiers
    API->>DB: Record lookup
    API->>LLM: Send tool_result linked to the tool call
    LLM-->>API: Final text
    API->>DB: Store user message and assistant reply
    API-->>UI: JSON with sessionId and reply
```

`chat` generates a session ID when the caller has no current session, loads the latest 40 stored messages, and reverses them into chronological order. Each Claude call can return text and tool requests. FastAPI runs the requested tools through `execute_tool`, pairs each result with the corresponding tool-call ID, and sends those results back to Claude. The loop allows up to five Claude calls, has a 120-second overall timeout, and asks Claude for a maximum of 2,048 output tokens per call. Ordinary chat sends one final JSON response. BOM progress is streamed on its own endpoint.

The model can choose among these seven tools. Each runs with the request's `Workspace` instance.

| Tool | Inputs and behavior |
| --- | --- |
| `query_stock` | Validates the MPN and optional requested quantity, calls the shared supplier adapter, records the lookup, and returns aggregate stock and up to eight offers. |
| `get_watchlist` | Fetches up to 100 saved parts with their MPN, name, and quantity. |
| `add_to_watchlist` | Validates the MPN and optional label. Adds a part with the default quantity and skips duplicate rows. |
| `get_alerts` | Returns up to 20 alerts, optionally filtered by a recognized urgency. |
| `mark_alert_read` | Converts the alert ID to an integer and marks the matching row read in the current guest's workspace. |
| `create_alert` | Validates the MPN, urgency, summary, and recommendation. Inserts an in-app alert with `flagged_by` set to `chat`. |
| `parse_bom` | Validates a pasted BOM, runs the shared sourcing generator, saves the result, and returns a summary to Claude. The resulting conversational messages are stored by the normal chat endpoint. |

`get_chat` returns messages for a supplied session ID in chronological order. Without a session ID, it scans up to 200 recent user messages, keeps the most recent user message per session, and shows up to 20 sessions. The tool-call exchange is temporary. The regular history rows store the user's message and final reply, and the audit trail gets a separate best-effort chat event. If the conversation fails after a tool mutation, that tool's committed changes may already exist.

## Workspace and database

### How a guest is identified

1. `openWorkspace` requests `GET /api/workspace` before the shared dashboard provider fetches parts and alerts in parallel. The endpoint returns `204`. Its FastAPI dependency does the work of establishing the workspace.
2. `get_workspace` accepts an existing `op-workspace` cookie that matches the token format or creates a new token from 32 random bytes. `protect_requests` adds new tokens to the response as an `HttpOnly`, `SameSite=Lax` cookie with a one-year max age. It adds `Secure` when `APP_ORIGIN` is HTTPS.
3. `Workspace.__init__` hashes the token with SHA-256 for the database ID. A cookie is a bearer credential here. It lets the same browser reconnect and provides no account or cross-browser recovery mechanism.
4. Every workspace query includes `workspace_id`. A request with another workspace's numerical row ID is scoped to the current guest and has no effect on that other workspace. Row responses omit the workspace hash. Clearing the cookie opens a fresh workspace while the original rows remain in storage.

For unsafe methods, the middleware rejects an incoming `Origin` that differs from the configured origin. A missing `Origin` is accepted. That behavior is useful for describing the trust boundary accurately. The cookie and workspace query filter determine which rows a request can access. The Origin comparison is a separate browser-request check.

### How the storage backends differ

| Concern | SQLite | Supabase Postgres |
| --- | --- | --- |
| Selection | Default when `SUPABASE_DATABASE_URL` is absent or a mock placeholder. | Selected when an actual `SUPABASE_DATABASE_URL` is configured. Startup expects a working connection and schema permissions. |
| Location | `.omniprocure/workspaces.sqlite3` by default, override with `OMNIPROCURE_DB_PATH`. | The private `omniprocure_workspace` schema, selected through the connection's search path. |
| Startup | Creates the parent directory, turns on write-ahead logging, and runs [`workspace.sql`](../backend/workspace.sql). | Opens a Psycopg pool with one to four connections and initializes the [Postgres schema](../backend/workspace_postgres.sql) under a transaction-scoped advisory lock. |
| SQL details | `?` parameters, integer alert flags, autoincrement IDs. | `%s` parameters, Boolean alert flags, bigint identity IDs. |
| Request operations | A fresh SQLite connection per storage operation. | A pooled session for each storage operation. |
| Shared behavior | Both run synchronous database work through `asyncio.to_thread` and scope rows by guest workspace. | Both wrap a BOM save in one transaction. |

Postgres is the application database connection. The frontend communicates with FastAPI, and the Supabase Data API keys are optional for this app. The database URI is a server-side secret. Use the Session pooler URI from your own dashboard. The private schema is initialized with access for the app's database role and schema access revoked from PostgreSQL's general `PUBLIC` role. App-level workspace filtering enforces the current isolation model.

### Tables and indexes

| Table | Purpose and important fields |
| --- | --- |
| `tracked_parts` | Saved MPN, description stored as `part_name`, quantity, and creation time. Unique on `(workspace_id, mpn)`. |
| `alerts` | MPN, urgency, summary, optional recommendation, source marker, read flag, and creation time. Urgency is constrained to low, medium, or high. |
| `chat_sessions` | One row per message with session ID, user or assistant role, text, and timestamp. The session index supports history retrieval. |
| `bom_uploads` | Upload UUID, sanitized filename, serialized sourcing result, line count, and creation time. Unique on `(workspace_id, upload_key)`. |
| `api_call_log` | MPN, lookup source (`chat` or `bom`), and creation time. The dashboard counts recorded rows since UTC midnight. It is a workspace activity metric, covering recorded chat lookups and saved BOMs with completed lookups. |
| `audit_trail` | Action, optional MPN, JSON-encoded details, and creation time. Current records cover BOM saves and completed chat messages. The endpoint can filter by action and MPN. |

Both active schemas index common workspace and time queries. Reads order by timestamp and ID for a stable tie-break. The application writes UTC timestamps with fixed microsecond formatting, which supports chronological sorting as text. SQLite data and Supabase data are separate stores, and the code has no automatic transfer between them.

[`supabase/migration.sql`](../supabase/migration.sql) describes the earlier authenticated schema in `public`. It used `auth.users` IDs, ownership policies, and selective grants. Its migration can copy owned legacy watchlist or monitored parts into `public.tracked_parts` when creating that table. Its older `public.save_bom` function identifies the caller via `auth.uid()`, archives a unique upload, upserts parts, and records activity and optional chat messages in SQL. The current runtime implements the guest version in Python and initializes a separate schema. Explain the legacy SQL as repository history, especially when asked about Supabase Auth or RLS.

## Function reference

The tables index authored functions, components, route handlers, and named helpers. Inline React callbacks are described with the component they belong to. External library internals, generated lockfile entries, and compiled build output are represented by their roles.

### Application setup and API routes

**[`backend/main.py`](../backend/main.py)**

| Symbol or endpoint | Responsibility |
| --- | --- |
| `create_app(config, transport)` | Factory for the FastAPI instance. Registers the request body middleware, chat router, and endpoints. Accepts a test settings object and an injected HTTPX transport. The module-level `app` calls the factory for Uvicorn. |
| `lifespan` | Loads settings once per process, creates semaphores and provider budgets, opens storage and one shared outbound HTTPX client, and releases resources at shutdown. It also sets HTTPX/HTTP Core logging levels to avoid logging supplier URLs containing a credential. |
| `protect_requests` | Checks the Origin on unsafe methods when provided, adds the cookie when a workspace was created, and marks application responses `Cache-Control: no-store`. |
| `health` · `GET /api/health` | Static `{"status":"ok"}` response once the app is serving requests. Provider health and a fresh database query are outside this check. |
| `workspace` · `GET /api/workspace` | Returns 204 with workspace creation or reuse handled by its dependency and response middleware. |
| `dashboard` · `GET /api/dashboard` | Runs five workspace-scoped reads concurrently for five recent alerts, five recent parts, and counts for saved parts, unread alerts, and today's lookup log. |
| `get_parts` · `GET /api/parts` | Lists a guest's newest saved parts, with a fixed page size of 1,000 and nonnegative offset. |
| `add_part` · `POST /api/parts` | Accepts `PartInput`, stores the description or MPN as the name, and ignores an existing workspace/MPN pair. Returns 204. |
| `delete_part` · `DELETE /api/parts/{part_id}` | Deletes the matching saved part in this guest's workspace. Returns 204. |
| `clear_parts` · `DELETE /api/parts` | Deletes all saved parts for the current guest. Returns 204. |
| `get_alerts` · `GET /api/alerts` | Returns alerts with an optional unread-only filter, offset, and limit from 1 to 1,000. |
| `mark_all_read` · `PATCH /api/alerts` | Marks this guest's unread alerts as read. Returns 204. |
| `set_alert_read` · `PATCH /api/alerts/{alert_id}` | Uses the validated `ReadState` model's `is_read` Boolean to update one alert. Returns 204. |
| `delete_alert` · `DELETE /api/alerts/{alert_id}` | Deletes one alert scoped to the guest. Returns 204. |
| `clear_alerts` · `DELETE /api/alerts` | Deletes all alerts in this workspace. Returns 204. |
| `audit` · `GET /api/audit` | Fetches a page of audit events and its filtered total concurrently. Supports exact action, literal case-insensitive MPN substring, one-based page, and limit up to 500. |
| `bom` · `POST /api/bom` | Accepts validated `BomInput`, resolves a workspace only when saving, and returns a streaming response with buffering disabled where supported. |
| `bom.stream` | Adapts sourcing events to SSE, persists the final `BomResult` when requested, produces the final `complete` event, and converts handled exceptions into `error` events. |
| `ReadState` | Pydantic request model for an alert's read flag. |

**[`backend/config.py`](../backend/config.py) and [`backend/limits.py`](../backend/limits.py)**

| Symbol | Responsibility |
| --- | --- |
| `Settings` | Frozen dataclass for the frontend origin, database location, provider credentials, model IDs, and process-level rate budgets. Secret fields are excluded from its default representation. |
| `Settings.from_env` | Reads `.env.local` by path relative to the backend module. An exported environment variable takes precedence. Applies defaults for unset values and normalizes the origin. |
| `value`, `api_key`, `positive_int` | Local helpers inside `from_env`. Resolve values with defaults, trim credentials and treat exact mock strings as empty, and require a positive integer for each budget. |
| `settings(request)`, `client(request)` | Read the loaded settings and shared outbound HTTPX client from FastAPI application state. |
| `RequestBodyLimit.__init__`, `RequestBodyLimit.__call__` | Store the wrapped ASGI app and enforce the actual byte count on POST, PUT, and PATCH requests under `/api/`. Accumulate request chunks up to 1 MiB and return 413 on overflow. |
| `replay` | Local ASGI receiver inside the body middleware. Returns the buffered body once, including an empty body, then delegates to the original receiver. |
| `ProviderLimit.__init__`, `ProviderLimit.take` | Initialize a timestamp deque with a provider-specific budget, expire entries outside the last 60 seconds, and either reserve a call or raise 429 with a `Retry-After` header. Uses a monotonic clock. |

### Parsing, supplier calls, and BOM events

**[`backend/sourcing.py`](../backend/sourcing.py)**

| Symbol | Responsibility |
| --- | --- |
| `normalize_mpn` | Trim and uppercase the part number, then check the allowed characters and length with a full regular-expression match. |
| `PartInput`, `PartInput.validate_mpn` | Shape for one line item. Provides an empty description and quantity 1 by default. The validator calls `normalize_mpn`. |
| `BomInput` | API model for raw text, filename, save flag, upload UUID, and optional session ID. Generates an upload UUID when one is absent. |
| `BomResult` | Internal dataclass carrying complete line records and the summary before the route sends its terminal event. |
| `parse_structured` | Interpret CSV-like data or one-part-per-line text. Return `None` when the content should go through free-form extraction. |
| `nonnegative_int` | Convert provider stock and quantity breaks to integers, removing thousands separators and using an explicit default for unreadable values. |
| `price_usd` | Read USD price tiers, ignore invalid values or thresholds above the requested amount, and select the best applicable break. |
| `supplier_rank` | Build the sort key used to order quotes and choose one representative offer per distributor. |
| `matches_mpn` | Check an exact case-insensitive match against supported provider part-number fields and aliases. |
| `upstream_error` | Map provider HTTP errors into safe messages for billing, authorization, unavailable models, quota, or upstream failure. |
| `suppliers` | Call the OEMsecrets part-search endpoint with a 25-second request timeout under the shared slot and budget controls. Filter, normalize, deduplicate, and sort offers. |
| `claude` | POST to Anthropic's Messages API under the Claude budget and shared limit of four concurrent calls per process, with a 55-second request timeout. Apply the server-side key and check that the response contains a list of content blocks. |
| `parse_bom` | Enforce byte and part counts, run structured parsing or Claude extraction, validate extracted rows, and merge duplicates. |
| `source_part` | Source one already-normalized row, choose an eligible offer if available, and return its original index and result object. |
| `summarize` | Count rows per result category and compute the estimate using available eligible line prices. |
| `bom_events` | Produce progress and result events, run per-part work concurrently, cancel outstanding tasks on exit, and yield the final internal result. |
| `bom_reply` | Format a chat-friendly saved-BOM confirmation with counts and the estimated cost or the reason pricing was skipped. |
| `save_bom` | Strip path components from the display filename and pass the full result, upload ID, and optional chat reply to the workspace transaction. |

### Assistant router

**[`backend/chat.py`](../backend/chat.py)**

| Symbol | Responsibility |
| --- | --- |
| `ChatInput` | Requires a message of up to 16,000 characters and optionally accepts a validated session ID. The route rejects whitespace-only messages. |
| `CreateAlert` | Validates the tool's urgency and recommendation enums and bounded summary. The caller separately normalizes the MPN. |
| `tool` | Build an Anthropic tool definition from a name, description, JSON properties, and required fields. `TOOLS` is the fixed list passed to the model. |
| `execute_tool` | Dispatch the model's requested tool to the matching Python branch. Converts handled application and argument errors to text the model can use. See the [chat tool table](#chat-walkthrough). |
| `get_chat` · `GET /api/chat` | Read a given guest conversation or the guest's session list. |
| `chat` · `POST /api/chat` | Build context, run the bounded Claude and tool loop, persist the final message pair, attempt an audit record, and return the final reply. |

### Storage implementation

**[`backend/workspace.py`](../backend/workspace.py)**

| Symbol | Responsibility |
| --- | --- |
| `initialize_database` | Create the local database directory and initialize SQLite with WAL and the shared logical schema. |
| `configure_postgres` | Configure a newly pooled Postgres connection to use the private workspace schema and `pg_catalog`, then commit the session setup. |
| `initialize_postgres` | Wait for the pool, take an advisory transaction lock, and run the idempotent workspace DDL. |
| `workspace_database` | Async context manager selecting local or hosted storage. Builds and closes the Psycopg pool when Postgres is selected and runs blocking setup outside the async event loop. |
| `timestamp` | Generate UTC ISO-format timestamps with fixed microsecond precision and a `Z` suffix. |
| `Workspace.__init__` | Keep the local SQLite path and optional Postgres pool and compute the workspace ID by hashing the cookie. |
| `Workspace._run` | Run a storage callback inside a transaction on the selected database. Adapt SQLite-style placeholders to Psycopg's parameter syntax on Postgres. |
| `Workspace._query` | Run synchronous storage work in a worker thread. Convert database errors to a 503. |
| `Workspace._where` | Start all predicates with `workspace_id`, add caller-specified filters, and escape pattern metacharacters for a literal MPN substring search. |
| `Workspace.rows`, `select_rows` | Query projected columns with deterministic ordering, limit, and offset. The inner callback removes the workspace ID and normalizes the alert flag. |
| `Workspace.count` | Count matching rows with the same workspace scope and optional filters. |
| `Workspace._insert` | Add the workspace ID and timestamp, bind values, and execute an insert with the caller's predefined conflict rule. |
| `Workspace.insert`, `insert_records` | Insert one record or a list within one operation. The optional part conflict rule skips a duplicate workspace/MPN pair. |
| `Workspace.update_alert` | Set an alert read flag with the current workspace predicate. |
| `Workspace.delete` | Delete from the selected internal table, always within the workspace and with any extra provided filters. |
| `Workspace.save_bom`, `save` | Run the archive, upsert, lookup log, audit, and optional chat writes in one transaction. The inner callback exits early if the upload UUID already exists in that workspace. |
| `get_workspace` | Resolve a valid cookie or generate a new one. Put new tokens on request state for the middleware and return a scoped storage object. |
| `WorkspaceDB` | Type alias that injects `get_workspace` as a FastAPI dependency in route signatures. |

SQL values are bound as parameters. The code also builds SQL using identifiers such as table and column names. Those identifiers come from fixed application call sites, so keeping that boundary matters when adding endpoints or tool inputs.

### Frontend routes and shared state

| Source and symbol | Responsibility |
| --- | --- |
| [`app/layout.tsx`](../app/layout.tsx) · `RootLayout` | Supply the root HTML and language, register local CSS, and attach Syne, DM Sans, and IBM Plex Mono CSS variables. Exports metadata and viewport settings separately. |
| [`app/page.tsx`](../app/page.tsx) · `Page` | Route to the interactive landing component. |
| [`app/dashboard/layout.tsx`](../app/dashboard/layout.tsx) · `DashboardLayout` | Wrap all dashboard pages in `WorkspaceProvider` and `WorkspaceShell`. The same context serves the nav, pages, and alert indicators. |
| [`app/dashboard/page.tsx`](../app/dashboard/page.tsx), [chat](../app/dashboard/chat/page.tsx), [saved parts](../app/dashboard/monitor/page.tsx), [alerts](../app/dashboard/alerts/page.tsx), [settings](../app/dashboard/settings/page.tsx) | `DashboardPage`, `SourcingChatPage`, `SavedPartsRoute`, `AlertsRoute`, and `SettingsRoute` render their corresponding page components. |
| [`app/not-found.tsx`](../app/not-found.tsx) · `NotFound` | Brand the fallback page and offer a dashboard link. |
| [`workspace-data.tsx`](../components/workspace-data.tsx) · `WorkspaceProvider` | Hold the shared parts, alerts, and today's lookup count, plus load, ready, and error state. Expose read and mutation helpers through React context. |
| `refresh` | Establish the cookie first, then load the two paginated collections and dashboard count concurrently. A monotonic revision ref prevents an older request overwriting newer state. The mount effect initializes once. |
| `update` | Make a mutation request and refresh the server-backed collections. A failed refresh stays visible through provider state while the mutation can already have succeeded. |
| `addPart`, `removePart`, `changeRead`, `markAllRead`, `removeAlert`, `clear` | Context operations that translate a UI action into the API method, path, and JSON body if needed. |
| `useWorkspace` | Read the context and flag misuse outside its provider. |
| [`workspace-shell.tsx`](../components/workspace-shell.tsx) · `Navigation` | Render destination links, active-page indicators, and the unread badge. Optional navigation callback closes the mobile menu. |
| `WorkspaceShell` | Derive the active page from the pathname, render desktop and mobile navigation and the breadcrumb, expose a keyboard skip link, and handle workspace loading, retries, and stale-data errors. |

### Browser API helpers and types

| Source and symbol | Responsibility |
| --- | --- |
| [`lib/api.ts`](../lib/api.ts) · `assertApiSuccess` | For a failed fetch, extract a string FastAPI detail, the first validation message, or a fallback error. |
| `api<T>` | Fetch a relative API path, validate success, return JSON, or resolve to `undefined` on a 204 response. |
| `openWorkspace` | Share one in-flight cookie bootstrap request within the module. Clear the cached promise when it settles so a later refresh can retry. |
| `jsonRequest` | Build POST or PATCH options with JSON content headers and a serialized object. |
| `fetchRows<T>` | Read parts or alerts in pages of 1,000 by using the current result length as the next offset. Finish on a short page. |
| `TrackedPart`, `SourcingAlert` | TypeScript shapes used by the lists, filters, and mutation UI. They are compile-time types. |
| [`lib/bom.ts`](../lib/bom.ts) · `readBom` | Read a non-empty CSV or TXT file into a draft after checking the file size. Assign a browser-generated UUID. |
| `sourceBom` | Validate text byte length, POST the BOM, parse streamed events with a `TextDecoder`, call the optional observer, and return the final summary. |
| `BOM_DRAFT_KEY`, `BomDraft`, `LineItemResult`, `BomSummary`, `BomEvent` | Shared draft storage key and TypeScript types for draft content, pricing result, terminal counts, and event payloads. |
| [`lib/utils.ts`](../lib/utils.ts) · `cn` | Combine conditional CSS class names with `clsx` and resolve Tailwind class conflicts via `tailwind-merge`. The current page components mostly use named CSS classes and template strings. |

### Page components and interaction handlers

**[`components/landing.tsx`](../components/landing.tsx)**

| Symbol | Responsibility |
| --- | --- |
| `SourcingPreview` | Render the static example table in the hero. |
| `LandingPage` | Own the sandbox's input, filename, streamed rows, final summary, completed draft, progress, drag state, and errors. Its cleanup aborts an active preview. Its status tone map gives each sourcing outcome a visual treatment. |
| `changeInput` | Replace the text and filename and clear previous results, completion state, and errors. |
| `loadFile` | Ignore file input while processing, call `readBom`, and put the file text into the editor or show an error. |
| `processBom` | Create a draft and an abort controller, call `sourceBom`, append each row, show progress, and enable the save action on successful completion. |
| `handleDrop` | Prevent native behavior when a file is dropped and send the first file through `loadFile`. Other drag callbacks control visual feedback. |
| `saveAndChat` | Store the completed draft in `sessionStorage` and navigate to Chat. Surfaces a storage error if the browser blocks the handoff. |

**[`components/chat.tsx`](../components/chat.tsx)**

| Symbol | Responsibility |
| --- | --- |
| `MessageText` | Render plain string segments, bold spans, and inline code as React nodes. The supported formatting is intentionally small. |
| `ConversationList` | Show history entries, an empty state, or a retry action. Selecting an item calls the supplied session callback. |
| `ChatPage` | Manage conversation, draft, history, progress, errors, and pending uploads. A phase controls UI feedback, and the mutable busy ref prevents overlapping interactions in this tab. |
| `loadHistory` | Fetch the recent session list and handle its own error state. Called at mount and after successful sends or saves. |
| `newChat` | Reset the current conversation and input while keeping the stored history available. Focus the composer. |
| `select` | Load a selected conversation, close the mobile history drawer, and update the visible messages and selected session. |
| `send` | Trim user input, display it optimistically, POST it, append the reply, and refresh history and workspace data. Restore the input and remove the optimistic row when sending fails. |
| `upload` | Send a draft with a session ID, require a saved completion event, clear the matching transfer draft, and reload the saved chat history. Provide a local confirmation if the save succeeds but reloading fails. Keep the same upload ID and session for retries. |
| Mount and scrolling effects | Load history, scroll new activity into view, and resume a sandbox draft from session storage via a deferred callback. A ref prevents automatic re-entry. |
| `handleFile` | Validate the attachment and use the current chat session or assign a new one before `upload`. |
| `drop`, `submit` | Route drop and submit events to `handleFile` and `send`. The composer additionally handles Enter, Shift+Enter, and input-method composition. |

**Other dashboard components**

| Source and symbol | Responsibility |
| --- | --- |
| [`dashboard.tsx`](../components/dashboard.tsx) · `OverviewPage` | Render metrics, watchlist, recent alerts, and recently added parts. Pull today's lookup total from the server-backed context. |
| `add`, `Metric` | `add` validates the quick-add input, checks for an existing client-visible part, and updates feedback. `Metric` formats one number and wraps it in a link if a destination is provided. |
| [`saved-parts.tsx`](../components/saved-parts.tsx) · `SavedPartsPage`, `removeButton` | Filter locally by the MPN or description, render a desktop table or mobile list, and pass the selected row to a confirmation dialog. The inner helper builds the remove action in both layouts. |
| [`alerts.tsx`](../components/alerts.tsx) · `AlertsPage`, `update` | Combine a text search with severity or unread filters. The inner mutation wrapper manages busy and error states for read changes. The removal dialog invokes the context action for the selected row. |
| [`settings.tsx`](../components/settings.tsx) · `SettingsPage` | Explain guest storage, show part and alert counts, and require confirmation for clearing one collection. The inline confirmation awaits the mutation and reports success. |

**[`components/ui-shared.tsx`](../components/ui-shared.tsx)**

| Symbol | Responsibility |
| --- | --- |
| `BrandMark` | Link the original SVG mark and optional wordmark to the home page. |
| `PageHeading`, `SectionTitle` | Provide consistent semantic page and section headings with optional supporting text or action. |
| `EmptyState` | Show the title and description for an empty list or filter result with optional icon and action. |
| `SearchField` | Render a labeled controlled search input and call its parent when the text changes. |
| `StatusPill`, `Urgency` | Show text with a semantic status tone. `Urgency` maps the three urgency values to a label and tone. |
| `DateLabel` | Render a localized date inside a semantic `time` element. |
| `ConfirmDialog`, `confirm` | Open a native modal with accessible labeling and cancel-first focus, handle Escape and the async action, prevent duplicates while busy, show errors, and restore focus on close. The parent closes the dialog after a successful action. |

## Configuration and supporting files

### Runtime settings

| Variable | What it controls |
| --- | --- |
| `APP_ORIGIN` | FastAPI's expected browser origin. Defaults to `http://localhost:3000`. Use the actual frontend origin, for example `http://localhost:3001` when running Next.js on 3001. For an HTTPS origin, the guest cookie is marked Secure. |
| `FASTAPI_URL` | Next.js rewrite destination, defaulting to `http://127.0.0.1:8000`. Set it before building when the backend uses a different address. |
| `OEM_SECRETS_API_KEY` | Enables live stock, price, and lead-time lookups. Without it, an import with valid parsed rows can be saved with the lookups marked `unchecked`. |
| `ANTHROPIC_API_KEY` | Enables the assistant and free-form BOM extraction. Structured BOM parsing can run independently. |
| `ANTHROPIC_CHAT_MODEL` | Defaults to `claude-sonnet-5-5` in the current code. The app sends this ID for chat requests. Model availability depends on the provider account. |
| `ANTHROPIC_BOM_MODEL` | Defaults to `claude-haiku-4-5-20251001` in the current code. Used only when structured parsing yields no format match. |
| `SUPABASE_DATABASE_URL` | Optional Postgres connection string. When present, the app expects to authenticate and initialize its workspace schema on startup. |
| `OMNIPROCURE_DB_PATH` | Changes the SQLite file location. |
| `OEM_SECRETS_REQUESTS_PER_MINUTE`, `ANTHROPIC_REQUESTS_PER_MINUTE` | Default to 240 and 40 respectively. Each process keeps its own 60-second call budget. |

The process loads settings at startup. Keep provider secrets and the Postgres URI in `.env.local` or the deployment secret settings. The Supabase project URL, publishable key, and secret key sometimes appear in local setup instructions. FastAPI's implementation reads the database URI to connect directly to Postgres.

### Tooling, styles, and assets

| File | Role in the repo |
| --- | --- |
| [`next.config.ts`](../next.config.ts) | `rewrites()` routes API paths to FastAPI. `redirects()` preserves the old sign-in URL. The configured proxy timeout is 360 seconds. |
| [`app/globals.css`](../app/globals.css) | Tailwind import, app design tokens, reusable controls, page layouts, responsive rules, and reduced-motion styling. Styles are shared across the landing and dashboard components. |
| [`package.json`](../package.json), [`package-lock.json`](../package-lock.json) | Next.js commands and frontend dependencies, plus the exact resolved npm dependency tree for `npm ci`. |
| [`requirements.txt`](../requirements.txt) | Python dependency ranges for FastAPI, Uvicorn, HTTPX, Pydantic, dotenv, and Psycopg. |
| [`tsconfig.json`](../tsconfig.json) | TypeScript and JSX settings, the `@/*` path alias, and Next's generated type integration. Strict mode is currently disabled. |
| [`eslint.config.mjs`](../eslint.config.mjs), [`postcss.config.mjs`](../postcss.config.mjs) | Next.js and TypeScript lint configuration and the Tailwind PostCSS plugin. |
| [`components.json`](../components.json) | Component generator configuration and aliases, useful for design-tool context. The runtime imports its actual React components from `components/`. |
| [`app/favicon.ico`](../app/favicon.ico), [`docs/omniprocure-mark.svg`](omniprocure-mark.svg), [`public/`](../public/) | App favicon, README version of the brand mark, and static SVG assets. The UI renders the brand through `BrandMark`. |
| [`project.zip`](../project.zip) | Design/frontend archive kept in the repo. The application runs the source tree outside the ZIP. |
| [`vercel.json`](../vercel.json) | Empty deployment configuration. Deployments still need a running Python service behind the Next.js rewrite. |
| [`.gitignore`](../.gitignore), [`app/.vscode/settings.json`](../app/.vscode/settings.json) | Ignore local secrets, workspace data, dependencies, and build artifacts. The editor settings disable selected built-in CSS validators. |
| [`AGENTS.md`](../AGENTS.md), [`CLAUDE.md`](../CLAUDE.md), [`README.md`](../README.md) | Contributor instructions, a pointer to those instructions, and the project overview and setup guide. |

## Testing and demo

### What the automated backend tests prove

[`tests/test_api.py`](../tests/test_api.py) defines `ApiTest` with Python's `IsolatedAsyncioTestCase`, a temporary SQLite database per test, and HTTPX. The HTTPX `ASGITransport` calls FastAPI directly, and a separate `MockTransport` simulates provider traffic. The tests exercise real route handlers, payload validation, workspace cookies, and storage with deterministic responses from OEMsecrets and Claude.

| Test or helper | What to say about it |
| --- | --- |
| `asyncSetUp` | Create a temporary database, inject settings and mock providers, start app lifespan, and create a test client. |
| `browser` | Return an ASGI-backed HTTP client. Separate clients have separate cookie jars. |
| `upstream`, `offer` | Build mock OEMsecrets stock, price tiers, missing parts, failures, and a Claude tool call followed by a text reply. Record outbound requests for assertions. |
| `events` | Assert HTTP 200 and the event-stream content type, then decode each JSON `data:` line. |
| `test_public_bom_merges_rows_and_distinguishes_lookup_failure` | Checks quoted CSV, case normalization, summed quantities, no matches versus lookup failure, and preview without a workspace cookie. |
| `test_bom_prices_only_exact_parts_with_enough_stock_and_eligible_tiers` | Checks exact matching, minimum-order limits, a correct USD quantity tier, and exclusion of an invalid cheap offer. |
| `test_oversized_chunked_body_is_rejected_before_supplier_requests` | The local `body` generator sends multiple chunks. The oversized request returns 413 before any provider call. |
| `test_provider_budgets_are_shared_across_guest_workspaces` | Two cookie jars share one app-level provider budget. An exhausted Claude budget yields 429 and an exhausted OEMsecrets budget marks a BOM line failed. |
| `test_guest_bom_creates_cookie_and_saves_once_across_retries` | The saved upload creates a cookie and records the part, activity, and chat confirmation only once for a repeated upload ID. |
| `test_structured_bom_saves_without_provider_keys` | Structured input still saves, with supplier status `Not Checked` and zero outbound calls. |
| `test_invalid_bom_reports_error_without_supplier_requests` | An invalid CSV quantity produces a line-specific streamed error before any supplier work. |
| `test_separate_browsers_cannot_read_or_delete_each_others_data` | Guest cookie isolation, cross-origin mutation rejection, and absence of old monitoring and auth API endpoints. |
| `test_chat_tools_and_alert_mutations_use_guest_workspace` | A mocked assistant can save a part and create an alert, a separate guest cannot see the data, and the owner can mark the alert read. |
| `test_same_cookie_reopens_workspace_after_backend_restart` | The same cookie retrieves the saved part after creating a new app instance with the same database. |

Run the existing checks from the repo root with dependencies installed.

```bash
python -m unittest discover -s tests
npm run lint
npm run build
```

The checked-in test suite uses mocked providers and SQLite. A live verification is a separate step with valid provider credentials. A Postgres verification should use a disposable database or a dedicated test project and cover schema initialization, identical workspace scoping, and concurrent retries.

### Five-minute demo

1. Start FastAPI and Next.js following the [README](../README.md). With the default ports, check `http://localhost:3000` and `http://localhost:3000/api/health`. FastAPI's interactive API reference is at `http://127.0.0.1:8000/docs`.
2. Open the sandbox and load the embedded controller example. Process it and explain the input validation, results streaming, and the difference between a missing part and a failed lookup. Without OEMsecrets credentials, explicitly show the `Not Checked` state.
3. Save the BOM. Show Chat's confirmation and the resulting Saved Parts list. Explain how the UUID prevents duplicate database effects if the browser retries.
4. With both provider keys configured, ask “Which suppliers can fill 10 units of STM32F103C8T6?” Explain Claude's tool call and the source of the answer. Quote any price as a point-in-time estimate.
5. Open an incognito window to demonstrate a separate guest workspace. Return to the original window and explain how the cookie identifies the original data.

For a deeper demonstration, use browser dev tools to inspect the BOM response's event types and show the address staying on the frontend origin. Open provider request logs only in a controlled setting and keep credentials out of the demo.

## Recruiter questions

### Product and architecture

**What problem does this solve?** A procurement spreadsheet describes demand. OmniProcure checks which distributors can fill that demand for an exact manufacturer part number and preserves the sourcing context in a workspace.

**Why keep React and FastAPI as two services?** Next.js handles page routing and the React interface. Python supplies the CSV parser, validation, provider calls, and data workflows. The proxy keeps the browser-facing API on the same origin while giving the backend its own process.

**Walk me through an upload without looking at the code.** Browser file validation → JSON POST → FastAPI body guard and Pydantic model → deterministic parser or extraction → exact supplier lookups → streamed line results → optional transactional save.

**Which parts use AI?** Claude handles sourcing conversations and free-form BOM extraction. FastAPI calculates quote eligibility and cost from OEMsecrets data. Structured imports have a deterministic path, which works with provider credentials missing.

**Does it monitor suppliers in the background?** The app checks stock on request through a BOM or a chat tool. Assistant-generated sourcing alerts appear in the workspace inbox.

### Correctness and concurrency

**Why prefer a deterministic parser for CSV?** The format already has structure. A CSV parser can handle quotes, delimiter differences, missing fields, and row-level errors predictably. The model is reserved for text whose structure the code cannot recognize.

**How do you avoid recommending the wrong component?** The supplier adapter checks equality against the provider's part number, source part number, and explicit aliases. It also checks stock and order size. A superficially similar part can be electrically or physically incompatible.

**How do you pick a price break?** For quantity 10, consider tiers whose threshold is at most 10. Use the highest eligible threshold, then the lower price if the threshold is tied. Check that the supplier can fulfill the entire quantity and meets its minimum-order condition before contributing to the estimate.

**Why use a stream?** One slow supplier lookup should not delay every result. The POST starts a stream, `as_completed` yields finished items, and the browser updates the table incrementally. The terminal event carries the final outcome. A JSON POST works naturally for the upload body, and the browser reads its fetch response directly.

**How do you control parallel provider work?** Semaphores bound simultaneous work. A separate timestamp deque bounds how many calls can start within a rolling minute. Both controls are process-local. A multi-instance deployment would need shared or gateway limits for an overall quota.

**What happens if the client retries after saving?** The upload ID is stable across retries, and the database has a uniqueness constraint on workspace and upload ID. The transaction checks that insert first. Existing archives skip all related writes. Provider lookups can run again, so write idempotency and request deduplication are different concerns.

**What would you change for a 5,000-row BOM?** The current limit is 100 unique parts. For larger uploads, I'd move sourcing to durable jobs, cap work per workspace, deduplicate or cache short-lived quotes, and expose progress via a job ID. The UI could paginate results and resume viewing a job.

**How would you improve the money calculation?** The code checks and compares input tier values with Decimal and later uses floats for the estimate and JSON output. For invoice-quality accounting I'd keep Decimal or integer minor units end to end and document rounding per currency and line.

### Storage and security

**How can guests be isolated without sign-in?** The browser receives a random HTTP-only token. FastAPI hashes it into a workspace ID, and the storage layer includes that value in every read, update, and delete. The tests demonstrate that a separate cookie jar cannot read or delete another guest's saved row.

**Would you call that authentication?** I would call it a browser-bound guest session. The bearer token grants access to that workspace. Accounts, cross-device recovery, server-side revocation, and a workspace retention policy would be separate product choices.

**What stops a malicious model response?** The backend dispatches only registered tool names, validates inputs, and injects the scoped workspace itself. Model instructions guide behavior, while the Python checks enforce the data boundary. Mutation tools still have side effects, so a higher-risk app could add explicit user confirmation and independent policy checks before running them.

**How do you prevent SQL injection?** Bind user values as database parameters and escape special wildcard characters for literal search. Table and column identifiers are constructed only from internal choices. A future API that accepts identifiers would need an allowlist.

**Where do Supabase API keys fit?** The running React app uses FastAPI. For hosted storage FastAPI authenticates with a Postgres URI and works in the private schema. The old Supabase Auth migration belongs to the legacy public schema.

**How would you debug a Supabase connection issue?** Check which config FastAPI loads, validate the URI independently, and distinguish network or TLS failures, rejected credentials, and missing schema permissions. A successful browser health response shows the app is responding. It does not establish that a newly edited connection URI has been loaded or authenticated.

**What does “production ready” mean here?** The code has validation, bounded uploads and provider calls, guest data scoping, and transactional saves. A public production rollout would still need tested infrastructure, HTTPS, provider spending limits, a backup and retention policy, and observability suited to the deployment.

### Testing and ownership

**How did you prove two users are isolated?** The test creates two HTTP clients with separate cookie jars. The second client reads an empty list and attempts a deletion with the first client's row ID. The first client's row remains. The test exercises the real API and local database.

**How do you test supplier errors without network calls?** Inject HTTPX's mock outbound transport, return known provider responses, and assert against the real route output. The price-tier fixture contains a cheaper lookalike, a cheaper offer short of stock, and a minimum-order case.

**What is the biggest limitation you would address next?** Choose one and connect it to evidence. For example, preview and save can source the same list twice, so I'd reuse a short-lived, server-side result keyed to the input and workspace. Another option is a shared rate limiter for public deployments across multiple workers.

**What if a tool mutates data and Claude later times out?** Each tool write can commit on its own. The final conversation pair is a separate write, so the user may see an error after a tool side effect. If atomic behavior across the conversation matters, I'd separate planned actions from committed actions and attach operation IDs to recover status.

**What did you personally contribute?** Pick a change you can trace. Explain the symptom, the function where you fixed it, a specific test, and one remaining trade-off. The quote eligibility rules, idempotent saves, and SQLite/Postgres adapter are all concrete topics to study.

### Rehearsal prompts

- Trace a CSV with duplicate MPNs and a missing quantity. Predict the normalized request sent to OEMsecrets.
- Explain what the UI displays for an empty supplier response, a provider error, and a missing provider key.
- Draw the request boundary and point to where values are validated, where provider calls happen, and where workspace filtering is enforced.
- Explain the difference between a preview, a saved BOM, a retry, and a pasted BOM processed through a chat tool.
- Pick one limitation and describe the smallest change, the test that would catch a regression, and what could still fail after the change.

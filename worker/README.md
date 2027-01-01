# Persistent Cloud Trader runner

This is a separate, always-on Node 22 process. It is intentionally **not** a Vercel function: the runner keeps Deriv WebSocket connections open, evaluates the same saved-strategy signal functions as the browser scanner, and persists command/settlement state in the private Supabase tables.

## Safety defaults

- `CLOUD_TRADER_ENABLE_TRADING` defaults to `false`; the Telegram API rejects starts unless a live worker heartbeat advertises execution capability.
- `CLOUD_TRADER_ENABLE_REAL_TRADING` defaults to `false`, independently of demo execution. A REAL start is refused unless this is explicitly enabled **and** the linked Telegram user presses the separate REAL-account risk-confirmation button for that start.
- Worker starts are fail-closed on Deriv authorization failure, missing/invalid market pip metadata, ambiguous order outcomes, unknown settlement, expired REAL confirmation, stale worker heartbeat, or mismatched account type.
- The web client sends an OAuth access token only over HTTPS to `/api/cloud-trader`; the API validates it against Deriv and stores only AES-256-GCM ciphertext. PATs are deliberately not accepted.
- All per-account rows and worker records have RLS enabled with public/anon/authenticated access revoked. Only the Vercel API and runner service-role credentials may access them.
- The three reference strategies already marked “waiting for validation” in the shared evaluator (`digit-transition-matrix`, `cross-market-opportunity-scanner`, `adaptive-ensemble-strategy`) remain non-triggering; this worker does not invent missing statistical rules.

**Do not enable real trading because the container starts successfully.** First deploy with execution disabled, check heartbeats and Telegram linking, then use a dedicated Deriv demo account and verify start/pause/stop, restart recovery, settlement, stop-loss/take-profit, and watchdog behavior. Only then consider setting the independent REAL switch. Trading can lose the full stake.

## Supabase setup

Apply `supabase/migrations/20261012_cloud_trader_telegram_runner.sql` to the exact Supabase project used by the app. It creates two private, service-role-only tables. Do not apply credentials, tokens, or user data from chat.

The app's existing public Supabase publishable key is **not** sufficient for these tables. Configure the following environment values in both the Vercel API project and the worker host:

- `CLOUD_TRADER_SUPABASE_URL` — Supabase project URL.
- `CLOUD_TRADER_SERVICE_ROLE_KEY` — preferred legacy Supabase service-role credential. The worker/API can also read `SUPABASE_SERVICE_ROLE_KEY` or the existing server-only `SUPABASE_SECRET_KEY` (`sb_secret_...`). Never expose these in browser variables.
- `CLOUD_TRADER_ENCRYPTION_KEY` — strongly recommended, independently generated 32-byte key encoded as base64 or 64 hex characters. Keep a durable secure backup; losing it makes stored Deriv credentials unrecoverable. If omitted, the API and worker derive a purpose-separated key with HKDF from the Supabase server key and project URL. Rotating that Supabase key or switching later to a dedicated encryption key will make existing OAuth ciphertext unreadable unless it is re-encrypted first.
- `TELEGRAM_BOT_TOKEN` — the same Telegram bot token already used by `/api/telegram`.
- `DERIV_LEGACY_APP_ID` — numeric Deriv WebSocket application ID (not the OAuth client ID). Optional `DERIV_WS_URL` can override the production WS endpoint.
- `DERIV_OAUTH_APP_ID` (optional) — Deriv OAuth client ID sent as `Deriv-App-ID` while validating account ownership; otherwise the configured `NEXT_PUBLIC_DERIV_APP_ID` is used when available. `DERIV_OPTIONS_API_BASE_URL` can override the Deriv accounts-validation API base, and `DERIV_ENV=preview` selects Deriv staging.

In the app, sign in with Deriv OAuth (PAT sessions are not stored), select/open a saved bot to sync its configuration, connect a private Telegram chat, choose **Link bot controls**, and tap the one-time confirmation button sent to that same chat within 10 minutes. The button is bound to the authenticated Deriv account and the pending chat; old `/link CODE` requests remain accepted only while their original code is valid. If another user's active webhook already owns Telegram updates, the app will not remove it to run polling; start the bot in Telegram, copy the Chat ID shown by `/start`, and paste it into the app. Reopening another saved bot makes it the single remotely selected bot for that Deriv account; changing its settings is blocked while the remote runner is running/paused.

## Worker deployment

Build `Dockerfile.cloud-trader` on an always-on Docker host (Railway, Render, Fly.io, or a managed VM). The worker uses a per-account atomic Supabase lease, renewed every poll and expiring after 30 seconds if its process crashes, so concurrent replicas will not intentionally execute one account at once. Start with one replica and retain that conservative deployment posture until restart and failover are verified. Run `npm test` in this directory for virtual timeout, batch settlement, ambiguous-order, and persisted-contract restoration checks. Configure the shared variables above plus:

- `CLOUD_TRADER_ENABLE_TRADING=false` initially. Turn on only after the demo checks described above.
- `CLOUD_TRADER_ENABLE_REAL_TRADING=false` and keep it off unless REAL execution is deliberately enabled after demo verification.
- Optional `CLOUD_TRADER_WORKER_ID` for a stable, unique worker name.

The worker writes a heartbeat every 10 seconds. Telegram `/startbot` requires a capable worker heartbeat younger than 45 seconds. `/pausebot` stops new entries while existing positions remain monitored; `/stopbot` requests a stop and continues monitoring already purchased contracts to settlement. `/status` distinguishes actual runner state from the requested state and calls out a stale/offline worker. `/unlink` removes this Telegram chat from the Deriv account after the runner has stopped and open contracts are resolved.

For a local **non-trading** startup check, install the isolated worker dependencies and run it with database credentials but both execution flags false:

```sh
cd worker
npm ci
npm start
```

The process requires a numeric `DERIV_LEGACY_APP_ID` and private Supabase credentials. Keep secrets in the host's secret manager or an ignored local env file; never commit them.

## Supported control lifecycle

- `sync` is initiated by the web app and validated against Deriv OAuth; only the currently selected saved bot config is stored server-side for each Deriv login ID.
- Telegram control linking uses a one-time, expiring inline confirmation bound to the authenticated account and same private chat. Legacy `/link CODE` replies remain supported for any unexpired preexisting request.
- `/startbot` errors if no saved bot is selected. DEMO starts require a fresh worker heartbeat. REAL starts require a second, expiring inline confirmation; old acknowledgements cannot authorize a later start.
- `/pausebot`, `/stopbot`, and `/status` operate on the persistent row, not browser local storage. Linked trade alerts show one state-aware Resume/Pause button plus **Open bot**; button actions use the same worker-heartbeat and REAL-risk checks as typed commands.
- The worker preserves open contract IDs and an ambiguous-order latch in durable state. If a purchase might have reached Deriv but the result is uncertain, it stops rather than retrying automatically.

This scaffold intentionally does not claim live execution until the migration is applied, secrets are installed in the correct deployments, a persistent worker is online, and the demo lifecycle has been verified.

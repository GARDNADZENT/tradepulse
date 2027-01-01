# Cloud Trader V2 worker (health-only first release)

This worker is part of the **same TradePulse repository and product**. Keep the existing TradePulse Vercel deployment for the app and API; deploy this directory as a background worker service from the same repository. It writes a private heartbeat to the existing TradePulse Supabase database so the V2 page can distinguish an offline worker from an online one.

> This initial service is deliberately health-only. It does not authenticate Deriv trading tokens, evaluate strategies, place contracts, or run bots. A heartbeat must never be interpreted as cloud trading being enabled.

## Use the existing project resources

1. Use the same Supabase project already configured for the TradePulse Vercel app. The heartbeat migration is included in this repository and has been applied to that existing database. Do not create a second app or database for V2.
2. Create one background worker service from this Git repository using `railway.json` (or build `worker/cloud-trader-v2/Dockerfile` on another container host). The worker process has no public HTTP port.
3. Keep the worker at one replica until stable per-replica heartbeats and task leasing are implemented.
4. Set these variables in the worker host's secret manager, using the values for the existing TradePulse Supabase project:
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY` (server-side secret/service-role key only; never the publishable key)
   - `CT_V2_WORKER_ID` (optional stable ID; defaults to `tradepulse-v2-worker`)
5. Keep Vercel's existing Supabase environment variables in the Vercel app. Do not copy secret values into this repository, browser configuration, or deployment logs.
6. Start the worker and verify that `GET /api/cloud-trader-v2/status` reports `online`. It considers a heartbeat stale after 90 seconds.

## Safety boundary

The worker writes `can_execute_trades: false`. The status API also always reports `executionEnabled: false`, including when the heartbeat is healthy. Actual cloud execution requires a separately reviewed Demo-first execution engine, explicit user consent to transfer credentials, encrypted credential storage, server-enforced risk controls, and lifecycle/settlement handling. Do not enable real-account execution by changing the heartbeat flag.

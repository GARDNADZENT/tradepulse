'use strict';

const VERSION = require('./package.json').version;
const INTERVAL_MS = 30_000;
const MAX_BACKOFF_MS = 60_000;
const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const workerId = String(process.env.CT_V2_WORKER_ID || process.env.RAILWAY_REPLICA_ID || 'tradepulse-v2-worker')
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .slice(0, 100);

if (!supabaseUrl || !serviceKey) {
    console.error('[cloud-trader-v2-worker] Missing required Supabase server configuration.');
    process.exit(1);
}

let shuttingDown = false;
let backoffMs = INTERVAL_MS;
let timer;

const writeHeartbeat = async () => {
    const endpoint = new URL(`${supabaseUrl}/rest/v1/cloud_trader_v2_workers`);
    endpoint.searchParams.set('on_conflict', 'worker_id');
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
            worker_id: workerId,
            last_heartbeat_at: new Date().toISOString(),
            worker_version: VERSION,
            can_execute_trades: false,
        }),
        signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Heartbeat rejected with HTTP ${response.status}`);
};

const tick = async () => {
    if (shuttingDown) return;
    try {
        await writeHeartbeat();
        backoffMs = INTERVAL_MS;
        console.info(`[cloud-trader-v2-worker] Heartbeat recorded. Trade execution remains disabled.`);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown error';
        console.error(`[cloud-trader-v2-worker] Heartbeat failed: ${message}`);
        backoffMs = Math.min(Math.max(backoffMs * 2, INTERVAL_MS), MAX_BACKOFF_MS);
    }
    if (!shuttingDown) timer = setTimeout(tick, backoffMs);
};

const shutdown = signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearTimeout(timer);
    console.info(`[cloud-trader-v2-worker] Received ${signal}; shutting down.`);
    process.exitCode = 0;
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

console.info('[cloud-trader-v2-worker] Starting health-only worker; trade execution is disabled.');
tick();

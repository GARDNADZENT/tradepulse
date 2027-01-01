const HEARTBEAT_FRESHNESS_MS = 90_000;
const json = (res, status, body) => res.status(status).setHeader('Cache-Control', 'no-store, max-age=0').json(body);

const getSupabaseConfig = () => ({
    url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    key: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '',
});

module.exports = async function handler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return json(res, 405, { status: 'unavailable', executionEnabled: false });
    }

    const { url, key } = getSupabaseConfig();
    if (!url || !key) return json(res, 200, { status: 'unconfigured', executionEnabled: false });

    try {
        const endpoint = new URL(`${url}/rest/v1/cloud_trader_v2_workers`);
        endpoint.searchParams.set('select', 'last_heartbeat_at,worker_version,can_execute_trades');
        endpoint.searchParams.set('order', 'last_heartbeat_at.desc');
        endpoint.searchParams.set('limit', '1');
        const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(5_000)
            : undefined;
        const response = await fetch(endpoint, {
            headers: { apikey: key, Authorization: `Bearer ${key}` },
            ...(signal ? { signal } : {}),
        });
        if (!response.ok) return json(res, 200, { status: 'unavailable', executionEnabled: false });
        const rows = await response.json();
        const worker = Array.isArray(rows) ? rows[0] : null;
        const heartbeat = worker?.last_heartbeat_at ? Date.parse(worker.last_heartbeat_at) : NaN;
        const online = Number.isFinite(heartbeat) && Date.now() - heartbeat <= HEARTBEAT_FRESHNESS_MS;
        const noWorkerStatus = process.env.VERCEL === '1' ? 'unsupported' : 'offline';

        return json(res, 200, {
            status: online ? 'online' : noWorkerStatus,
            lastHeartbeatAt: online ? worker.last_heartbeat_at : null,
            workerVersion: online && typeof worker.worker_version === 'string' ? worker.worker_version : null,
            // This first worker release is intentionally a health/heartbeat agent only.
            // Never infer trade execution from a worker heartbeat.
            executionEnabled: false,
        });
    } catch {
        return json(res, 200, { status: 'unavailable', executionEnabled: false });
    }
};

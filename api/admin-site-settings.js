const ALLOWED_TABS = new Set([
    'id-dbot-dashboard',
    'id-bot-builder',
    'id-ai-developer',
    'id-trading-bots',
    'id-dtrader',
    'id-ai-bots',
    'id-auto-trades',
    'id-tick-pulse',
    'id-trading-view',
    'id-copy-trading',
    'id-calculator',
    'id-analysis-tool',
    'id-digits-analysis',
    'id-tradepulse',
    'id-market-scanner',
]);

const send = (res, status, payload) =>
    res.status(status).setHeader('Cache-Control', 'no-store').json(payload);

const isSameOrigin = req => {
    const host = req.headers.host;
    try {
        const origin = new URL(req.headers.origin);
        return Boolean(host && origin.host === host && ['https:', 'http:'].includes(origin.protocol));
    } catch {
        return false;
    }
};

const normalizeTabs = tabs => {
    if (!Array.isArray(tabs)) return null;
    const unique = [...new Set(tabs.filter(tab => typeof tab === 'string' && ALLOWED_TABS.has(tab)))];
    return unique.length ? unique : null;
};

const verifyDerivOwner = async token => {
    if (typeof WebSocket !== 'function') throw new Error('Deriv identity verification is unavailable on this runtime.');
    const allowedLoginId = String(process.env.TRADERSPULSE_ADMIN_LOGINID || '').trim().toUpperCase();
    if (!allowedLoginId) throw new Error('Admin account is not configured. Set TRADERSPULSE_ADMIN_LOGINID in the existing deployment.');

    const rawAppId = String(process.env.NEXT_PUBLIC_DERIV_APP_ID || '1089').trim();
    const appId = /^\d+$/.test(rawAppId) ? rawAppId : '1089';
    const socket = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`);

    try {
        const authorize = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Deriv authorization timed out.')), 10000);
            const finish = (callback, value) => {
                clearTimeout(timer);
                callback(value);
            };
            socket.addEventListener('open', () => {
                socket.send(JSON.stringify({ authorize: token }));
            }, { once: true });
            socket.addEventListener('message', event => {
                let message;
                try {
                    message = JSON.parse(String(event.data));
                } catch {
                    return;
                }
                if (message.error) {
                    finish(reject, new Error('Deriv did not authorize this session. Sign in again with your Deriv account.'));
                    return;
                }
                if (message.msg_type === 'authorize') finish(resolve, message.authorize);
            });
            socket.addEventListener('error', () => finish(reject, new Error('Could not connect to Deriv for admin verification.')), { once: true });
        });

        const verifiedLoginId = String(authorize?.loginid || '').trim().toUpperCase();
        if (!verifiedLoginId || verifiedLoginId !== allowedLoginId) {
            throw new Error('This Deriv account is not authorized to administer TradersPulse.');
        }
        return verifiedLoginId;
    } finally {
        try { socket.close(); } catch { /* ignore close errors */ }
    }
};

const supabaseConfig = () => {
    const url = String(process.env.AI_LIMIT_SUPABASE_URL || '').replace(/\/$/, '');
    const key = String(process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY || '');
    if (!url || !key) throw new Error('Admin settings storage is not configured in the existing deployment.');
    return { url, key };
};

const resolveSettingsTarget = siteId => {
    if (!siteId) return 'studio_platform_settings?id=eq.1';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(siteId))) {
        throw new Error('Invalid site settings identifier.');
    }
    return `managed_sites?id=eq.${encodeURIComponent(siteId)}`;
};

const readTabs = async siteId => {
    const { url, key } = supabaseConfig();
    const target = resolveSettingsTarget(siteId);
    const response = await fetch(`${url}/rest/v1/${target}&select=enabled_tabs`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Could not read the site settings. Confirm the admin migration is installed.');
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) throw new Error(siteId ? 'The managed site was not found in Supabase.' : 'The platform settings row (id 1) was not found in Supabase.');
    return normalizeTabs(rows[0].enabled_tabs) || [...ALLOWED_TABS];
};

const saveTabs = async (tabs, siteId) => {
    const { url, key } = supabaseConfig();
    const target = resolveSettingsTarget(siteId);
    const response = await fetch(`${url}/rest/v1/${target}`, {
        method: 'PATCH',
        headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
        },
        body: JSON.stringify({ enabled_tabs: tabs }),
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Could not save tab settings to Supabase. Check the migration and platform row.');
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('No platform settings row was updated.');
    return normalizeTabs(rows[0].enabled_tabs) || [...ALLOWED_TABS];
};

module.exports = async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return send(res, 405, { error: 'Method not allowed.' });
    }
    if (!isSameOrigin(req)) return send(res, 403, { error: 'Invalid request origin.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return send(res, 415, { error: 'JSON required.' });
    }

    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const action = req.body?.action;
    if (!token || token.length > 4096 || !['get', 'save', 'report'].includes(action)) {
        return send(res, 400, { error: 'A Deriv-authenticated admin request is required.' });
    }

    try {
        const loginid = await verifyDerivOwner(token);
        if (action === 'report') {
            const dateFrom = String(req.body?.date_from || '');
            const dateTo = String(req.body?.date_to || '');
            const isDate = value => {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
                const parsed = new Date(`${value}T00:00:00Z`);
                return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
            };
            if (!isDate(dateFrom) || !isDate(dateTo) || dateFrom > dateTo) {
                return send(res, 400, { error: 'A valid UTC date range is required.' });
            }
            const spanDays = (Date.parse(`${dateTo}T00:00:00Z`) - Date.parse(`${dateFrom}T00:00:00Z`)) / 86400000;
            if (spanDays > 180) return send(res, 400, { error: 'Deriv markup reports support up to six months at a time.' });
            const appId = String(process.env.NEXT_PUBLIC_DERIV_APP_ID || '1089').trim();
            const query = new URLSearchParams({ date_from: dateFrom, date_to: dateTo });
            const reportResponse = await fetch(`https://api.derivws.com/applications/v1/markup-statistics?${query}`, {
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Deriv-App-ID': appId,
                },
                signal: AbortSignal.timeout(15000),
            });
            const report = await reportResponse.json();
            if (!reportResponse.ok) {
                const apiMessage = report?.errors?.[0]?.message;
                const guidance = reportResponse.status === 403
                    ? 'Deriv denied markup-report access. Sign in again with application_read scope and confirm it is enabled for the registered OAuth app.'
                    : apiMessage || 'Deriv markup report request failed.';
                return send(res, reportResponse.status === 403 ? 403 : 502, { error: guidance });
            }
            return send(res, 200, { loginid, data: report?.data || null, meta: report?.meta || null });
        }
        const siteId = req.body?.site_id || null;
        if (action === 'get') return send(res, 200, { loginid, enabled_tabs: await readTabs(siteId) });

        const tabs = normalizeTabs(req.body?.enabled_tabs);
        if (!tabs) return send(res, 400, { error: 'Keep at least one recognized site tab enabled.' });
        const enabled_tabs = await saveTabs(tabs, siteId);
        return send(res, 200, { loginid, enabled_tabs });
    } catch (error) {
        const message = String(error?.message || 'Admin request failed.');
        const status = /not authorized/i.test(message) ? 403 : /not configured|migration|settings row/i.test(message) ? 503 : 502;
        return send(res, status, { error: message });
    }
};

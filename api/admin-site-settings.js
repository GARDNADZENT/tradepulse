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

const timeoutSignal = milliseconds =>
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(milliseconds)
        : undefined;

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
    const allowedLoginId = String(process.env.TRADERSPULSE_ADMIN_LOGINID || '').trim().toUpperCase();
    if (!allowedLoginId) throw new Error('Admin account is not configured. Set TRADERSPULSE_ADMIN_LOGINID in the existing deployment.');

    // Use Deriv's HTTPS accounts endpoint from serverless functions. Opening a
    // WebSocket from the Vercel function can fail at the platform network edge,
    // even though the browser OAuth session and Deriv APIs are healthy.
    const environment = String(process.env.NEXT_PUBLIC_DERIV_ENV || 'production').trim().toLowerCase();
    const baseUrl = environment === 'staging'
        ? 'https://staging-api.derivws.com/trading/v1/'
        : 'https://api.derivws.com/trading/v1/';
    const rawAppId = String(process.env.NEXT_PUBLIC_DERIV_APP_ID || '1089').trim();
    const appId = /^\d+$/.test(rawAppId) ? rawAppId : '1089';
    const endpoint = `${baseUrl}options/accounts`;
    const makeRequest = includeAppId => fetch(endpoint, {
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            ...(includeAppId ? { 'Deriv-App-ID': appId } : {}),
        },
        signal: timeoutSignal(10000),
    });

    let response = await makeRequest(true);
    // OAuth tokens may already be bound to their app. Retry without the header
    // if the Deriv account endpoint rejects the supplied app-id header.
    if (!response.ok) {
        const retryResponse = await makeRequest(false);
        if (retryResponse.ok) response = retryResponse;
    }
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            throw new Error('Deriv did not authorize this session. Sign in again with your Deriv account.');
        }
        throw new Error(`Could not verify the Deriv account (HTTP ${response.status}).`);
    }

    const payload = await response.json();
    const accounts = Array.isArray(payload?.data) ? payload.data : [];
    const hasOwnerAccount = accounts.some(account =>
        String(account?.account_id || '').trim().toUpperCase() === allowedLoginId
    );
    if (!hasOwnerAccount) {
        throw new Error('This Deriv account is not authorized to administer TradersPulse.');
    }
    return allowedLoginId;
};

const supabaseConfig = () => {
    // Owner settings were deployed with the server-only AI_LIMIT pair; keep
    // that matched project/key pair authoritative. Do not mix it with the
    // browser Supabase URL, which may point at a separate application database.
    const adminUrl = String(process.env.AI_LIMIT_SUPABASE_URL || '').replace(/\/$/, '');
    const adminKey = String(process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY || '');
    if (adminUrl && adminKey) return { url: adminUrl, key: adminKey };

    const appUrl = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
    const appKey = String(process.env.SUPABASE_SECRET_KEY || '');
    if (appUrl && appKey) return { url: appUrl, key: appKey };
    throw new Error('Admin settings storage is not configured. Set a matching Supabase URL and server secret key.');
};

const resolveSettingsTarget = siteId => {
    if (!siteId) return 'studio_platform_settings?id=eq.1';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(siteId))) {
        throw new Error('Invalid site settings identifier.');
    }
    return `managed_sites?id=eq.${encodeURIComponent(siteId)}`;
};

const listManagedSites = async () => {
    const { url, key } = supabaseConfig();
    const fetchSites = columns => fetch(`${url}/rest/v1/managed_sites?select=${columns}&status=eq.active&order=slug.asc`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: timeoutSignal(8000),
    });
    let response = await fetchSites('id,slug,brand_name,vercel_domain,custom_domain,status');
    // Older tenant schemas may not have vercel_domain; slug matching still
    // resolves the default *.vercel.app hostname for those sites.
    if (!response.ok && [400, 404].includes(response.status)) {
        response = await fetchSites('id,slug,brand_name,custom_domain,status');
    }
    if (!response.ok) throw new Error(`Could not load managed sites from the configured Supabase project (HTTP ${response.status}).`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Managed site list returned an invalid response.');
    return rows.map(site => ({
        id: String(site.id || ''),
        slug: String(site.slug || ''),
        brand_name: String(site.brand_name || site.slug || 'Managed site'),
        vercel_domain: site.vercel_domain ? String(site.vercel_domain) : '',
        custom_domain: site.custom_domain ? String(site.custom_domain) : '',
        status: String(site.status || 'active'),
    }));
};

const readTabs = async siteId => {
    const { url, key } = supabaseConfig();
    const target = resolveSettingsTarget(siteId);
    const response = await fetch(`${url}/rest/v1/${target}&select=enabled_tabs`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: timeoutSignal(8000),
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
        signal: timeoutSignal(8000),
    });
    if (!response.ok) throw new Error('Could not save tab settings to Supabase. Check the migration and platform row.');
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error(siteId
            ? 'No settings were saved: this site ID was not found in the configured Supabase project.'
            : 'No platform settings row was updated.');
    }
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
    if (!token || token.length > 4096 || !['get', 'save', 'report', 'list_sites'].includes(action)) {
        return send(res, 400, { error: 'A Deriv-authenticated admin request is required.' });
    }

    try {
        const loginid = await verifyDerivOwner(token);
        if (action === 'list_sites') return send(res, 200, { loginid, sites: await listManagedSites() });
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
                signal: timeoutSignal(15000),
            });
            const reportText = await reportResponse.text();
            let report;
            try {
                report = reportText ? JSON.parse(reportText) : {};
            } catch {
                report = { message: reportText };
            }
            const scopeDenied = reportResponse.status === 403 || /insufficient scopes/i.test(reportText);
            if (!reportResponse.ok || scopeDenied) {
                const apiMessage = report?.errors?.[0]?.message || report?.message;
                const guidance = scopeDenied
                    ? 'Deriv denied markup-report access. Sign in again to grant Application insights (application_read) to the TradePulse OAuth app.'
                    : apiMessage || 'Deriv markup report request failed.';
                return send(res, scopeDenied ? 403 : 502, { error: guidance });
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

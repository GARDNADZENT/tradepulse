const send = (res, status, payload) =>
    res.status(status).setHeader('Cache-Control', 'no-store').json(payload);

const getSupabaseConfig = () => {
    // Match the Owner Area's authoritative Supabase pair. Never expose either
    // value to the browser; this endpoint only returns the public tab allowlist.
    const url = String(process.env.AI_LIMIT_SUPABASE_URL || '').replace(/\/$/, '');
    const key = String(process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY || '');
    if (!url || !key) throw new Error('Managed-site settings storage is not configured.');
    return { url, key };
};

const getRequestHost = req => {
    const rawHost = String(req.headers.host || '').trim();
    if (!rawHost) return '';
    try {
        return new URL(`https://${rawHost}`).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
};

const lookupSite = async (url, key, column, value) => {
    const query = new URLSearchParams({
        select: 'enabled_tabs',
        status: 'eq.active',
        [column]: `eq.${value}`,
        limit: '1',
    });
    const response = await fetch(`${url}/rest/v1/managed_sites?${query}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(8000)
            : undefined,
    });
    if (!response.ok) throw new Error('Could not load public site navigation settings.');
    const rows = await response.json();
    return Array.isArray(rows) ? rows[0] || null : null;
};

module.exports = async function handler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return send(res, 405, { error: 'Method not allowed.' });
    }

    const host = getRequestHost(req);
    if (!host || host === 'localhost' || host.endsWith('.e2b.app')) {
        return send(res, 404, { error: 'No managed site for this host.' });
    }

    try {
        const { url, key } = getSupabaseConfig();
        let site = null;
        if (host.endsWith('.vercel.app')) {
            site = await lookupSite(url, key, 'vercel_domain', host);
            if (!site) {
                const slug = host.slice(0, -'.vercel.app'.length);
                if (!slug.includes('.')) site = await lookupSite(url, key, 'slug', slug);
            }
        } else {
            site = await lookupSite(url, key, 'custom_domain', host);
        }

        if (!site || !Array.isArray(site.enabled_tabs)) {
            return send(res, 404, { error: 'Managed site navigation settings were not found.' });
        }
        return send(res, 200, {
            enabled_tabs: site.enabled_tabs.filter(tab => typeof tab === 'string'),
        });
    } catch (error) {
        return send(res, 503, { error: String(error?.message || 'Could not load site navigation settings.') });
    }
};

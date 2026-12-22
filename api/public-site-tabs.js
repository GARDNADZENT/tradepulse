const send = (res, status, payload) =>
    res.status(status).setHeader('Cache-Control', 'no-store').json(payload);

const throwHttpError = (status, body) => {
    const error = new Error(`Supabase HTTP ${status}`);
    error.httpStatus = status;
    const safePostgrestCode = /^[A-Z0-9]{5}$/.test(String(body?.code || ''))
        || /^PGRST\d{3}$/.test(String(body?.code || ''))
        ? String(body.code)
        : '';
    error.diagnosticCode = `HTTP_${status}${safePostgrestCode ? `:${safePostgrestCode}` : ''}`;
    throw error;
};

const assertSuccessfulResponse = async response => {
    if (response.ok) return;
    let body;
    try {
        body = await response.json();
    } catch {
        // Some gateway errors are not JSON; report only their status.
    }
    throwHttpError(response.status, body);
};

const isHtmlView = req => {
    if (req.query?.view === '1') return true;
    try {
        return new URL(req.url || '/', 'https://local.invalid').searchParams.get('view') === '1';
    } catch {
        return false;
    }
};

const renderTabsView = (res, tabs) => {
    const items = tabs.map(tab => {
        const escaped = String(tab)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/\"/g, '&quot;')
            .replace(/'/g, '&#39;');
        return `<li>${escaped}</li>`;
    }).join('');
    return res
        .status(200)
        .setHeader('Cache-Control', 'no-store')
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(`<!doctype html><html><head><title>Managed site navigation</title></head><body><h1>Enabled site tabs</h1><ul>${items}</ul></body></html>`);
};

const getSupabaseConfigs = () => {
    // The Owner Area can use either server-only pair. Try the AI-limit pair
    // first, then the app pair if it is distinct; never expose either value.
    const configs = [];
    const adminUrl = String(process.env.AI_LIMIT_SUPABASE_URL || '').replace(/\/$/, '');
    const adminKey = String(process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY || '');
    if (adminUrl && adminKey) configs.push({ source: 'AI_LIMIT', url: adminUrl, key: adminKey });

    const appUrl = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
    const appKey = String(process.env.SUPABASE_SECRET_KEY || '');
    if (appUrl && appKey && !configs.some(config => config.url === appUrl && config.key === appKey)) {
        configs.push({ source: 'SUPABASE', url: appUrl, key: appKey });
    }
    if (configs.length) return configs;
    throw new Error('Managed-site settings storage is not configured.');
};

const getRequestHost = req => {
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (!rawHost) return '';
    try {
        return new URL(`https://${rawHost}`).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
};

const postgrestEquals = value => {
    // PostgREST treats periods and other punctuation as filter syntax unless
    // the scalar is quoted. Domains contain periods, so an unquoted hostname
    // produces HTTP 400 instead of returning the matching site.
    const escaped = String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `eq."${escaped}"`;
};

const lookupSite = async (url, key, column, value) => {
    const query = new URLSearchParams({
        select: 'enabled_tabs',
        status: 'eq.active',
        [column]: postgrestEquals(value),
        limit: '1',
    });
    const response = await fetch(`${url}/rest/v1/managed_sites?${query}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(8000)
            : undefined,
    });
    await assertSuccessfulResponse(response);
    const rows = await response.json();
    return Array.isArray(rows) ? rows[0] || null : null;
};

const lookupGeneratedVercelAlias = async (url, key, host) => {
    // Vercel's stable project/deployment aliases include a generated suffix
    // after the project slug (for example, <slug>-<hash>-owner.vercel.app).
    // The hostname itself is never trusted as a database slug; compare it only
    // against active site slugs returned by the server-side Supabase query.
    const query = new URLSearchParams({
        select: 'slug,enabled_tabs',
        status: 'eq.active',
        limit: '100',
    });
    const response = await fetch(`${url}/rest/v1/managed_sites?${query}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(8000)
            : undefined,
    });
    await assertSuccessfulResponse(response);
    const rows = await response.json();
    if (!Array.isArray(rows)) return null;
    return rows
        .filter(site => typeof site?.slug === 'string' && host.startsWith(`${site.slug.toLowerCase()}-`))
        .sort((left, right) => right.slug.length - left.slug.length)[0] || null;
};

const lookupManagedSite = async (config, host) => {
    if (host.endsWith('.vercel.app')) {
        let site = null;
        try {
            site = await lookupSite(config.url, config.key, 'vercel_domain', host);
        } catch (error) {
            // Some active schemas predate vercel_domain. A failed optional
            // domain lookup must not block the canonical slug lookup.
            if (![400, 404].includes(error?.httpStatus)) throw error;
        }
        if (site) return { site, matchedBy: 'vercel_domain' };

        const slug = host.slice(0, -'.vercel.app'.length);
        if (!slug.includes('.')) {
            const slugSite = await lookupSite(config.url, config.key, 'slug', slug);
            if (slugSite) return { site: slugSite, matchedBy: 'slug' };
        }

        const aliasSite = await lookupGeneratedVercelAlias(config.url, config.key, slug);
        return aliasSite ? { site: aliasSite, matchedBy: 'vercel_alias' } : null;
    }

    const site = await lookupSite(config.url, config.key, 'custom_domain', host);
    return site ? { site, matchedBy: 'custom_domain' } : null;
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

    const diagnosticView = isHtmlView(req);
    let configs;
    try {
        configs = getSupabaseConfigs();
    } catch {
        return send(res, 503, {
            error: 'Managed-site settings storage is not configured.',
            ...(diagnosticView ? { diagnostics: ['NO_CONFIGURED_DATABASE_PAIR'] } : {}),
        });
    }

    const diagnostics = [];
    for (const config of configs) {
        try {
            const result = await lookupManagedSite(config, host);
            const tabs = result?.site?.enabled_tabs;
            if (!Array.isArray(tabs) || tabs.length === 0) {
                diagnostics.push(`${config.source}:NO_ACTIVE_SITE_SETTINGS`);
                continue;
            }
            const enabledTabs = tabs.filter(tab => typeof tab === 'string');
            if (diagnosticView) return renderTabsView(res, enabledTabs);
            return send(res, 200, { enabled_tabs: enabledTabs });
        } catch (error) {
            const code = error?.diagnosticCode || (error?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR');
            diagnostics.push(`${config.source}:${code}`);
        }
    }

    const hadRequestErrors = diagnostics.some(item => !item.endsWith(':NO_ACTIVE_SITE_SETTINGS'));
    if (hadRequestErrors) {
        return send(res, 503, {
            error: 'Could not load public site navigation settings.',
            ...(diagnosticView ? { diagnostics } : {}),
        });
    }
    return send(res, 404, {
        error: 'Managed site navigation settings were not found.',
        ...(diagnosticView ? { diagnostics } : {}),
    });
};

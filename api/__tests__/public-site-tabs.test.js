const handler = require('../public-site-tabs');

const jsonResponse = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

const makeRequest = (method = 'GET', host = 'tradepulse-lovat.vercel.app', query = {}) => ({
    method,
    headers: { host },
    query,
});

const makeResponse = () => ({
    statusCode: 200,
    headers: {},
    status(statusCode) {
        this.statusCode = statusCode;
        return this;
    },
    setHeader(key, value) {
        this.headers[key] = value;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    },
    send(body) {
        this.body = body;
        return this;
    },
});

describe('public managed-site tab settings', () => {
    const originalEnv = {};
    const originalFetch = global.fetch;

    beforeAll(() => {
        ['AI_LIMIT_SUPABASE_URL', 'AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'].forEach(key => {
            originalEnv[key] = process.env[key];
        });
    });

    beforeEach(() => {
        process.env.AI_LIMIT_SUPABASE_URL = 'https://tenant-db.example';
        process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY = 'server-only-key';
        delete process.env.SUPABASE_URL;
        delete process.env.SUPABASE_SECRET_KEY;
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    afterAll(() => {
        Object.keys(originalEnv).forEach(key => {
            if (originalEnv[key] === undefined) delete process.env[key];
            else process.env[key] = originalEnv[key];
        });
    });

    it('returns only the active site tab allowlist from the Site Control database', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse(200, [{
            enabled_tabs: ['id-dbot-dashboard', 'id-calculator'],
        }]));
        const response = makeResponse();

        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(200);
        expect(response.body).toEqual({ enabled_tabs: ['id-dbot-dashboard', 'id-calculator'] });
        expect(global.fetch.mock.calls[0][0]).toContain('https://tenant-db.example/rest/v1/managed_sites?');
        expect(new URL(global.fetch.mock.calls[0][0]).searchParams.get('vercel_domain'))
            .toBe('eq."tradepulse-lovat.vercel.app"');
        expect(global.fetch.mock.calls[0][1].headers.apikey).toBe('server-only-key');
        expect(response.headers['Cache-Control']).toBe('no-store');
    });

    it('uses the same fallback Supabase pair as the owner settings API when the AI-limit pair is absent', async () => {
        delete process.env.AI_LIMIT_SUPABASE_URL;
        delete process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY;
        process.env.SUPABASE_URL = 'https://owner-settings-db.example/';
        process.env.SUPABASE_SECRET_KEY = 'owner-server-key';
        global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse(200, [{
            enabled_tabs: ['id-bot-builder'],
        }]));
        const response = makeResponse();

        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(200);
        expect(response.body).toEqual({ enabled_tabs: ['id-bot-builder'] });
        expect(global.fetch.mock.calls[0][0]).toContain('https://owner-settings-db.example/rest/v1/managed_sites?');
        expect(global.fetch.mock.calls[0][1].headers.apikey).toBe('owner-server-key');
    });

    it('tries the owner settings database pair when the first configured pair is rejected', async () => {
        process.env.SUPABASE_URL = 'https://owner-settings-db.example';
        process.env.SUPABASE_SECRET_KEY = 'owner-server-key';
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(401, { message: 'do not leak this response' }))
            .mockResolvedValueOnce(jsonResponse(200, [{ enabled_tabs: ['id-bot-builder'] }]));
        const response = makeResponse();

        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(200);
        expect(response.body).toEqual({ enabled_tabs: ['id-bot-builder'] });
        expect(global.fetch.mock.calls[0][0]).toContain('https://tenant-db.example/');
        expect(global.fetch.mock.calls[1][0]).toContain('https://owner-settings-db.example/');
        expect(global.fetch.mock.calls[1][1].headers.apikey).toBe('owner-server-key');
    });

    it('shows safe HTTP status diagnostics without leaking the Supabase response body', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse(401, { message: 'secret details' }));
        const response = makeResponse();

        await handler(makeRequest('GET', 'tradepulse-lovat.vercel.app', { view: '1' }), response);

        expect(response.statusCode).toBe(503);
        expect(response.body).toEqual({
            error: 'Could not load public site navigation settings.',
            diagnostics: ['AI_LIMIT:HTTP_401'],
        });
        expect(JSON.stringify(response.body)).not.toContain('secret details');
    });

    it('includes a safe PostgREST error code in diagnostics without leaking its message', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(400, {
                code: 'PGRST100',
                message: 'do not leak database error text',
            }))
            .mockResolvedValueOnce(jsonResponse(400, {
                code: 'PGRST100',
                message: 'do not leak database error text',
            }));
        const response = makeResponse();

        await handler(makeRequest('GET', 'tradepulse-lovat.vercel.app', { view: '1' }), response);

        expect(response.body.diagnostics).toEqual(['AI_LIMIT:HTTP_400:PGRST100']);
        expect(JSON.stringify(response.body)).not.toContain('do not leak database error text');
    });

    it('falls back to canonical slug when an old schema rejects the optional vercel_domain column', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(400, { code: 'PGRST204' }))
            .mockResolvedValueOnce(jsonResponse(200, [{ enabled_tabs: ['id-calculator'] }]));
        const response = makeResponse();

        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(200);
        expect(response.body).toEqual({ enabled_tabs: ['id-calculator'] });
        expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('offers a safe HTML diagnostics view of the authoritative enabled-tab response', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse(200, [{
            enabled_tabs: ['id-dbot-dashboard', 'id-calculator'],
        }]));
        const response = makeResponse();

        await handler(makeRequest('GET', 'tradepulse-lovat.vercel.app', { view: '1' }), response);

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Type']).toContain('text/html');
        expect(response.body).toContain('id-dbot-dashboard');
        expect(response.body).toContain('id-calculator');
    });

    it('quotes dotted custom-domain values using PostgREST filter syntax', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse(200, [{
            enabled_tabs: ['id-calculator'],
        }]));
        const response = makeResponse();

        await handler(makeRequest('GET', 'app.example.com'), response);

        expect(response.statusCode).toBe(200);
        expect(new URL(global.fetch.mock.calls[0][0]).searchParams.get('custom_domain'))
            .toBe('eq."app.example.com"');
    });

    it('falls back to the exact Vercel project slug when vercel_domain has no row', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(200, []))
            .mockResolvedValueOnce(jsonResponse(200, [{ enabled_tabs: ['id-dbot-dashboard'] }]));
        const response = makeResponse();

        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(200);
        expect(new URL(global.fetch.mock.calls[1][0]).searchParams.get('slug'))
            .toBe('eq."tradepulse-lovat"');
    });

    it('resolves a generated Vercel production alias to the registered active site slug', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(200, []))
            .mockResolvedValueOnce(jsonResponse(200, []))
            .mockResolvedValueOnce(jsonResponse(200, [
                { slug: 'tradepulse', enabled_tabs: ['id-ai-bots'] },
                { slug: 'tradepulse-lovat', enabled_tabs: ['id-bot-builder', 'id-calculator'] },
            ]));
        const response = makeResponse();

        await handler(makeRequest('GET', 'tradepulse-lovat-kmkkgfunk-gardnadzents-projects.vercel.app'), response);

        expect(response.statusCode).toBe(200);
        expect(response.body).toEqual({ enabled_tabs: ['id-bot-builder', 'id-calculator'] });
        expect(global.fetch.mock.calls[2][0]).toContain('select=slug%2Cenabled_tabs');
    });

    it('does not expose settings for inactive or unknown managed-site hosts', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(200, []))
            .mockResolvedValueOnce(jsonResponse(200, []))
            .mockResolvedValueOnce(jsonResponse(200, []));
        const response = makeResponse();

        await handler(makeRequest('GET', 'unknown-project.vercel.app'), response);

        expect(response.statusCode).toBe(404);
        expect(response.body.enabled_tabs).toBeUndefined();
    });

    it('rejects methods other than GET', async () => {
        const response = makeResponse();
        await handler(makeRequest('POST'), response);
        expect(response.statusCode).toBe(405);
        expect(response.headers.Allow).toBe('GET');
    });
});

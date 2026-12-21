const handler = require('../admin-site-settings');

const jsonResponse = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

const textResponse = (status, text) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
});

const makeRequest = (body = { action: 'get' }) => ({
    method: 'POST',
    headers: {
        host: 'tradepulse-lovat.vercel.app',
        origin: 'https://tradepulse-lovat.vercel.app',
        'content-type': 'application/json',
        authorization: 'Bearer test-deriv-token',
    },
    body,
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
});

describe('admin-site-settings Deriv owner verification', () => {
    const originalEnv = {};
    const originalFetch = global.fetch;

    beforeAll(() => {
        ['TRADERSPULSE_ADMIN_LOGINID', 'NEXT_PUBLIC_DERIV_APP_ID', 'NEXT_PUBLIC_DERIV_ENV', 'AI_LIMIT_SUPABASE_URL', 'AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY']
            .forEach(key => { originalEnv[key] = process.env[key]; });
    });

    beforeEach(() => {
        process.env.TRADERSPULSE_ADMIN_LOGINID = 'CR1234567';
        process.env.NEXT_PUBLIC_DERIV_APP_ID = '12345';
        process.env.NEXT_PUBLIC_DERIV_ENV = 'production';
        process.env.AI_LIMIT_SUPABASE_URL = 'https://supabase.example';
        process.env.AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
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

    it('verifies the allowlisted account via HTTPS without requiring a server WebSocket', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(200, { data: [{ account_id: 'cr1234567' }] }))
            .mockResolvedValueOnce(jsonResponse(200, [{ enabled_tabs: ['id-dbot-dashboard'] }]));

        const response = makeResponse();
        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(200);
        expect(response.body.loginid).toBe('CR1234567');
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(global.fetch.mock.calls[0][0]).toBe('https://api.derivws.com/trading/v1/options/accounts');
        expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer test-deriv-token');
        expect(global.fetch.mock.calls[0][1].headers['Deriv-App-ID']).toBe('12345');
    });

    it('returns clear guidance when Deriv replies with plain-text insufficient-scope errors', async () => {
        global.fetch = jest.fn()
            .mockResolvedValueOnce(jsonResponse(200, { data: [{ account_id: 'CR1234567' }] }))
            .mockResolvedValueOnce(textResponse(403, 'Insufficient scopes'));
        const request = makeRequest({ action: 'report', date_from: '2026-06-01', date_to: '2026-06-01' });

        const response = makeResponse();
        await handler(request, response);

        expect(response.statusCode).toBe(403);
        expect(response.body.error).toMatch(/Application insights.*application_read/i);
    });

    it('rejects a valid Deriv session that does not own the allowlisted account', async () => {
        global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse(200, { data: [{ account_id: 'CR7654321' }] }));

        const response = makeResponse();
        await handler(makeRequest(), response);

        expect(response.statusCode).toBe(403);
        expect(response.body.error).toMatch(/not authorized/i);
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});

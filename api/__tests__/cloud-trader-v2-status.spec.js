const handler = require('../cloud-trader-v2/status');

const makeResponse = () => {
    const result = {
        statusCode: 200,
        headers: {},
        body: null,
        status(code) { this.statusCode = code; return this; },
        setHeader(name, value) { this.headers[name] = value; return this; },
        json(body) { this.body = body; return this; },
    };
    return result;
};

const originalFetch = global.fetch;
const originalUrl = process.env.SUPABASE_URL;
const originalSecret = process.env.SUPABASE_SECRET_KEY;
const originalServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalVercel = process.env.VERCEL;

beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.VERCEL;
    global.fetch = jest.fn();
});

afterAll(() => {
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = originalSecret;
    if (originalServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRole;
    if (originalVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
});

describe('GET /api/cloud-trader-v2/status', () => {
    test('returns an unconfigured status without exposing backend details', async () => {
        const res = makeResponse();
        await handler({ method: 'GET' }, res);
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({ status: 'unconfigured', executionEnabled: false });
        expect(res.headers['Cache-Control']).toContain('no-store');
        expect(global.fetch).not.toHaveBeenCalled();
    });

    test('requires GET', async () => {
        const res = makeResponse();
        await handler({ method: 'POST' }, res);
        expect(res.statusCode).toBe(405);
        expect(res.headers.Allow).toBe('GET');
        expect(res.body.executionEnabled).toBe(false);
    });

    test('reports an online heartbeat without claiming trade execution', async () => {
        process.env.SUPABASE_URL = 'https://tradepulse.supabase.co';
        process.env.SUPABASE_SECRET_KEY = 'test-server-key';
        global.fetch.mockResolvedValue({
            ok: true,
            json: async () => [{ last_heartbeat_at: new Date().toISOString(), worker_version: '0.1.0', can_execute_trades: false }],
        });
        const res = makeResponse();
        await handler({ method: 'GET' }, res);
        expect(res.body.status).toBe('online');
        expect(res.body.executionEnabled).toBe(false);
        expect(res.body.workerVersion).toBe('0.1.0');
    });

    test('treats stale and missing heartbeats as offline', async () => {
        process.env.SUPABASE_URL = 'https://tradepulse.supabase.co';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-server-key';
        global.fetch.mockResolvedValue({ ok: true, json: async () => [] });
        const res = makeResponse();
        await handler({ method: 'GET' }, res);
        expect(res.body).toEqual({ status: 'offline', lastHeartbeatAt: null, workerVersion: null, executionEnabled: false });
    });

    test('explains that a Vercel-only app deployment is not an always-on worker', async () => {
        process.env.VERCEL = '1';
        process.env.SUPABASE_URL = 'https://tradepulse.supabase.co';
        process.env.SUPABASE_SECRET_KEY = 'test-server-key';
        global.fetch.mockResolvedValue({ ok: true, json: async () => [] });
        const res = makeResponse();
        await handler({ method: 'GET' }, res);
        expect(res.body.status).toBe('unsupported');
        expect(res.body.executionEnabled).toBe(false);
    });

    test('does not expose database errors', async () => {
        process.env.SUPABASE_URL = 'https://tradepulse.supabase.co';
        process.env.SUPABASE_SECRET_KEY = 'test-server-key';
        global.fetch.mockRejectedValue(new Error('database secret must not leak'));
        const res = makeResponse();
        await handler({ method: 'GET' }, res);
        expect(res.body).toEqual({ status: 'unavailable', executionEnabled: false });
        expect(JSON.stringify(res.body)).not.toContain('database secret');
    });
});

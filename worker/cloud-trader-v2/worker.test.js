'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { test } = require('node:test');
const path = require('node:path');

const workerPath = path.join(__dirname, 'worker.js');

test('worker publishes a health heartbeat without enabling trade execution', async t => {
    let resolveHeartbeat;
    const heartbeatSeen = new Promise(resolve => { resolveHeartbeat = resolve; });
    const server = createServer((req, res) => {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            resolveHeartbeat({ url: req.url, headers: req.headers, body: JSON.parse(body) });
            res.writeHead(204);
            res.end();
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());

    const address = server.address();
    const child = spawn(process.execPath, [workerPath], {
        env: {
            ...process.env,
            SUPABASE_URL: `http://127.0.0.1:${address.port}`,
            SUPABASE_SECRET_KEY: 'test-only-secret',
            CT_V2_WORKER_ID: 'test-worker',
        },
        stdio: ['ignore', 'ignore', 'ignore'],
    });
    t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });

    let heartbeatTimeout;
    const heartbeat = await Promise.race([
        heartbeatSeen,
        new Promise((_, reject) => { heartbeatTimeout = setTimeout(() => reject(new Error('worker did not send a heartbeat')), 5_000); }),
    ]);
    clearTimeout(heartbeatTimeout);
    assert.match(heartbeat.url, /^\/rest\/v1\/cloud_trader_v2_workers\?/);
    assert.equal(heartbeat.body.worker_id, 'test-worker');
    assert.equal(heartbeat.body.can_execute_trades, false);
    assert.equal(heartbeat.headers.authorization, 'Bearer test-only-secret');

    child.kill('SIGTERM');
    await once(child, 'exit');
});

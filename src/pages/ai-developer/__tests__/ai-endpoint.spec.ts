const handler = require('../../../../api/ai-developer');
const spec = { name: 'Draft', symbol: 'R_50', contractType: 'DIGITUNDER', barrier: 4, recoveryBarrier: 4, durationTicks: 1, baseStake: 1, martingaleMultiplier: 1, takeProfit: 10, stopLoss: 20, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null };
const req = () => ({ method: 'POST', headers: { host: 'example.com', origin: 'https://example.com', 'content-type': 'application/json', 'x-vercel-forwarded-for': '192.0.2.10' }, body: { messages: [{ role: 'user', content: 'Build my bot' }] } });
const res = () => { const r: any = {}; r.status = jest.fn(() => r); r.setHeader = jest.fn(() => r); r.json = jest.fn(() => r); return r; };
const original = process.env;
describe('AI server endpoint', () => {
    beforeAll(() => { (AbortSignal as any).timeout = () => new AbortController().signal; });
    beforeEach(() => { process.env = { ...original, AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'test-key', AI_LIMIT_SUPABASE_URL: 'https://example.supabase.co', AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY: 'test-service-key', AI_RATE_LIMIT_SECRET: 'x'.repeat(32) }; global.fetch = jest.fn(); });
    afterAll(() => { process.env = original; });
    it('rejects credentials, cross-origin requests and missing configuration before provider access', async () => {
        const r = res(); const request = req(); request.body.messages[0].content = 'sk-or-v1-' + 'a'.repeat(32); await handler(request, r); expect(r.status).toHaveBeenCalledWith(400);
        request.body.messages[0].content = 'Hello'; request.headers.origin = 'https://evil.example'; await handler(request, r); expect(r.status).toHaveBeenCalledWith(403);
        request.headers.origin = 'https://example.com'; delete process.env.OPENROUTER_API_KEY; delete process.env.NVIDIA_API_KEY; await handler(request, r); expect(r.status).toHaveBeenCalledWith(503); expect(fetch).not.toHaveBeenCalled();
    });
    it('fails closed on quota errors and never calls provider over quota', async () => {
        (fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => false }); const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(429); expect(fetch).toHaveBeenCalledTimes(1);
        const payload = JSON.parse((fetch as jest.Mock).mock.calls[0][1].body); expect(payload.client_hash).toMatch(/^[a-f0-9]{64}$/); expect(JSON.stringify(payload)).not.toContain('192.0.2.10');
    });
    it('reports safe reference codes for quota errors without disclosing credentials or response bodies', async () => {
        for (const status of [400, 401, 403, 404, 429, 500]) {
            (fetch as jest.Mock).mockReset().mockResolvedValueOnce({ ok: false, status, json: async () => ({ message: 'private provider detail' }) });
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(503);
            const body = JSON.stringify(r.json.mock.calls);
            expect(body).toContain(status === 500 ? 'Q-DATABASE' : `Q-${status}`);
            expect(body).not.toContain('private provider detail');
            expect(body).not.toContain('test-service-key');
            expect(fetch).toHaveBeenCalledTimes(1);
        }
    });
    it('fails closed with distinct references for missing IP, failed connection, and malformed quota result', async () => {
        const noIp = req(); delete (noIp.headers as any)['x-vercel-forwarded-for'];
        const r1 = res(); await handler(noIp, r1);
        expect(r1.json.mock.calls[0][0].error).toContain('Q-IP');
        expect(fetch).not.toHaveBeenCalled();
        (fetch as jest.Mock).mockRejectedValueOnce(new Error('private error'));
        const r2 = res(); await handler(req(), r2);
        expect(r2.json.mock.calls[0][0].error).toContain('Q-NETWORK');
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ unexpected: true }) });
        const r3 = res(); await handler(req(), r3);
        expect(r3.json.mock.calls[0][0].error).toContain('Q-RESPONSE');
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('calls OpenRouter with server credentials and validates the returned structured draft', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true }).mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review it', spec }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200); expect(r.json).toHaveBeenCalledWith({ reply: 'Review it', spec });
        expect((fetch as jest.Mock).mock.calls[1][0]).toBe('https://openrouter.ai/api/v1/chat/completions');
        expect(JSON.stringify(r.json.mock.calls)).not.toContain('test-key');
    });
    it('rejects invalid model data and never returns provider error details', async () => {
        const invalid = { reply: 'Ready', spec: { ...spec, contractType: 'HEDGE' } };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(invalid) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(invalid) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(502);
        expect(r.json.mock.calls[0][0]).not.toHaveProperty('spec');
        expect(r.json.mock.calls[0][0].reply).toBe('Ready');
        expect(fetch).toHaveBeenCalledTimes(3); // quota + first attempt + one repair attempt
    });
    it('repairs a minor formatting mistake once and returns the corrected draft', async () => {
        const broken = { reply: 'Review it', spec: { ...spec, virtualHook: { enabled: true, virtualLosses: 2, virtualWins: 1 } } };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(broken) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review it', spec: { ...spec, virtualHook: { virtualLosses: 2, virtualWins: 1 } } }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Review it', spec: { ...spec, virtualHook: { virtualLosses: 2, virtualWins: 1 } } });
        const repairBody = JSON.parse((fetch as jest.Mock).mock.calls[2][1].body);
        expect(repairBody.messages.at(-1).content).toContain('exactly virtualLosses and virtualWins');
        expect(fetch).toHaveBeenCalledTimes(3);
    });
    it('repairs malformed JSON output once', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: 'not json at all' } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review it', spec }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Review it', spec });
        expect(fetch).toHaveBeenCalledTimes(3);
    });
    it('retries a transient provider error once, then reports it without leaking detail', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValue({ ok: false, status: 503, json: async () => ({ error: 'private provider detail' }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(502);
        expect(r.json.mock.calls[0][0].error).toContain('provider is unavailable');
        expect(r.json.mock.calls[0][0].error).toContain('server error');
        // Upstream bodies are never forwarded to the browser.
        expect(JSON.stringify(r.json.mock.calls)).not.toContain('private provider detail');
        // quota + first attempt + one retry, and no repair pass.
        expect(fetch).toHaveBeenCalledTimes(3);
    });
    it('tells the model to expand ALL MARKETS into a rotation instead of asking for one market', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which TP?', spec: null }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('MARKET ROTATION');
        expect(systemPrompt).toContain('do NOT ask them to pick one market');
        expect(systemPrompt).toContain('marketRotation');
        expect(systemPrompt).toContain('Rotation requires INSTANT entry');
    });
    it('documents the paired hedge, its spread warning and the confirmation gate', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'This pair normally loses the spread — confirm?', spec: null }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('PAIRED HEDGE');
        expect(systemPrompt).toContain('get the user\'s explicit confirmation');
        expect(systemPrompt).toContain('normally nets a loss');
        expect(systemPrompt).toContain('Never describe a hedge as profitable');
        expect(systemPrompt).not.toContain('paired or hedged contracts, more than one contract');
    });
    it('documents multi-rule entries and no longer refuses ordinary streak strategies', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which virtual rule?', spec: null }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('PARITY_STREAK');
        expect(systemPrompt).toContain('FIRST matching rule');
        expect(systemPrompt).toContain('never refuse ordinary digit strategies');
        expect(systemPrompt).not.toContain('streak entry filters');
        expect(systemPrompt).toContain('trade Odd after 3 Even');
    });
    it('instructs the model with explicit market names so (1s) markets are not confused with R_ symbols', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which market?', spec: null }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('Volatility 10 (1s)=1HZ10V');
        expect(systemPrompt).toContain('Volatility 10=R_10');
        expect(systemPrompt).toContain('Never use an R_ symbol for a (1s) market');
    });

    it('repairs a basket that lost its legs instead of returning a single contract', async () => {
        const basketSpec = {
            ...spec, contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0,
            basket: [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH', barrier: digit })),
        };
        const legless = { ...basketSpec, basket: undefined };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Here is the spec', spec: legless }) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Here is the spec', spec: basketSpec }) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [{ role: 'user', content: 'Build a 5-leg DIGITMATCH basket on R_10, legs DIGITMATCH 1,2,3,4,5' }];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Here is the spec', spec: basketSpec });
        const repairInstruction = JSON.parse((fetch as jest.Mock).mock.calls[2][1].body).messages.at(-1).content;
        expect(repairInstruction).toContain('asked for several selected digits');
        expect(repairInstruction).toContain('a repeated contract type with different digits is NOT a duplicate');
        expect(repairInstruction).toContain('Never replace the entry model with a single contract');
    });

    it('never returns a legless basket when the repair also drops the legs', async () => {
        const legless = { ...spec, contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0 };
        const payload = { reply: 'Here is the spec', spec: legless };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [{ role: 'user', content: 'trade 5 digits at once' }];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(502);
        expect(r.json.mock.calls[0][0]).not.toHaveProperty('spec');
        expect(r.json.mock.calls[0][0].reason).toContain('basket must list 2-5 legs');
        expect(r.json.mock.calls[0][0].reply).toBe('Here is the spec');
    });

    it('keeps a single-digit Match/Differs bot valid when no basket was requested', async () => {
        const single = { ...spec, contractType: 'DIGITMATCH', barrier: 3, recoveryBarrier: 3, entryFilter: 'EXACT_DIGIT', entryDigit: 3 };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review it', spec: single }) } }] }) });
        const r = res();
        await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Review it', spec: single });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('nudges once when the reply announces a spec but ships none', async () => {
        const answered = { reply: 'Here is the spec for your basket.', spec: null };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(answered) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review it', spec }) } }] }) });
        const r = res();
        await handler(req(), r);

        expect(r.status).toHaveBeenCalledWith(200);
        const instruction = JSON.parse((fetch as jest.Mock).mock.calls[2][1].body).messages.at(-1).content;
        expect(instruction).toContain('announced a spec but spec was null');
        expect(instruction).toContain('a virtual hook of null means disabled');
    });

    it('tells the model that digit legs are not duplicates and no distinct contract types are needed', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Ready', spec }) } }] }) });
        const r = res(); await handler(req(), r);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('a leg is identified by contractType PLUS digit');
        expect(systemPrompt).toContain('no requirement for distinct contract types');
        expect(systemPrompt).toContain('treat that detail as answered instead of asking again');
    });

    it('turns a confirmed-but-empty answer into a spec instead of a dead end', async () => {
        // The live loop: summary -> "yes" -> "Your strategy is confirmed" with spec:null.
        const confirmed = { reply: 'Your 5-leg DIGITMATCH basket strategy is confirmed.', spec: null };
        const basketSpec = {
            ...spec, contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0,
            basket: [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH', barrier: digit })),
        };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(confirmed) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Here is the final spec', spec: basketSpec }) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'trade 5 digits at once on R_10: match 1,2,3,4,5, stake 0.35, tp 2.5' },
            { role: 'assistant', content: 'Summary: Market R_10, five legs, stake 0.35. Confirm?' },
            { role: 'user', content: 'yes' },
        ];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Here is the final spec', spec: basketSpec });
        const instruction = JSON.parse((fetch as jest.Mock).mock.calls[2][1].body).messages.at(-1).content;
        expect(instruction).toContain('announced a spec but spec was null');
        expect(instruction).toContain('never reply with spec:null after a confirmation');
    });

    it('does not nudge a null spec while a question is still open', async () => {
        const asking = { reply: 'Which stake should each cycle risk?', spec: null };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(asking) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'build me a bot' },
            { role: 'assistant', content: 'Which market?' },
            { role: 'user', content: '1hz10v' },
        ];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith(asking);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('tells the model that every listed market supports digit contracts', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Ready', spec }) } }] }) });
        const r = res(); await handler(req(), r);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('EVERY listed market supports every contract');
        expect(systemPrompt).toContain('Never tell the user a listed market does not support digit or basket strategies');
    });

    it('restores basket legs the model wrote correctly in the summary but zeroed in the spec', async () => {
        // The live failure: "Legs: DIGITMATCH (1)..(5)" in the reply, every leg barrier 0.
        const zeroed = {
            ...spec, contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0,
            basket: [1, 2, 3, 4, 5].map(() => ({ contractType: 'DIGITMATCH', barrier: 0 })),
        };
        const reply = 'Please confirm:\n- Market: 1HZ10V\n- Legs: DIGITMATCH (1), DIGITMATCH (2), DIGITMATCH (3), DIGITMATCH (4), DIGITMATCH (5)\n- Barrier: 0';
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply, spec: zeroed }) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply, spec: zeroed }) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'trade 5 digits at once: match 1,2,3,4,5' },
            { role: 'user', content: 'yes' },
        ];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(200);
        const body = r.json.mock.calls[0][0];
        expect(body.spec.basket).toEqual([1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH', barrier: digit })));
        expect(body.reply).toBe(reply);
    });

    it('does not invent legs when the summary has none', async () => {
        const zeroed = { ...spec, contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0 };
        const reply = 'Here is the spec.';
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply, spec: zeroed }) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply, spec: zeroed }) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [{ role: 'user', content: 'trade 5 digits at once' }];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(502);
        expect(r.json.mock.calls[0][0]).not.toHaveProperty('spec');
    });

    it('still rejects a draft that is wrong for a reason the summary cannot fix', async () => {
        const wrong = {
            ...spec, contractType: 'DIGITMATCH', barrier: 0, recoveryBarrier: 0,
            basket: [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH', barrier: digit })),
            durationTicks: 5,
        };
        const reply = 'Legs: DIGITMATCH (1), DIGITMATCH (2), DIGITMATCH (3), DIGITMATCH (4), DIGITMATCH (5)';
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply, spec: wrong }) } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply, spec: wrong }) } }] }) });
        const r = res();
        const request = req();
        request.body.messages = [{ role: 'user', content: 'trade 5 digits at once: match 1,2,3,4,5' }];
        await handler(request, r);

        expect(r.status).toHaveBeenCalledWith(502);
        expect(r.json.mock.calls[0][0].reason).toContain('durationTicks must be 1');
    });

    describe('provider failures', () => {
        const failWith = (status: number) => {
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValue({ ok: false, status, json: async () => ({}) });
        };

        it('names missing credit instead of a generic outage', async () => {
            failWith(402);
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(502);
            expect(r.json.mock.calls[0][0].error).toContain('run out of credit');
            expect(r.json.mock.calls[0][0].reason).toBe('upstream HTTP 402');
            // 402 is not retryable: exactly one provider call after the quota check.
            expect(fetch).toHaveBeenCalledTimes(2);
        });

        it('names a rejected API key', async () => {
            failWith(401);
            const r = res(); await handler(req(), r);
            expect(r.json.mock.calls[0][0].error).toContain('rejected the API key');
            expect(fetch).toHaveBeenCalledTimes(2);
        });

        it('retries a rate limit once before giving up', async () => {
            failWith(429);
            const r = res(); await handler(req(), r);
            expect(r.json.mock.calls[0][0].error).toContain('rate limiting');
            // quota + first attempt + one retry
            expect(fetch).toHaveBeenCalledTimes(3);
        });

    });

    describe('provider configuration', () => {
        it('calls NVIDIA NIM when NVIDIA_API_KEY is the configured provider', async () => {
            process.env.AI_PROVIDER = 'nvidia';
            process.env.NVIDIA_API_KEY = 'nvapi-test';
            delete process.env.OPENROUTER_API_KEY;
            process.env.AI_MODEL = 'meta/llama-3.1-8b-instruct';
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Ready', spec }) } }] }) });
            const r = res(); await handler(req(), r);

            const [url, init] = (fetch as jest.Mock).mock.calls[1];
            expect(url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
            expect(init.headers.Authorization).toBe('Bearer nvapi-test');
            expect(JSON.parse(init.body).model).toBe('meta/llama-3.1-8b-instruct');
            expect(r.status).toHaveBeenCalledWith(200);
        });

        it('auto-detects NVIDIA when only its key is present', async () => {
            delete process.env.AI_PROVIDER;
            delete process.env.OPENROUTER_API_KEY;
            process.env.NVIDIA_API_KEY = 'nvapi-auto';
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Ready', spec }) } }] }) });
            await handler(req(), res());
            expect((fetch as jest.Mock).mock.calls[1][0]).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
        });

        it('never puts a provider key in the repository', () => {
            const fs = require('fs');
            const sources = ['api/ai-developer.js', 'src/pages/ai-developer/ai-assistant.tsx'].map(file =>
                fs.readFileSync(`${process.cwd()}/${file}`, 'utf8')
            );
            sources.forEach(source => expect(source).not.toMatch(/nvapi-[A-Za-z0-9_-]{8,}/));
        });
    });

    describe('retired NVIDIA models', () => {
        const nvidiaSetup = () => {
            process.env.AI_PROVIDER = 'nvidia';
            process.env.NVIDIA_API_KEY = 'nvapi-test';
            delete process.env.OPENROUTER_API_KEY;
            delete process.env.AI_MODEL;
        };
        const ok = () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Ready', spec }) } }] }) });

        it('falls through a 410 Gone to the next configured model', async () => {
            nvidiaSetup();
            process.env.AI_MODEL = 'meta/llama-3.3-70b-instruct';
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce({ ok: false, status: 410, json: async () => ({}) })
                .mockResolvedValueOnce(ok());
            const r = res(); await handler(req(), r);

            expect(r.status).toHaveBeenCalledWith(200);
            const modelsTried = (fetch as jest.Mock).mock.calls
                .slice(1)
                .map(([, init]) => JSON.parse(init.body).model);
            // The requested model is tried first, then the first fallback.
            expect(modelsTried[0]).toBe('meta/llama-3.3-70b-instruct');
            expect(modelsTried[1]).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
        });

        it('does not burn the chain on a real provider failure', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
            const r = res(); await handler(req(), r);

            expect(r.status).toHaveBeenCalledWith(502);
            expect(r.json.mock.calls[0][0].error).toContain('rejected the API key');
            // quota + one attempt only: a bad key is not a model problem.
            expect(fetch).toHaveBeenCalledTimes(2);
        });

        it('reports a clear reason when every model is retired', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValue({ ok: false, status: 410, json: async () => ({}) });
            const r = res(); await handler(req(), r);

            expect(r.status).toHaveBeenCalledWith(502);
            expect(r.json.mock.calls[0][0].error).toContain('retired by the provider');
        });
    });

    describe('model output that is not strictly JSON', () => {
        const nvidiaSetup = () => {
            process.env.AI_PROVIDER = 'nvidia';
            process.env.NVIDIA_API_KEY = 'nvapi-test';
            delete process.env.OPENROUTER_API_KEY;
            delete process.env.AI_MODEL;
        };
        const reply = content => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

        it('accepts a JSON object wrapped in a markdown fence', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(reply('```json\n' + JSON.stringify({ reply: 'Ready', spec }) + '\n```'));
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(200);
            expect(r.json.mock.calls[0][0].spec).toEqual(spec);
        });

        it('accepts an object with a sentence before it', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(reply('Here is the draft:\n' + JSON.stringify({ reply: 'Ready', spec })));
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(200);
        });

        it('still fails when the model returns prose only', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(reply('I cannot build that bot.'))
                .mockResolvedValueOnce(reply('I still cannot build that bot.'));
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(502);
            expect(r.json.mock.calls[0][0].reason).toContain('not valid JSON');
        });

        it('does not send response_format to NVIDIA', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(reply(JSON.stringify({ reply: 'Ready', spec })));
            await handler(req(), res());
            expect(JSON.parse((fetch as jest.Mock).mock.calls[1][1].body)).not.toHaveProperty('response_format');
        });

        it('still sends response_format on OpenRouter', async () => {
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(reply(JSON.stringify({ reply: 'Ready', spec })));
            await handler(req(), res());
            expect(JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).response_format).toEqual({ type: 'json_object' });
        });
    });

    describe('model responses that cannot be parsed', () => {
        const nvidiaSetup = () => {
            process.env.AI_PROVIDER = 'nvidia';
            process.env.NVIDIA_API_KEY = 'nvapi-test';
            delete process.env.OPENROUTER_API_KEY;
            delete process.env.AI_MODEL;
        };
        const message = body => ({ ok: true, json: async () => ({ choices: [{ message: body }] }) });

        it('uses reasoning_content when content is empty', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(message({ content: '', reasoning_content: JSON.stringify({ reply: 'Ready', spec }) }));
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(200);
            expect(r.json.mock.calls[0][0].spec).toEqual(spec);
        });

        it('shows what the model actually sent when nothing parses', async () => {
            nvidiaSetup();
            const prose = 'Sure! Here is a plan for your Over 2 bot with martingale.';
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(message({ content: prose }))
                .mockResolvedValueOnce(message({ content: prose }));
            const r = res(); await handler(req(), r);

            expect(r.status).toHaveBeenCalledWith(502);
            const reason = r.json.mock.calls[0][0].reason;
            expect(reason).toContain('The model sent:');
            // Enough to diagnose, short enough to show in the page.
            expect(reason).toContain('Over 2 bot');
            expect(reason.length).toBeLessThan(400);
        });

        it('says the response was empty rather than pretending it was JSON', async () => {
            nvidiaSetup();
            (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce(message({ content: '' }))
                .mockResolvedValueOnce(message({ content: '' }));
            const r = res(); await handler(req(), r);
            expect(r.json.mock.calls[0][0].reason).toContain('was empty');
        });
    });
});

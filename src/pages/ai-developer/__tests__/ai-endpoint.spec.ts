const handler = require('../../../../api/ai-developer');
const spec = { name: 'Draft', symbol: 'R_50', contractType: 'DIGITUNDER', barrier: 4, recoveryBarrier: 4, durationTicks: 1, baseStake: 1, martingaleMultiplier: 1, takeProfit: 10, stopLoss: 20, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null };
const req = () => ({ method: 'POST', headers: { host: 'example.com', origin: 'https://example.com', 'content-type': 'application/json', 'x-vercel-forwarded-for': '192.0.2.10' }, body: { messages: [{ role: 'user', content: 'Build my bot' }] } });
const res = () => { const r: any = {}; r.status = jest.fn(() => r); r.setHeader = jest.fn(() => r); r.json = jest.fn(() => r); return r; };
const original = process.env;
describe('AI server endpoint', () => {
    beforeAll(() => { (AbortSignal as any).timeout = () => new AbortController().signal; });
    beforeEach(() => { process.env = { ...original, ARENA_API_KEY: 'test-key', AI_LIMIT_SUPABASE_URL: 'https://example.supabase.co', AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY: 'test-service-key', AI_RATE_LIMIT_SECRET: 'x'.repeat(32) }; global.fetch = jest.fn(); });
    afterAll(() => { process.env = original; });
    it('rejects credentials, cross-origin requests and missing configuration before provider access', async () => {
        const r = res(); const request = req(); request.body.messages[0].content = 'sk-or-v1-' + 'a'.repeat(32); await handler(request, r); expect(r.status).toHaveBeenCalledWith(400);
        request.body.messages[0].content = 'Hello'; request.headers.origin = 'https://evil.example'; await handler(request, r); expect(r.status).toHaveBeenCalledWith(403);
        request.headers.origin = 'https://example.com'; delete process.env.ARENA_API_KEY; await handler(request, r); expect(r.status).toHaveBeenCalledWith(503); expect(fetch).not.toHaveBeenCalled();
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
    it('calls Arena with server credentials and validates the returned structured draft', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true }).mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review it', spec }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200); expect(r.json).toHaveBeenCalledWith({ reply: 'Review it', spec });
        expect((fetch as jest.Mock).mock.calls[1][0]).toBe('https://api.arena.ai/v1/chat/completions');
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
    it('automatically drafts the supported Volatility 100 (1s) two-digit parity strategy with delayed martingale', async () => {
        const request = req();
        request.body.messages[0].content = 'On Volatility 100 (1s), after two consecutive odd digits trade EVEN; after two consecutive even digits trade ODD. Martingale should activate after 2 losses.';
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true });
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        const answer = r.json.mock.calls[0][0];
        expect(answer.spec).toMatchObject({ symbol: '1HZ100V', baseStake: 1, martingaleMultiplier: 2, martingaleAfterLosses: 2, virtualHook: null });
        expect(answer.spec.rules).toEqual([
            { name: 'Even after two odd digits', when: { type: 'PARITY_STREAK', parity: 'ODD', count: 2 }, contractType: 'DIGITEVEN' },
            { name: 'Odd after two even digits', when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 2 }, contractType: 'DIGITODD' },
        ]);
        expect(answer.reply).toContain('reviewable draft');
        expect(fetch).toHaveBeenCalledTimes(1); // quota only; no malformed model JSON can block this supported draft
    });
    it('drafts the confirmed Over 2/Over 4 strategy only when both 80-percent lookback gates pass', async () => {
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'On Volatility 100 (1s), trade Over 2 immediately, after a non-win switch to Over 4 and double the stake; after a win return to Over 2 and base stake $1 USD. Use the 80 percent over 120 digit check. Virtual Hook is off.' },
            { role: 'assistant', content: 'Here is a draft without the 80% Over 120 digits check.' },
            { role: 'user', content: 'Entry is a must 80 percent and also over 4 is a must over 80 percent.' },
        ];
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true });
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json.mock.calls[0][0].spec).toMatchObject({
            symbol: '1HZ100V', contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 4,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 2, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
            entryConditions: [
                { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 2, window: 120, minPercent: 80 },
                { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 120, minPercent: 80 },
            ],
        });
        expect(r.json.mock.calls[0][0].reply).toContain('BOTH checks pass on the last 120 digits');
        expect(r.json.mock.calls[0][0].reply).toContain('at least 80% are over 4');
        expect(fetch).toHaveBeenCalledTimes(1); // quota only; the deterministic draft avoids another malformed JSON response
    });
    it('retains a follow-up USD stake and disabled Virtual Hook in the automatic draft', async () => {
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'On Volatility 100 (1s), after two consecutive odd digits trade EVEN; after two consecutive even digits trade ODD. Activate martingale after two losses.' },
            { role: 'assistant', content: 'I created a reviewable draft with default settings.' },
            { role: 'user', content: 'Stake 1 usd and disabled virtual' },
        ];
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true });
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        const answer = r.json.mock.calls[0][0];
        expect(answer.spec).toMatchObject({ baseStake: 1, martingaleAfterLosses: 2, virtualHook: null });
        expect(answer.reply).toContain('1 USD base stake');
        expect(answer.reply).toContain('Virtual Hook is disabled');
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('keeps a concise multiplier clarification in the automatic parity draft', async () => {
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'On Volatility 100 (1s), after two consecutive odd digits trade EVEN; after two consecutive even digits trade ODD. Activate martingale after two losses.' },
            { role: 'assistant', content: 'Would you like fixed stake or a multiplier for martingale?' },
            { role: 'user', content: '2' },
        ];
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true });
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json.mock.calls[0][0].spec.martingaleMultiplier).toBe(2);
        expect(r.json.mock.calls[0][0].reply).toContain('2× multiplier');
        expect(fetch).toHaveBeenCalledTimes(1);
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
    it('accepts a complete JSON answer inside a Markdown fence and preamble', async () => {
        const answer = { reply: 'Review the draft.', spec };
        const formatted = `Here is the structured answer:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``;
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: formatted } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith(answer);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('preserves safe plain-language replies when JSON formatting and the repair both fail', async () => {
        const firstReply = 'The result-based market switch and five-trade stop are supported. What duration and stake progression should I use?';
        const repairReply = 'Got it, I will use the requested multiplier and keep the confirmed $1 stake.';
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: firstReply } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: repairReply } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: repairReply, spec: null });
    });
    it('uses martingale multiplier 2 when a complete spec omits the multiplier', async () => {
        const { martingaleMultiplier, ...specWithoutMultiplier } = spec;
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Draft is ready to review.', spec: specWithoutMultiplier }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json.mock.calls[0][0].spec.martingaleMultiplier).toBe(2);
    });
    it('interprets a short numeric multiplier answer as the reply to the prior question during repair', async () => {
        const request = req();
        request.body.messages = [
            { role: 'user', content: 'Start on Volatility 25 (1s), Digit Under 7, $1 stake; route wins to Volatility 100 (1s), losses back to Volatility 25; stop after 5 purchases.' },
            { role: 'assistant', content: 'Virtual Hook will be disabled. Should the stake stay fixed or multiply after a non-win? If it should multiply, by how much?' },
            { role: 'user', content: '2' },
        ];
        const routedSpec = { ...spec, symbol: '1HZ25V', contractType: 'DIGITUNDER', barrier: 7, recoveryBarrier: 7, martingaleMultiplier: 2, takeProfit: 5, stopLoss: 25,
            entryFilter: 'INSTANT', entryDigit: 0, marketOutcomeRouting: { onWin: '1HZ100V', onLoss: '1HZ25V' }, maxTrades: 5 };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: 'I will use a multiplier of 2.' } }] }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Multiplier 2 is set; review the draft.', spec: routedSpec }) } }] }) });
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json.mock.calls[0][0].spec).toMatchObject({ martingaleMultiplier: 2, marketOutcomeRouting: routedSpec.marketOutcomeRouting, maxTrades: 5 });
        const repairMessages = JSON.parse((fetch as jest.Mock).mock.calls[2][1].body).messages;
        expect(repairMessages.at(-1).content).toContain('martingaleMultiplier=2');
        expect(repairMessages.at(-1).content).toContain('do not ask for them again');
    });
    it('does not retry when the provider itself is unavailable', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: 'private provider detail' }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(502);
        expect(r.json.mock.calls[0][0].error).toContain('provider is unavailable');
        expect(JSON.stringify(r.json.mock.calls)).not.toContain('private provider detail');
        expect(fetch).toHaveBeenCalledTimes(2); // quota + provider only, no repair
    });
    it('names the reason when Arena refuses, so the cause is actionable', async () => {
        // The three causes users actually hit: a revoked key, an empty balance and
        // a rate limit. Each used to produce the same sentence.
        const cases = [
            { status: 401, code: 'invalid_or_inactive_api_key', expect: 'credentials', hint: 'revoked' },
            { status: 402, code: 'out_of_credits', expect: 'needs credit', hint: 'out of credit' },
            { status: 429, code: 'rate_limit_exceeded', expect: 'unavailable', hint: 'rate limiting' },
        ];
        for (const item of cases) {
            (fetch as jest.Mock).mockReset()
                .mockResolvedValueOnce({ ok: true, json: async () => true })
                .mockResolvedValueOnce({ ok: false, status: item.status, headers: { get: () => null }, json: async () => ({ error: { code: item.code, message: 'private provider detail' } }) });
            const r = res(); await handler(req(), r);
            expect(r.status).toHaveBeenCalledWith(502);
            const body = r.json.mock.calls[0][0];
            expect(body.error).toContain(item.expect);
            expect(body.reason).toContain(item.hint);
            expect(body.reason).toContain(item.code);
            expect(body.reason).toContain(`HTTP ${item.status}`);
            // The key and the provider's own message stay private.
            expect(JSON.stringify(body)).not.toContain('private provider detail');
            expect(JSON.stringify(body)).not.toContain('test-key');
            expect(fetch).toHaveBeenCalledTimes(2);
        }
    });
    it('applies one-tick and 5/25 account-currency defaults when the model omits those fields', async () => {
        const partialSpec: any = { ...spec };
        delete partialSpec.durationTicks;
        delete partialSpec.takeProfit;
        delete partialSpec.stopLoss;
        const expectedSpec = { ...partialSpec, durationTicks: 1, takeProfit: 5, stopLoss: 25 };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Draft uses the standard duration and limits.', spec: partialSpec }) } }] }) });
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Draft uses the standard duration and limits.', spec: expectedSpec });
    });
    it('calls Arena, not the previous provider, and sends an OpenAI-shaped body', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which market?', spec: null }) } }] }) });
        const r = res(); await handler(req(), r);
        const [url, init] = (fetch as jest.Mock).mock.calls[1];
        expect(url).toBe('https://api.arena.ai/v1/chat/completions');
        expect(init.headers.Authorization).toBe('Bearer test-key');
        const body = JSON.parse(init.body);
        expect(body.model).toBe('arena-auto');
        // Arena documents no response_format, and an unsupported field would be
        // rejected, so the request must not carry one.
        expect(body.response_format).toBeUndefined();
    });
    it('surfaces a rate-limit wait and the Arena trace ID without leaking the body', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: false, status: 429, headers: { get: (h: string) => (h === 'retry-after' ? '12' : h === 'x-arena-trace-id' ? 'req_abc123' : null) }, json: async () => ({ error: { code: 'rate_limit_exceeded', message: 'private provider detail' } }) });
        const r = res(); await handler(req(), r);
        const body = r.json.mock.calls[0][0];
        expect(body.reason).toContain('retry after 12s');
        expect(body.reason).toContain('req_abc123');
        expect(JSON.stringify(body)).not.toContain('private provider detail');
    });
    it('names the missing setting instead of a bare configuration failure', async () => {
        delete process.env.ARENA_API_KEY;
        const r = res(); await handler(req(), r);
        expect(r.status).toHaveBeenCalledWith(503);
        expect(r.json.mock.calls[0][0].reason).toContain('ARENA_API_KEY');
        expect(fetch).not.toHaveBeenCalled();
    });
    it('separates a provider timeout from an unreachable provider', async () => {
        const timeoutError: any = new Error('timed out');
        timeoutError.name = 'TimeoutError';
        (fetch as jest.Mock).mockReset()
            .mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockRejectedValueOnce(timeoutError);
        const r = res(); await handler(req(), r);
        expect(r.json.mock.calls[0][0].reason).toContain('too long');
        expect(fetch).toHaveBeenCalledTimes(2); // a timeout is not retried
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
    it('instructs the model to build real-result market routing and exact purchase limits', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which duration?', spec: null }) } }] }) });
        const request = req();
        request.body.messages[0].content = 'Start on Volatility 25 (1s), Under 7; after a win use Volatility 100 (1s), after a loss return to Volatility 25, stop after five trades.';
        const r = res(); await handler(request, r);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('OUTCOME-BASED MARKET ROUTING');
        expect(systemPrompt).toContain('marketOutcomeRouting');
        expect(systemPrompt).toContain('next trade uses onWin');
        expect(systemPrompt).toContain('MAX TRADE COUNT');
        expect(systemPrompt).toContain('include maxTrades:N');
        expect(systemPrompt).toContain('Never say either feature is unsupported');
        expect(systemPrompt).toContain('set entryFilter to INSTANT');
        expect(systemPrompt).toContain('do not ask solely for a name');
        expect(systemPrompt).toContain('ask only for missing required details');
        expect(systemPrompt).toContain('Contract duration defaults to 1 tick');
        expect(systemPrompt).toContain('Take-profit defaults to 5 and stop-loss to 25');
        expect(systemPrompt).toContain('Martingale multiplier defaults to 2');
        expect(systemPrompt).toContain('A short numeric answer to a prior multiplier question');
        expect(systemPrompt).toContain('use virtualHook:null without asking for confirmation');
        expect(systemPrompt).toContain('without asking for confirmation');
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
    it('maps video-style fixed recovery safely and rejects unsupported stateful approximations', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which stop limit?', spec: null }) } }] }) });
        const request = req();
        request.body.messages[0].content = 'Use Over 4 on Volatility 50 (1s), same stake after a loss but Over 5; stop at five units total loss.';
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('recoveryBarrier 5 and martingaleMultiplier 1');
        expect(systemPrompt).toContain('This is a fixed recovery barrier, NOT a stepwise ladder');
        expect(systemPrompt).toContain('Over 5, then Over 6/7/8 after successive losses');
        expect(systemPrompt).toContain('incremental barrier ladder and consecutive-loss stop are NOT currently compiled');
        expect(systemPrompt).toContain('The second video demonstrates checking many markets for Over/Under/Differs signals');
        expect(systemPrompt).toContain('does not scan and rank markets for signals, randomly select contracts');
        expect(systemPrompt).toContain('the settings shown are examples, not defaults');
        expect(systemPrompt).toContain('three-lives Over 3 example spends one life per loss');
        expect(systemPrompt).toContain('the duplicate “Takes a Break” examples');
        expect(systemPrompt).toContain('Volatility 25 (1s) Higher 100 + Lower 100');
        expect(systemPrompt).toContain('The skeptical retest video is a warning');
        expect(systemPrompt).toContain('Twin Trader shows an all-contract signal pool');
        expect(systemPrompt).toContain('The broader Hedge Beast video exposes selectable pair types');
        expect(systemPrompt).toContain('independent stakes/stake lists');
        expect(systemPrompt).toContain('not “either leg won,” and it cannot apply separate per-leg reset rules');
        expect(systemPrompt).toContain('The final Even/Odd demo starts Even');
        expect(systemPrompt).toContain('USER-PROVIDED 12-STRATEGY CATALOG');
        expect(systemPrompt).toContain('Extreme Digit Reversal');
        expect(systemPrompt).toContain('Digit Frequency Imbalance');
        expect(systemPrompt).toContain('Alternating Digit Pattern');
        expect(systemPrompt).toContain('Digit Momentum Exhaustion');
        expect(systemPrompt).toContain('Multi-Window Digit Consensus');
        expect(systemPrompt).toContain('Statistical Regime Switcher');
        expect(systemPrompt).toContain('Trend and EMA Confluence');
        expect(systemPrompt).toContain('Digit Transition Matrix');
        expect(systemPrompt).toContain('Cross-Market Opportunity Scanner');
        expect(systemPrompt).toContain('Volatility Compression Breakout');
        expect(systemPrompt).toContain('Mean-Reversion Channel');
        expect(systemPrompt).toContain('Adaptive Ensemble Strategy');
        expect(systemPrompt).toContain('SHARED CONTROLS IN THAT CATALOG');
        expect(systemPrompt).toContain('A 2-unit per-cycle maximum-loss cap is not implemented');
        expect(systemPrompt).toContain('this is not the same as stopping after five consecutive losses');
        expect(systemPrompt).toContain('stopLoss:5');
        expect(systemPrompt).toContain('Stop after N trades/runs');
        expect(systemPrompt).toContain('stop after N wins');
        expect(systemPrompt).toContain('cooldown after N consecutive losses');
        expect(systemPrompt).toContain('a lives counter consumed by losses and restored after consecutive wins');
        expect(systemPrompt).toContain('contractOutcomeRouting');
        expect(systemPrompt).toContain('stopAfterWins');
        expect(systemPrompt).toContain('dynamic duration that changes based on outcomes');
        expect(systemPrompt).toContain('marketRotation is a deterministic round-robin, NOT a best-signal multi-market scanner');
        expect(systemPrompt).toContain('Treat these video-derived examples as demonstrations, not validated strategy evidence');
    });

    it('allows the exact Over 3 to Under 6 outcome strategy through to the model', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Which exact stop-loss amount?', spec: null }) } }] }) });
        const request = req();
        request.body.messages[0].content = 'On Volatility 10 (1s), start Over 3 with $1. After a loss switch to Under 6 at $2. After a win return to Over 3 at $1. Stop after four wins.';
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(fetch).toHaveBeenCalledTimes(2);
        const systemPrompt = JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages[0].content;
        expect(systemPrompt).toContain('CONTRACT OUTCOME ROUTING');
        expect(systemPrompt).toContain('contractOutcomeRouting');
        expect(systemPrompt).toContain('stopAfterWins:N');
        expect(systemPrompt).toContain('Do not omit the stop-after-four-wins rule');
    });

    it('refuses to emit a bot spec for unsupported stateful mechanics shown in the video examples', async () => {
        const prompts = [
            'Every time this bot loses 2 in a row, wait 20 seconds and reset the loss count.',
            'Give the bot 3 lives; every loss takes a life and every two wins restore one.',
            'Start with Over 3; after a loss switch to Under 6 and raise the stake; after a win reset.',
            'Buy Higher 100 and Lower 100 together; if both lose move both barriers to 50.',
            'Buy Only Ups and Only Downs for 2 ticks; if one wins move up to 3 ticks, if both lose drop back to 2.',
            'Stop the bot after four wins total.',
            'Scan 18 markets at once and pick the strongest signal.',
            'Use split martingale and switch contracts while recovering.',
            'Buy Over 4 for one dollar, after each loss keep the same stake and move one number up to Over 8; after a win reset to Over 4, stop at one dollar profit or five consecutive losses.',
            'Check 18 markets for Over, Under and Differs; rank the strongest signal, then randomly choose among five contracts and run three entries per signal.',
            'Give Volatility 100 Over 3 one-tick trades three lives; lose one life each loss and restore one life after two wins in a row.',
            'Buy Volatility 50 (1s) Rise for one tick at one dollar; after each pair of consecutive losses wait 20 seconds and reset the loss count; stop when down five dollars total.',
            'Buy Higher 100 and Lower 100 together on Volatility 25 (1s) for five ticks; if both lose move both barriers to 50, if one wins return them to 100.',
            'Hedge Over 5 and Under 4 together at one dollar each; if both lose double both stakes, but if one wins reset each stake to one dollar.',
            'Build a hedge with separate stake lists for each leg and count the pair as a win when at least one contract wins.',
            'Use the Twin Trader pool and randomly recover across four contracts after a loss; stop after twelve runs.',
            'Trade Only Ups and Only Downs together at two ticks; if one wins go to three ticks, if both lose drop back to two.',
            'Buy Even on Volatility 100 for one tick at one dollar, switch to Odd after a loss, stop after ten runs and also stop after three losses in a row.',
            'Strategy 4: require EMA 5/13, RSI 52 to 68, and two of the last three price changes before Rise recovery.',
            'Use 25% extreme-low digits from 0 to 1 in 100 ticks, then after loss use 60% digits from 0 to 4 in 30 fresh digits.',
            'Use five consecutive low-high digit alternations and three of the last four digits for parity recovery.',
            'Rank validated Over 1 and Under 8 opportunities across selected markets using held-out transition evidence.',
            'Set a maximum loss of two account-currency units per cycle and pause 15 minutes after three losing cycles.'
        ];
        for (const prompt of prompts) {
            (fetch as jest.Mock).mockReset().mockResolvedValueOnce({ ok: true, json: async () => true });
            const request = req(); request.body.messages[0].content = prompt;
            const r = res(); await handler(request, r);
            expect(r.status).toHaveBeenCalledWith(200);
            expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ spec: null }));
            expect(r.json.mock.calls[0][0].reply).toMatch(/won’t substitute|won't substitute/);
            expect(fetch).toHaveBeenCalledTimes(1); // quota only; no model can invent a runnable approximation
        }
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

    it('does not mistake a 120-digit lookback filter for a selected-digit basket', async () => {
        const singleContract = {
            ...spec, symbol: '1HZ100V', contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 4,
            entryFilter: 'INSTANT', entryDigit: 0, baseStake: 1, martingaleMultiplier: 2,
        };
        const request = req();
        request.body.messages = [{
            role: 'user',
            content: 'On Volatility 100 (1s), trade Over 2 immediately without the 120 digit filter. After a non-win switch to Over 4 and double the stake; after a win reset to Over 2 and base stake 1 USD. Virtual Hook is off.',
        }];
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => true })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: 'Review the Over 2/Over 4 recovery draft.', spec: singleContract }) } }] }) });
        const r = res(); await handler(request, r);
        expect(r.status).toHaveBeenCalledWith(200);
        expect(r.json).toHaveBeenCalledWith({ reply: 'Review the Over 2/Over 4 recovery draft.', spec: singleContract });
        expect(fetch).toHaveBeenCalledTimes(2);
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
});

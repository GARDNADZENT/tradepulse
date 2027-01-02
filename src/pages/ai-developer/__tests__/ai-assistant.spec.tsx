import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AIAssistant from '../ai-assistant';
import { compileAIBotToXml, loadXmlIntoBotBuilder } from '@/utils/ai-bot-xml-builder';
import { answerProblem, specProblem, validateAnswer, validateSpec } from '../ai-strategy-validation';

jest.mock('@/utils/ai-bot-xml-builder', () => ({
    compileAIBotToXml: jest.fn(() => '<xml><block type="trade_definition" /></xml>'),
    loadXmlIntoBotBuilder: jest.fn().mockResolvedValue(undefined),
}));
const spec = { name: 'Test Bot', symbol: '1HZ100V', contractType: 'DIGITOVER', barrier: 5, recoveryBarrier: 5, durationTicks: 1, baseStake: 1, martingaleMultiplier: 1, takeProfit: 10, stopLoss: 20, entryFilter: 'EXACT_DIGIT', entryDigit: 4, virtualHook: null };
const send = (message: string) => { fireEvent.change(screen.getByLabelText('Message'), { target: { value: message } }); fireEvent.click(screen.getByRole('button', { name: 'Send' })); };

describe('AI strategy assistant', () => {
    beforeEach(() => { jest.clearAllMocks(); localStorage.clear(); global.fetch = jest.fn(); });
    it('validates an exact supported spec and rejects unsafe/unsupported variations', () => {
        expect(validateSpec(spec)).toBe(true);
        expect(validateSpec({ ...spec, martingaleAfterLosses: 2 })).toBe(true);
        expect(validateSpec({ ...spec, martingaleAfterLosses: 0 })).toBe(false);
        const shareGated = { ...spec, entryFilter: 'INSTANT', entryDigit: 0, entryConditions: [
            { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 2, window: 120, minPercent: 80 },
            { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 120, minPercent: 80 },
        ] };
        expect(validateSpec(shareGated)).toBe(true);
        expect(validateSpec({ ...shareGated, entryConditions: [{ type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 2, window: 120, minPercent: 101 }] })).toBe(false);
        expect(validateSpec({ ...shareGated, rules: [{ name: 'No mix', when: { type: 'ALWAYS' }, contractType: 'DIGITOVER', barrier: 5 }] })).toBe(false);
        for (const patch of [{ contractType: 'HEDGE' }, { entryFilter: 'STREAK' }, { symbol: 'BAD' }, { barrier: 9 }, { baseStake: NaN }, { extra: '<xml />' }, { name: '<script>' }]) expect(validateSpec({ ...spec, ...patch })).toBe(false);
        expect(validateAnswer({ reply: 'Please clarify.', spec: null })).toBe(true);
        expect(validateAnswer({ reply: 'Ready', spec: { ...spec, takeProfit: -1 } })).toBe(false);
    });
    const streakSpec = {
        ...spec,
        name: 'Even Odd Streak',
        contractType: 'DIGITODD',
        barrier: 0,
        recoveryBarrier: 0,
        entryFilter: 'INSTANT',
        entryDigit: 0,
        baseStake: 0.35,
        martingaleMultiplier: 1.2,
        virtualHook: { virtualLosses: 2, virtualWins: 1 },
        rules: [
            { name: 'Odd after 3 even', when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 3 }, contractType: 'DIGITODD' },
            { name: 'Even after 3 odd', when: { type: 'PARITY_STREAK', parity: 'ODD', count: 3 }, contractType: 'DIGITEVEN' },
        ],
    };
    it('accepts ordered multi-rule strategies and rejects unsafe rule shapes', () => {
        expect(validateSpec(streakSpec)).toBe(true);
        expect(specProblem(streakSpec)).toBeNull();
        const reasons: Array<[any, string]> = [
            [{ ...streakSpec, rules: [] }, 'between 1 and 12'],
            [{ ...streakSpec, contractType: 'DIGITEVEN' }, 'must equal the first rule'],
            [{ ...streakSpec, barrier: 4 }, 'barrier must equal the first rule'],
            [{ ...streakSpec, entryFilter: 'EXACT_DIGIT' }, 'entryFilter must be INSTANT'],
            [{ ...streakSpec, recoveryBarrier: 3 }, 'recoveryBarrier must equal barrier'],
            [{ ...streakSpec, rules: [{ ...streakSpec.rules[0], when: { type: 'MOON_PHASE' } }] }, 'unsupported entry condition'],
            [{ ...streakSpec, rules: [{ ...streakSpec.rules[0], when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 0 } }] }, 'count must be an integer from 1 to 20'],
            [{ ...streakSpec, rules: [{ ...streakSpec.rules[0], extra: true }] }, 'unexpected key'],
            [{ ...streakSpec, rules: [{ ...streakSpec.rules[0], name: '<script>' }] }, 'name must be'],
            [{ ...streakSpec, rules: [{ name: 'Rise', when: { type: 'ALWAYS' }, contractType: 'CALL' }], contractType: 'CALL', barrier: 0, recoveryBarrier: 0 }, 'every rule buys a digit contract'],
            [{ ...streakSpec, rules: [{ ...streakSpec.rules[0], when: { type: 'ALL', of: [{ type: 'ALWAYS' }] } }] }, '2 to 5 conditions'],
            [(() => { const { virtualHook, ...rest } = streakSpec; return rest; })(), 'missing required key "virtualHook"'],
        ];
        for (const [candidate, message] of reasons) expect(specProblem(candidate)).toContain(message);
        expect(validateSpec({ ...streakSpec, rules: [{ ...streakSpec.rules[0], when: { type: 'ALL', of: [{ type: 'ALWAYS' }, { type: 'EXACT_DIGIT', digit: 4 }] } }] })).toBe(true);
        expect(validateSpec({ ...streakSpec, rules: [{ ...streakSpec.rules[0], when: { type: 'TICK_RUN', direction: 'RISE', count: 3 } }] })).toBe(true);
    });
    const hedgeSpec = {
        ...spec,
        name: 'Rise Fall Hedge',
        symbol: '1HZ100V',
        contractType: 'CALL',
        barrier: 0,
        recoveryBarrier: 0,
        durationTicks: 3,
        baseStake: 0.35,
        martingaleMultiplier: 2,
        takeProfit: 2.8,
        stopLoss: 10,
        entryFilter: 'INSTANT',
        entryDigit: 0,
        virtualHook: { virtualLosses: 2, virtualWins: 1 },
        hedge: { secondContractType: 'PUT' },
    };
    it('accepts a Rise + Fall hedge only with matching legs and explicit rules', () => {
        expect(validateSpec(hedgeSpec)).toBe(true);
        expect(specProblem(hedgeSpec)).toBeNull();
        const reasons: Array<[any, string]> = [
            [{ ...hedgeSpec, hedge: { secondContractType: 'DIGITEVEN' } }, 'share a contract category'],
            [{ ...hedgeSpec, hedge: { secondContractType: 'PUT', extra: 1 } }, 'unexpected key'],
            [{ ...hedgeSpec, hedge: {} }, 'missing secondContractType'],
            [{ ...hedgeSpec, hedge: { secondContractType: 'HEDGE' } }, 'not supported'],
            [{ ...hedgeSpec, recoveryBarrier: 2 }, 'recoveryBarrier must equal barrier'],
            [{ ...hedgeSpec, rules: [{ name: 'R', when: { type: 'ALWAYS' }, contractType: 'CALL' }] }, 'cannot be combined'],
            [{ ...hedgeSpec, hedge: { secondContractType: 'DIGITUNDER' }, contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 2 }, 'secondBarrier must be an integer'],
            [{ ...hedgeSpec, hedge: { secondContractType: 'DIGITOVER', secondBarrier: 2 }, contractType: 'CALL' }, 'share a contract category'],
            [{ ...hedgeSpec, contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 2, hedge: { secondContractType: 'DIGITUNDER', secondBarrier: 7 } }, 'digit pairs with one tick'],
        ];
        for (const [candidate, message] of reasons) expect(specProblem(candidate)).toContain(message);
        expect(validateSpec({ ...hedgeSpec, hedge: { secondContractType: 'DIGITUNDER', secondBarrier: 7 }, contractType: 'DIGITOVER', barrier: 2, recoveryBarrier: 2, durationTicks: 1 })).toBe(true);
        expect(validateSpec({ ...hedgeSpec, virtualHook: null, durationTicks: 5 })).toBe(true);
    });
    it('keeps hedge settings in collapsible draft details within the chat', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review the hedge.', spec: hedgeSpec }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Build the hedge'); await screen.findByText('Review the hedge.');
        fireEvent.click(screen.getByText('Draft details · Rise Fall Hedge'));
        expect(screen.getByText('Rise + Fall')).toBeInTheDocument();
        expect(compileAIBotToXml).toHaveBeenCalledWith(expect.objectContaining({ hedge: hedgeSpec.hedge }));
    });
    const rotatingSpec = {
        ...spec,
        name: 'Over 2 All Markets',
        symbol: '1HZ10V',
        contractType: 'DIGITOVER',
        barrier: 2,
        recoveryBarrier: 0,
        baseStake: 2,
        martingaleMultiplier: 1.5,
        entryFilter: 'INSTANT',
        entryDigit: 0,
        virtualHook: { virtualLosses: 2, virtualWins: 1 },
        marketRotation: { everyTrades: 1, markets: ['1HZ10V', 'R_10', '1HZ25V'] },
    };
    it('accepts all-market rotation and rejects shapes the engine cannot honour', () => {
        expect(validateSpec(rotatingSpec)).toBe(true);
        const reasons: Array<[any, string]> = [
            [{ ...rotatingSpec, marketRotation: { everyTrades: 1, markets: ['R_10'] } }, 'between 2 and 12 markets'],
            [{ ...rotatingSpec, marketRotation: { everyTrades: 1, markets: ['R_10', '1HZ10V'] } }, 'must start with the strategy symbol'],
            [{ ...rotatingSpec, marketRotation: { everyTrades: 1, markets: ['1HZ10V', '1HZ10V'] } }, 'must not repeat'],
            [{ ...rotatingSpec, marketRotation: { everyTrades: 1, markets: ['1HZ10V', 'NOPE'] } }, 'is not supported'],
            [{ ...rotatingSpec, marketRotation: { everyTrades: 0, markets: ['1HZ10V', 'R_10'] } }, 'everyTrades must be'],
            [{ ...rotatingSpec, marketRotation: { everyTrades: 1, markets: ['1HZ10V', 'R_10'], extra: 1 } }, 'unexpected key'],
            [{ ...rotatingSpec, entryFilter: 'EXACT_DIGIT' }, 'requires entryFilter INSTANT'],
            [{ ...rotatingSpec, rules: [{ name: 'R', when: { type: 'ALWAYS' }, contractType: 'DIGITOVER', barrier: 2 }], contractType: 'DIGITOVER' }, 'cannot be combined with rules'],
        ];
        for (const [candidate, message] of reasons) expect(specProblem(candidate)).toContain(message);
    });
    const outcomeRoutedSpec = {
        ...spec,
        name: 'Under Seven Outcome Route',
        symbol: '1HZ25V',
        contractType: 'DIGITUNDER',
        barrier: 7,
        recoveryBarrier: 7,
        entryFilter: 'INSTANT',
        entryDigit: 0,
        virtualHook: null,
        marketOutcomeRouting: { onWin: '1HZ100V', onLoss: '1HZ25V' },
        maxTrades: 5,
    };
    it('accepts the requested result-based market route and hard trade limit, rejecting unsupported combinations', () => {
        expect(validateSpec(outcomeRoutedSpec)).toBe(true);
        expect(specProblem(outcomeRoutedSpec)).toBeNull();
        const reasons: Array<[any, string]> = [
            [{ ...outcomeRoutedSpec, marketOutcomeRouting: { onWin: '1HZ100V', onLoss: 'BAD' } }, 'supported market symbols'],
            [{ ...outcomeRoutedSpec, marketOutcomeRouting: { onWin: '1HZ100V', onLoss: '1HZ100V' } }, 'must be different markets'],
            [{ ...outcomeRoutedSpec, virtualHook: { virtualLosses: 2, virtualWins: 1 } }, 'requires virtualHook to be null'],
            [{ ...outcomeRoutedSpec, entryFilter: 'EXACT_DIGIT' }, 'requires entryFilter INSTANT'],
            [{ ...outcomeRoutedSpec, marketRotation: { everyTrades: 1, markets: ['1HZ25V', '1HZ100V'] } }, 'cannot be combined with marketRotation'],
            [{ ...outcomeRoutedSpec, maxTrades: 0 }, 'maxTrades must be an integer'],
            [{ ...outcomeRoutedSpec, maxTrades: 1001 }, 'maxTrades must be an integer'],
            [{ ...outcomeRoutedSpec, basket: [{ contractType: 'DIGITMATCH', barrier: 1 }, { contractType: 'DIGITMATCH', barrier: 2 }] }, 'single-contract strategy only'],
        ];
        for (const [candidate, message] of reasons) expect(specProblem(candidate)).toContain(message);
    });
    it('shows routing and the trade limit in expandable chat draft details', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review the Under 7 route.', spec: outcomeRoutedSpec }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Build the Under 7 outcome route'); await screen.findByText('Review the Under 7 route.');
        fireEvent.click(screen.getByText('Draft details · Under Seven Outcome Route'));
        expect(screen.getByText('Win → 1HZ100V; loss → 1HZ25V')).toBeInTheDocument();
        expect(screen.getByText('5 contracts')).toBeInTheDocument();
        expect(compileAIBotToXml).toHaveBeenCalledWith(expect.objectContaining({ marketOutcomeRouting: outcomeRoutedSpec.marketOutcomeRouting, maxTrades: 5 }));
    });
    it('accepts outcome-based contract and stake routing with a win-count stop, and rejects unsafe combinations', async () => {
        const routed = {
            ...spec,
            name: 'Over 3 Under 6 Four Wins',
            symbol: '1HZ10V', contractType: 'DIGITOVER', barrier: 3, recoveryBarrier: 3,
            durationTicks: 1, baseStake: 1, martingaleMultiplier: 1, entryFilter: 'INSTANT', entryDigit: 0, virtualHook: null,
            contractOutcomeRouting: {
                onWin: { contractType: 'DIGITOVER', barrier: 3, stake: 1 },
                onLoss: { contractType: 'DIGITUNDER', barrier: 6, stake: 2 },
            },
            stopAfterWins: 4,
        };
        expect(validateSpec(routed)).toBe(true);
        expect(specProblem(routed)).toBeNull();
        expect(specProblem({ ...routed, martingaleMultiplier: 2 })).toContain('set martingaleMultiplier to 1');
        expect(specProblem({ ...routed, contractOutcomeRouting: { ...routed.contractOutcomeRouting, onLoss: { contractType: 'DIGITUNDER', barrier: 0, stake: 2 } } })).toContain('Under barrier must be 1 to 9');
        expect(specProblem({ ...routed, contractOutcomeRouting: undefined })).toContain('stopAfterWins is supported only');

        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review the exact outcome rules.', spec: routed }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Build this requested outcome strategy'); await screen.findByText('Review the exact outcome rules.');
        fireEvent.click(screen.getByText('Draft details · Over 3 Under 6 Four Wins'));
        expect(screen.getByText('Win → Over 3 at 1; loss → Under 6 at 2')).toBeInTheDocument();
        expect(screen.getByText('Stop after 4 wins')).toBeInTheDocument();
        expect(compileAIBotToXml).toHaveBeenCalledWith(expect.objectContaining({ contractOutcomeRouting: routed.contractOutcomeRouting, stopAfterWins: 4 }));
    });

    it('shows rotation in chat draft details and loads and runs the draft on request', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review the rotation.', spec: rotatingSpec }) });
        render(<AIAssistant dashboard={{}} load_modal={{ loadStrategyToBuilder: jest.fn() }} run_panel={{ onRunButtonClick: jest.fn() }} />);
        send('Build all markets'); await screen.findByText('Review the rotation.');
        fireEvent.click(screen.getByText('Draft details · Over 2 All Markets'));
        expect(screen.getByText((_, element) => element?.tagName === 'DD' && !!element.textContent?.includes('Every 1 trade(s): 1HZ10V → R_10 → 1HZ25V'))).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Load & Run/ }));
        await waitFor(() => expect(loadXmlIntoBotBuilder).toHaveBeenCalledWith(expect.objectContaining({ runNow: true, name: 'Over 2 All Markets' })));
    });
    it('blocks Load & Run Now while a bot is running', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Ready', spec }) });
        render(<AIAssistant dashboard={{}} load_modal={{ loadStrategyToBuilder: jest.fn() }} run_panel={{ is_running: true }} />);
        send('Create a bot'); await screen.findByText('Ready');
        fireEvent.click(screen.getByText('Draft details · Test Bot'));
        fireEvent.click(screen.getByRole('button', { name: /Load & Run/ }));
        expect(screen.getByRole('alert')).toHaveTextContent('Stop the current bot');
        expect(loadXmlIntoBotBuilder).not.toHaveBeenCalled();
    });
    it('supports conversation, reviews locally compiled XML and never auto-runs', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'What stake?', spec: null }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review this draft.', spec }) });
        render(<AIAssistant dashboard={{}} load_modal={{ loadStrategyToBuilder: jest.fn() }} run_panel={{}} />);
        send('Create a bot');
        await screen.findByText('What stake?');
        expect(screen.queryByRole('button', { name: 'Preview XML' })).not.toBeInTheDocument();
        send('Use 1');
        await screen.findByText('Review this draft.');
        const draftDetails = screen.getByText('Draft details · Test Bot').closest('details');
        expect(draftDetails).not.toHaveAttribute('open');
        expect(draftDetails?.querySelector('.ai-chat__actions')).toBeInTheDocument();
        expect((fetch as jest.Mock).mock.calls[1][0]).toBe('/api/ai-developer');
        expect(JSON.parse((fetch as jest.Mock).mock.calls[1][1].body).messages).toHaveLength(3);
        fireEvent.click(screen.getByText('Draft details · Test Bot'));
        expect(screen.getByText('1HZ100V')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Preview XML' }));
        expect(screen.getByText('<xml><block type="trade_definition" /></xml>')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Load into Bot Builder' }));
        await waitFor(() => expect(loadXmlIntoBotBuilder).toHaveBeenCalledWith(expect.objectContaining({ runNow: false, name: 'Test Bot' })));
        expect(compileAIBotToXml).toHaveBeenCalledWith(expect.objectContaining({ ...spec, virtualHookEnabled: false }));
    });
    it('shows every conjunctive history filter in the draft entry summary', async () => {
        const gatedSpec = {
            ...spec, entryFilter: 'INSTANT', entryDigit: 0,
            entryConditions: [
                { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 2, window: 120, minPercent: 80 },
                { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 120, minPercent: 80 },
            ],
        };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review the entry filter.', spec: gatedSpec }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Create an Over strategy'); await screen.findByText('Review the entry filter.');
        fireEvent.click(screen.getByText('Draft details · Test Bot'));
        expect(screen.getByText((_, element) => element?.tagName === 'DD' && !!element.textContent?.includes('at least 80% of the last 120 digits are over 2') && !!element.textContent?.includes('at least 80% of the last 120 digits are over 4'))).toBeInTheDocument();
    });
    it('shows hook and multi-rule settings only when draft details are expanded', async () => {
        const virtualSpec = { ...spec, virtualHook: { virtualLosses: 2, virtualWins: 1 } };
        expect(validateSpec(virtualSpec)).toBe(true);
        expect(validateSpec({ ...virtualSpec, virtualHook: { virtualLosses: 2, virtualWins: 0 } })).toBe(false);
        expect(validateSpec({ ...virtualSpec, contractType: 'CALL', barrier: 0, recoveryBarrier: 0 })).toBe(false);
        expect(validateSpec({ ...virtualSpec, durationTicks: 2 })).toBe(false);
        const { virtualHook, ...missingHook } = virtualSpec;
        expect(validateSpec(missingHook)).toBe(false);
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review your virtual hook.', spec: virtualSpec }) });
        const { unmount } = render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Create a virtual bot'); await screen.findByText('Review your virtual hook.');
        fireEvent.click(screen.getByText('Draft details · Test Bot'));
        expect(screen.getByText('On · 2 losses / 1 wins')).toBeInTheDocument();
        expect(compileAIBotToXml).toHaveBeenCalledWith(expect.objectContaining({ assistantVirtualHook: virtualSpec.virtualHook }));

        unmount();
        localStorage.clear();
        const delayedMartingaleSpec = { ...streakSpec, martingaleAfterLosses: 2 };
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Review the rules.', spec: delayedMartingaleSpec }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Build an even odd streak bot'); await screen.findByText('Review the rules.');
        fireEvent.click(screen.getByText('Draft details · Even Odd Streak'));
        expect(screen.getByText(/after 2 consecutive losses/)).toBeInTheDocument();
        expect(screen.getByText('Rules')).toBeInTheDocument();
        expect(screen.getByText('Odd after 3 even: last 3 digits all even → buy Odd')).toBeInTheDocument();
        expect(screen.getByText('Even after 3 odd: last 3 digits all odd → buy Even')).toBeInTheDocument();
        expect(compileAIBotToXml).toHaveBeenCalledWith(expect.objectContaining({ rules: streakSpec.rules }));
    });
    it('saves chat history locally and restores a selected conversation after reopening the page', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'First chat reply.', spec: null }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Second chat reply.', spec: null }) });
        const firstRender = render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Build the first bot'); await screen.findByText('First chat reply.');
        fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
        send('Build the second bot'); await screen.findByText('Second chat reply.');
        expect(screen.getByRole('button', { name: /Build the first bot/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Build the second bot/ })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Build the first bot/ }));
        expect(screen.getByText('First chat reply.')).toBeInTheDocument();
        firstRender.unmount();
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        fireEvent.click(screen.getByRole('button', { name: /Build the first bot/ }));
        expect(screen.getByText('First chat reply.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Build the second bot/ }));
        expect(screen.getByText('Second chat reply.')).toBeInTheDocument();
    });
    it('sends on Enter, keeps Shift+Enter for a new line and does not send while busy', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Which market?', spec: null }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
        fireEvent.change(box, { target: { value: 'Build a bot' } });
        fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
        expect(fetch).not.toHaveBeenCalled();
        expect(box.value).toBe('Build a bot');
        fireEvent.keyDown(box, { key: 'Enter' });
        await screen.findByText('Which market?');
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body).messages[0].content).toBe('Build a bot');
        fireEvent.change(box, { target: { value: 'Another' } });
        fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('downloads the reviewed draft XML', async () => {
        const createObjectURL = jest.fn(() => 'blob:draft');
        const revokeObjectURL = jest.fn();
        Object.assign(URL, { createObjectURL, revokeObjectURL });
        const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Ready', spec }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        expect(screen.queryByRole('button', { name: 'Download XML' })).not.toBeInTheDocument();
        send('Create a bot'); await screen.findByText('Ready');
        fireEvent.click(screen.getByText('Draft details · Test Bot'));
        fireEvent.click(screen.getByRole('button', { name: 'Download XML' }));
        expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
        expect(click).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:draft');
        expect(compileAIBotToXml).toHaveBeenCalled();
        click.mockRestore();
    });
    it('does not replace a running bot or one with open contracts', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Ready', spec }) });
        render(<AIAssistant dashboard={{}} load_modal={{ loadStrategyToBuilder: jest.fn() }} run_panel={{ is_running: true }} />);
        send('Create a bot'); await screen.findByText('Ready');
        fireEvent.click(screen.getByText('Draft details · Test Bot'));
        fireEvent.click(screen.getByRole('button', { name: 'Load into Bot Builder' }));
        expect(screen.getByRole('alert')).toHaveTextContent('Stop the current bot');
        expect(loadXmlIntoBotBuilder).not.toHaveBeenCalled();
    });
    it('removes stale drafts while revising or when the provider fails', async () => {
        (fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ reply: 'Ready', spec }) }).mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Unavailable' }) });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Create a bot'); await screen.findByText('Ready');
        send('Change it'); await screen.findByRole('alert');
        expect(screen.queryByRole('button', { name: 'Load into Bot Builder' })).not.toBeInTheDocument();
        expect(screen.queryByText(/Draft details/)).not.toBeInTheDocument();
    });
    it('does not send common API secrets', () => {
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('sk-or-v1-' + 'a'.repeat(32));
        expect(fetch).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent('never send');
    });

    it('surfaces the server validation reason instead of a generic failure', async () => {
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: false,
            json: async () => ({
                error: 'The AI returned an unsupported or invalid strategy. Please clarify and try again.',
                reason: 'a DIGITMATCH/DIGITDIFF strategy must list its legs: supply basket (2-5 legs)',
                reply: 'Here is the spec',
            }),
        });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('Build a 5-leg DIGITMATCH basket on R_10');

        expect(await screen.findByText(/a DIGITMATCH\/DIGITDIFF strategy must list its legs/)).toBeInTheDocument();
        // The reason must be labelled, so it reads as the cause rather than prose.
        expect(await screen.findByText(/Reason: a DIGITMATCH/)).toBeInTheDocument();
    });

    it('states the full per-leg stake and the real cycle cost in the basket review', async () => {
        const basketSpec = {
            ...spec, name: 'Match 1 to 5', symbol: '1HZ10V', contractType: 'DIGITMATCH',
            barrier: 0, recoveryBarrier: 0, baseStake: 0.35, entryFilter: 'INSTANT', entryDigit: 0,
            basket: [1, 2, 3, 4, 5].map(digit => ({ contractType: 'DIGITMATCH', barrier: digit })),
        };
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: true,
            json: async () => ({ reply: 'Here is the spec', spec: basketSpec }),
        });
        render(<AIAssistant dashboard={{}} load_modal={{}} run_panel={{}} />);
        send('trade 5 digits at once: match 1,2,3,4,5');

        // Deriv rejects per-leg orders below 0.35, so the collapsed chat details must not claim 0.07.
        fireEvent.click(await screen.findByText('Draft details · Match 1 to 5'));
        const line = screen.getByText(/Matches 1 \+ Matches 2/).closest('div')?.textContent ?? '';
        expect(line).toContain('0.35 per leg');
        expect(line).toContain('1.75 total per cycle');
        expect(line).not.toContain('0.07');
    });
});

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { tradeOptionToBuy } from '@/external/bot-skeleton/services/tradeEngine/utils/helpers';
import {
    AI_SCANNER_MARKETS,
    buildRiskManagerAIBotXml,
    SAME_DIGIT_MARKETS,
    evaluateAIScannerMarket,
    RISK_MANAGER_AI_BOTS,
} from '../ai-bot-presets';
import AIBots from '../ai-bots';

const mockExecuteLiveDerivTrade = jest.fn();
const mockSetActiveTab = jest.fn();
const mockJournalPush = jest.fn();
const mockJournal = { pushMessage: mockJournalPush };
const mockPushVirtualTransaction = jest.fn();
const mockTransactions = { transactions: [] as any[], pushVirtualTransaction: mockPushVirtualTransaction };
const mockSummary = {};
const mockRunPanel = {};
let mockTickListener: ((symbol: string, tick: { t: number; price: number }) => void) | null = null;
let mockAccountSerial = 0;
let mockLoginId = '';

const mockTickBuffers: Record<string, Array<{ t: number; price: number }>> = {};

const renderStrategies = () => {
    render(<AIBots />);
    fireEvent.click(screen.getByRole('button', { name: 'Strategies' }));
};

const selectStrategyToScanner = (index: number) => {
    fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[index]);
    fireEvent.click(screen.getByRole('button', { name: /Edit settings/i }));
    fireEvent.click(screen.getByRole('button', { name: /Edit strategy/i }));
};

/**
 * Mirrors the real bus: `getTicks`/`getPipSize` read `this`. A detached reference
 * (`const f = bus.getTicks`) therefore throws, exactly as it did in production,
 * where the thrown error silently killed every Bot 09 evaluation. Arrow-function
 * mocks ignored `this` and hid that for weeks.
 *
 * The class lives inside the factory because `jest.mock` is hoisted above the
 * module body, and the methods read shared state lazily for the same reason.
 */
jest.mock('@/lib/deriv/tick-bus', () => {
    class MockDerivTickBus {
        subscribe = jest.fn(() => () => undefined);
        onHistory = jest.fn(() => () => undefined);
        onTick = jest.fn((callback: (symbol: string, tick: { t: number; price: number }) => void) => {
            mockTickListener = callback;
            return () => { if (mockTickListener === callback) mockTickListener = null; };
        });

        // A getter, so the state is read lazily and `this` is genuinely used —
        // a detached call dereferences `undefined` and throws, like the real bus.
        get buffers() {
            return mockTickBuffers;
        }

        getTicks(sym: string) {
            return this.buffers[sym] || [];
        }

        getPipSize() {
            if (!this.buffers) return 2;
            return 2;
        }
    }

    return { derivBus: new MockDerivTickBus() };
});

jest.mock('@/external/bot-skeleton', () => ({
    api_base: {
        is_authorized: true,
    },
    MessageTypes: { NOTIFY: 'notify' },
}));

jest.mock('@/utils/ai-bot-xml-builder', () => ({
    executeLiveDerivTrade: (...args: unknown[]) => mockExecuteLiveDerivTrade(...args),
}));

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: { is_logged_in: true, currency: 'USD', loginid: mockLoginId },
        dashboard: { setActiveTab: mockSetActiveTab },
        journal: mockJournal,
        transactions: mockTransactions,
        summary_card: mockSummary,
        run_panel: mockRunPanel,
    }),
}));

describe('Cloud Trader AI strategies & in-page AI Scanner workspace', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockTransactions.transactions = [];
        mockTickListener = null;
        mockLoginId = `VRTC_TEST_${++mockAccountSerial}`;
        window.localStorage.removeItem('cloud_trader_saved_bots');
        window.localStorage.removeItem('cloud_trader_telegram_chat_id');
        Object.keys(mockTickBuffers).forEach(k => delete mockTickBuffers[k]);
    });

    it('opens a selected strategy in its bot Overview, not the scanner setup', () => {
        renderStrategies();
        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]);

        expect(screen.getByTestId('cloud-bots-page')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('heading', { name: 'Session readiness' })).toBeInTheDocument();
        expect(screen.queryByTestId('rm-ai-scanner-workspace')).not.toBeInTheDocument();
        expect(JSON.parse(window.localStorage.getItem('cloud_trader_saved_bots') || '[]')).toHaveLength(1);
    });

    it('shows saved bots in the compact Cloud Bots reference layout with live account and risk details', () => {
        renderStrategies();
        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: /‹ Cloud Bots/ }));

        expect(screen.getByTestId('cloud-bots-page')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /All \(1\)/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /New bot/ })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Even–Odd AI' })).toBeInTheDocument();
        expect(screen.getByText('Settled trades')).toBeInTheDocument();
        expect(screen.getByText('Take profit')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /View bot details/ })).toBeInTheDocument();
    });

    it('deletes a paused bot directly from its Cloud Bots card', () => {
        renderStrategies();
        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: /‹ Cloud Bots/ }));

        const deleteButton = screen.getByRole('button', { name: 'Delete Even–Odd AI' });
        expect(deleteButton).toBeEnabled();
        fireEvent.click(deleteButton);

        expect(screen.getByText('No saved bots yet')).toBeInTheDocument();
        expect(JSON.parse(window.localStorage.getItem('cloud_trader_saved_bots') || '[]')).toHaveLength(0);
    });

    it('reopens an existing bot when its strategy is selected again instead of creating a duplicate', () => {
        renderStrategies();
        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]);
        const saved = JSON.parse(window.localStorage.getItem('cloud_trader_saved_bots') || '[]');
        expect(saved).toHaveLength(1);
        const originalId = saved[0].id;

        fireEvent.click(screen.getByRole('button', { name: 'Strategies' }));
        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]);

        expect(JSON.parse(window.localStorage.getItem('cloud_trader_saved_bots') || '[]')).toHaveLength(1);
        expect(JSON.parse(window.localStorage.getItem('cloud_trader_saved_bots') || '[]')[0].id).toBe(originalId);
        expect(screen.getByRole('heading', { name: 'Even–Odd AI' })).toBeInTheDocument();
    });

    it('shows every history row green for a win and red for a loss', () => {
        mockTransactions.transactions = [
            { type: 'contract', data: { contract_id: 'win-1', is_sold: true, profit: 0.1, buy_price: 0.5, contract_type: 'DIGITOVER', underlying_symbol: 'R_25', display_name: 'Test bot', sell_time: Date.now() } },
            { type: 'contract', data: { contract_id: 'loss-1', is_sold: true, profit: -0.5, buy_price: 0.5, contract_type: 'DIGITUNDER', underlying_symbol: 'R_100', display_name: 'Test bot', sell_time: Date.now() - 1000 } },
        ];
        render(<AIBots />);
        fireEvent.click(screen.getAllByRole('button', { name: 'History' })[0]);
        expect(screen.getByTestId('cloud-trader-history')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Trade history' })).toBeInTheDocument();
        expect(screen.getByText('+0.10 USD').closest('tr')).toHaveClass('is-win');
        expect(screen.getByText('−0.50 USD').closest('tr')).toHaveClass('is-loss');

        fireEvent.click(screen.getByRole('button', { name: '← Home' }));
        const historyButtons = screen.getAllByRole('button', { name: 'History' });
        fireEvent.click(historyButtons[1]);
        expect(screen.getByTestId('cloud-trader-history')).toBeInTheDocument();
    });

    it('puts Telegram controls in the selected bot Settings and routes Connect Telegram to management', async () => {
        renderStrategies();
        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]);
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));

        expect(screen.getByRole('heading', { name: 'Trade alerts' })).toBeInTheDocument();
        const alertToggle = screen.getByRole('checkbox', { name: /Send this bot’s trades to Telegram/i });
        expect(alertToggle).toBeChecked();
        fireEvent.click(alertToggle);
        expect(alertToggle).not.toBeChecked();
        fireEvent.click(alertToggle);
        expect(alertToggle).toBeChecked();
        fireEvent.click(screen.getByRole('button', { name: 'Connect Telegram' }));
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Trading overview' })).toBeInTheDocument());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument());
    });

    it('renders the Home overview first and shows all 22 strategy cards in the Strategies section', async () => {
        render(<AIBots />);
        expect(screen.getByTestId('cloud-trader-home')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Trading overview' })).toBeInTheDocument();
        expect(screen.getByText('Telegram notifications')).toBeInTheDocument();
        expect(screen.getByText('Not connected')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Configure Telegram' }));
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/Telegram notifications are currently unavailable/i));
        expect(screen.queryByText(/Server setup required/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/TELEGRAM_BOT_TOKEN/i)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        fireEvent.click(screen.getByRole('button', { name: 'Strategies' }));

        expect(screen.getByTestId('rm-ai-bots-page')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Strategies' })).toBeInTheDocument();
        expect(screen.getByText(/not a persistent 24\/7 cloud runner/i)).toBeInTheDocument();
        expect(screen.getAllByText(/a losing contract can lose its full stake/i).length).toBeGreaterThan(1);

        const expectedCards = [
            {
                num: '01',
                title: 'Even–Odd AI',
                desc: 'All Even digits trigger Odd. All Odd digits trigger Even.',
                accent: 'rm-ai-bots__card--blue',
            },
            {
                num: '02',
                title: 'Over 4–Under 5 AI',
                desc: 'Digits below 4 trigger Over 4. Digits above 5 trigger Under 5.',
                accent: 'rm-ai-bots__card--teal',
            },
            {
                num: '03',
                title: 'Rise–Fall AI',
                desc: 'A rising run triggers Fall. A falling run triggers Rise.',
                accent: 'rm-ai-bots__card--purple',
            },
            {
                num: '04',
                title: 'Over 2 Recovery → Even–Odd',
                desc: 'The selected digit count below 2 triggers Over 2, followed by Even–Odd recovery after a loss.',
                accent: 'rm-ai-bots__card--amber',
            },
            {
                num: '05',
                title: 'Over 2 Recovery → Over 4–Under 5',
                desc: 'The selected digit count below 2 triggers Over 2, followed by range recovery after a loss.',
                accent: 'rm-ai-bots__card--amber',
            },
            {
                num: '06',
                title: 'Under 7 Recovery → Even–Odd',
                desc: 'The selected digit count above 7 triggers Under 7, followed by Even–Odd recovery after a loss.',
                accent: 'rm-ai-bots__card--pink',
            },
            {
                num: '07',
                title: 'Under 7 Recovery → Over 4–Under 5',
                desc: 'The selected digit count above 7 triggers Under 7, followed by range recovery after a loss.',
                accent: 'rm-ai-bots__card--pink',
            },
            {
                num: '08',
                title: 'Under 7 Recovery → Even–Odd Virtual',
                desc: 'After a real loss, simulate Even–Odd signals until your chosen number of virtual losses.',
                accent: 'rm-ai-bots__card--pink',
            },
            {
                num: '09',
                title: 'Same Digit → Differs',
                desc: "Watches every Volatility index. When a market's last N digits are all the same, it trades Differs on that digit.",
                accent: 'rm-ai-bots__card--teal',
            },
        ];

        for (const item of expectedCards) {
            const cardEl = screen.getByTestId(`ai-bot-card-${item.num}`);
            expect(cardEl).toHaveClass(item.accent);
            expect(cardEl).toHaveTextContent(item.num);
            expect(cardEl).toHaveTextContent(item.title);
            expect(cardEl).toHaveTextContent(item.desc);
        }

        const referenceCards = [
            ['11', 'Extreme Digit Reversal'],
            ['12', 'Digit Frequency Imbalance'],
            ['13', 'Alternating Digit Pattern'],
            ['14', 'Digit Momentum Exhaustion'],
            ['15', 'Multi-Window Digit Consensus'],
            ['16', 'Statistical Regime Switcher'],
            ['17', 'Trend and EMA Confluence'],
            ['18', 'Digit Transition Matrix'],
            ['19', 'Cross-Market Opportunity Scanner'],
            ['20', 'Volatility Compression Breakout'],
            ['21', 'Mean-Reversion Channel'],
            ['22', 'Adaptive Ensemble Strategy'],
        ];
        referenceCards.forEach(([number, title]) => {
            expect(screen.getByTestId(`ai-bot-card-${number}`)).toHaveTextContent(title);
        });
        expect(screen.getAllByRole('button', { name: /Select strategy/i })).toHaveLength(22);
    });

    it('enables automatic recovery by default and persists it on each new strategy bot', () => {
        renderStrategies();
        selectStrategyToScanner(17);
        expect(screen.getByTestId('ai-scanner-trading-rule')).toHaveTextContent('Recovery activates automatically after a loss');
        const savedBots = JSON.parse(window.localStorage.getItem('cloud_trader_saved_bots') || '[]');
        expect(savedBots.find((bot: { strategyId: string }) => bot.strategyId === 'digit-transition-matrix')?.recoveryEnabled).toBe(true);
    });

    it('filters the strategy catalog by category and search text', () => {
        renderStrategies();

        fireEvent.click(screen.getByRole('button', { name: /Digit patterns 13/ }));
        expect(screen.getAllByRole('button', { name: /Select strategy/i })).toHaveLength(13);

        fireEvent.click(screen.getByRole('button', { name: /All 22/ }));
        fireEvent.change(screen.getByRole('searchbox', { name: 'Search strategies' }), {
            target: { value: 'Same Digit' },
        });
        expect(screen.getAllByRole('button', { name: /Select strategy/i })).toHaveLength(1);
        expect(screen.getByText('Same Digit → Differs')).toBeInTheDocument();
    });

    it('scans Volatility 90 (1s) on every bot, from 1 to 22', () => {
        renderStrategies();
        const loadButtons = screen.getAllByRole('button', { name: /Select strategy/i });
        expect(loadButtons).toHaveLength(22);

        for (let index = 0; index < loadButtons.length; index++) {
            // Re-query each pass: going back re-renders the cards, so the node
            // captured earlier is detached and its click does nothing.
            selectStrategyToScanner(index);
            // Every card must show the newest volatility market, both as a scanner
            // row and as a market-scope choice.
            expect(screen.getByTestId('scanner-row-1HZ90V')).toBeInTheDocument();
            const scope = screen.getByLabelText('MARKET SCOPE') as HTMLSelectElement;
            expect(Array.from(scope.options).map(o => o.value)).toContain('1HZ90V');
            fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
        }
    });

    it('shows the bot Overview after strategy selection and opens the scanner only from Edit strategy', () => {
        mockTickBuffers.R_10 = [
            { t: 1001, price: 6332.09 },
            { t: 1002, price: 6332.19 },
            { t: 1003, price: 6332.29 },
            { t: 1004, price: 6332.39 },
            { t: 1005, price: 6332.49 },
        ];
        mockTickBuffers.R_25 = [
            { t: 1001, price: 2973.01 },
            { t: 1002, price: 2973.04 },
            { t: 1003, price: 2973.03 },
            { t: 1004, price: 2973.06 },
            { t: 1005, price: 2973.05 },
        ];

        renderStrategies();

        fireEvent.click(screen.getAllByRole('button', { name: /Select strategy/i })[0]); // Card 01: Even–Odd AI

        expect(screen.getByTestId('cloud-bots-page')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('heading', { name: 'Session readiness' })).toBeInTheDocument();

        // Stays in AI Bots tab (never jumps to Bot Builder); scanner is explicit.
        expect(mockSetActiveTab).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: /Edit settings/i }));
        fireEvent.click(screen.getByRole('button', { name: /Edit strategy/i }));
        expect(screen.getByTestId('rm-ai-scanner-workspace')).toBeInTheDocument();
        expect(screen.getByText('Scanner setup')).toBeInTheDocument();
        expect(screen.getByText('CONFIGURE ENTRY CONFIRMATION')).toBeInTheDocument();
        expect(screen.getByTestId('ai-scanner-toggle-btn')).toHaveTextContent('START AI SCANNER');
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER IDLE');
        expect(screen.getByTestId('ai-scanner-trading-rule')).toHaveTextContent('TRADING RULE');
        expect(screen.getByText('Live market scan')).toBeInTheDocument();

        // All 10 Volatility markets rendered
        for (const m of AI_SCANNER_MARKETS) {
            expect(screen.getByTestId(`scanner-row-${m.symbol}`)).toHaveTextContent(m.label);
        }

        // R_10 has 5 odd digits (9,9,9,9,9) -> Trade Even + 1 SIGNAL READY
        expect(screen.getByTestId('scanner-row-R_10')).toHaveTextContent('Trade Even');
        expect(screen.getByTestId('scanner-row-R_10')).toHaveTextContent('Last 5 ticks matched');
        expect(screen.getByTestId('ai-scanner-signals-ready')).toHaveTextContent('1 SIGNAL READY');

        // R_25 is mixed -> Scanning + Initial · 5/5 checked
        expect(screen.getByTestId('scanner-row-R_25')).toHaveTextContent('Scanning');
        expect(screen.getByTestId('scanner-row-R_25')).toHaveTextContent('Initial · 5/5 checked');

        // Clicking <- Strategies returns to the card grid
        fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
        expect(screen.getByTestId('rm-ai-bots-page')).toBeInTheDocument();
    });

    it('executes live automated trades and transitions into cross-strategy recovery after a loss', async () => {
        mockTickBuffers.R_10 = [
            { t: 2001, price: 6332.10 },
            { t: 2002, price: 6332.21 },
        ];

        let capturedOnContractUpdate: ((poc: any, isTerminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            capturedOnContractUpdate = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: params.stake * 1.2, longcode: 'test' };
        });

        renderStrategies();

        // Open Card 04: Over 2 Recovery -> Even-Odd (default entryCount = 2, recoveryCount = 3)
        selectStrategyToScanner(3);

        expect(screen.getByTestId('scanner-row-R_10')).toHaveTextContent('Trade Over 2');

        // Start AI Scanner -> fires initial DIGITOVER barrier 2 trade on R_10
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));

        await waitFor(() => {
            expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        });

        expect(mockExecuteLiveDerivTrade.mock.calls[0][0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITOVER',
            barrier: 2,
            stake: 0.5,
            duration: 1,
            stores: expect.objectContaining({
                journal: expect.any(Object),
                transactions: expect.any(Object),
                summary_card: expect.any(Object),
                run_panel: expect.any(Object),
            }),
        });

        // Simulate contract loss (-0.50) -> switches to Recovery mode & updates Total P/L
        act(() => {
            capturedOnContractUpdate?.({ profit: -0.5 }, true);
        });

        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('RECOVERY SCANNING');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L -0.50');
    });

    it('continues Extreme Digit Reversal recovery with 1.2x base, then doubles until a win resets to base', async () => {
        mockTickBuffers.R_10 = Array.from({ length: 50 }, (_, index) => ({
            t: 3000 + index,
            price: index >= 47 ? [100.10, 100.11, 100.10][index - 47] : 100.15,
        }));
        const settlements: Array<(poc: any, terminal: boolean) => void> = [];
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settlements.push(params.onContractUpdate);
            return { contractId: 9100 + settlements.length, buyPrice: params.stake, payout: params.stake * 1.2, longcode: 'test' };
        });

        renderStrategies();
        selectStrategyToScanner(10); // Extreme Digit Reversal
        expect(screen.getByTestId('ai-scanner-trading-rule')).toHaveTextContent('Recovery activates automatically after a loss');
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));

        // These ticks arrive while the initial contract is still open and must not
        // count toward the fresh recovery window after the loss settles.
        for (let index = 0; index < 5; index++) {
            const item = { t: 3050 + index, price: 100.10 };
            mockTickBuffers.R_10 = [...mockTickBuffers.R_10, item];
            act(() => mockTickListener?.('R_10', item));
        }
        act(() => settlements[0]({ profit: -0.5 }, true));
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('RECOVERY SCANNING');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Recovery mode active');

        fireEvent.click(screen.getByRole('button', { name: 'Home' }));
        expect(screen.getByTestId('active-recovery-status')).toHaveTextContent('Recovery active');

        for (let index = 0; index < 19; index++) {
            const item = { t: 3055 + index, price: 100.10 };
            mockTickBuffers.R_10 = [...mockTickBuffers.R_10, item];
            act(() => mockTickListener?.('R_10', item));
        }
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);

        const twentiethTick = { t: 3074, price: 100.10 };
        mockTickBuffers.R_10 = [...mockTickBuffers.R_10, twentiethTick];
        act(() => mockTickListener?.('R_10', twentiethTick));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0]).toMatchObject({
            contractType: 'DIGITODD',
            stake: 0.6,
        });

        // A second recovery loss doubles the recovery stake instead of closing the
        // two-unit cycle and resetting to the original entry stake.
        act(() => settlements[1]({ profit: -0.6 }, true));
        for (let index = 0; index < 19; index++) {
            const item = { t: 3075 + index, price: 100.10 };
            mockTickBuffers.R_10 = [...mockTickBuffers.R_10, item];
            act(() => mockTickListener?.('R_10', item));
        }
        const fortiethRecoveryTick = { t: 3094, price: 100.10 };
        mockTickBuffers.R_10 = [...mockTickBuffers.R_10, fortiethRecoveryTick];
        act(() => mockTickListener?.('R_10', fortiethRecoveryTick));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(3));
        expect(mockExecuteLiveDerivTrade.mock.calls[2][0]).toMatchObject({
            contractType: 'DIGITODD',
            stake: 1.2,
        });

        act(() => settlements[2]({ profit: 0.24 }, true));
        fireEvent.click(screen.getByRole('button', { name: 'Strategies' }));
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Won +0.24');
        expect(screen.getByTestId('ai-scanner-status-pill')).not.toHaveTextContent('RECOVERY');
        const nextEntryTick = { t: 3095, price: 100.10 };
        mockTickBuffers.R_10 = [...mockTickBuffers.R_10, nextEntryTick];
        act(() => mockTickListener?.('R_10', nextEntryTick));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(4));
        expect(mockExecuteLiveDerivTrade.mock.calls[3][0]).toMatchObject({
            contractType: 'DIGITOVER',
            barrier: 1,
            stake: 0.5,
        });
    });

    it('stops Extreme Digit Reversal before a martingale stake can cross the session stop-loss', async () => {
        mockTickBuffers.R_10 = Array.from({ length: 50 }, (_, index) => ({
            t: 4000 + index,
            price: index >= 47 ? [100.10, 100.11, 100.10][index - 47] : 100.15,
        }));
        const settlements: Array<(poc: any, terminal: boolean) => void> = [];
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settlements.push(params.onContractUpdate);
            return { contractId: 9200 + settlements.length, buyPrice: params.stake, payout: params.stake * 1.2, longcode: 'test' };
        });

        renderStrategies();
        selectStrategyToScanner(10);
        fireEvent.change(screen.getByLabelText('STOP LOSS'), { target: { value: '1.5' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        act(() => settlements[0]({ profit: -0.5 }, true));

        for (let index = 0; index < 19; index++) {
            const item = { t: 4050 + index, price: 100.10 };
            mockTickBuffers.R_10 = [...mockTickBuffers.R_10, item];
            act(() => mockTickListener?.('R_10', item));
        }
        const firstRecoverySignal = { t: 4069, price: 100.10 };
        mockTickBuffers.R_10 = [...mockTickBuffers.R_10, firstRecoverySignal];
        act(() => mockTickListener?.('R_10', firstRecoverySignal));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0].stake).toBe(0.6);
        act(() => settlements[1]({ profit: -0.6 }, true));

        for (let index = 0; index < 19; index++) {
            const item = { t: 4070 + index, price: 100.10 };
            mockTickBuffers.R_10 = [...mockTickBuffers.R_10, item];
            act(() => mockTickListener?.('R_10', item));
        }
        const cappedRecoverySignal = { t: 4089, price: 100.10 };
        mockTickBuffers.R_10 = [...mockTickBuffers.R_10, cappedRecoverySignal];
        act(() => mockTickListener?.('R_10', cappedRecoverySignal));

        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent(
            'Recovery stopped before the next 1.20 stake could exceed the 1.50 session stop-loss.'
        );
    });

    it('uses virtual recovery signals until a virtual loss, then waits for a new real signal', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        const settlements: Array<(poc: any, terminal: boolean) => void> = [];
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settlements.push(params.onContractUpdate);
            return { contractId: 9000 + settlements.length, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number, sym = 'R_10') => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers[sym] = [...(mockTickBuffers[sym] || []), item];
            act(() => mockTickListener?.(sym, item));
        };
        renderStrategies();
        selectStrategyToScanner(7);
        expect(screen.getByTestId('ai-scanner-trading-rule')).toHaveTextContent('Virtual results do not change real P/L');
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        expect(mockExecuteLiveDerivTrade.mock.calls[0][0]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 7, stake: 0.5 });

        act(() => settlements[0]({ profit: -0.5 }, true));
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L -0.50');

        tick(3000, 2); tick(4000, 4); tick(5000, 6); // Even streak → virtual Odd
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        expect(mockPushVirtualTransaction).not.toHaveBeenCalled();
        tick(6000, 1, 'R_25'); // other market must not settle the virtual contract
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        tick(6000, 1); // virtual Odd wins; stay virtual, no money wagered
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        expect(mockPushVirtualTransaction).toHaveBeenCalledTimes(1);
        expect(mockPushVirtualTransaction).toHaveBeenCalledWith({
            display_name: 'Volatility 10 Index', underlying_symbol: 'R_10', contract_type: 'DIGITODD',
            entry_spot: '100.06', exit_spot: '100.01', currency: 'USD', outcome: 'won',
        }, mockLoginId);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L -0.50');

        tick(7000, 2); tick(8000, 4); tick(9000, 6); // next virtual Odd
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        tick(10000, 3); // a second virtual win must also remain virtual
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        tick(11000, 2); tick(12000, 4); tick(13000, 6);
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        tick(14000, 8); // virtual Odd loses, but no real order on this settlement tick
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Wait for the next real recovery signal');
        expect(mockPushVirtualTransaction).toHaveBeenCalledTimes(3);
        expect(mockPushVirtualTransaction).toHaveBeenLastCalledWith(expect.objectContaining({
            entry_spot: '100.06', exit_spot: '100.08', outcome: 'lost',
        }), mockLoginId);
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        expect(mockJournalPush).toHaveBeenCalledWith(expect.stringContaining('[VIRTUAL]'), 'notify', '');
        tick(15000, 2); // new even streak → real Odd recovery, same martingale step as real loss
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0]).toMatchObject({ contractType: 'DIGITODD', stake: 1 });
        act(() => settlements[1]({ profit: 0.9 }, true));
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L +0.40');
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER ACTIVE');
        tick(16000, 8); tick(17000, 9); // back to Under 7 at base stake
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(3));
        expect(mockExecuteLiveDerivTrade.mock.calls[2][0]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 7, stake: 0.5 });
        act(() => settlements[2]({ profit: 0.2 }, true));
    });

    it('counts the chosen number of virtual losses without counting wins or changing real P/L or stake', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        const settlements: Array<(poc: any, terminal: boolean) => void> = [];
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settlements.push(params.onContractUpdate);
            return { contractId: 9000 + settlements.length, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };
        renderStrategies();
        selectStrategyToScanner(7);
        const input = screen.getByTestId('ai-scanner-virtual-losses');
        expect(input).toHaveValue(1);
        fireEvent.change(input, { target: { value: '2' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(input).toBeDisabled();
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        act(() => settlements[0]({ profit: -0.5 }, true));
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('0/2 virtual losses');
        tick(3000, 2); tick(4000, 4); tick(5000, 6); tick(6000, 8); // virtual loss #1
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/2 virtual losses');
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        tick(7000, 2); tick(8000, 1); // virtual Odd wins, loss count stays 1
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/2 virtual losses');
        tick(9000, 2); tick(10000, 4); tick(11000, 6); tick(12000, 8); // loss #2
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('2/2 virtual losses');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Wait for the next real recovery signal');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        expect(mockPushVirtualTransaction).toHaveBeenCalledTimes(3);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L -0.50');
        tick(13000, 2); // only this later signal may place a real order
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0]).toMatchObject({ stake: 1, contractType: 'DIGITODD' });
        act(() => settlements[1]({ profit: -1 }, true));
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('0/2 virtual losses');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('next real stake 2.00');
    });

    it('preserves virtual loss progress across navigation and applies an edited target on restart', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '3' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        act(() => settle?.({ profit: -0.5 }, true));
        tick(3000, 2); tick(4000, 4); tick(5000, 6); tick(6000, 8);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/3 virtual losses');
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
        selectStrategyToScanner(7);
        expect(screen.getByTestId('ai-scanner-virtual-losses')).toHaveValue(3);
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/3 virtual losses');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '1' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('RECOVERY SCANNING');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/1 virtual losses');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        tick(7000, 2); // lowered target was already met; a new signal is still required
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0]).toMatchObject({ stake: 1, contractType: 'DIGITODD' });
        act(() => settle?.({ profit: 0.9 }, true));
    });

    it('resumes virtual scanning if the target is raised before the next real signal', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        act(() => settle?.({ profit: -0.5 }, true));
        tick(3000, 2); tick(4000, 4); tick(5000, 6); tick(6000, 8); // first target of 1 reached
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/1 virtual losses');
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '3' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/3 virtual losses');
        tick(7000, 2);
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
    });

    it('preserves the configured target for a real loss that settles after the bot was reopened', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '3' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
        selectStrategyToScanner(7);
        act(() => settle?.({ profit: -0.5 }, true));
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(screen.getByTestId('ai-scanner-virtual-losses')).toHaveValue(3);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('0/3 virtual losses');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
    });

    it('rejects invalid loss targets and limits the setting to Bot 08', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        renderStrategies();
        selectStrategyToScanner(7);
        for (const value of ['', '0', '-2', '1.5']) {
            fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value } });
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('whole number of at least 1');
            expect(mockExecuteLiveDerivTrade).not.toHaveBeenCalled();
        }
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '1' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        act(() => settle?.({ profit: 0.2 }, true));
        fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
        selectStrategyToScanner(5);
        expect(screen.queryByTestId('ai-scanner-virtual-losses')).not.toBeInTheDocument();
    });

    it('cancels pending virtual trades on stop and never places a real trade from their later ticks', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        act(() => settle?.({ profit: -0.5 }, true));
        tick(3000, 2); tick(4000, 4); tick(5000, 6);
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        tick(6000, 8); tick(7000, 2);
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER IDLE');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        expect(mockPushVirtualTransaction).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        tick(8000, 4); // next new tick triggers a new virtual Odd
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        tick(9000, 6); // virtual loss permits a later real signal
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        tick(10000, 8);
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0]).toMatchObject({ stake: 1, contractType: 'DIGITODD' });
        act(() => settle?.({ profit: 0.9 }, true));
    });

    it('blocks restart while a real contract remains unsettled', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('still unsettled');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        act(() => settle?.({ profit: -0.5 }, true));
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER IDLE');
    });

    it('settles virtual trades using the configured tick duration', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.change(screen.getByLabelText('TICKS'), { target: { value: '2' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        expect(mockExecuteLiveDerivTrade.mock.calls[0][0].duration).toBe(2);
        act(() => settle?.({ profit: -0.5 }, true));
        tick(3000, 2); tick(4000, 4); tick(5000, 6);
        tick(6000, 8);
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL TRADE');
        expect(mockPushVirtualTransaction).not.toHaveBeenCalled();
        tick(7000, 1); // Odd wins on the second tick, not the first
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
        expect(mockPushVirtualTransaction).toHaveBeenCalledWith(expect.objectContaining({
            entry_spot: '100.06', exit_spot: '100.01', outcome: 'won',
        }), mockLoginId);
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
    });

    it('stops on a real settlement timeout, retains the lock, and resumes recovery after a late loss', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        jest.useFakeTimers();
        try {
            renderStrategies();
            selectStrategyToScanner(7);
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
            await act(async () => { await jest.advanceTimersByTimeAsync(25000); });
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('settlement timed out');
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('still unsettled');
            act(() => settle?.({ profit: -0.5 }, true));
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L -0.50');
            // Duplicate or malformed late terminal updates cannot stop a restarted run.
            act(() => settle?.({}, true));
            expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('VIRTUAL SCANNING');
            expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it('evaluates all 7 scanner strategies accurately across Initial and Recovery modes', () => {
        const makeTicks = (decimals: number[]) =>
            decimals.map((d, idx) => ({ t: 1000 + idx, price: Number((100 + d / 100).toFixed(2)) }));

        // 01: Even-Odd AI
        expect(
            evaluateAIScannerMarket({
                botId: 'even-odd-ai',
                rawTicks: makeTicks([2, 4, 6, 8, 0]),
                pipSize: 2,
                entryCount: 5,
                recoveryCount: 5,
                inRecovery: false,
            })
        ).toMatchObject({ matched: true, contractType: 'DIGITODD', actionLabel: 'Trade Odd' });

        // 02: Over 4-Under 5 AI
        expect(
            evaluateAIScannerMarket({
                botId: 'over4-under5-ai',
                rawTicks: makeTicks([1, 2, 3]),
                pipSize: 2,
                entryCount: 3,
                recoveryCount: 3,
                inRecovery: false,
            })
        ).toMatchObject({ matched: true, contractType: 'DIGITOVER', barrier: 4, actionLabel: 'Trade Over 4' });

        // 03: Rise-Fall AI (4 rising moves -> Trade Fall)
        expect(
            evaluateAIScannerMarket({
                botId: 'rise-fall-ai',
                rawTicks: [
                    { t: 1, price: 100.01 },
                    { t: 2, price: 100.02 },
                    { t: 3, price: 100.05 },
                    { t: 4, price: 100.09 },
                    { t: 5, price: 100.14 },
                ],
                pipSize: 2,
                entryCount: 4,
                recoveryCount: 4,
                inRecovery: false,
            })
        ).toMatchObject({ matched: true, contractType: 'PUT', actionLabel: 'Trade Fall' });

        // 04: Over 2 Recovery -> Even-Odd (Initial vs Recovery)
        expect(
            evaluateAIScannerMarket({
                botId: 'over2-rec-evenodd',
                rawTicks: makeTicks([0, 1]),
                pipSize: 2,
                entryCount: 2,
                recoveryCount: 3,
                inRecovery: false,
            })
        ).toMatchObject({ matched: true, contractType: 'DIGITOVER', barrier: 2, actionLabel: 'Trade Over 2' });
        expect(
            evaluateAIScannerMarket({
                botId: 'over2-rec-evenodd',
                rawTicks: makeTicks([1, 3, 5]),
                pipSize: 2,
                entryCount: 2,
                recoveryCount: 3,
                inRecovery: true,
            })
        ).toMatchObject({ matched: true, contractType: 'DIGITEVEN', actionLabel: 'Trade Even' });

        // 07: Under 7 Recovery -> Over 4-Under 5 (Initial vs Recovery)
        expect(
            evaluateAIScannerMarket({
                botId: 'under7-rec-range',
                rawTicks: makeTicks([8, 9]),
                pipSize: 2,
                entryCount: 2,
                recoveryCount: 2,
                inRecovery: false,
            })
        ).toMatchObject({ matched: true, contractType: 'DIGITUNDER', barrier: 7, actionLabel: 'Trade Under 7' });
        expect(
            evaluateAIScannerMarket({
                botId: 'under7-rec-range',
                rawTicks: makeTicks([6, 8]),
                pipSize: 2,
                entryCount: 2,
                recoveryCount: 2,
                inRecovery: true,
            })
        ).toMatchObject({ matched: true, contractType: 'DIGITUNDER', barrier: 5, actionLabel: 'Trade Under 5' });
    });

    it('generates valid, conflict-free Blockly XML with declared variables and purchase blocks for all 7 bots', () => {
        const recognizedPurchaseTypes = new Set([
            'purchase',
            'mon_purchase',
            'apollo_purchase',
            'apollo_purchase2',
            'ai_purchase_barrier',
        ]);

        expect(() => buildRiskManagerAIBotXml('under7-rec-evenodd-virtual')).toThrow(/AI Scanner only/);
        // Bot 09 needs several markets at once; no single-symbol Blockly bot can express it.
        expect(() => buildRiskManagerAIBotXml('same-digit-differ')).toThrow(/AI Scanner only/);
        // Bot 10 buys five contracts on one tick and re-ranks the digits every cycle.
        expect(() => buildRiskManagerAIBotXml('top-digit-matches')).toThrow(/AI Scanner only/);
        for (const bot of RISK_MANAGER_AI_BOTS.filter(item => item.supportsOptionalRecovery)) {
            expect(() => buildRiskManagerAIBotXml(bot.id)).toThrow(/AI Scanner only/);
        }
        for (const bot of RISK_MANAGER_AI_BOTS.filter(
            item =>
                !item.supportsOptionalRecovery &&
                item.id !== 'under7-rec-evenodd-virtual' &&
                item.id !== 'same-digit-differ' &&
                item.id !== 'top-digit-matches'
        )) {
            const xml = buildRiskManagerAIBotXml(bot.id);
            const doc = new DOMParser().parseFromString(xml, 'text/xml');
            expect(doc.querySelector('parsererror')).toBeNull();

            const seenIds = new Set<string>();
            doc.querySelectorAll('block, shadow').forEach(el => {
                const id = el.getAttribute('id');
                expect(id).toBeTruthy();
                expect(seenIds.has(id!)).toBe(false);
                seenIds.add(id!);
            });

            const declaredVarIds = new Set<string>();
            doc.querySelectorAll('variables > variable').forEach(v => {
                const vid = v.getAttribute('id');
                if (vid) declaredVarIds.add(vid);
            });
            doc.querySelectorAll('field[name="VAR"]').forEach(f => {
                const vid = f.getAttribute('id');
                expect(declaredVarIds.has(vid || '')).toBe(true);
            });

            const allBlockTypes = Array.from(doc.querySelectorAll('block')).map(b => b.getAttribute('type') || '');
            expect(allBlockTypes).toContain('trade_definition');
            expect(allBlockTypes).toContain('trade_definition_tradeoptions');
            expect(allBlockTypes).toContain('before_purchase');
            expect(allBlockTypes).toContain('after_purchase');
            expect(allBlockTypes.some(t => recognizedPurchaseTypes.has(t))).toBe(true);
        }
    });

    it('keeps barrier only on digit-barrier contracts and strips barrier/selected_tick on cross-type Even/Odd or Rise/Fall recovery', () => {
        const baseTradeOption = {
            amount: 1,
            basis: 'stake',
            currency: 'USD',
            duration: 1,
            duration_unit: 't',
            symbol: '1HZ10V',
            prediction: 2,
            limit_order: {},
        };

        const overBuy = tradeOptionToBuy('DIGITOVER', baseTradeOption);
        expect(overBuy.parameters.barrier).toBe(2);
        expect(overBuy.parameters.selected_tick).toBeUndefined();

        const evenRecoveryBuy = tradeOptionToBuy('DIGITEVEN', baseTradeOption);
        expect(evenRecoveryBuy.parameters.barrier).toBeUndefined();
        expect(evenRecoveryBuy.parameters.selected_tick).toBeUndefined();

        const oddRecoveryBuy = tradeOptionToBuy('DIGITODD', baseTradeOption);
        expect(oddRecoveryBuy.parameters.barrier).toBeUndefined();
        expect(oddRecoveryBuy.parameters.selected_tick).toBeUndefined();

        const fallBuy = tradeOptionToBuy('PUT', baseTradeOption);
        expect(fallBuy.parameters.barrier).toBeUndefined();
        expect(fallBuy.parameters.selected_tick).toBeUndefined();
    });

    it('never places a real recovery order while the configured virtual losses are still owed', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        let settle: ((poc: any, terminal: boolean) => void) | undefined;
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
            settle = params.onContractUpdate;
            return { contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test' };
        });
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };

        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '2' } });
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));

        // Initial Under 7 entry is a normal real trade.
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        expect(mockExecuteLiveDerivTrade.mock.calls[0][0]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 7 });
        act(() => settle?.({ profit: -0.5 }, true)); // real loss opens the virtual gate

        // Signal 1 → virtual loss 1 of 2. No real order.
        tick(3000, 2); tick(4000, 4); tick(5000, 6); tick(6000, 8);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1/2 virtual losses');
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent(/VIRTUAL/);

        // Signal 2 → virtual loss 2 of 2. The gate is satisfied at this point, but the
        // signal that produced the final virtual loss must NOT also buy real.
        tick(7000, 2); tick(8000, 4);
        expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('2/2 virtual losses');
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Wait for the next real recovery signal');
        expect(mockPushVirtualTransaction).toHaveBeenCalledTimes(2);

        // The next fresh signal is the real recovery trade (Even–Odd on Odd).
        tick(9000, 6);
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2));
        expect(mockExecuteLiveDerivTrade.mock.calls[1][0]).toMatchObject({ contractType: 'DIGITODD' });
        expect(mockPushVirtualTransaction).toHaveBeenCalledTimes(2);

        // Settle so the module-level unsettled-contract guard does not leak into the
        // next test (it blocks a restart while a real contract is still open).
        act(() => settle?.({ profit: 0.5 }, true));
    });

    it('does not silently fall back to the default target after the bot card is reopened', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => ({
            contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test',
        }));
        renderStrategies();
        selectStrategyToScanner(7);
        fireEvent.change(screen.getByTestId('ai-scanner-virtual-losses'), { target: { value: '2' } });
        // Back out without ever starting a run, then open Bot 08 again.
        fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
        selectStrategyToScanner(7);
        // The trader's configured 2 must not silently become the default 1.
        expect(screen.getByTestId('ai-scanner-virtual-losses')).toHaveValue(2);
    });

    it('offers a way out of a restored gate and lets the next signal trade real after clearing', async () => {
        mockTickBuffers.R_10 = [{ t: 1000, price: 100.08 }, { t: 2000, price: 100.09 }];
        mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => ({
            contractId: 9001, buyPrice: params.stake, payout: 1, longcode: 'test',
        }));
        // Simulate a reload that left a half-finished virtual gate on this account.
        window.sessionStorage.setItem(
            `tp_ai_bot08_virtual_gate:${mockLoginId}`,
            JSON.stringify({ virtualLossesRequired: 2, inRecovery: true, virtualLosses: 1 })
        );

        renderStrategies();
        selectStrategyToScanner(7);
        // The gate is visible instead of being an invisible trap.
        expect(screen.getByTestId('ai-scanner-clear-virtual-gate')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('ai-scanner-clear-virtual-gate'));
        expect(window.sessionStorage.getItem(`tp_ai_bot08_virtual_gate:${mockLoginId}`)).toBeNull();
        expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('The next signal trades for real');

        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
        // Deliver fresh ticks so the entry signal is evaluated deterministically.
        const tick = (t: number, digit: number) => {
            const item = { t, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers.R_10.push(item);
            act(() => mockTickListener?.('R_10', item));
        };
        tick(3000, 2); tick(4000, 4);
        await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
        // Gate cleared → the initial Under 7 entry is a normal real trade.
        expect(mockExecuteLiveDerivTrade.mock.calls[0][0]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 7 });
        // Settle the contract. The module-level unsettled-order guard is only
        // cleared by a known settlement, so leaving this order open would block
        // every later run in this file (as it should, on a real page).
        act(() => mockExecuteLiveDerivTrade.mock.calls[0][0].onContractUpdate({ profit: 0 }, true));
        fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
    });

    describe('Bot 10 — rank the digits, trade Matches on the top five', () => {
        // Seed a market's own history, oldest first. Bot 10 counts all but the
        // newest tick, so the last entry here is the tick that is NOT counted.
        const seed = (symbol: string, digits: number[]) => {
            mockTickBuffers[symbol] = digits.map((digit, i) => ({
                t: 5000 + i,
                price: Number((100 + digit / 100).toFixed(2)),
            }));
        };
        let pulseEpoch = 6000;
        const pulse = (symbol: string, digit: number) => {
            const item = { t: pulseEpoch++, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers[symbol] = [...(mockTickBuffers[symbol] || []), item];
            act(() => mockTickListener?.(symbol, item));
        };
        const loadBot10 = () => {
            renderStrategies();
            selectStrategyToScanner(9);
        };

        it('opens with a 120-tick counting window by default', () => {
            loadBot10();
            expect(screen.getByLabelText('Counting window')).toHaveValue('120');
        });

        it('waits for 120 countable ticks, then evaluates the full window on the next pulse', async () => {
            seed('1HZ100V', new Array(120).fill(3));
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9200, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot10();
            const row = screen.getByTestId('scanner-row-1HZ100V');
            expect(row).toHaveTextContent('Filling window · 119/120 ticks');

            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            // Starting cannot use the 120th seeded tick because the latest tick is
            // deliberately excluded from the analysis window.
            expect(mockExecuteLiveDerivTrade).not.toHaveBeenCalled();

            pulse('1HZ100V', 3);
            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(5));
            await waitFor(() => expect(screen.getByTestId('scanner-row-1HZ100V')).toHaveTextContent('Trade Match ×5'));
            expect(mockExecuteLiveDerivTrade.mock.calls.every(([params]) => params.symbol === '1HZ100V')).toBe(true);

            mockExecuteLiveDerivTrade.mock.calls.forEach(([params]) => {
                act(() => params.onContractUpdate({ profit: 0 }, true));
            });
        }, 15000);

        it('buys five Matches on one market, one per ranked digit', async () => {
            // 30 counted ticks: digit 3 appears 12 times, then 4,5,6,7 twice each.
            // The final entry is the newest tick and is excluded from the count.
            seed('1HZ100V', [
                ...new Array(12).fill(3),
                ...new Array(4).fill(4),
                ...new Array(4).fill(5),
                ...new Array(4).fill(6),
                ...new Array(4).fill(7),
                9,
            ]);
            seed('1HZ50V', [1, 1]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9201, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot10();
            // Shrink the window so the seeded history can fill it.
            fireEvent.change(screen.getByLabelText('Counting window'), { target: { value: '10' } });
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 3);

            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(5));
            const calls = mockExecuteLiveDerivTrade.mock.calls.map(c => c[0]);
            // All five legs are on the SAME market: this is a basket, not a fan-out.
            expect(calls.every(c => c.symbol === '1HZ100V')).toBe(true);
            expect(calls.every(c => c.contractType === 'DIGITMATCH')).toBe(true);
            // The ranking itself is pinned exactly in the pure-function tests; what
            // matters here is that five DISTINCT digits reached the broker and that
            // they are the leaders of the seeded history. Digits 6 and 7 dominate
            // this seed, so both must be present, and no digit may repeat.
            const barriers = calls.map(c => c.barrier);
            expect(new Set(barriers).size).toBe(5);
            expect(barriers).toEqual(expect.arrayContaining([6, 7]));
            // Every leg carries the full stake, never a split of it.
            expect(calls.every(c => c.stake === calls[0].stake)).toBe(true);
            expect(calls.some(c => c.symbol === '1HZ50V')).toBe(false);

            // The selection remains editable while scanning; a live change applies
            // to the next basket, never to the five contracts already open.
            const matchCountSelect = screen.getByLabelText('Number of Match digits');
            expect(matchCountSelect).not.toBeDisabled();
            fireEvent.change(matchCountSelect, { target: { value: '6' } });
            expect(matchCountSelect).toHaveValue('6');

            calls.forEach(call => {
                act(() => call.onContractUpdate({ profit: 0 }, true));
            });
            pulse('1HZ100V', 4);
            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(11));
            const nextBasket = mockExecuteLiveDerivTrade.mock.calls.slice(5).map(c => c[0]);
            expect(nextBasket).toHaveLength(6);
            expect(new Set(nextBasket.map(c => c.barrier)).size).toBe(6);
            expect(nextBasket.every(c => c.contractType === 'DIGITMATCH')).toBe(true);
            nextBasket.forEach(call => {
                act(() => call.onContractUpdate({ profit: 0 }, true));
            });
        }, 15000);

        it('stops scanning for a market whose window is not yet full', async () => {
            seed('1HZ100V', [3, 3, 3]);
            loadBot10();
            fireEvent.change(screen.getByLabelText('Counting window'), { target: { value: '10' } });
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 3);

            // Give the async scan a chance to fire before asserting it did not.
            await new Promise(resolve => setTimeout(resolve, 100));
            expect(mockExecuteLiveDerivTrade).not.toHaveBeenCalled();
        }, 15000);
    });

    describe('Bot 09 — last digits repeat on a market, trade Differs', () => {
        // Seed a market's own recent tick history, oldest first.
        const seed = (symbol: string, digits: number[]) => {
            mockTickBuffers[symbol] = digits.map((digit, i) => ({
                t: 5000 + i,
                price: Number((100 + digit / 100).toFixed(2)),
            }));
        };

        // The scanner reacts to a live tick, so the newest digit is delivered
        // through the tick listener after the board has been seeded.
        let pulseEpoch = 6000;
        const pulse = (symbol: string, digit: number) => {
            const item = { t: pulseEpoch++, price: Number((100 + digit / 100).toFixed(2)) };
            mockTickBuffers[symbol] = [...(mockTickBuffers[symbol] || []), item];
            act(() => mockTickListener?.(symbol, item));
        };

        const loadBot09 = () => {
            renderStrategies();
            selectStrategyToScanner(8);
        };

        it('trades Differs on the digit that repeated twice on the triggering market', async () => {
            seed('1HZ100V', [4, 7, 7]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9101, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 7);

            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
            expect(mockExecuteLiveDerivTrade.mock.calls[0][0]).toMatchObject({
                symbol: '1HZ100V',
                contractType: 'DIGITDIFF',
                barrier: 7,
            });
        }, 15000);

        it('fans out one Differs contract to every market that repeats, each on its own digit', async () => {
            // Three markets repeat a digit, two do not. Each qualifying market
            // gets its own contract and its own barrier.
            seed('1HZ100V', [0, 5, 5]);
            seed('1HZ10V', [9, 3, 3]);
            seed('R_100', [1, 8, 8]);
            seed('1HZ50V', [1, 2]);
            seed('1HZ25V', [6, 7]);
            // The standard indices must not accidentally qualify.
            seed('R_10', [1, 2]);
            seed('R_25', [3, 4]);
            seed('R_50', [5, 6]);
            seed('R_75', [7, 8]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9102, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 5);

            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(3));
            const calls = mockExecuteLiveDerivTrade.mock.calls.map(c => c[0]);
            expect(calls.every(c => c.contractType === 'DIGITDIFF')).toBe(true);
            const bySymbol = Object.fromEntries(calls.map(c => [c.symbol, c.barrier]));
            expect(bySymbol).toEqual({ '1HZ100V': 5, '1HZ10V': 3, R_100: 8 });
            // One signal per market: the two non-repeating markets bought nothing.
            expect(calls.some(c => c.symbol === '1HZ50V' || c.symbol === '1HZ25V')).toBe(false);
        }, 15000);

        it('does not trade while the last two digits differ', async () => {
            seed('1HZ100V', [3, 4]);
            seed('1HZ10V', [1, 2]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9103, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 6);

            await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
            expect(mockExecuteLiveDerivTrade).not.toHaveBeenCalled();
        }, 15000);

        it('requires three repeats when the entry count is set to three', async () => {
            seed('1HZ100V', [1, 9]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9104, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot09();
            // Two 9s behind a 1 are not a three-digit repeat.
            fireEvent.change(screen.getByLabelText('Entry digit count'), { target: { value: '3' } });
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 9);

            await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
            expect(mockExecuteLiveDerivTrade).not.toHaveBeenCalled();

            // A third 9 completes the window and fires Differs 9.
            pulse('1HZ100V', 9);
            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
            expect(mockExecuteLiveDerivTrade.mock.calls[0][0]).toMatchObject({
                symbol: '1HZ100V', contractType: 'DIGITDIFF', barrier: 9,
            });
        }, 15000);

        it('keeps the whole session locked until every contract settles, then closes on the total', async () => {
            seed('1HZ100V', [2, 2]);
            seed('1HZ10V', [5, 5]);
            const settlements: ((poc: any, terminal: boolean) => void)[] = [];
            mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
                settlements.push(params.onContractUpdate);
                return { contractId: 9105, buyPrice: params.stake, payout: 1, longcode: 'x' };
            });

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 2);
            await waitFor(() => expect(settlements).toHaveLength(2));

            // One leg settles and wins; the other is still open, so the session
            // must stay locked and the stake must not reset yet.
            act(() => settlements[0]({ profit: 0.4 }, true));
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('1 contract still open');
            expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2);

            act(() => settlements[1]({ profit: -0.5 }, true));
            await waitFor(() => expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L -0.10'));
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('2 contracts · All settled');
        }, 15000);

        it('stops at the loss limit even while other contracts are still open', async () => {
            seed('1HZ100V', [2, 2]);
            seed('1HZ10V', [5, 5]);
            const settlements: ((poc: any, terminal: boolean) => void)[] = [];
            mockExecuteLiveDerivTrade.mockImplementation(async (params: any) => {
                settlements.push(params.onContractUpdate);
                return { contractId: 9108, buyPrice: params.stake, payout: 1, longcode: 'x' };
            });

            loadBot09();
            // A loss limit of 0.5 is reached by the first leg alone.
            fireEvent.change(screen.getByLabelText('STOP LOSS'), { target: { value: '0.5' } });
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 2);
            await waitFor(() => expect(settlements).toHaveLength(2));

            act(() => settlements[0]({ profit: -0.6 }, true));
            // The limit is hit immediately, not held back until the last leg lands.
            expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER IDLE');
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Stop loss reached');

            // Starting again must be refused while a contract is still settling,
            // otherwise new trades stack on top of an open position.
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('still settling');
            expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2);

            // The still-open leg must not restart anything when it settles late.
            act(() => settlements[1]({ profit: 0.9 }, true));
            expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER IDLE');
            expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(2);
        }, 15000);

        it('surfaces why a refused buy did not open, instead of failing silently', async () => {
            seed('1HZ100V', [2, 2]);
            seed('1HZ10V', [5, 5]);
            // Both buys are rejected, as Deriv would for an unsupported contract.
            mockExecuteLiveDerivTrade.mockRejectedValue(new Error('Contract type is not offered for this symbol.'));

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 2);

            await waitFor(() =>
                expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Contract type is not offered')
            );
            expect(screen.getByTestId('ai-scanner-status-pill')).toHaveTextContent('SCANNER IDLE');
            // A refused buy is not a loss: the P/L must stay flat.
            expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Total P/L 0.00');
        }, 15000);

        it('does not treat a refused buy as a loss that raises the next stake', async () => {
            seed('1HZ100V', [2, 2]);
            seed('1HZ10V', [5, 5]);
            // Both legs refused first, then a real buy on the retry.
            mockExecuteLiveDerivTrade
                .mockRejectedValueOnce(new Error('Buy refused.'))
                .mockRejectedValueOnce(new Error('Buy refused.'))
                .mockResolvedValue({ contractId: 9121, buyPrice: 0.5, payout: 1, longcode: 'x' });

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 2);
            await waitFor(() =>
                expect(screen.getByTestId('ai-scanner-footer')).toHaveTextContent('Could not open any contract')
            );

            mockExecuteLiveDerivTrade.mockClear();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 2);

            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalled());
            // A phantom loss would have doubled the stake to 1.00.
            expect(mockExecuteLiveDerivTrade.mock.calls[0][0].stake).toBe(0.5);
        }, 15000);

        it('never buys Match, whatever the digits do', async () => {
            seed('1HZ100V', [8, 8]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9106, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            loadBot09();
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('1HZ100V', 8);
            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalled());
            expect(mockExecuteLiveDerivTrade.mock.calls[0][0].contractType).toBe('DIGITDIFF');
        }, 15000);

        it('keeps a carried-over scope that is still on the board, and trades only it', async () => {
            seed('R_10', [4, 4]);
            seed('1HZ75V', [5, 5]);
            mockExecuteLiveDerivTrade.mockResolvedValue({ contractId: 9107, buyPrice: 0.5, payout: 0.6, longcode: 'x' });

            renderStrategies();
            selectStrategyToScanner(3);
            fireEvent.change(screen.getByLabelText('MARKET SCOPE'), { target: { value: 'R_10' } });
            fireEvent.click(screen.getByRole('button', { name: 'Back to strategies' }));
            selectStrategyToScanner(8);

            // R_10 is on bot 09's board, so the trader's choice is kept.
            expect(screen.getByLabelText('MARKET SCOPE')).toHaveValue('R_10');
            fireEvent.click(screen.getByTestId('ai-scanner-toggle-btn'));
            pulse('R_10', 4);

            await waitFor(() => expect(mockExecuteLiveDerivTrade).toHaveBeenCalledTimes(1));
            // Only the scoped market trades, even though 1HZ75V also qualifies.
            expect(mockExecuteLiveDerivTrade.mock.calls[0][0].symbol).toBe('R_10');
        }, 15000);
    });
});

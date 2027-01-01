import type { AIBotSpec } from '@/utils/ai-bot-xml-builder';

const baseSpec: Omit<AIBotSpec, 'name'> = {
    symbol: 'R_50',
    contractType: 'DIGITOVER',
    barrier: 4,
    durationTicks: 1,
    baseStake: 1,
    // Drafts use a fixed stake by default; no automatic stake progression.
    martingaleMultiplier: 1,
    takeProfit: 5,
    stopLoss: 10,
    maxTrades: 30,
    entryFilter: 'INSTANT',
    entryWindow: 50,
    entryThreshold: 60,
    entryDigit: 4,
};

const define = (name: string, spec: Partial<AIBotSpec>): AIBotSpec => ({ ...baseSpec, ...spec, name });

/**
 * Executable, editable Blockly drafts for the Cloud Trader strategy cards.
 * These use the app's registered Bot Builder blocks and are loaded locally;
 * loading a draft never starts the bot.
 */
export const CLOUD_STRATEGY_BOT_SPECS: Record<string, AIBotSpec> = {
    'extreme-digit-reversal': define('Extreme Digit Reversal', {
        contractType: 'DIGITUNDER',
        barrier: 5,
        rules: [
            { name: 'High-digit run fades lower', when: { type: 'DIGIT_STREAK', op: 'GTE', barrier: 7, count: 2 }, contractType: 'DIGITUNDER', barrier: 5 },
            { name: 'Low-digit run fades higher', when: { type: 'DIGIT_STREAK', op: 'LTE', barrier: 2, count: 2 }, contractType: 'DIGITOVER', barrier: 4 },
        ],
    }),
    'digit-frequency-imbalance': define('Digit Frequency Imbalance', {
        contractType: 'DIGITUNDER',
        barrier: 4,
        entryConditions: [{ type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 80, minPercent: 62 }],
    }),
    'alternating-digit-pattern': define('Alternating Digit Pattern', {
        contractType: 'DIGITODD',
        rules: [
            { name: 'Odd after even run', when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 2 }, contractType: 'DIGITODD' },
            { name: 'Even after odd run', when: { type: 'PARITY_STREAK', parity: 'ODD', count: 2 }, contractType: 'DIGITEVEN' },
        ],
    }),
    'digit-momentum-exhaustion': define('Digit Momentum Exhaustion', {
        contractType: 'DIGITUNDER',
        barrier: 6,
        entryConditions: [{ type: 'DIGIT_STREAK', op: 'GTE', barrier: 6, count: 3 }],
    }),
    'multi-window-digit-consensus': define('Multi-Window Digit Consensus', {
        contractType: 'DIGITUNDER',
        barrier: 4,
        entryConditions: [
            { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 20, minPercent: 60 },
            { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 80, minPercent: 58 },
        ],
    }),
    'statistical-regime-switcher': define('Statistical Regime Switcher', {
        contractType: 'CALL',
        rules: [
            { name: 'Rising run', when: { type: 'TICK_RUN', direction: 'RISE', count: 3 }, contractType: 'CALL' },
            { name: 'Falling run', when: { type: 'TICK_RUN', direction: 'FALL', count: 3 }, contractType: 'PUT' },
        ],
    }),
    'trend-ema-confirmation': define('Trend and EMA Confirmation', {
        contractType: 'CALL',
        rules: [
            { name: 'Rising tick run', when: { type: 'TICK_RUN', direction: 'RISE', count: 2 }, contractType: 'CALL' },
            { name: 'Falling tick run', when: { type: 'TICK_RUN', direction: 'FALL', count: 2 }, contractType: 'PUT' },
        ],
    }),
    'digit-transition-matrix': define('Digit Transition Matrix', {
        contractType: 'DIGITODD',
        rules: [
            { name: 'Odd after even run', when: { type: 'PARITY_STREAK', parity: 'EVEN', count: 3 }, contractType: 'DIGITODD' },
            { name: 'Even after odd run', when: { type: 'PARITY_STREAK', parity: 'ODD', count: 3 }, contractType: 'DIGITEVEN' },
        ],
    }),
    'cross-market-opportunity-scanner': define('Cross-Market Opportunity Scanner', {
        contractType: 'DIGITOVER',
        entryConditions: [{ type: 'TICK_RUN', direction: 'RISE', count: 2 }],
        marketRotation: { everyTrades: 1, markets: ['R_50', 'R_75', 'R_100'] },
    }),
    'volatility-compression-breakout': define('Volatility Compression Breakout', {
        contractType: 'CALL',
        rules: [
            { name: 'Upward run', when: { type: 'TICK_RUN', direction: 'RISE', count: 3 }, contractType: 'CALL' },
            { name: 'Downward run', when: { type: 'TICK_RUN', direction: 'FALL', count: 3 }, contractType: 'PUT' },
        ],
    }),
    'mean-reversion-channel': define('Mean Reversion Channel', {
        contractType: 'DIGITOVER',
        barrier: 4,
        entryConditions: [{ type: 'DIGIT_STREAK', op: 'LTE', barrier: 2, count: 3 }],
    }),
    'adaptive-ensemble-strategy': define('Adaptive Ensemble Strategy', {
        contractType: 'DIGITUNDER',
        barrier: 4,
        rules: [
            {
                name: 'Majority and even streak',
                when: {
                    type: 'ALL',
                    of: [
                        { type: 'OVER_UNDER_SHARE', direction: 'OVER', barrier: 4, window: 50, minPercent: 60 },
                        { type: 'PARITY_STREAK', parity: 'EVEN', count: 2 },
                    ],
                },
                contractType: 'DIGITUNDER',
                barrier: 4,
            },
            { name: 'Rising run', when: { type: 'TICK_RUN', direction: 'RISE', count: 3 }, contractType: 'CALL' },
        ],
    }),
};

export const getCloudStrategyBotSpec = (id: string): AIBotSpec | undefined => CLOUD_STRATEGY_BOT_SPECS[id];

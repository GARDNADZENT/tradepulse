import type { AIScannerContractType } from './ai-bot-presets';

export type PublicStrategyCategory = 'digits' | 'price' | 'multi';
export type PublicStrategyId =
    | 'extreme-digit-reversal'
    | 'digit-frequency-imbalance'
    | 'alternating-digit-pattern'
    | 'digit-momentum-exhaustion'
    | 'multi-window-digit-consensus'
    | 'statistical-regime-switcher'
    | 'trend-ema-confluence'
    | 'digit-transition-matrix'
    | 'cross-market-opportunity-scanner'
    | 'volatility-compression-breakout'
    | 'mean-reversion-channel'
    | 'adaptive-ensemble-strategy';

export interface PublicStrategyDefinition {
    id: PublicStrategyId;
    number: string;
    title: string;
    description: string;
    accent: 'blue' | 'teal' | 'purple' | 'amber' | 'pink';
    category: PublicStrategyCategory;
    defaultEntryCount: number;
    defaultRecoveryCount: number;
    analysisTicks: number;
    recoveryTicks: number;
    recoveryTimeoutTicks?: number;
    entryRule: string;
    recoveryRule: string;
    implementationNotes?: string;
}

const sharedDigitRisk = 'High risk · one open contract at a time · recovery on by default after a loss. A losing contract can lose its full stake. Default risk controls: a 2 account-currency-unit net loss cap per cycle and a 15-minute pause after 3 losing cycles. Recovery evaluates only ticks received after the loss that opened the cycle and ends on a win or when the cycle loss cap is reached. These controls do not guarantee profit or prevent losses, and historical patterns are not predictive guarantees.';
const extremeDigitRecoveryRisk = 'High risk · one open contract at a time. A losing contract can lose its full stake. After the first loss, the next recovery stake is 1.2 times the base stake; each further loss doubles the previous recovery stake. A win resets the stake and returns to the entry rules. Recovery is bounded by the configured session stop-loss and stops before the next stake would exceed that limit. Martingale does not guarantee recovery or profit.';

export const PUBLIC_STRATEGIES: PublicStrategyDefinition[] = [
    {
        id: 'extreme-digit-reversal', number: '11', title: 'Extreme Digit Reversal',
        description: 'Contrarian Over 1 / Under 8 signals from extreme-digit runs, with parity recovery and a capped martingale sequence.',
        accent: 'blue', category: 'digits', defaultEntryCount: 50, defaultRecoveryCount: 20, analysisTicks: 50, recoveryTicks: 20,
        entryRule: 'Use 50 ticks of history. Three 0–1 digits signal Over 1; three 8–9 digits signal Under 8.',
        recoveryRule: 'After a loss, wait for 20 fresh ticks; three even digits signal Odd and three odd digits signal Even. First recovery stake: 1.2× the base stake. Double the previous recovery stake after each further loss. Any win resets to base stake and returns to the Over 1 / Under 8 entry rules. Stop before a stake would cross the configured session stop-loss.',
        implementationNotes: `${extremeDigitRecoveryRisk} Entry run interpretation: the latest three ticks must each be in the same extreme group.`,
    },
    {
        id: 'digit-frequency-imbalance', number: '12', title: 'Digit Frequency Imbalance',
        description: 'Extreme-digit frequency imbalance in a 100-tick window with latest-two confirmation.',
        accent: 'teal', category: 'digits', defaultEntryCount: 100, defaultRecoveryCount: 30, analysisTicks: 100, recoveryTicks: 30,
        entryRule: 'At least 25% of the 100-tick window must be 0–1 or 8–9, and the latest two digits must confirm that same group. Low group → Over 1; high group → Under 8.',
        recoveryRule: 'After a loss, automatic recovery: In 30 fresh digits, at least 60% in 0–4 signals Over 4; at least 60% in 5–9 signals Under 5.',
        implementationNotes: `${sharedDigitRisk} “Extreme” is implemented as 0–1 and 8–9, matching the paired entry contracts.`,
    },
    {
        id: 'alternating-digit-pattern', number: '13', title: 'Alternating Digit Pattern',
        description: 'Five consecutive alternations between low (0–2) and high (7–9) digits.',
        accent: 'purple', category: 'digits', defaultEntryCount: 60, defaultRecoveryCount: 4, analysisTicks: 60, recoveryTicks: 4,
        entryRule: 'Use a 60-tick history. Five consecutive low/high alternations among the latest six digits signal Over 2 when the latest digit is low (0–2), or Under 7 when it is high (7–9). Digits 3–6 break the sequence.',
        recoveryRule: 'After a loss, automatic recovery: In four fresh digits, three or more even signals Odd; three or more odd signals Even.',
        implementationNotes: `${sharedDigitRisk} Digits 3–6 break an alternating sequence.`,
    },
    {
        id: 'digit-momentum-exhaustion', number: '14', title: 'Digit Momentum Exhaustion',
        description: 'Extreme digits and contracting absolute price movement; entry direction still needs clarification.',
        accent: 'amber', category: 'price', defaultEntryCount: 40, defaultRecoveryCount: 15, analysisTicks: 40, recoveryTicks: 15,
        entryRule: 'Use 40 ticks. Require three extreme digits plus mean absolute price movement over the latest 5 changes below the preceding 15. The digit-run semantics and Over 1 / Under 8 direction are unspecified; no initial order is placed until defined.',
        recoveryRule: 'After a loss, automatic recovery: Wait for a fresh EMA 5/13 crossover; Rise requires RSI 52–68, Fall requires RSI 32–48, and at least two of the latest three price changes must agree.',
        implementationNotes: `${sharedDigitRisk} Initial execution is intentionally blocked because digit-run semantics and Over/Under direction are unspecified. For recovery, EMA uses close prices with exponential smoothing and RSI uses Wilder smoothing (14-period). A fresh crossover is detected only on post-loss ticks.`,
    },
    {
        id: 'multi-window-digit-consensus', number: '15', title: 'Multi-Window Digit Consensus',
        description: 'Requires a winning-digit share above 70% across 20-, 50-, and 100-tick windows.',
        accent: 'blue', category: 'digits', defaultEntryCount: 100, defaultRecoveryCount: 20, analysisTicks: 100, recoveryTicks: 20,
        entryRule: 'The winning-digit share must exceed 70% in each of the 20-, 50-, and 100-tick windows. The winning-digit group and its contract-direction mapping are unspecified, so this strategy will not place an initial order until defined.',
        recoveryRule: 'After a loss, automatic recovery: Three fresh high digits plus at least 55% high digits in 20 fresh ticks signal Over 4; mirror this for the low group to signal Under 5.',
        implementationNotes: `${sharedDigitRisk} No winning-digit group or contract direction is inferred from the statistical threshold.`,
    },
    {
        id: 'statistical-regime-switcher', number: '16', title: 'Statistical Regime Switcher',
        description: 'Digit-distribution entropy and stability filter combined with an extreme-digit run.',
        accent: 'teal', category: 'digits', defaultEntryCount: 200, defaultRecoveryCount: 50, analysisTicks: 200, recoveryTicks: 50,
        entryRule: 'Use 200 ticks. Require latest-100 Shannon entropy below 3.20 bits, total-variation distance from the preceding 100 at most 0.20, and three consecutive 0–1 digits (Over 2) or 8–9 digits (Under 7).',
        recoveryRule: 'After a loss, automatic recovery: In 50 fresh digits, at least 60% parity concentration is required; place no order unless a held-out lower confidence bound clears the live break-even quote.',
        implementationNotes: `${sharedDigitRisk} Recovery stays in “Waiting for validation” until both held-out confidence and the live quote can be verified.`,
    },
    {
        id: 'trend-ema-confluence', number: '17', title: 'Trend and EMA Confluence',
        description: 'EMA 9/21 alignment, RSI band and two same-side extreme digits.',
        accent: 'purple', category: 'price', defaultEntryCount: 150, defaultRecoveryCount: 25, analysisTicks: 150, recoveryTicks: 25,
        entryRule: 'Use 150 ticks. Require EMA 9/21 alignment, RSI 50–65 for an upward setup or 35–50 for downward, and two matching extreme digits. The setup-to-contract direction is unspecified, so no initial order is placed until that mapping is defined.',
        recoveryRule: 'After a loss, automatic recovery: Use a fresh EMA 9/21 cross, RSI above 55 or below 45, and momentum in the same direction. Do not re-enter on repeated crosses.',
        implementationNotes: `${sharedDigitRisk} EMA uses close prices with exponential smoothing and RSI uses Wilder smoothing (14-period). No setup-to-contract mapping is inferred.`,
    },
    {
        id: 'digit-transition-matrix', number: '18', title: 'Digit Transition Matrix',
        description: 'Smoothed digit-transition model trained on 400 ticks and evaluated on 100 held-out ticks.',
        accent: 'amber', category: 'digits', defaultEntryCount: 500, defaultRecoveryCount: 700, analysisTicks: 500, recoveryTicks: 500, recoveryTimeoutTicks: 700,
        entryRule: 'Use 500 ticks: fit smoothed digit transitions on 400, validate on 100 held-out ticks, and require confidence above the live break-even quote. Skip sparse/underpowered transition rows.',
        recoveryRule: 'After a loss, automatic recovery: Fit a separate parity-transition model on fresh data and require held-out confidence above the recovery quote. Timeout: 700 ticks.',
        implementationNotes: `${sharedDigitRisk} Waiting for validation: the smoothing estimator, confidence method, and live proposal comparison are unspecified/unavailable, so this bot will not place an order.`,
    },
    {
        id: 'cross-market-opportunity-scanner', number: '19', title: 'Cross-Market Opportunity Scanner',
        description: 'Ranks eligible Over 1 / Under 8 candidates across the selected markets using held-out transition evidence.',
        accent: 'pink', category: 'multi', defaultEntryCount: 500, defaultRecoveryCount: 700, analysisTicks: 500, recoveryTicks: 500, recoveryTimeoutTicks: 700,
        entryRule: 'Use 500 ticks per selected market. Rank eligible Over 1 / Under 8 signals by held-out transition evidence and select the strongest eligible candidate; never trade every market.',
        recoveryRule: 'After a loss, automatic recovery: Rank independently validated Over 4 / Under 5 candidates. Keep the initial market; switching during recovery is off. Timeout: 700 ticks.',
        implementationNotes: `${sharedDigitRisk} Waiting for validation: held-out confidence, live quote break-even, and candidate ranking are not verified here; no candidate is eligible to trade.`,
    },
    {
        id: 'volatility-compression-breakout', number: '20', title: 'Volatility Compression Breakout',
        description: 'Relative movement compression plus an extreme-digit cluster, with optional range-break recovery.',
        accent: 'blue', category: 'price', defaultEntryCount: 101, defaultRecoveryCount: 23, analysisTicks: 101, recoveryTicks: 23,
        entryRule: 'Use 101 ticks. Require mean absolute movement of the latest 20 changes divided by the 100-change baseline to be at most 0.65, plus three consecutive 0–2 digits (Over 2) or 7–9 digits (Under 7).',
        recoveryRule: 'After a loss, automatic recovery: Break the preceding 20-tick range, hold beyond it for two later ticks, and confirm with EMA 5/13. Up-break → Rise; down-break → Fall.',
        implementationNotes: `${sharedDigitRisk} Three extreme digits are treated as consecutive; zero baseline does not qualify.`,
    },
    {
        id: 'mean-reversion-channel', number: '21', title: 'Mean-Reversion Channel',
        description: '20-tick price z-score channel with extreme-digit confirmation.',
        accent: 'teal', category: 'price', defaultEntryCount: 100, defaultRecoveryCount: 30, analysisTicks: 100, recoveryTicks: 30,
        entryRule: 'Use 100 ticks. A 20-price z-score below −1.5 with two low digits signals Over 1; above +1.5 with two high digits signals Under 8. Repeated signals during the same excursion are suppressed.',
        recoveryRule: 'After a loss, automatic recovery: In 30 fresh digits, at least 60% low digits (0–4) signal Over 4; at least 60% high digits (5–9) signal Under 5.',
        implementationNotes: `${sharedDigitRisk} Z-score uses the latest 20 close prices and sample standard deviation. Low/high digits mean 0–4/5–9. Suppress while the prior tick remains outside the same channel. Price reversion is not evidence of digit reversion.`,
    },
    {
        id: 'adaptive-ensemble-strategy', number: '22', title: 'Adaptive Ensemble Strategy',
        description: 'Combines frequency, transition, trend and short-term momentum with walk-forward Brier weighting.',
        accent: 'purple', category: 'multi', defaultEntryCount: 500, defaultRecoveryCount: 500, analysisTicks: 500, recoveryTicks: 500, recoveryTimeoutTicks: 700,
        entryRule: 'Use 500 ticks. Combine digit frequency, transitions, trend and short-term momentum with walk-forward Brier weights; require held-out confidence above the live break-even quote.',
        recoveryRule: 'After a loss, automatic recovery: Rank independently validated parity, half-digit and five-tick Rise/Fall candidates by conservative expected value. Timeout: 700 ticks.',
        implementationNotes: `${sharedDigitRisk} Waiting for validation: component formulas, walk-forward Brier weighting, held-out confidence, and live quote comparison are not verified, so no forecast is allowed to place an order.`,
    },
];

export const isPublicStrategyId = (id: string | null | undefined): id is PublicStrategyId =>
    PUBLIC_STRATEGIES.some(strategy => strategy.id === id);

export const publicStrategyFor = (id: string | null | undefined) => PUBLIC_STRATEGIES.find(strategy => strategy.id === id);

type Tick = { t: number; price: number };
export interface PublicEvaluation {
    matched: boolean;
    contractType?: AIScannerContractType;
    barrier?: number;
    actionLabel: string;
    subLabel: string;
    recentDigits: number[];
    checkedCount: number;
    requiredCount: number;
}

const empty = (digits: number[], checked: number, required: number, message = `Filling analysis window · ${Math.min(checked, required)}/${required} ticks`) => ({
    matched: false, actionLabel: 'Scanning', subLabel: message, recentDigits: digits.slice(-5), checkedCount: Math.min(checked, required), requiredCount: required,
});
const ready = (type: AIScannerContractType, barrier: number | undefined, label: string, digits: number[], required: number, subLabel = 'Rule confirmed') => ({
    matched: true, contractType: type, ...(barrier === undefined ? {} : { barrier }), actionLabel: label, subLabel, recentDigits: digits.slice(-5), checkedCount: required, requiredCount: required,
});
const ema = (values: number[], period: number): number[] => {
    if (!values.length) return [];
    const k = 2 / (period + 1);
    return values.reduce<number[]>((out, value) => { out.push(out.length ? value * k + out[out.length - 1] * (1 - k) : value); return out; }, []);
};
const rsi = (values: number[], period = 14): number[] => {
    const out = Array(values.length).fill(50) as number[];
    if (values.length <= period) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= period; i++) { const change = values[i] - values[i - 1]; gain += Math.max(change, 0); loss += Math.max(-change, 0); }
    gain /= period; loss /= period;
    out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    for (let i = period + 1; i < values.length; i++) {
        const change = values[i] - values[i - 1];
        gain = (gain * (period - 1) + Math.max(change, 0)) / period;
        loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
};
const lowBand = (d: number): boolean => d <= 2;
const highBand = (d: number): boolean => d >= 7;
const fraction = (digits: number[], predicate: (d: number) => boolean) => digits.length ? digits.filter(predicate).length / digits.length : 0;
const entropy = (digits: number[]) => {
    const counts = Array(10).fill(0) as number[];
    digits.forEach(d => counts[d]++);
    return -counts.reduce((sum, count) => { if (!count) return sum; const p = count / digits.length; return sum + p * Math.log2(p); }, 0);
};
const totalVariation = (a: number[], b: number[]) => {
    const counts = (digits: number[]) => { const c = Array(10).fill(0) as number[]; digits.forEach(d => c[d]++); return c.map(x => x / digits.length); };
    const x = counts(a), y = counts(b);
    return x.reduce((sum, p, i) => sum + Math.abs(p - y[i]), 0) / 2;
};

export function evaluatePublicStrategy(params: {
    botId: PublicStrategyId;
    rawTicks: Tick[];
    pipSize: number;
    inRecovery?: boolean;
    recoveryTicks?: Tick[];
}): PublicEvaluation {
    const { botId, rawTicks, pipSize } = params;
    const strategy = publicStrategyFor(botId)!;
    const digits = rawTicks.map(tick => {
        const fixed = Math.abs(Number(tick.price) || 0).toFixed(Math.max(0, pipSize));
        return Number(fixed.charAt(fixed.length - 1)) || 0;
    });
    const required = strategy.analysisTicks;
    const tail = digits.slice(-required);
    const recoveryTicks = params.recoveryTicks || [];
    const recoveryDigits = recoveryTicks.map(tick => {
        const fixed = Math.abs(Number(tick.price) || 0).toFixed(Math.max(0, pipSize));
        return Number(fixed.charAt(fixed.length - 1)) || 0;
    });

    if (params.inRecovery) {
        const need = strategy.recoveryTicks;
        if (recoveryTicks.length < need) return empty(recoveryDigits, recoveryTicks.length, need, `Recovery · waiting for ${need} fresh ticks (${recoveryTicks.length}/${need})`);
        const fresh = recoveryDigits.slice(-need);
        switch (botId) {
            case 'extreme-digit-reversal': {
                let even = 0, odd = 0;
                for (const digit of fresh) {
                    if (digit % 2 === 0) even++;
                    else odd++;
                    if (even === 3) return ready('DIGITODD', undefined, 'Trade Odd', fresh, need);
                    if (odd === 3) return ready('DIGITEVEN', undefined, 'Trade Even', fresh, need);
                }
                return empty(
                    fresh,
                    need,
                    need,
                    fresh.length < need
                        ? `Recovery · waiting for three matching-parity digits within ${need} fresh ticks (${fresh.length}/${need})`
                        : 'Recovery · no three matching-parity digits in the fresh-tick window'
                );
            }
            case 'digit-frequency-imbalance':
                if (fraction(fresh, d => d <= 4) >= 0.6) return ready('DIGITOVER', 4, 'Trade Over 4', fresh, need);
                if (fraction(fresh, d => d >= 5) >= 0.6) return ready('DIGITUNDER', 5, 'Trade Under 5', fresh, need);
                return empty(fresh, need, need, 'Recovery · no 60% half-digit majority');
            case 'alternating-digit-pattern': {
                const four = fresh.slice(-4);
                const even = four.filter(d => d % 2 === 0).length;
                const odd = four.length - even;
                if (four.length === 4 && even >= 3) return ready('DIGITODD', undefined, 'Trade Odd', fresh, need);
                if (four.length === 4 && odd >= 3) return ready('DIGITEVEN', undefined, 'Trade Even', fresh, need);
                return empty(fresh, need, need, 'Recovery · waiting for a 3-of-4 parity majority');
            }
            case 'digit-momentum-exhaustion':
            case 'trend-ema-confluence': {
                const prices = recoveryTicks.map(t => t.price);
                const fastPeriod = botId === 'digit-momentum-exhaustion' ? 5 : 9;
                const slowPeriod = botId === 'digit-momentum-exhaustion' ? 13 : 21;
                if (prices.length < slowPeriod + 2) return empty(fresh, prices.length, slowPeriod + 2, 'Recovery · collecting fresh EMA/RSI history');
                const fast = ema(prices, fastPeriod), slow = ema(prices, slowPeriod), rsiValues = rsi(prices);
                const prevDiff = fast.at(-2)! - slow.at(-2)!, diff = fast.at(-1)! - slow.at(-1)!;
                const crossedUp = prevDiff <= 0 && diff > 0, crossedDown = prevDiff >= 0 && diff < 0;
                const moves = prices.slice(-4).slice(1).map((v, i) => v - prices.slice(-4)[i]);
                const rising = moves.filter(v => v > 0).length, falling = moves.filter(v => v < 0).length;
                if (botId === 'digit-momentum-exhaustion') {
                    if (crossedUp && rsiValues.at(-1)! >= 52 && rsiValues.at(-1)! <= 68 && rising >= 2) return ready('CALL', undefined, 'Trade Rise', fresh, need, 'Fresh EMA 5/13 cross · RSI and momentum confirmed');
                    if (crossedDown && rsiValues.at(-1)! >= 32 && rsiValues.at(-1)! <= 48 && falling >= 2) return ready('PUT', undefined, 'Trade Fall', fresh, need, 'Fresh EMA 5/13 cross · RSI and momentum confirmed');
                } else {
                    if (crossedUp && rsiValues.at(-1)! > 55 && rising >= 1) return ready('CALL', undefined, 'Trade Rise', fresh, need, 'Fresh EMA 9/21 cross · RSI and momentum confirmed');
                    if (crossedDown && rsiValues.at(-1)! < 45 && falling >= 1) return ready('PUT', undefined, 'Trade Fall', fresh, need, 'Fresh EMA 9/21 cross · RSI and momentum confirmed');
                }
                return empty(fresh, need, need, 'Recovery · waiting for a fresh EMA cross with confirmation');
            }
            case 'multi-window-digit-consensus': {
                const highStreak = fresh.slice(-3).length === 3 && fresh.slice(-3).every(d => d >= 7);
                const lowStreak = fresh.slice(-3).length === 3 && fresh.slice(-3).every(d => d <= 2);
                if (highStreak && fraction(fresh, d => d >= 7) >= 0.55) return ready('DIGITOVER', 4, 'Trade Over 4', fresh, need);
                if (lowStreak && fraction(fresh, d => d <= 2) >= 0.55) return ready('DIGITUNDER', 5, 'Trade Under 5', fresh, need);
                return empty(fresh, need, need, 'Recovery · waiting for a three-digit extreme streak and 55% share');
            }
            case 'statistical-regime-switcher':
                return empty(fresh, need, need, 'Waiting for validation · held-out confidence vs live quote is unavailable');
            case 'digit-transition-matrix':
            case 'cross-market-opportunity-scanner':
            case 'adaptive-ensemble-strategy':
                return empty(fresh, need, need, 'Waiting for validation · held-out confidence vs live quote is unavailable');
            case 'volatility-compression-breakout': {
                const prices = recoveryTicks.map(t => t.price);
                if (prices.length < 23) return empty(fresh, prices.length, 23, 'Recovery · collecting range-break and confirmation ticks');
                const prior = prices.slice(-23, -3);
                const breakout = prices.at(-3)!;
                const confirm = prices.slice(-2);
                const high = Math.max(...prior), low = Math.min(...prior);
                const e5 = ema(prices, 5).at(-1)!, e13 = ema(prices, 13).at(-1)!;
                if (breakout > high && confirm.every(p => p > high) && e5 > e13) return ready('CALL', undefined, 'Trade Rise', fresh, need);
                if (breakout < low && confirm.every(p => p < low) && e5 < e13) return ready('PUT', undefined, 'Trade Fall', fresh, need);
                return empty(fresh, need, need, 'Recovery · no confirmed range break');
            }
            case 'mean-reversion-channel':
                if (fraction(fresh, d => d <= 4) >= 0.6) return ready('DIGITOVER', 4, 'Trade Over 4', fresh, need);
                if (fraction(fresh, d => d >= 5) >= 0.6) return ready('DIGITUNDER', 5, 'Trade Under 5', fresh, need);
                return empty(fresh, need, need, 'Recovery · no 60% low/high majority');
        }
    }

    if (rawTicks.length < required) return empty(digits, rawTicks.length, required);
    switch (botId) {
        case 'extreme-digit-reversal': {
            const last = tail.slice(-3);
            if (last.length === 3 && last.every(d => d <= 1)) return ready('DIGITOVER', 1, 'Trade Over 1', tail, required);
            if (last.length === 3 && last.every(d => d >= 8)) return ready('DIGITUNDER', 8, 'Trade Under 8', tail, required);
            return empty(tail, required, required, 'Scanning · waiting for three extreme digits');
        }
        case 'digit-frequency-imbalance': {
            const last2 = tail.slice(-2), side = last2.length === 2 && last2.every(d => d <= 1) ? 'low' : last2.length === 2 && last2.every(d => d >= 8) ? 'high' : null;
            if (side === 'low' && fraction(tail, d => d <= 1) >= 0.25) return ready('DIGITOVER', 1, 'Trade Over 1', tail, required);
            if (side === 'high' && fraction(tail, d => d >= 8) >= 0.25) return ready('DIGITUNDER', 8, 'Trade Under 8', tail, required);
            return empty(tail, required, required, 'Scanning · latest two digits and 25% extreme share must agree');
        }
        case 'alternating-digit-pattern': {
            const seq = tail.slice(-6); const groups = seq.map(d => lowBand(d) ? 'L' : highBand(d) ? 'H' : 'X');
            if (groups.length === 6 && groups.every((g, i) => g !== 'X' && (i === 0 || g !== groups[i - 1]))) {
                return groups.at(-1) === 'L' ? ready('DIGITOVER', 2, 'Trade Over 2', tail, required) : ready('DIGITUNDER', 7, 'Trade Under 7', tail, required);
            }
            return empty(tail, required, required, 'Scanning · waiting for five uninterrupted low/high alternations');
        }
        case 'digit-momentum-exhaustion': {
            const prices = rawTicks.slice(-40).map(t => t.price), recent = prices.slice(-6), prior = prices.slice(-21, -5);
            if (prior.length < 16 || recent.length < 6) return empty(tail, prices.length, 40);
            const avg = (xs: number[]) => xs.slice(1).reduce((sum, value, i) => sum + Math.abs(value - xs[i]), 0) / (xs.length - 1);
            if (avg(recent) >= avg(prior)) return empty(tail, required, required, 'Scanning · recent absolute movement is not below the preceding window');
            return empty(tail, required, required, 'No order · specify the extreme-digit window and Over 1 / Under 8 direction first');
        }
        case 'multi-window-digit-consensus':
            return empty(tail, required, required, 'No order · winning-digit group and contract-direction mapping are unspecified');
        case 'statistical-regime-switcher': {
            const latest = digits.slice(-100), previous = digits.slice(-200, -100), streak = tail.slice(-3);
            if (latest.length < 100 || previous.length < 100) return empty(tail, digits.length, required);
            if (entropy(latest) >= 3.2 || totalVariation(latest, previous) > 0.2) return empty(tail, required, required, 'Scanning · entropy/stability gate not met');
            if (streak.length === 3 && streak.every(d => d <= 1)) return ready('DIGITOVER', 2, 'Trade Over 2', tail, required, 'Regime filters passed; low extreme streak');
            if (streak.length === 3 && streak.every(d => d >= 8)) return ready('DIGITUNDER', 7, 'Trade Under 7', tail, required, 'Regime filters passed; high extreme streak');
            return empty(tail, required, required, 'Scanning · waiting for a three-digit extreme streak');
        }
        case 'trend-ema-confluence':
            return empty(tail, required, required, 'No order · EMA/RSI/digit setup-to-contract direction mapping is unspecified');
        case 'digit-transition-matrix':
            return empty(tail, required, required, 'Waiting for validation · smoothing estimator, confidence method, and live quote check are not verified; no order.');
        case 'cross-market-opportunity-scanner':
            return empty(tail, required, required, 'Waiting for validation · eligible-market validation and ranking method are not verified; no order.');
        case 'adaptive-ensemble-strategy':
            return empty(tail, required, required, 'Waiting for validation · ensemble component formulas, walk-forward weights, and live quote check are not verified; no order.');
        case 'volatility-compression-breakout': {
            const prices = rawTicks.slice(-101).map(t => t.price), changes = prices.slice(1).map((v, i) => v - prices[i]);
            const avg = (xs: number[]) => xs.length ? xs.reduce((sum, n) => sum + Math.abs(n), 0) / xs.length : Infinity;
            const ratio = avg(changes.slice(-20)) / avg(changes);
            if (!Number.isFinite(ratio) || avg(changes) === 0 || ratio > 0.65) return empty(tail, required, required, 'Scanning · movement compression threshold not met');
            const three = tail.slice(-3);
            if (three.length === 3 && three.every(d => d <= 2)) return ready('DIGITOVER', 2, 'Trade Over 2', tail, required, `Compression ${ratio.toFixed(2)} · low digits`);
            if (three.length === 3 && three.every(d => d >= 7)) return ready('DIGITUNDER', 7, 'Trade Under 7', tail, required, `Compression ${ratio.toFixed(2)} · high digits`);
            return empty(tail, required, required, `Compression ${ratio.toFixed(2)} · waiting for three low/high digits`);
        }
        case 'mean-reversion-channel': {
            const prices = rawTicks.slice(-100).map(t => t.price), last20 = prices.slice(-20), mean = last20.reduce((a, b) => a + b, 0) / last20.length;
            const variance = last20.reduce((sum, p) => sum + (p - mean) ** 2, 0) / Math.max(1, last20.length - 1), sd = Math.sqrt(variance);
            if (!sd) return empty(tail, required, required, 'Scanning · z-score unavailable for a flat price window');
            const z = (last20.at(-1)! - mean) / sd, priorZ = (last20.at(-2)! - mean) / sd, last2 = tail.slice(-2);
            if (z < -1.5 && priorZ >= -1.5 && last2.length === 2 && last2.every(d => d <= 4)) return ready('DIGITOVER', 1, 'Trade Over 1', tail, required, `Lower channel · z ${z.toFixed(2)}`);
            if (z > 1.5 && priorZ <= 1.5 && last2.length === 2 && last2.every(d => d >= 5)) return ready('DIGITUNDER', 8, 'Trade Under 8', tail, required, `Upper channel · z ${z.toFixed(2)}`);
            return empty(tail, required, required, `Scanning · no new channel excursion with digit confirmation (z ${z.toFixed(2)})`);
        }
    }
}

// Current-page execution cannot validate a model against an actual live proposal
// before buying. Keep these strategies non-triggering until that quote guard exists.
export const REQUIRES_LIVE_VALIDATION: PublicStrategyId[] = [
    'digit-transition-matrix', 'cross-market-opportunity-scanner', 'adaptive-ensemble-strategy',
];

/**
 * Multi-leg ("basket") purchases for the AI Developer bot builder.
 *
 * The existing purchase blocks buy one contract, or exactly two via the paired
 * hedge. This adds a basket of 3-5 contracts bought in parallel on the same tick,
 * counted as ONE cycle outcome (the sum of every leg), so martingale, stake
 * recovery and the virtual hook each fire once per cycle instead of once per leg.
 *
 * Kept free of React/Blockly so the money maths is unit-testable.
 */

export const BASKET_MIN_LEGS = 3;
export const BASKET_MAX_LEGS = 5;

/** Contracts sold at 10% digit odds: payout ≈ 9.5× stake when won. */
const NINETY_PERCENT_PAYOUT = 1.95;
const NINETY_PERCENT_PROFIT = 0.95;

/**
 * Digits matched by each supported contract on a selected digit.
 * DIGITDIFF and DIGITOVER/UNDER are deliberately excluded: together they cover
 * almost every digit, so a "basket" of them would only shift the payout spread.
 */
const contractDigitMatchers = {
    DIGITMATCH: (digit, selected) => digit === selected,
    DIGITDIFF: (digit, selected) => digit !== selected,
};

/** A bet on one digit can only be expressed with Matches or Differs. */
export const BASKET_CONTRACT_TYPES = Object.keys(contractDigitMatchers);

export const usesBasket = (legs) => Array.isArray(legs) && legs.length > 0;

/**
 * Validates and normalises the requested legs.
 * Returns `{ legs }` or `{ problem }` with a model-facing reason string.
 */
export function normaliseBasketLegs(raw, max) {
    if (raw === undefined || raw === null) return { legs: null };
    const limit = Math.min(BASKET_MAX_LEGS, Math.max(BASKET_MIN_LEGS, Number(max) || BASKET_MAX_LEGS));
    if (!Array.isArray(raw)) return { problem: 'basket legs must be an array' };
    if (raw.length < 2) return { problem: 'basket legs must contain at least 2 legs' };
    if (raw.length > limit) return { problem: `basket legs may contain at most ${limit} legs` };

    const legs = [];
    const seen = new Set();
    for (const [index, leg] of raw.entries()) {
        if (!leg || typeof leg !== 'object' || Array.isArray(leg)) {
            return { problem: `basket leg ${index + 1} must be an object` };
        }
        for (const key of Object.keys(leg)) {
            if (!['contractType', 'barrier'].includes(key)) {
                return { problem: `basket leg ${index + 1} has unexpected key "${key}"` };
            }
        }
        if (!BASKET_CONTRACT_TYPES.includes(leg.contractType)) {
            return { problem: `basket leg ${index + 1} contractType must be ${BASKET_CONTRACT_TYPES.join(' or ')}` };
        }
        if (!Number.isInteger(leg.barrier) || leg.barrier < 0 || leg.barrier > 9) {
            return { problem: `basket leg ${index + 1} barrier must be an integer from 0 to 9` };
        }
        const identity = `${leg.contractType}:${leg.barrier}`;
        if (seen.has(identity)) {
            return { problem: `basket leg ${index + 1} repeats ${leg.contractType} ${leg.barrier}` };
        }
        seen.add(identity);
        legs.push({ contractType: leg.contractType, barrier: leg.barrier });
    }
    return { legs };
}

/**
 * Stake for one leg.
 *
 * Every leg carries the FULL configured stake. Deriv rejects any order below its
 * own minimum (0.35 on most digit contracts), so splitting 0.35 across five legs
 * sends 0.07 per leg and the purchase fails with "Please enter a stake amount
 * that's at least 0.35". A 5-leg basket therefore risks 5 × base stake per cycle.
 *
 * The return shape stays an object-free number so callers are unchanged; the leg
 * count is accepted for signature compatibility but must not divide the stake.
 */
export function perLegStake(totalStake, _legCount) {
    const total = Math.max(0, Number(totalStake) || 0);
    return Number(total.toFixed(8));
}

/** Total risked by one cycle: the full base stake on every leg. */
export function basketTotalStake(totalStake, legCount) {
    const legStake = perLegStake(totalStake);
    const count = Math.max(1, Math.round(Number(legCount) || 1));
    return Number((legStake * count).toFixed(8));
}

/**
 * Evaluates every leg against the same entry/exit spots.
 * `profit` is the combined cycle result, which is what martingale and the
 * virtual hook consume. Each leg stakes the same amount, so the combined result
 * is a simple sum.
 */
export function combineBasketLegs(legs, stakePerLeg, entrySpot, exitSpot, pipSize = 2) {
    const endSpot = Number(Number(exitSpot).toFixed(pipSize));
    const startSpot = Number(Number(entrySpot).toFixed(pipSize));
    const lastDigit = Number(String(Number(endSpot).toFixed(pipSize)).slice(-1));

    const results = legs.map(leg => {
        const matched = contractDigitMatchers[leg.contractType](lastDigit, leg.barrier);
        return {
            contractType: leg.contractType,
            barrier: leg.barrier,
            isWin: matched,
            profit: matched ? stakePerLeg * NINETY_PERCENT_PROFIT : -stakePerLeg,
            payout: matched ? stakePerLeg * NINETY_PERCENT_PAYOUT : 0,
        };
    });

    const profit = results.reduce((sum, leg) => sum + leg.profit, 0);
    const payout = results.reduce((sum, leg) => sum + leg.payout, 0);
    return {
        results,
        profit: Number(profit.toFixed(2)),
        payout: Number(payout.toFixed(2)),
        stake: Number((stakePerLeg * legs.length).toFixed(2)),
        isWin: profit > 0,
        entrySpot: Number(startSpot).toFixed(pipSize),
        exitSpot: Number(endSpot).toFixed(pipSize),
        lastDigit,
    };
}

/**
 * How many distinct digits the basket covers. A basket is NOT a hedge: every
 * chosen digit is a separate bet, so five digits always have five ways to win
 * and five ways to lose.
 */
export function describeBasket(legs) {
    const labels = legs.map(leg => `${leg.contractType === 'DIGITMATCH' ? 'Matches' : 'Differs'} ${leg.barrier}`);
    return { count: legs.length, labels, label: labels.join(' + ') };
}

import { V4_STREAK_THRESHOLD } from './market-scanner-engine';

export type PaperTick = { epoch: number; price: number; digit: number };
export type PaperTradeStatus = 'open' | 'won' | 'lost' | 'cancelled';
export type PaperTrade = {
    id: number;
    signalTick: PaperTick;
    entryTick: PaperTick;
    settlementTick: PaperTick | null;
    settlementDigit: number | null;
    status: PaperTradeStatus;
};
export type PaperEvent = { type: 'signal' | 'entry' | 'settlement'; trade: PaperTrade };

export type OUPaperSnapshot = {
    running: boolean;
    observedTicks: number;
    currentNonZeroRun: number;
    waitingForEntry: boolean;
    openTrade: PaperTrade | null;
    trades: PaperTrade[];
    wins: number;
    losses: number;
    cancelled: number;
};

const copyTick = (tick: PaperTick): PaperTick => ({ ...tick });
const copyTrade = (trade: PaperTrade): PaperTrade => ({
    ...trade,
    signalTick: copyTick(trade.signalTick),
    entryTick: copyTick(trade.entryTick),
    settlementTick: trade.settlementTick ? copyTick(trade.settlementTick) : null,
});

/**
 * No-money simulation of the source-observed O/U timing only. A paper signal is
 * recorded when 15 consecutive non-zero digits are observed; the simulated
 * Over 0, one-tick entry is recorded on the following quote and evaluated on
 * the quote after that. This models the source's displayed signal -> next-tick
 * buy timing and one-tick settlement without calling Deriv or sending orders.
 */
export class OUPaperEngine {
    private running = false;
    private observedTicks = 0;
    private currentNonZeroRun = 0;
    private pendingSignal: PaperTick | null = null;
    private currentOpenTrade: PaperTrade | null = null;
    private trades: PaperTrade[] = [];
    private nextId = 1;

    start() {
        this.reset();
        this.running = true;
        return this.getSnapshot();
    }

    stop() {
        this.running = false;
        this.pendingSignal = null;
        if (this.currentOpenTrade) {
            this.currentOpenTrade.status = 'cancelled';
            this.currentOpenTrade.settlementTick = null;
            this.currentOpenTrade.settlementDigit = null;
            this.currentOpenTrade = null;
        }
        return this.getSnapshot();
    }

    reset() {
        this.running = false;
        this.observedTicks = 0;
        this.currentNonZeroRun = 0;
        this.pendingSignal = null;
        this.currentOpenTrade = null;
        this.trades = [];
        this.nextId = 1;
        return this.getSnapshot();
    }

    processTick(tick: PaperTick): PaperEvent[] {
        if (!this.running || !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9) return [];
        this.observedTicks += 1;
        const acceptedTick = copyTick(tick);
        const events: PaperEvent[] = [];

        if (this.currentOpenTrade) {
            this.currentOpenTrade.settlementTick = acceptedTick;
            this.currentOpenTrade.settlementDigit = acceptedTick.digit;
            this.currentOpenTrade.status = acceptedTick.digit !== 0 ? 'won' : 'lost';
            events.push({ type: 'settlement', trade: copyTrade(this.currentOpenTrade) });
            this.currentOpenTrade = null;
        }

        if (this.pendingSignal) {
            const trade: PaperTrade = {
                id: this.nextId++,
                signalTick: this.pendingSignal,
                entryTick: acceptedTick,
                settlementTick: null,
                settlementDigit: null,
                status: 'open',
            };
            this.pendingSignal = null;
            this.currentOpenTrade = trade;
            this.trades.push(trade);
            events.push({ type: 'entry', trade: copyTrade(trade) });
        }

        if (acceptedTick.digit === 0) {
            this.currentNonZeroRun = 0;
        } else {
            this.currentNonZeroRun += 1;
            if (this.currentNonZeroRun === V4_STREAK_THRESHOLD) {
                this.pendingSignal = acceptedTick;
                const signal: PaperTrade = {
                    id: this.nextId,
                    signalTick: acceptedTick,
                    entryTick: acceptedTick,
                    settlementTick: null,
                    settlementDigit: null,
                    status: 'open',
                };
                events.push({ type: 'signal', trade: copyTrade(signal) });
            }
        }

        if (this.trades.length > 50) this.trades = this.trades.slice(-50);
        return events;
    }

    getSnapshot(): OUPaperSnapshot {
        return {
            running: this.running,
            observedTicks: this.observedTicks,
            currentNonZeroRun: this.currentNonZeroRun,
            waitingForEntry: this.pendingSignal !== null,
            openTrade: this.currentOpenTrade ? copyTrade(this.currentOpenTrade) : null,
            trades: this.trades.map(copyTrade),
            wins: this.trades.filter(trade => trade.status === 'won').length,
            losses: this.trades.filter(trade => trade.status === 'lost').length,
            cancelled: this.trades.filter(trade => trade.status === 'cancelled').length,
        };
    }
}

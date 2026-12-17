import { OUPaperEngine } from '../ou-paper-engine';

const tick = (index: number, digit: number) => ({ epoch: index, price: 100 + digit / 100, digit });

describe('O/U paper simulation engine', () => {
    it('does nothing while stopped and starts from live ticks without replaying history', () => {
        const engine = new OUPaperEngine();
        expect(engine.processTick(tick(1, 1))).toEqual([]);
        expect(engine.getSnapshot().observedTicks).toBe(0);
        engine.start();
        engine.processTick(tick(2, 1));
        expect(engine.getSnapshot()).toMatchObject({ running: true, observedTicks: 1, currentNonZeroRun: 1 });
    });

    it('signals at 15 non-zeros, simulates entry on the next tick, then settles one tick later', () => {
        const engine = new OUPaperEngine();
        engine.start();
        let finalEvents: ReturnType<typeof engine.processTick> = [];
        for (let index = 1; index <= 14; index += 1) finalEvents = engine.processTick(tick(index, 7));
        expect(finalEvents).toEqual([]);

        const signalEvents = engine.processTick(tick(15, 4));
        expect(signalEvents.map(event => event.type)).toEqual(['signal']);
        expect(engine.getSnapshot()).toMatchObject({ waitingForEntry: true, currentNonZeroRun: 15, observedTicks: 15 });

        const entryEvents = engine.processTick(tick(16, 8));
        expect(entryEvents.map(event => event.type)).toEqual(['entry']);
        expect(engine.getSnapshot().openTrade).toMatchObject({
            signalTick: { epoch: 15, digit: 4 },
            entryTick: { epoch: 16, digit: 8 },
            status: 'open',
        });

        const settlementEvents = engine.processTick(tick(17, 2));
        expect(settlementEvents.map(event => event.type)).toEqual(['settlement']);
        expect(engine.getSnapshot()).toMatchObject({ openTrade: null, wins: 1, losses: 0 });
        expect(engine.getSnapshot().trades[0]).toMatchObject({
            settlementTick: { epoch: 17, digit: 2 },
            status: 'won',
        });
    });

    it('records zero as a one-tick Over 0 loss and resets the streak', () => {
        const engine = new OUPaperEngine();
        engine.start();
        for (let index = 1; index <= 15; index += 1) engine.processTick(tick(index, 3));
        engine.processTick(tick(16, 3));
        const events = engine.processTick(tick(17, 0));
        expect(events.map(event => event.type)).toEqual(['settlement']);
        expect(engine.getSnapshot()).toMatchObject({ currentNonZeroRun: 0, wins: 0, losses: 1 });
        expect(engine.getSnapshot().trades[0]).toMatchObject({ settlementDigit: 0, status: 'lost' });
    });

    it('cancels an unsettled paper contract when stopped and reset clears results', () => {
        const engine = new OUPaperEngine();
        engine.start();
        for (let index = 1; index <= 16; index += 1) engine.processTick(tick(index, 1));
        expect(engine.getSnapshot().openTrade?.status).toBe('open');
        expect(engine.stop()).toMatchObject({ running: false, openTrade: null, cancelled: 1 });
        expect(engine.getSnapshot().trades[0].status).toBe('cancelled');
        expect(engine.reset()).toMatchObject({ running: false, observedTicks: 0, trades: [], cancelled: 0 });
    });
});

import React, { useEffect, useRef, useState } from 'react';
import { derivBus, Tick } from '@/lib/deriv/tick-bus';
import { OUPaperEngine, OUPaperSnapshot, PaperEvent } from './ou-paper-engine';

type OUPaperLabProps = { symbol: string };

const getDigit = (tick: Tick, symbol: string) => {
    const fixed = Math.abs(tick.price).toFixed(Math.max(0, derivBus.getPipSize(symbol)));
    return Number(fixed.charAt(fixed.length - 1)) || 0;
};
const time = (epoch: number) => new Date(epoch * 1000).toLocaleTimeString();

const OUPaperLab: React.FC<OUPaperLabProps> = ({ symbol }) => {
    const engineRef = useRef(new OUPaperEngine());
    const [snapshot, setSnapshot] = useState<OUPaperSnapshot>(() => engineRef.current.getSnapshot());
    const [lastEvent, setLastEvent] = useState<PaperEvent | null>(null);

    useEffect(() => {
        const stop = derivBus.onTick((tickSymbol, tick) => {
            if (tickSymbol !== symbol || !engineRef.current.getSnapshot().running) return;
            const events = engineRef.current.processTick({ epoch: tick.t, price: tick.price, digit: getDigit(tick, symbol) });
            if (events.length) setLastEvent(events[events.length - 1]);
            setSnapshot(engineRef.current.getSnapshot());
        });
        return stop;
    }, [symbol]);

    const start = () => {
        setLastEvent(null);
        setSnapshot(engineRef.current.start());
    };
    const stop = () => setSnapshot(engineRef.current.stop());
    const reset = () => {
        setLastEvent(null);
        setSnapshot(engineRef.current.reset());
    };
    const latestTrades = [...snapshot.trades].reverse();

    return (
        <section className='market-scanner__paper-lab' aria-label='O/U paper trading validation'>
            <header className='market-scanner__paper-head'>
                <div>
                    <span className='market-scanner__section-kicker'>O/U · ONE-TICK OVER 0 · PAPER SIMULATION</span>
                    <h3>Validate the signal-to-settlement timing</h3>
                    <p>Only new ticks received after you start are processed. No Deriv buy request, stake, balance, or real order is used.</p>
                </div>
                <span className={`market-scanner__paper-state${snapshot.running ? ' is-running' : ''}`}>
                    <span /> {snapshot.running ? 'SIMULATION RUNNING' : snapshot.trades.length ? 'SIMULATION STOPPED' : 'SIMULATION IDLE'}
                </span>
            </header>

            <div className='market-scanner__paper-rule' aria-label='Paper strategy rules'>
                <span><strong>Signal</strong> 15 consecutive non-zero last digits</span>
                <span><strong>Paper entry</strong> next tick · Digit Over 0</span>
                <span><strong>Paper settlement</strong> following tick · non-zero wins</span>
            </div>

            <div className='market-scanner__paper-actions'>
                <button type='button' className='is-primary' onClick={start} disabled={snapshot.running}>Start paper simulation</button>
                <button type='button' onClick={stop} disabled={!snapshot.running}>Stop</button>
                <button type='button' onClick={reset} disabled={snapshot.running && snapshot.observedTicks > 0}>Reset results</button>
                <span>Market: <strong>{symbol}</strong></span>
            </div>

            <div className='market-scanner__paper-stats' aria-label='Paper simulation results'>
                <PaperStat label='TICKS OBSERVED' value={snapshot.observedTicks.toLocaleString()} />
                <PaperStat label='CURRENT NON-ZERO RUN' value={`${snapshot.currentNonZeroRun} / 15`} />
                <PaperStat label='PAPER WINS' value={String(snapshot.wins)} />
                <PaperStat label='PAPER LOSSES' value={String(snapshot.losses)} />
            </div>

            <div className='market-scanner__paper-event' role='status' aria-live='polite'>
                {lastEvent ? (
                    lastEvent.type === 'signal'
                        ? `Signal observed at ${time(lastEvent.trade.signalTick.epoch)}. Waiting for the next tick to simulate entry.`
                        : lastEvent.type === 'entry'
                          ? `Paper contract opened at ${time(lastEvent.trade.entryTick.epoch)} (digit ${lastEvent.trade.entryTick.digit}). Waiting one tick for simulated settlement.`
                          : `Paper contract ${lastEvent.trade.status.toUpperCase()} at ${time(lastEvent.trade.settlementTick?.epoch ?? 0)} (settlement digit ${lastEvent.trade.settlementDigit}).`
                ) : snapshot.waitingForEntry
                  ? '15 non-zero ticks observed. Waiting for the next tick to simulate entry.'
                  : snapshot.openTrade
                    ? 'Paper Over 0 contract open. Waiting for the settlement tick.'
                    : snapshot.running
                      ? `Listening to new ${symbol} ticks…`
                      : 'Start the simulator to observe new ticks. Existing history is not replayed.'}
            </div>

            <div className='market-scanner__paper-table-wrap'>
                <table className='market-scanner__paper-table'>
                    <thead><tr><th>Signal tick</th><th>Entry tick</th><th>Settlement</th><th>Signal digit</th><th>Entry digit</th><th>Result</th></tr></thead>
                    <tbody>
                        {latestTrades.map(trade => <tr key={trade.id}>
                            <td>{time(trade.signalTick.epoch)}</td>
                            <td>{time(trade.entryTick.epoch)}</td>
                            <td>{trade.settlementTick ? time(trade.settlementTick.epoch) : 'Awaiting'}</td>
                            <td>{trade.signalTick.digit}</td>
                            <td>{trade.entryTick.digit}</td>
                            <td><span className={`market-scanner__paper-result is-${trade.status}`}>{trade.status === 'open' ? 'OPEN' : trade.status.toUpperCase()}{trade.settlementDigit !== null ? ` · ${trade.settlementDigit}` : ''}</span></td>
                        </tr>)}
                        {latestTrades.length === 0 && <tr><td colSpan={6} className='is-empty'>No simulated entries yet.</td></tr>}
                    </tbody>
                </table>
            </div>
            <p className='market-scanner__source-footnote'>This is a no-money validation tool, not live trading. Its source-observed timing is a test hypothesis; compare the resulting signal, entry, and settlement sequence with the uploaded NimbusHub behavior before considering any live order path.</p>
        </section>
    );
};

const PaperStat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <article><span>{label}</span><strong>{value}</strong></article>
);

export default OUPaperLab;

import React, { useEffect, useMemo, useState } from 'react';
import { derivBus, Tick } from '@/lib/deriv/tick-bus';
import { AI_SCANNER_MARKETS } from '@/pages/ai-bots/ai-bot-presets';
import { analyzeMarketDigits, MarketScannerMetrics, scoreBand } from './market-scanner-engine';
import DigitAnalysisPanel from './digit-analysis-panel';
import './market-scanner.scss';

const MARKETS = AI_SCANNER_MARKETS.filter(market => market.symbol !== '1HZ90V');
const SAMPLE_OPTIONS = [100, 500, 1000];
type ScannerRow = (typeof MARKETS)[number] & { metrics: MarketScannerMetrics };

const getDigits = (symbol: string) => {
    const pipSize = derivBus.getPipSize(symbol);
    return derivBus
        .getTicks(symbol)
        .map((tick: Tick) => {
            const fixed = Math.abs(tick.price).toFixed(Math.max(0, pipSize));
            return Number(fixed.charAt(fixed.length - 1)) || 0;
        });
};

const MarketScanner: React.FC = () => {
    const [revision, setRevision] = useState(0);
    const [sampleSize, setSampleSize] = useState(1000);
    const [threshold, setThreshold] = useState(15);
    const [query, setQuery] = useState('');
    const [onlyNear, setOnlyNear] = useState(false);
    const [sortKey, setSortKey] = useState<'score' | 'whiteDot' | 'blueRun' | 'zeroRate'>('score');
    const [sortDescending, setSortDescending] = useState(true);
    const [busStatus, setBusStatus] = useState(derivBus.getStatus());
    const [viewMode, setViewMode] = useState<'radar' | 'digit-analysis'>('radar');
    const [digitSymbol, setDigitSymbol] = useState(MARKETS[0].symbol);

    useEffect(() => {
        const stop = derivBus.subscribe(MARKETS.map(market => market.symbol));
        const stopTicks = derivBus.onTick(() => setRevision(value => value + 1));
        const stopHistory = derivBus.onHistory(() => setRevision(value => value + 1));
        const stopStatus = derivBus.onStatus(setBusStatus);
        return () => {
            stopTicks();
            stopHistory();
            stopStatus();
            stop();
        };
    }, []);

    const rows = useMemo<ScannerRow[]>(() => {
        void revision;
        return MARKETS.map(market => ({
            ...market,
            metrics: analyzeMarketDigits(getDigits(market.symbol), threshold, sampleSize),
        }));
    }, [revision, sampleSize, threshold]);

    const visibleRows = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        return rows
            .filter(row => {
                const matchesQuery =
                    !normalizedQuery ||
                    row.label.toLowerCase().includes(normalizedQuery) ||
                    row.symbol.toLowerCase().includes(normalizedQuery);
                const matchesNear = !onlyNear || row.metrics.currentNonZeroRun >= Math.max(1, threshold - 5);
                return matchesQuery && matchesNear;
            })
            .sort((a, b) => {
                const metric = (row: ScannerRow) => {
                    if (sortKey === 'whiteDot') return row.metrics.whiteDotRate ?? -1;
                    if (sortKey === 'blueRun') return row.metrics.averageBlueRun;
                    if (sortKey === 'zeroRate') return row.metrics.zeroRate;
                    return row.metrics.score;
                };
                const result = metric(b) - metric(a);
                return sortDescending ? result : -result;
            });
    }, [rows, query, onlyNear, threshold, sortKey, sortDescending]);

    const readyCount = rows.filter(row => row.metrics.status === 'threshold-met').length;
    const currentTicks = rows.reduce((sum, row) => sum + row.metrics.sampleCount, 0);
    const updateSort = (key: typeof sortKey) => {
        if (sortKey === key) setSortDescending(value => !value);
        else {
            setSortKey(key);
            setSortDescending(true);
        }
    };

    const formatPercent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
    const formatRun = (value: number) => value > 0 ? value.toFixed(1) : '—';

    return (
        <main className='market-scanner' data-testid='market-scanner-page'>
            <header className='market-scanner__hero'>
                <div className='market-scanner__hero-copy'>
                    <div className='market-scanner__eyebrow'><span className='market-scanner__pulse' /> MARKET INTELLIGENCE</div>
                    <h1>Market Scanner</h1>
                    <p>Live volatility-index radar · 10 markets · rolling tick analysis</p>
                </div>
                <div className={`market-scanner__connection market-scanner__connection--${busStatus}`}>
                    <span className='market-scanner__connection-dot' />
                    {busStatus === 'live' ? 'LIVE TICK STREAM' : busStatus === 'error' ? 'CONNECTION ISSUE' : 'CONNECTING'}
                </div>
            </header>

            <section className='market-scanner__notice' aria-label='Approximation and trading status'>
                <span className='market-scanner__notice-icon' aria-hidden='true'>i</span>
                <div>
                    <strong>Independent approximation · scanner only</strong>
                    <p>This is an original, transparent demo model—not Nimbus Hub’s V4 engine. Signals are observational and unvalidated. Automatic trading is disabled; no orders can be placed from this page.</p>
                </div>
                <span className='market-scanner__trade-lock'><span aria-hidden='true'>▣</span> TRADING OFF</span>
            </section>

            <section className='market-scanner__metrics' aria-label='Scanner summary'>
                <article className='market-scanner__summary-card'>
                    <span className='market-scanner__summary-label'>MARKETS SCANNED</span>
                    <strong>{rows.length}<small> / 10</small></strong>
                    <span className='market-scanner__summary-foot'>Volatility indices</span>
                </article>
                <article className='market-scanner__summary-card'>
                    <span className='market-scanner__summary-label'>TICKS IN WINDOW</span>
                    <strong>{currentTicks.toLocaleString()}</strong>
                    <span className='market-scanner__summary-foot'>Across current market buffers</span>
                </article>
                <article className='market-scanner__summary-card market-scanner__summary-card--highlight'>
                    <span className='market-scanner__summary-label'>STREAK THRESHOLD</span>
                    <strong>{threshold}<small> non-zeros</small></strong>
                    <span className='market-scanner__summary-foot'>Displayed rule: {threshold} non-zeros → watch for zero</span>
                </article>
                <article className='market-scanner__summary-card'>
                    <span className='market-scanner__summary-label'>THRESHOLD MET</span>
                    <strong>{readyCount.toString().padStart(2, '0')}</strong>
                    <span className='market-scanner__summary-foot'>Observation only · no trade trigger</span>
                </article>
            </section>

            <div className='market-scanner__view-switch' role='group' aria-label='Scanner view'>
                <button type='button' aria-pressed={viewMode === 'radar'} className={viewMode === 'radar' ? 'is-active' : ''} onClick={() => setViewMode('radar')}>
                    <span aria-hidden='true'>▦</span> Market Radar
                </button>
                <button type='button' aria-pressed={viewMode === 'digit-analysis'} className={viewMode === 'digit-analysis' ? 'is-active' : ''} onClick={() => setViewMode('digit-analysis')}>
                    <span aria-hidden='true'>▤</span> Digit Analysis
                </button>
            </div>

            {viewMode === 'digit-analysis' ? (
                <DigitAnalysisPanel symbol={digitSymbol} onSymbolChange={setDigitSymbol} sampleSize={sampleSize} revision={revision} />
            ) : (
            <>
            <section className='market-scanner__radar'>
                <div className='market-scanner__section-heading'>
                    <div>
                        <span className='market-scanner__section-kicker'>V4-STYLE RADAR · DEMO MODEL</span>
                        <h2>Markets nearest the next zero observation</h2>
                    </div>
                    <span className='market-scanner__updated'><span className='market-scanner__pulse' /> Updates with each tick</span>
                </div>

                <div className='market-scanner__controls'>
                    <label className='market-scanner__control'>
                        <span>Sample window</span>
                        <select aria-label='Sample window' value={sampleSize} onChange={event => setSampleSize(Number(event.target.value))}>
                            {SAMPLE_OPTIONS.map(option => <option value={option} key={option}>{option.toLocaleString()} ticks</option>)}
                        </select>
                    </label>
                    <label className='market-scanner__control market-scanner__control--threshold'>
                        <span>Non-zero threshold</span>
                        <input aria-label='Non-zero threshold' type='number' min={5} max={50} value={threshold} onChange={event => setThreshold(Math.min(50, Math.max(5, Number(event.target.value) || 15)))} />
                    </label>
                    <label className='market-scanner__search'>
                        <span className='market-scanner__sr-only'>Filter markets</span>
                        <svg viewBox='0 0 24 24' aria-hidden='true'><circle cx='10.8' cy='10.8' r='6.3' /><path d='m15.5 15.5 4.2 4.2' /></svg>
                        <input value={query} onChange={event => setQuery(event.target.value)} placeholder='Search markets…' />
                    </label>
                    <label className='market-scanner__toggle'>
                        <input type='checkbox' checked={onlyNear} onChange={event => setOnlyNear(event.target.checked)} />
                        <span className='market-scanner__toggle-track' aria-hidden='true' />
                        <span>Near threshold</span>
                    </label>
                </div>

                <div className='market-scanner__table-wrap'>
                    <table className='market-scanner__table'>
                        <thead><tr>
                            <th>Index</th>
                            <th><button type='button' onClick={() => updateSort('score')}>V4-style score <span>{sortKey === 'score' ? (sortDescending ? '↓' : '↑') : '↕'}</span></button></th>
                            <th><button type='button' onClick={() => updateSort('whiteDot')}>White dot rate <span>{sortKey === 'whiteDot' ? (sortDescending ? '↓' : '↑') : '↕'}</span></button></th>
                            <th><button type='button' onClick={() => updateSort('blueRun')}>Avg blue run <span>{sortKey === 'blueRun' ? (sortDescending ? '↓' : '↑') : '↕'}</span></button></th>
                            <th>Zone closeness</th>
                            <th><button type='button' onClick={() => updateSort('zeroRate')}>Zero rate <span>{sortKey === 'zeroRate' ? (sortDescending ? '↓' : '↑') : '↕'}</span></button></th>
                            <th>Live radar</th>
                            <th>Status</th>
                        </tr></thead>
                        <tbody>
                            {visibleRows.map((row, index) => {
                                const { metrics } = row;
                                const band = scoreBand(metrics.score);
                                const progress = Math.min(100, (metrics.currentNonZeroRun / threshold) * 100);
                                return <tr key={row.symbol} data-testid={`market-scanner-row-${row.symbol}`}>
                                    <td><div className='market-scanner__market-cell'><span className='market-scanner__rank'>{String(index + 1).padStart(2, '0')}</span><span className='market-scanner__market-mark'>{row.symbol.startsWith('1HZ') ? '1s' : 'V'}</span><span><strong>{row.label}</strong><small>{row.symbol}</small></span></div></td>
                                    <td><div className='market-scanner__score-cell'><strong>{metrics.score}</strong><span className={`market-scanner__band market-scanner__band--${band.toLowerCase()}`}>{band}</span></div></td>
                                    <td><strong className='market-scanner__white-rate'>{formatPercent(metrics.whiteDotRate)}</strong><small className='market-scanner__cell-note'>{metrics.whiteDotSamples} samples</small></td>
                                    <td><strong>{formatRun(metrics.averageBlueRun)}</strong><small className='market-scanner__cell-note'>max {metrics.longestBlueRun || '—'}</small></td>
                                    <td><div className='market-scanner__closeness'><div><span style={{ width: `${metrics.zoneCloseness}%` }} /></div><small>{Math.round(metrics.zoneCloseness)}%</small></div></td>
                                    <td>{formatPercent(metrics.zeroRate)}</td>
                                    <td><div className='market-scanner__live-radar'><div className='market-scanner__digit-strip'>{metrics.lastDigit === null ? <span className='market-scanner__digit-empty'>—</span> : <><span className={metrics.lastDigit === 0 ? 'is-zero' : ''}>{metrics.lastDigit}</span><span className={metrics.currentNonZeroRun >= threshold ? 'is-alert' : ''}>{metrics.currentNonZeroRun}<small> / {threshold}</small></span></>}</div><div className='market-scanner__progress'><span style={{ width: `${progress}%` }} /></div></div></td>
                                    <td><span className={`market-scanner__state market-scanner__state--${metrics.status}`}>{metrics.status === 'threshold-met' ? 'WATCH ZERO' : metrics.status === 'warming-up' ? 'WARMING' : 'SCANNING'}</span></td>
                                </tr>;
                            })}
                            {visibleRows.length === 0 && <tr><td className='market-scanner__empty' colSpan={8}>No markets match these filters.</td></tr>}
                        </tbody>
                    </table>
                </div>
                <footer className='market-scanner__table-footer'><span>Showing {visibleRows.length} of {rows.length} markets</span><span>Tick sample availability depends on your Deriv connection.</span></footer>
            </section>

            <details className='market-scanner__method'>
                <summary>How this demo score is calculated</summary>
                <p><strong>Blue run:</strong> consecutive non-zero last digits (1–9). <strong>White-dot rate:</strong> historical percentage of sampled ticks where a zero followed at least {threshold} consecutive non-zero digits. <strong>Zone closeness:</strong> current non-zero run’s proximity to the selected threshold. The displayed score weights closeness 35%, observed white-dot rate 30%, average blue-run length 20%, and sample completeness 15%. These are descriptive heuristics, not Nimbus formulas, predictive odds, or evidence of profitability.</p>
            </details>
            </>
            )}
        </main>
    );
};

export default MarketScanner;

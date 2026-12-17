import React, { useMemo, useState } from 'react';
import { derivBus, Tick } from '@/lib/deriv/tick-bus';
import { AI_SCANNER_MARKETS } from '@/pages/ai-bots/ai-bot-presets';
import { analyzeEvenOdd, analyzeMatchDiffer, analyzeReversionMomentum } from './nimbus-analyzers';
import OUPaperLab from './ou-paper-lab';

type AnalyzerKind = 'ou-paper' | 'rf' | 'eo' | 'md';

type NimbusAnalysisPanelProps = {
    symbol: string;
    onSymbolChange: (symbol: string) => void;
    sampleSize: number;
    onSampleSizeChange: (sampleSize: number) => void;
    revision: number;
};

const MARKETS = AI_SCANNER_MARKETS.filter(market => market.symbol !== '1HZ90V');
const SAMPLE_OPTIONS = [100, 500, 1000];
const getDigit = (tick: Tick, symbol: string) => {
    const fixed = Math.abs(tick.price).toFixed(Math.max(0, derivBus.getPipSize(symbol)));
    return Number(fixed.charAt(fixed.length - 1)) || 0;
};
const percent = (value: number) => `${value.toFixed(1)}%`;
const scoreText = (value: number | null) => value === null ? 'Warming up' : value.toFixed(1);
const signed = (value: number | null) => value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`;

const NimbusAnalysisPanel: React.FC<NimbusAnalysisPanelProps> = ({ symbol, onSymbolChange, sampleSize, onSampleSizeChange, revision }) => {
    const [kind, setKind] = useState<AnalyzerKind>('ou-paper');
    const [targetDigit, setTargetDigit] = useState(0);
    const [eoThreshold, setEoThreshold] = useState(55);
    const [mdThreshold, setMdThreshold] = useState(15);
    const [rfThreshold, setRfThreshold] = useState(38);
    const market = MARKETS.find(item => item.symbol === symbol) || MARKETS[0];
    const metrics = useMemo(() => {
        void revision;
        const ticks = derivBus.getTicks(symbol).slice(-sampleSize);
        const digits = ticks.map(tick => getDigit(tick, symbol));
        const prices = ticks.map(tick => tick.price);
        return {
            evenOdd: analyzeEvenOdd(digits, sampleSize, eoThreshold),
            matchDiffer: analyzeMatchDiffer(digits, targetDigit, sampleSize, mdThreshold),
            reversionMomentum: analyzeReversionMomentum(prices, sampleSize, rfThreshold),
            latestDigit: digits.length ? digits[digits.length - 1] : null,
        };
    }, [revision, sampleSize, symbol, targetDigit, eoThreshold, mdThreshold, rfThreshold]);

    const tabs: Array<{ id: AnalyzerKind; title: string; sub: string }> = [
        { id: 'ou-paper', title: 'O/U Paper Test', sub: 'No-money one-tick simulation' },
        { id: 'rf', title: 'RF Analyser', sub: 'Reversion + momentum indicators' },
        { id: 'eo', title: 'EO Analysis', sub: 'Even / odd statistics · no order path' },
        { id: 'md', title: 'MD Heatmap', sub: 'Match / differ analysis · no order path' },
    ];

    return (
        <section className='market-scanner__source-analysis' aria-label='Nimbus source analysis modules'>
            <div className='market-scanner__source-heading'>
                <div>
                    <span className='market-scanner__section-kicker'>SOURCE ANALYSIS & PAPER TEST · NO LIVE ORDER EXECUTION</span>
                    <h2>{market.label} <small>{symbol}</small></h2>
                    <p>Selected scanner indicators are reconstructed from the supplied scripts. The O/U test simulates entries and outcomes locally; it sends no orders and has not been validated against NimbusHub live behavior.</p>
                </div>
                <div className='market-scanner__source-controls'>
                    <label className='market-scanner__control'>
                        <span>Market</span>
                        <select aria-label='Source analysis market' value={symbol} onChange={event => onSymbolChange(event.target.value)}>
                            {MARKETS.map(option => <option key={option.symbol} value={option.symbol}>{option.label}</option>)}
                        </select>
                    </label>
                    <label className='market-scanner__control'>
                        <span>Analysis window</span>
                        <select aria-label='Source analysis window' value={sampleSize} onChange={event => onSampleSizeChange(Number(event.target.value))}>
                            {SAMPLE_OPTIONS.map(option => <option value={option} key={option}>{option.toLocaleString()} ticks</option>)}
                        </select>
                    </label>
                </div>
            </div>

            <div className='market-scanner__source-tabs' role='tablist' aria-label='Nimbus scanner module'>
                {tabs.map(tab => <button key={tab.id} role='tab' type='button' aria-selected={kind === tab.id} className={kind === tab.id ? 'is-active' : ''} onClick={() => setKind(tab.id)}>
                    <strong>{tab.title}</strong><small>{tab.sub}</small>
                </button>)}
            </div>

            {kind === 'ou-paper' && <div className='market-scanner__source-body' role='tabpanel' aria-label='O/U paper test'><OUPaperLab key={symbol} symbol={symbol} /></div>}

            {kind === 'rf' && (
                <div className='market-scanner__source-body' role='tabpanel' aria-label='RF analysis'>
                    <div className='market-scanner__module-controls'>
                        <label className='market-scanner__control'><span>Source threshold (reference only)</span><input aria-label='RF source threshold' type='number' min={1} max={100} value={rfThreshold} onChange={event => setRfThreshold(Math.min(100, Math.max(1, Number(event.target.value) || 38)))} /></label>
                    </div>
                    <div className='market-scanner__source-stat-grid'>
                        <Stat label='RF COMPOSITE' value={signed(metrics.reversionMomentum.composite)} note={`Reference threshold ±${metrics.reversionMomentum.sourceThreshold}`} />
                        <Stat label='MOMENTUM' value={signed(metrics.reversionMomentum.momentumScore)} note='EMA spread + RSI' />
                        <Stat label='REVERSION' value={signed(metrics.reversionMomentum.reversionScore)} note='Bollinger %B + Z-score' />
                        <Stat label='PERSISTENCE' value={signed(metrics.reversionMomentum.persistenceScore)} note='Streak direction × autocorrelation' />
                    </div>
                    <div className='market-scanner__source-stat-grid market-scanner__source-stat-grid--secondary'>
                        <Stat label='RSI (14)' value={metrics.reversionMomentum.rsi?.toFixed(1) ?? '—'} />
                        <Stat label='BOLLINGER %B (20, 2σ)' value={metrics.reversionMomentum.bollingerPercentB?.toFixed(3) ?? '—'} />
                        <Stat label='Z-SCORE (50)' value={metrics.reversionMomentum.zScore?.toFixed(2) ?? '—'} />
                        <Stat label='LAG-1 AUTOCORRELATION' value={metrics.reversionMomentum.autocorrelation?.toFixed(3) ?? '—'} />
                    </div>
                    <p className='market-scanner__source-footnote'>RF source-derived indicator reconstruction from rolling quote ticks. The uploaded RF analyser uses OHLC/bar aggregation, so its timing and displayed values will not exactly match this tick-based view. The ±{rfThreshold} threshold is a reference control only; this page does not produce orders or copy the analyser’s execution path.</p>
                </div>
            )}

            {kind === 'eo' && (
                <div className='market-scanner__source-body' role='tabpanel' aria-label='Even odd analysis'>
                    <div className='market-scanner__module-controls'>
                        <label className='market-scanner__control'><span>Score threshold (reference only)</span><input aria-label='EO score threshold' type='number' min={0} max={100} value={eoThreshold} onChange={event => setEoThreshold(Math.min(100, Math.max(0, Number(event.target.value) || 55)))} /></label>
                    </div>
                    <div className='market-scanner__source-stat-grid'>
                        <Stat label='EVEN LAST DIGITS' value={percent(metrics.evenOdd.evenRate)} note={`${metrics.evenOdd.evenCount} of ${metrics.evenOdd.sampleCount}`} />
                        <Stat label='ODD LAST DIGITS' value={percent(metrics.evenOdd.oddRate)} note={`${metrics.evenOdd.oddCount} of ${metrics.evenOdd.sampleCount}`} />
                        <Stat label='CURRENT STREAK' value={metrics.evenOdd.currentDirection ? `${metrics.evenOdd.currentDirection.toUpperCase()} ×${metrics.evenOdd.currentStreak}` : '—'} note={`max even ${metrics.evenOdd.maxEvenStreak} · max odd ${metrics.evenOdd.maxOddStreak}`} />
                        <Stat label='CHI-SQUARE' value={metrics.evenOdd.chiSquare.toFixed(3)} note='Parity balance statistic' />
                    </div>
                    <div className='market-scanner__source-stat-grid market-scanner__source-stat-grid--secondary'>
                        <Stat label='EVEN SCORE' value={scoreText(metrics.evenOdd.evenScore)} note={`score threshold ${metrics.evenOdd.scoreThreshold}`} />
                        <Stat label='ODD SCORE' value={scoreText(metrics.evenOdd.oddScore)} note={`score threshold ${metrics.evenOdd.scoreThreshold}`} />
                        <Stat label='EVEN RATE · 10 / 25 / 50' value={`${percent(metrics.evenOdd.evenRate10)} / ${percent(metrics.evenOdd.evenRate25)} / ${percent(metrics.evenOdd.evenRate50)}`} />
                        <Stat label='TICKS SINCE EVEN / ODD' value={`${metrics.evenOdd.ticksSinceEven} / ${metrics.evenOdd.ticksSinceOdd}`} />
                    </div>
                    <p className='market-scanner__source-footnote'>The EO score uses the source’s 10/25/50 tick windows, weighted 45/35/20 with its alignment adjustment. The supplied EO file calculates hypothetical entries and outcomes but has no broker buy/order request. The {eoThreshold} threshold is reference-only; this view cannot trade.</p>
                </div>
            )}

            {kind === 'md' && (
                <div className='market-scanner__source-body' role='tabpanel' aria-label='Match differ analysis'>
                    <div className='market-scanner__md-target'>
                        <label className='market-scanner__control'>
                            <span>Target digit</span>
                            <select aria-label='MD target digit' value={targetDigit} onChange={event => setTargetDigit(Number(event.target.value))}>
                                {Array.from({ length: 10 }, (_, digit) => <option value={digit} key={digit}>{digit}</option>)}
                            </select>
                        </label>
                        <label className='market-scanner__control'>
                            <span>Run threshold</span>
                            <input aria-label='MD run threshold' type='number' min={1} max={50} value={mdThreshold} onChange={event => setMdThreshold(Math.min(50, Math.max(1, Number(event.target.value) || 15)))} />
                        </label>
                        <span>Latest digit: <strong>{metrics.latestDigit ?? '—'}</strong></span>
                    </div>
                    <div className='market-scanner__source-stat-grid'>
                        <Stat label='TARGET MATCH RATE' value={percent(metrics.matchDiffer.matchRate)} note={`${metrics.matchDiffer.matchCount} matches`} />
                        <Stat label='CURRENT MATCH STREAK' value={String(metrics.matchDiffer.currentMatchStreak)} note={`max ${metrics.matchDiffer.longestMatchStreak}`} />
                        <Stat label='CURRENT NON-MATCH RUN' value={String(metrics.matchDiffer.currentNonMatchRun)} />
                        <Stat label='AVERAGE GAP' value={metrics.matchDiffer.averageGapBetweenMatches?.toFixed(1) ?? '—'} note='ticks between target matches' />
                    </div>
                    <div className='market-scanner__source-stat-grid market-scanner__source-stat-grid--secondary'>
                        <Stat label={`${metrics.matchDiffer.threshold}-RUN SNAPSHOTS`} value={String(metrics.matchDiffer.thresholdSnapshots)} note={`${metrics.matchDiffer.matchesAtThreshold} target matches`} />
                        <Stat label='MAX SNAPSHOT MATCH RUN' value={String(metrics.matchDiffer.maxConsecutiveThresholdMatches)} />
                        <Stat label='ROLLING TARGET RATE' value={percent(metrics.matchDiffer.rollingMatchRate)} note={`last ${metrics.matchDiffer.rollingWindow} ticks`} />
                        <Stat label='TICKS ANALYZED' value={metrics.matchDiffer.sampleCount.toLocaleString()} />
                    </div>
                    <p className='market-scanner__source-footnote'>MD target-digit heatmap statistics from the supplied script. The MD file contains no broker buy/order path or trade contract definition; threshold snapshots are analysis only, not entry instructions.</p>
                </div>
            )}
        </section>
    );
};

const Stat: React.FC<{ label: string; value: string; note?: string }> = ({ label, value, note }) => (
    <article className='market-scanner__source-stat'>
        <span>{label}</span>
        <strong>{value}</strong>
        {note && <small>{note}</small>}
    </article>
);

export default NimbusAnalysisPanel;

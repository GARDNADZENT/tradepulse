import React, { useMemo } from 'react';
import { derivBus, Tick } from '@/lib/deriv/tick-bus';
import { AI_SCANNER_MARKETS } from '@/pages/ai-bots/ai-bot-presets';

type DigitAnalysisPanelProps = {
    symbol: string;
    onSymbolChange: (symbol: string) => void;
    sampleSize: number;
    revision: number;
};

const MARKETS = AI_SCANNER_MARKETS.filter(market => market.symbol !== '1HZ90V');
const CHART_WIDTH = 1000;
const CHART_HEIGHT = 240;

const getDigit = (tick: Tick, symbol: string) => {
    const fixed = Math.abs(tick.price).toFixed(Math.max(0, derivBus.getPipSize(symbol)));
    return Number(fixed.charAt(fixed.length - 1)) || 0;
};

const DigitAnalysisPanel: React.FC<DigitAnalysisPanelProps> = ({ symbol, onSymbolChange, sampleSize, revision }) => {
    const market = MARKETS.find(item => item.symbol === symbol) || MARKETS[0];
    const data = useMemo(() => {
        void revision;
        const ticks = derivBus.getTicks(symbol).slice(-sampleSize);
        const digits = ticks.map(tick => getDigit(tick, symbol));
        const counts = Array.from({ length: 10 }, (_, digit) => digits.filter(item => item === digit).length);
        const total = digits.length;
        const latestDigit = digits.length ? digits[digits.length - 1] : null;
        const prices = ticks.slice(-80).map(tick => tick.price);
        const min = prices.length ? Math.min(...prices) : 0;
        const max = prices.length ? Math.max(...prices) : 0;
        const priceRange = max - min || 1;
        const chartPoints = prices.map((price, index) => {
            const x = prices.length > 1 ? (index / (prices.length - 1)) * CHART_WIDTH : CHART_WIDTH / 2;
            const y = CHART_HEIGHT - 18 - ((price - min) / priceRange) * (CHART_HEIGHT - 36);
            return { x, y, digit: getDigit(ticks[ticks.length - prices.length + index], symbol) };
        });
        const chartPath = chartPoints.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
        const currentPrice = ticks.length ? ticks[ticks.length - 1].price : null;
        return { counts, total, latestDigit, chartPoints, chartPath, currentPrice, min, max };
    }, [revision, sampleSize, symbol]);

    return (
        <section className='market-scanner__digit-view' aria-label='Digit frequency analysis'>
            <div className='market-scanner__digit-toolbar'>
                <div>
                    <span className='market-scanner__section-kicker'>LIVE DIGIT ANALYSIS · VISUAL ONLY</span>
                    <h2>{market.label}</h2>
                    <p>Last-digit distribution and price movement for the selected rolling sample.</p>
                </div>
                <label className='market-scanner__control'>
                    <span>Market</span>
                    <select aria-label='Digit analysis market' value={symbol} onChange={event => onSymbolChange(event.target.value)}>
                        {MARKETS.map(option => <option key={option.symbol} value={option.symbol}>{option.label}</option>)}
                    </select>
                </label>
            </div>

            <div className='market-scanner__price-card'>
                <div className='market-scanner__price-head'>
                    <div><span className='market-scanner__market-mark'>{symbol.startsWith('1HZ') ? '1s' : 'V'}</span><span><strong>{market.label}</strong><small>{symbol} · last {data.total.toLocaleString()} ticks</small></span></div>
                    <div className='market-scanner__price-value'><small>LAST QUOTE</small><strong>{data.currentPrice === null ? 'Waiting for ticks' : data.currentPrice.toFixed(Math.max(0, derivBus.getPipSize(symbol)))}</strong></div>
                </div>
                <div className='market-scanner__chart' role='img' aria-label={`${market.label} recent price chart with last digits overlaid`}>
                    <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} preserveAspectRatio='none' aria-hidden='true'>
                        {[0, 1, 2, 3, 4].map(line => <line key={`h-${line}`} x1='0' x2={CHART_WIDTH} y1={line * CHART_HEIGHT / 4} y2={line * CHART_HEIGHT / 4} className='market-scanner__chart-grid' />)}
                        {[0, 1, 2, 3, 4, 5].map(line => <line key={`v-${line}`} y1='0' y2={CHART_HEIGHT} x1={line * CHART_WIDTH / 5} x2={line * CHART_WIDTH / 5} className='market-scanner__chart-grid' />)}
                        {data.chartPoints.map((point, index) => index % 2 === 0 && <text key={`digit-${index}`} x={point.x} y={Math.max(15, point.y + (index % 3 === 0 ? -12 : 16))} className={`market-scanner__chart-digit${point.digit === 0 ? ' is-zero' : ''}`}>{point.digit}</text>)}
                        {data.chartPath && <path d={data.chartPath} className='market-scanner__chart-line' />}
                        {data.chartPoints.length > 0 && <circle cx={data.chartPoints[data.chartPoints.length - 1].x} cy={data.chartPoints[data.chartPoints.length - 1].y} r='5' className='market-scanner__chart-last-point' />}
                    </svg>
                    <div className='market-scanner__chart-axis market-scanner__chart-axis--top'>{data.max ? data.max.toFixed(Math.max(0, derivBus.getPipSize(symbol))) : '—'}</div>
                    <div className='market-scanner__chart-axis market-scanner__chart-axis--bottom'>{data.min ? data.min.toFixed(Math.max(0, derivBus.getPipSize(symbol))) : '—'}</div>
                    {data.total === 0 && <div className='market-scanner__chart-empty'>Waiting for live price ticks…</div>}
                </div>
            </div>

            <div className='market-scanner__digit-card'>
                <div className='market-scanner__digit-card-head'><div><span className='market-scanner__section-kicker'>LAST DIGIT FREQUENCY</span><h3>Distribution across 0–9</h3></div><span className='market-scanner__digit-sample'>{data.total.toLocaleString()} / {sampleSize.toLocaleString()} ticks</span></div>
                <div className='market-scanner__digit-grid'>
                    {data.counts.map((count, digit) => {
                        const percentage = data.total ? (count / data.total) * 100 : 0;
                        const relative = percentage >= 11 ? 'is-high' : percentage > 0 && percentage < 9 ? 'is-low' : '';
                        const isCurrent = data.latestDigit === digit;
                        return <article key={digit} className={`market-scanner__digit-tile ${relative}${digit === 0 ? ' is-zero' : ''}${isCurrent ? ' is-current' : ''}`} aria-label={`Digit ${digit}: ${percentage.toFixed(1)} percent${isCurrent ? ', latest digit' : ''}`}>
                            {isCurrent && <span className='market-scanner__digit-pointer' aria-hidden='true'>▼</span>}
                            <strong>{digit}</strong>
                            <span>{percentage.toFixed(1)}%</span>
                            <small>{count.toLocaleString()}</small>
                        </article>;
                    })}
                </div>
                <p className='market-scanner__digit-footnote'>Frequencies describe the selected sample only; they do not predict the next digit or imply an entry signal.</p>
            </div>
        </section>
    );
};

export default DigitAnalysisPanel;

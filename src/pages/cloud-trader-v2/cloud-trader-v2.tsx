import React, { useEffect, useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { getClosedTrades, formatTradeTime } from '@/pages/ai-bots/cloud-trader-data';
import './cloud-trader-v2.scss';

type Page = 'home' | 'bots' | 'history';
type HistoryTab = 'trades' | 'activity';
type Range = 'today' | '7d' | '30d' | 'all';
type WorkerStatus = 'checking' | 'online' | 'offline' | 'unsupported' | 'unconfigured' | 'unavailable';

const ranges: Array<{ id: Range; label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: '7 days' },
    { id: '30d', label: '30 days' },
    { id: 'all', label: 'All time' },
];

const money = (amount: number, currency: string, sign = false) => {
    const formatted = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(amount));
    return `${amount < 0 ? '−' : sign && amount > 0 ? '+' : ''}${formatted} ${currency}`;
};

const maskLoginId = (loginid: unknown) => {
    const value = String(loginid || '');
    return value.length > 6 ? `${value.slice(0, 4)}${'•'.repeat(Math.min(6, value.length - 6))}${value.slice(-2)}` : value;
};

const formatAccountMode = (isVirtual: boolean | undefined) => isVirtual ? 'Demo' : 'Real';

const CloudTraderV2 = observer(() => {
    const { client, transactions, dashboard } = useStore();
    const [page, setPage] = useState<Page>('home');
    const [range, setRange] = useState<Range>('7d');
    const [historyTab, setHistoryTab] = useState<HistoryTab>('trades');
    const [search, setSearch] = useState('');
    const [workerStatus, setWorkerStatus] = useState<WorkerStatus>('checking');
    const [workerHeartbeat, setWorkerHeartbeat] = useState<string | null>(null);
    const currency = client?.currency || 'USD';
    const allTrades = getClosedTrades(transactions?.transactions).slice().reverse();
    const todayStart = (() => {
        const now = new Date();
        return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    })();
    const from = range === 'today' ? todayStart : range === '7d' ? Date.now() - 7 * 86400000 : range === '30d' ? Date.now() - 30 * 86400000 : 0;
    const rangedTrades = allTrades.filter(trade => trade.timestamp >= from);
    const todayTrades = allTrades.filter(trade => trade.timestamp >= todayStart);
    const todayProfit = todayTrades.reduce((total, trade) => total + trade.profit, 0);
    const totalProfit = allTrades.reduce((total, trade) => total + trade.profit, 0);
    const wins = allTrades.filter(trade => trade.profit > 0).length;
    const losses = allTrades.filter(trade => trade.profit < 0).length;
    const todayWins = todayTrades.filter(trade => trade.profit > 0).length;
    const todayLosses = todayTrades.filter(trade => trade.profit < 0).length;
    const accountBalance = Number(client?.balance || 0);
    const filteredTrades = useMemo(() => allTrades.filter(trade => {
        const searchable = `${trade.market} ${trade.type} ${trade.strategy} ${trade.id}`.toLowerCase();
        return trade.timestamp >= from && (!search.trim() || searchable.includes(search.trim().toLowerCase()));
    }), [allTrades, from, search]);

    const chart = useMemo(() => {
        const cumulative = rangedTrades.reduce<number[]>((values, trade) => {
            values.push((values[values.length - 1] || 0) + trade.profit);
            return values;
        }, [0]);
        const min = Math.min(0, ...cumulative);
        const max = Math.max(0, ...cumulative);
        const spread = max - min || 1;
        return {
            points: cumulative.map((value, index) => `${24 + (index / Math.max(cumulative.length - 1, 1)) * 712},${20 + ((max - value) / spread) * 164}`).join(' '),
            result: cumulative[cumulative.length - 1] || 0,
            top: max,
            bottom: min,
            zero: 20 + ((max - 0) / spread) * 164,
        };
    }, [rangedTrades]);

    useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const refreshWorkerStatus = async () => {
            try {
                const response = await fetch('/api/cloud-trader-v2/status', { headers: { Accept: 'application/json' } });
                if (!response.ok) throw new Error('Worker status endpoint unavailable');
                const result = await response.json();
                const validStatuses: WorkerStatus[] = ['online', 'offline', 'unsupported', 'unconfigured', 'unavailable'];
                if (!cancelled) {
                    setWorkerStatus(validStatuses.includes(result?.status) ? result.status : 'unavailable');
                    setWorkerHeartbeat(typeof result?.lastHeartbeatAt === 'string' ? result.lastHeartbeatAt : null);
                }
            } catch {
                if (!cancelled) {
                    setWorkerStatus('unavailable');
                    setWorkerHeartbeat(null);
                }
            } finally {
                if (!cancelled) timer = setTimeout(refreshWorkerStatus, 30_000);
            }
        };

        refreshWorkerStatus();
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, []);

    const openBuilder = (tab: number) => {
        dashboard?.setActiveTab?.(tab);
    };

    const pageTitle = page === 'home' ? 'Overview' : page === 'bots' ? 'Bots' : 'Trade history';
    const pageDescription = page === 'home'
        ? 'Your account activity and cloud-trading readiness.'
        : page === 'bots'
          ? 'Saved cloud bots, session controls and performance.'
          : 'Settled contracts and bot activity for the selected Deriv account.';
    const workerHeading = {
        checking: 'Checking cloud worker status…',
        online: 'Worker service is online',
        offline: 'Cloud worker is not connected',
        unsupported: 'Vercel-only hosting cannot run an always-on worker',
        unconfigured: 'Cloud worker backend is not configured',
        unavailable: 'Could not verify cloud worker status',
    }[workerStatus];
    const workerMessage = workerStatus === 'online'
        ? `A recent heartbeat confirms the worker process is online${workerHeartbeat ? ` as of ${new Date(workerHeartbeat).toLocaleTimeString()}` : ''}. This health-only release does not execute trades.`
        : workerStatus === 'offline'
          ? 'No background worker heartbeat has been received. Existing browser bots are not 24/7 cloud processes.'
          : workerStatus === 'unsupported'
            ? 'This Vercel-only deployment serves the app and API, but it cannot keep a trading process running after the browser closes. Bots run only while their browser session is active.'
            : workerStatus === 'unconfigured'
            ? 'The existing app backend is missing its private database configuration. Configure the TradePulse service environment before starting the worker.'
            : workerStatus === 'checking'
              ? 'Checking the same-project worker heartbeat. No bot will start while execution is disabled.'
              : 'The worker health endpoint or database could not be reached. No bot will start while the service status is unknown.';
    const workerLabel = workerStatus === 'online'
        ? 'ONLINE · EXECUTION OFF'
        : workerStatus === 'checking'
          ? 'CHECKING…'
          : workerStatus === 'unsupported'
            ? 'VERCEL-ONLY · NOT ALWAYS-ON'
            : 'SETUP REQUIRED';

    return <div className='ctv2' data-testid='cloud-trader-v2'>
        <header className='ctv2__topbar'>
            <div className='ctv2__brand'><span className='ctv2__brand-mark' aria-hidden='true'>C</span><span>Cloud Trader <b>V2</b></span></div>
            <div className='ctv2__topbar-right'>
                <span className={`ctv2__account-pill ${client?.is_logged_in ? client?.is_virtual ? 'is-demo' : 'is-real' : 'is-offline'}`}><i aria-hidden='true' />{client?.is_logged_in ? `${formatAccountMode(client?.is_virtual)} account` : 'No account'}</span>
                <span className='ctv2__loginid'>{client?.is_logged_in && client?.loginid ? maskLoginId(client.loginid) : 'Account not connected'}</span>
            </div>
        </header>

        <div className='ctv2__layout'>
            <aside className='ctv2__nav' aria-label='Cloud Trader V2 navigation'>
                <span className='ctv2__nav-caption'>WORKSPACE</span>
                {([
                    ['home', 'Overview', '⌂'],
                    ['bots', 'Bots', '▦'],
                    ['history', 'History', '◷'],
                ] as const).map(([key, label, icon]) => <button key={key} type='button' className={page === key ? 'is-active' : ''} aria-current={page === key ? 'page' : undefined} onClick={() => setPage(key)}><span aria-hidden='true'>{icon}</span>{label}</button>)}
                <div className='ctv2__nav-spacer' />
                <div className='ctv2__nav-account'><span>Connected account</span><strong>{client?.loginid ? maskLoginId(client.loginid) : 'Not connected'}</strong><small>{client?.is_logged_in ? `${currency} · ${formatAccountMode(client?.is_virtual)}` : 'Use the project’s existing Deriv sign-in.'}</small></div>
            </aside>

            <main className='ctv2__main'>
                <div className='ctv2__heading'>
                    <div><p className='ctv2__eyebrow'>TRADESPULSE · CLOUD WORKSPACE</p><h1>{pageTitle}</h1><p>{pageDescription}</p></div>
                    {page !== 'history' && <button type='button' className='ctv2__button ctv2__button--primary' onClick={() => openBuilder(DBOT_TABS.AI_DEVELOPER)}>＋ Create bot</button>}
                </div>

                {!client?.is_logged_in && <div className='ctv2__notice ctv2__notice--account' role='status'><strong>Connect your Deriv account to see account-specific data.</strong><span>Sign in through the existing TradePulse app header; Cloud Trader V2 does not add a separate login.</span></div>}

                <section className={`ctv2__cloud-status ${workerStatus === 'online' ? 'is-online' : ''}`} aria-label='Cloud execution status' aria-live='polite'>
                    <span className='ctv2__status-icon' aria-hidden='true'>{workerStatus === 'online' ? '✓' : '!'}</span>
                    <div><strong>{workerHeading}</strong><p>{workerMessage}</p></div>
                    <span className='ctv2__status-label'>{workerLabel}</span>
                </section>

                {page === 'home' && <>
                    <section className='ctv2__today' aria-label="Today's settled result">
                        <div className='ctv2__today-main'><span>Today’s result <small>UTC</small></span><strong className={todayProfit < 0 ? 'is-negative' : todayProfit > 0 ? 'is-positive' : ''}>{money(todayProfit, currency, true)}</strong><small>{todayTrades.length} settled trades on this account</small></div>
                        <div><span>Wins</span><strong className='is-positive'>{todayWins}</strong></div>
                        <div><span>Losses</span><strong className='is-negative'>{todayLosses}</strong></div>
                        <div><span>Win rate</span><strong>{todayTrades.length ? Math.round(todayWins / todayTrades.length * 100) : 0}%</strong></div>
                    </section>

                    <section className='ctv2__metrics' aria-label='Account summary'>
                        <article><span>Account balance</span><strong>{money(accountBalance, currency)}</strong><small>From the current Deriv account session</small></article>
                        <article><span>Cloud bots</span><strong>0</strong><small>No cloud worker is connected</small></article>
                        <article><span>Total result</span><strong className={totalProfit < 0 ? 'is-negative' : totalProfit > 0 ? 'is-positive' : ''}>{money(totalProfit, currency, true)}</strong><small>{allTrades.length} settled account trades</small></article>
                        <article><span>Overall win rate</span><strong>{allTrades.length ? Math.round(wins / allTrades.length * 100) : 0}%</strong><small>{wins} won · {losses} lost</small></article>
                    </section>

                    <div className='ctv2__main-grid'>
                        <section className='ctv2__panel ctv2__performance' aria-labelledby='ctv2-performance-title'>
                            <div className='ctv2__panel-head'><div><h2 id='ctv2-performance-title'>Account performance</h2><p>Cumulative settled P&amp;L · historical data, not a forecast</p></div><div className='ctv2__ranges' role='group' aria-label='Chart time range'>{ranges.map(item => <button key={item.id} type='button' className={range === item.id ? 'is-active' : ''} aria-pressed={range === item.id} onClick={() => setRange(item.id)}>{item.label}</button>)}</div></div>
                            {rangedTrades.length ? <div className='ctv2__chart-wrap'><div className='ctv2__chart-values'><span>{money(chart.top, currency)}</span><span>0</span><span>{money(chart.bottom, currency)}</span></div><svg className='ctv2__chart' viewBox='0 0 760 210' role='img' tabIndex={0} aria-label={`Cumulative settled profit and loss chart for ${rangedTrades.length} trades. Net ${money(chart.result, currency, true)}.`}><line x1='24' x2='736' y1='20' y2='20' /><line x1='24' x2='736' y1={chart.zero} y2={chart.zero} className='ctv2__zero' /><line x1='24' x2='736' y1='184' y2='184' /><polyline points={chart.points} className={chart.result < 0 ? 'is-negative' : ''} /></svg><div className='ctv2__chart-caption'><span>{rangedTrades.length} settled trades</span><strong className={chart.result < 0 ? 'is-negative' : 'is-positive'}>{money(chart.result, currency, true)}</strong></div></div> : <div className='ctv2__empty ctv2__chart-empty'>Settled account performance will appear when trades are available.</div>}
                        </section>
                        <section className='ctv2__panel ctv2__recent' aria-labelledby='ctv2-recent-title'><div className='ctv2__panel-head'><div><h2 id='ctv2-recent-title'>Recent trades</h2><p>Current account’s settled contracts</p></div><button type='button' className='ctv2__link-button' onClick={() => setPage('history')}>Full history →</button></div>{allTrades.length ? <ul>{allTrades.slice(0, 5).map(trade => <li key={trade.id}><span className={`ctv2__trade-marker ${trade.profit < 0 ? 'is-negative' : ''}`} aria-hidden='true' /><span className='ctv2__trade-info'><strong>{trade.market}</strong><small>{trade.type} · {trade.strategy}</small></span><strong className={trade.profit < 0 ? 'is-negative' : 'is-positive'}>{money(trade.profit, currency, true)}</strong></li>)}</ul> : <div className='ctv2__empty'>No settled trades yet.</div>}</section>
                    </div>

                    <section className='ctv2__panel ctv2__setup'><div><p className='ctv2__eyebrow'>V2 CLOUD FOUNDATION</p><h2>Run bots beyond this browser—safely.</h2><p>Before cloud sessions can run, the project needs authenticated bot storage, encrypted server-side Deriv credentials, a durable job queue, and an isolated worker with server-enforced risk controls.</p></div><ul><li>Reuse the connected Deriv account</li><li>Demo-first session controls</li><li>Pause and stop with open-contract settlement</li></ul></section>
                </>}

                {page === 'bots' && <section className='ctv2__panel ctv2__bot-list'><div className='ctv2__panel-head'><div><h2>Cloud bots</h2><p>Saved bot inventory will be backed by the cloud service, not this browser’s local storage.</p></div><div className='ctv2__filters' role='group' aria-label='Bot status filters'><button className='is-active' type='button' aria-pressed='true'>All</button><button type='button' disabled>Running</button><button type='button' disabled>Not running</button></div></div><div className='ctv2__empty ctv2__bot-empty'><span className='ctv2__empty-icon' aria-hidden='true'>▦</span><h3>No cloud bots yet</h3><p>The V2 cloud worker is not connected, so this page does not treat browser-saved bots as cloud bots. Once the server-side service is configured, your saved sessions will appear here.</p><button type='button' className='ctv2__button ctv2__button--secondary' onClick={() => openBuilder(DBOT_TABS.AI_DEVELOPER)}>Open AI Build in TradePulse</button></div></section>}

                {page === 'history' && <section className='ctv2__panel ctv2__history'><div className='ctv2__panel-head'><div><h2>History</h2><p>Account contracts are shown separately from V2 bot activity.</p></div><div className='ctv2__filters' role='tablist' aria-label='History views'><button role='tab' type='button' aria-selected={historyTab === 'trades'} className={historyTab === 'trades' ? 'is-active' : ''} onClick={() => setHistoryTab('trades')}>Trade history</button><button role='tab' type='button' aria-selected={historyTab === 'activity'} className={historyTab === 'activity' ? 'is-active' : ''} onClick={() => setHistoryTab('activity')}>Bot activity</button></div></div>{historyTab === 'trades' ? <><div className='ctv2__history-tools'><div className='ctv2__ranges' role='group' aria-label='History period'>{ranges.map(item => <button key={item.id} type='button' className={range === item.id ? 'is-active' : ''} aria-pressed={range === item.id} onClick={() => setRange(item.id)}>{item.label}</button>)}</div><label className='ctv2__search'><span aria-hidden='true'>⌕</span><input type='search' value={search} onChange={event => setSearch(event.target.value)} placeholder='Search market, contract or strategy' aria-label='Search trade history' /></label><span className='ctv2__account-mode'>{client?.is_logged_in ? `${formatAccountMode(client?.is_virtual)} · ${maskLoginId(client.loginid)}` : 'No account'}</span></div>{filteredTrades.length ? <div className='ctv2__table-wrap'><table><thead><tr><th>Settled</th><th>Market</th><th>Contract</th><th>Strategy</th><th>Stake</th><th>Result</th><th>Contract ID</th></tr></thead><tbody>{filteredTrades.map(trade => <tr key={trade.id}><td>{formatTradeTime(trade.timestamp)}</td><td><strong>{trade.market}</strong></td><td>{trade.type}</td><td>{trade.strategy}</td><td>{money(trade.stake, currency)}</td><td className={trade.profit < 0 ? 'is-negative' : 'is-positive'}>{money(trade.profit, currency, true)}</td><td><code>{trade.id}</code></td></tr>)}</tbody></table></div> : <div className='ctv2__empty'>{allTrades.length ? 'No account trades match those filters.' : 'Settled trades will appear here as the connected account reports them.'}</div>}</> : <div className='ctv2__empty ctv2__activity-empty'><span className='ctv2__empty-icon' aria-hidden='true'>◷</span><h3>No V2 bot activity yet</h3><p>Worker lifecycle events, decisions, risk changes and settlements will appear here once V2 cloud execution is connected.</p></div>}</section>}

                <footer className='ctv2__risk-note'><strong>Risk notice</strong><span>Automated trading can lose money. Session limits stop new entries; open contracts may still settle after a stop request. Historical results are not forecasts.</span></footer>
            </main>
        </div>
    </div>;
});

export default CloudTraderV2;

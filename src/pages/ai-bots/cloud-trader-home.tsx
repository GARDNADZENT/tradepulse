import React, { useEffect, useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { getClosedTrades } from './cloud-trader-data';
import { cloudRunnerRequest } from './cloud-runner-client';
import './cloud-trader-home.scss';

type RangeKey = 'today' | '7d' | '30d' | 'all';

const RANGE_LABELS: Array<{ key: RangeKey; label: string }> = [
    { key: 'today', label: 'Today' },
    { key: '7d', label: '7 days' },
    { key: '30d', label: '30 days' },
    { key: 'all', label: 'All time' },
];

const maskAccountId = (accountId: unknown) => {
    const value = String(accountId || '');
    return value.length > 6 ? `${value.slice(0, 4)}${'•'.repeat(Math.min(value.length - 6, 6))}${value.slice(-2)}` : value;
};

const money = (value: number, currency: string, showSign = false) => {
    const formatted = new Intl.NumberFormat(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(Math.abs(value));
    const sign = value < 0 ? '−' : showSign && value > 0 ? '+' : '';
    return `${sign}${formatted} ${currency}`;
};

const telegramApi = async (body?: Record<string, unknown>) => {
    const response = await fetch('/api/telegram', body ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    } : { method: 'GET' });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Telegram could not complete that request.');
    return result;
};

type TelegramChat = { chatId: string; title: string; username: string };
const createTelegramConnectNonce = () => {
    const bytes = new Uint8Array(16);
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
    return `tp${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
};

const TelegramIcon = () => (
    <span className='ctai-home__telegram-icon' aria-hidden='true'>
        <svg viewBox='0 0 24 24' fill='currentColor'><path d='M21.4 4.2 18.2 20c-.2 1.1-.8 1.3-1.7.8l-4.7-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.4-4.8 8.7-7.9c.4-.4-.1-.6-.6-.2L6.3 14 1.7 12.5c-1-.3-1-1 .2-1.5L19.8 4c.8-.3 1.7.2 1.6.2Z' /></svg>
    </span>
);

const CloudTraderHome = observer(({ isBotRunning, activeBotName, activeBotRecoveryStatus, savedBotCount, onOpenStrategies, onOpenHistory, openTelegramSettings = false, onTelegramSettingsOpened }: {
    isBotRunning: boolean;
    activeBotName: string | null;
    activeBotRecoveryStatus?: string | null;
    savedBotCount: number;
    onOpenStrategies: () => void;
    onOpenHistory: () => void;
    openTelegramSettings?: boolean;
    onTelegramSettingsOpened?: () => void;
}) => {
    const { client, transactions } = useStore();
    const currency = client?.currency || 'USD';
    const [range, setRange] = useState<RangeKey>('7d');
    const [showAllTrades, setShowAllTrades] = useState(false);
    const [showTelegramDetails, setShowTelegramDetails] = useState(false);
    const [telegramConfigured, setTelegramConfigured] = useState(false);
    const [telegramPollingReady, setTelegramPollingReady] = useState(false);
    const [telegramWebhookReady, setTelegramWebhookReady] = useState(false);
    const [telegramChatIdInput, setTelegramChatIdInput] = useState('');
    const [telegramBotName, setTelegramBotName] = useState('');
    const [telegramChat, setTelegramChat] = useState<TelegramChat | null>(null);
    const [telegramBusy, setTelegramBusy] = useState(false);
    const [telegramMessage, setTelegramMessage] = useState('Checking Telegram connection…');
    const [telegramConnectNonce] = useState(createTelegramConnectNonce);

    useEffect(() => {
        if (openTelegramSettings) {
            setShowTelegramDetails(true);
            onTelegramSettingsOpened?.();
        }
    }, [openTelegramSettings, onTelegramSettingsOpened]);

    useEffect(() => {
        let active = true;
        const savedChatId = window.localStorage.getItem('cloud_trader_telegram_chat_id') || '';
        telegramApi().then(async status => {
            if (!active) return;
            setTelegramConfigured(Boolean(status.configured));
            setTelegramBotName(status.bot?.username || '');
            if (!status.configured) {
                setTelegramMessage('Telegram notifications are currently unavailable.');
                return;
            }
            if (!status.verified) {
                setTelegramMessage(status.error || 'Telegram could not verify the bot token.');
                return;
            }
            try {
                if (savedChatId) {
                    const result = await telegramApi({ action: 'status', chatId: savedChatId });
                    if (!active) return;
                    setTelegramChat(result.chat);
                    await telegramApi({ action: 'setup-webhook' });
                    setTelegramWebhookReady(true);
                    setTelegramMessage('');
                } else {
                    const setup = await telegramApi({ action: 'setup-polling' });
                    if (!active) return;
                    setTelegramPollingReady(Boolean(setup.pollingReady));
                    setTelegramWebhookReady(Boolean(setup.webhookReady));
                    setTelegramMessage(setup.pollingReady
                        ? 'Open your Telegram bot and tap Start. TradePulse will detect and connect the chat automatically.'
                        : 'The persistent Telegram webhook is already active. Tap Start in the bot, then paste the Chat ID shown in Telegram below.');
                }
            } catch (error) {
                if (active) setTelegramMessage(error instanceof Error ? error.message : 'Could not prepare Telegram chat detection.');
            }
        }).catch(() => {
            if (active) {
                setTelegramConfigured(false);
                setTelegramMessage('Telegram notifications are currently unavailable.');
            }
        });
        return () => { active = false; };
    }, []);

    useEffect(() => {
        if (!showTelegramDetails || !telegramConfigured || !telegramPollingReady || telegramChat) return;
        let active = true;
        let polling = false;
        const discoverChat = async () => {
            if (polling || !active) return;
            polling = true;
            try {
                const result = await telegramApi({ action: 'discover', nonce: telegramConnectNonce });
                if (!active) return;
                if (result.found && result.chat?.chatId) {
                    setTelegramBusy(true);
                    setTelegramMessage('Chat detected. Connecting and sending a test message…');
                    const connected = await telegramApi({ action: 'connect', chatId: result.chat.chatId });
                    if (!active) return;
                    window.localStorage.setItem('cloud_trader_telegram_chat_id', result.chat.chatId);
                    setTelegramChat(connected.chat || result.chat);
                    await telegramApi({ action: 'setup-webhook' });
                    setTelegramWebhookReady(true);
                    const link = await cloudRunnerRequest('link', { chatId: result.chat.chatId });
                    setTelegramMessage(link.ok
                        ? (link.data?.message || 'Chat connected. Confirm the control-link request in Telegram to enable bot controls.')
                        : `Trade alerts are connected, but persistent controls were not linked: ${link.error}`);
                }
            } catch {
                if (active && !telegramMessage) setTelegramMessage('Waiting for Telegram. Open the bot and tap Start to connect automatically.');
            } finally {
                polling = false;
                if (active) setTelegramBusy(false);
            }
        };
        void discoverChat();
        const timer = window.setInterval(() => { void discoverChat(); }, 5000);
        return () => { active = false; window.clearInterval(timer); };
    }, [showTelegramDetails, telegramConfigured, telegramPollingReady, telegramChat, telegramConnectNonce]);

    const disconnectTelegramChat = async () => {
        setTelegramBusy(true);
        const result = await cloudRunnerRequest('unlink');
        if (!result.ok) {
            setTelegramMessage(`Persistent Telegram controls could not be unlinked: ${result.error}`);
            setTelegramBusy(false);
            return;
        }
        window.localStorage.removeItem('cloud_trader_telegram_chat_id');
        setTelegramChat(null);
        setTelegramMessage('Telegram alerts and remote controls are disconnected.');
        setTelegramBusy(false);
    };

    const linkTelegramControls = async () => {
        if (!telegramChat) return;
        setTelegramBusy(true);
        setTelegramMessage('Preparing the secure Telegram control link…');
        try {
            await telegramApi({ action: 'setup-webhook' });
            setTelegramWebhookReady(true);
            const result = await cloudRunnerRequest('link', { chatId: telegramChat.chatId });
            if (!result.ok) throw new Error(result.error || 'Could not link Telegram controls.');
            setTelegramMessage(result.data?.message || 'Confirm the control-link request in Telegram to finish linking.');
        } catch (error) {
            setTelegramMessage(error instanceof Error ? error.message : 'Could not link Telegram controls.');
        } finally {
            setTelegramBusy(false);
        }
    };

    const connectManualTelegramChat = async () => {
        const chatId = telegramChatIdInput.trim();
        if (!/^-?\d{5,20}$/.test(chatId)) {
            setTelegramMessage('Enter the numeric Chat ID shown by /start in the private Telegram chat.');
            return;
        }
        setTelegramBusy(true);
        setTelegramMessage('Verifying the private Telegram chat…');
        try {
            const connected = await telegramApi({ action: 'connect', chatId });
            window.localStorage.setItem('cloud_trader_telegram_chat_id', chatId);
            setTelegramChat(connected.chat);
            await telegramApi({ action: 'setup-webhook' });
            setTelegramWebhookReady(true);
            const link = await cloudRunnerRequest('link', { chatId });
            setTelegramMessage(link.ok
                ? (link.data?.message || 'Chat connected. Confirm the control-link request in Telegram to enable bot controls.')
                : `Trade alerts are connected, but persistent controls were not linked: ${link.error}`);
        } catch (error) {
            setTelegramMessage(error instanceof Error ? error.message : 'Could not connect that Telegram chat.');
        } finally {
            setTelegramBusy(false);
        }
    };

    const closedTrades = getClosedTrades(transactions?.transactions);

    const todayStart = useMemo(() => {
        const now = new Date();
        return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    }, []);
    const todayTrades = useMemo(() => closedTrades.filter(trade => trade.timestamp >= todayStart), [closedTrades, todayStart]);
    const todayProfit = todayTrades.reduce((sum, trade) => sum + trade.profit, 0);
    const todayWins = todayTrades.filter(trade => trade.profit > 0).length;
    const todayLosses = todayTrades.filter(trade => trade.profit < 0).length;
    const winRate = todayTrades.length ? Math.round((todayWins / todayTrades.length) * 100) : 0;
    const filteredTrades = useMemo(() => {
        const now = Date.now();
        const since = range === 'today' ? todayStart
            : range === '7d' ? now - 7 * 24 * 60 * 60 * 1000
            : range === '30d' ? now - 30 * 24 * 60 * 60 * 1000
            : 0;
        return closedTrades.filter(trade => trade.timestamp >= since);
    }, [closedTrades, range, todayStart]);
    const totalProfit = closedTrades.reduce((sum, trade) => sum + trade.profit, 0);
    const cumulative = useMemo(() => filteredTrades.reduce<number[]>((points, trade) => {
        points.push((points[points.length - 1] || 0) + trade.profit);
        return points;
    }, [0]), [filteredTrades]);
    const chartPoints = useMemo(() => {
        const values = cumulative.length > 1 ? cumulative : [0, 0];
        const min = Math.min(0, ...values);
        const max = Math.max(0, ...values);
        const spread = max - min || 1;
        return values.map((value, index) => ({
            x: 24 + (index / Math.max(values.length - 1, 1)) * 712,
            y: 20 + ((max - value) / spread) * 164,
        }));
    }, [cumulative]);
    const chartPolyline = chartPoints.map(point => `${point.x},${point.y}`).join(' ');
    const chartZeroY = useMemo(() => {
        const min = Math.min(0, ...cumulative);
        const max = Math.max(0, ...cumulative);
        return 20 + ((max - 0) / (max - min || 1)) * 164;
    }, [cumulative]);
    const recentTrades = [...closedTrades].reverse().slice(0, 5);

    const strategyPerformance = useMemo(() => {
        const grouped = new Map<string, { trades: number; wins: number; profit: number }>();
        closedTrades.forEach(trade => {
            const group = grouped.get(trade.strategy) || { trades: 0, wins: 0, profit: 0 };
            group.trades += 1;
            if (trade.profit > 0) group.wins += 1;
            group.profit += trade.profit;
            grouped.set(trade.strategy, group);
        });
        return [...grouped.entries()].sort((a, b) => b[1].trades - a[1].trades);
    }, [closedTrades]);

    const accountLabel = client?.is_virtual ? 'Demo account' : 'Live account';
    const accountId = client?.loginid ? ` · ${maskAccountId(client.loginid)}` : '';

    return (
        <div className='ctai-home' data-testid='cloud-trader-home'>
            <header className='ctai-home__header'>
                <div>
                    <h1>Trading overview</h1>
                    <p>{accountLabel}{accountId}</p>
                </div>
                <div className='ctai-home__header-actions'>
                    <button type='button' className='ctai-home__button ctai-home__button--quiet' onClick={onOpenHistory}>
                        <span aria-hidden='true'>⌁</span> History
                    </button>
                    <button type='button' className='ctai-home__button ctai-home__button--primary' onClick={onOpenStrategies}>＋ Create bot</button>
                </div>
            </header>

            <section className='ctai-home__today' aria-label="Today's trading result">
                <div className='ctai-home__today-result'>
                    <span className='ctai-home__eyebrow'>Today's result <span className='ctai-home__utc'>UTC</span></span>
                    <strong className={todayProfit < 0 ? 'is-negative' : todayProfit > 0 ? 'is-positive' : ''}>{money(todayProfit, currency, true)}</strong>
                    <small>{isBotRunning ? '1 strategy running' : '0 running'}{activeBotName ? ` · ${activeBotName}` : ''}</small>
                    {isBotRunning && activeBotRecoveryStatus && <small data-testid='active-recovery-status'>{activeBotRecoveryStatus}</small>}
                </div>
                <div className='ctai-home__today-stat'><span>Wins</span><strong className='is-positive'>{todayWins}</strong></div>
                <div className='ctai-home__today-stat'><span>Losses</span><strong className='is-negative'>{todayLosses}</strong></div>
                <div className='ctai-home__today-stat'><span>Win rate</span><strong>{winRate}%</strong></div>
            </section>

            <section className='ctai-home__telegram' aria-label='Telegram notifications'>
                <TelegramIcon />
                <div className='ctai-home__telegram-copy'>
                    <strong>Telegram notifications</strong>
                    <span>{telegramChat ? `Trade alerts go to ${telegramChat.username || telegramChat.title}` : telegramConfigured ? `Connect ${telegramBotName || 'your Telegram bot'} to receive trade alerts.` : 'Telegram bot connection is not configured.'}</span>
                </div>
                <span className={`ctai-home__connection-badge${telegramChat ? ' ctai-home__connection-badge--connected' : ''}`}>
                    <i /> {telegramChat ? 'Connected' : 'Not connected'}
                </span>
                <button type='button' className='ctai-home__button ctai-home__button--quiet' onClick={() => setShowTelegramDetails(value => !value)} aria-expanded={showTelegramDetails}>
                    {showTelegramDetails ? 'Close' : telegramConfigured ? 'Manage Telegram' : 'Configure Telegram'}
                </button>
                {showTelegramDetails && <div className='ctai-home__telegram-settings'>
                    {telegramChat ? <>
                        <div><strong>Connected chat</strong><span>{telegramChat.username || telegramChat.title} · {telegramChat.chatId}</span></div>
                        <p>To enable persistent bot controls, first sync a saved bot while signed in with Deriv OAuth, then request a one-time Telegram control link.</p>
                        <button type='button' className='ctai-home__button ctai-home__button--quiet' onClick={() => void linkTelegramControls()} disabled={telegramBusy}>Link bot controls</button>
                        <p className='ctai-home__telegram-message' role='status'>{telegramMessage}</p>
                        <button type='button' className='ctai-home__text-button' onClick={disconnectTelegramChat}>Disconnect Telegram</button>
                    </> : telegramConfigured && telegramPollingReady ? <>
                        <p>Tap Start in the bot. This secure one-time link lets TradePulse detect the private chat automatically—no Chat ID copy and paste.</p>
                        {telegramBotName && <a href={`https://t.me/${telegramBotName.replace(/^@/, '')}?start=${telegramConnectNonce}`} target='_blank' rel='noreferrer'>Open {telegramBotName} and connect ↗</a>}
                        <p className='ctai-home__telegram-message' role='status'>{telegramBusy ? 'Chat detected. Connecting…' : telegramMessage || 'Waiting for you to start the Telegram bot…'}</p>
                    </> : telegramConfigured && telegramWebhookReady ? <>
                        <p>Tap Start in your private chat. Telegram will show your Chat ID in its reply; paste that numeric ID here. The active webhook stays online for other linked users.</p>
                        {telegramBotName && <a href={`https://t.me/${telegramBotName.replace(/^@/, '')}`} target='_blank' rel='noreferrer'>Open {telegramBotName} ↗</a>}
                        <label className='ctai-home__telegram-chat-id'>Telegram Chat ID<input inputMode='numeric' autoComplete='off' value={telegramChatIdInput} onChange={event => setTelegramChatIdInput(event.target.value)} placeholder='For example, 123456789' /></label>
                        <button type='button' className='ctai-home__button ctai-home__button--quiet' disabled={telegramBusy} onClick={() => void connectManualTelegramChat()}>{telegramBusy ? 'Connecting…' : 'Connect this chat'}</button>
                        <p className='ctai-home__telegram-message' role='status'>{telegramMessage}</p>
                    </> : <p className='ctai-home__telegram-message' role='status'>{telegramMessage || 'Telegram notifications are currently unavailable.'}</p>}
                </div>}
            </section>

            <section className='ctai-home__kpis' aria-label='Trading summary'>
                <article className='ctai-home__kpi'><span>Bots</span><strong>{savedBotCount}</strong><small>{isBotRunning ? '1 running' : '0 running'}</small></article>
                <article className='ctai-home__kpi'><span>Total result</span><strong className={totalProfit < 0 ? 'is-negative' : totalProfit > 0 ? 'is-positive' : ''}>{money(totalProfit, currency, true)}</strong><small>All time · {closedTrades.length} settled trades</small></article>
                <article className='ctai-home__kpi'><span>Trades today</span><strong>{todayTrades.length}</strong><small>Settled today / UTC</small></article>
                <article className='ctai-home__kpi'><span>Overall win rate</span><strong>{closedTrades.length ? Math.round((closedTrades.filter(trade => trade.profit > 0).length / closedTrades.length) * 100) : 0}%</strong><small>{closedTrades.filter(trade => trade.profit > 0).length} won · {closedTrades.filter(trade => trade.profit < 0).length} lost</small></article>
            </section>

            <div className='ctai-home__main-grid'>
                <section className='ctai-home__panel ctai-home__performance' aria-labelledby='ctai-performance-title'>
                    <div className='ctai-home__panel-heading'>
                        <div><h2 id='ctai-performance-title'>Performance</h2><p>Cumulative profit &amp; loss</p></div>
                        <div className='ctai-home__range' role='group' aria-label='Performance chart range'>
                            {RANGE_LABELS.map(option => <button key={option.key} type='button' aria-pressed={range === option.key} className={range === option.key ? 'is-active' : ''} onClick={() => setRange(option.key)}>{option.label}</button>)}
                        </div>
                    </div>
                    {filteredTrades.length ? (
                        <div className='ctai-home__chart-wrap'>
                            <div className='ctai-home__chart-labels'><span>{money(Math.max(0, ...cumulative), currency)}</span><span>0</span><span>{money(Math.min(0, ...cumulative), currency)}</span></div>
                            <svg className='ctai-home__chart' viewBox='0 0 760 210' role='img' aria-label={`Cumulative profit and loss chart for ${filteredTrades.length} settled trades`} preserveAspectRatio='none'>
                                <line x1='24' x2='736' y1='20' y2='20' />
                                <line x1='24' x2='736' y1={chartZeroY} y2={chartZeroY} className='ctai-home__zero-line' />
                                <line x1='24' x2='736' y1='184' y2='184' />
                                <polyline points={chartPolyline} className={cumulative[cumulative.length - 1] < 0 ? 'is-negative' : 'is-positive'} />
                                {chartPoints.length > 1 && <circle cx={chartPoints[chartPoints.length - 1].x} cy={chartPoints[chartPoints.length - 1].y} r='4' className={cumulative[cumulative.length - 1] < 0 ? 'is-negative' : 'is-positive'} />}
                            </svg>
                            <div className='ctai-home__chart-axis'><span>{filteredTrades.length} settled trades</span><strong className={filteredTrades.reduce((sum, trade) => sum + trade.profit, 0) < 0 ? 'is-negative' : 'is-positive'}>{money(filteredTrades.reduce((sum, trade) => sum + trade.profit, 0), currency, true)}</strong></div>
                        </div>
                    ) : <div className='ctai-home__chart-empty'>Your settled trade performance will appear here.</div>}
                </section>

                <section className='ctai-home__panel ctai-home__recent' id='ctai-recent-trades' aria-labelledby='ctai-recent-title'>
                    <div className='ctai-home__panel-heading'><div><h2 id='ctai-recent-title'>Recent trades</h2></div><button type='button' className='ctai-home__text-button' onClick={() => { setShowAllTrades(value => !value); setRange('all'); }}>{showAllTrades ? 'Show latest' : 'View all ›'}</button></div>
                    {recentTrades.length ? <ul>{(showAllTrades ? [...closedTrades].reverse() : recentTrades).map(trade => <li key={trade.id}>
                        <span className={`ctai-home__trade-mark ${trade.profit < 0 ? 'is-negative' : ''}`} aria-hidden='true'>⌁</span>
                        <span className='ctai-home__trade-description'><strong>{trade.market}</strong><small>{trade.type} · {trade.strategy}</small></span>
                        <span className='ctai-home__trade-result'><strong className={trade.profit < 0 ? 'is-negative' : 'is-positive'}>{money(trade.profit, currency, true)}</strong><small>Stake {money(trade.stake, currency)}</small></span>
                    </li>)}</ul> : <div className='ctai-home__recent-empty'>No settled trades yet.</div>}
                </section>
            </div>

            <section className='ctai-home__panel ctai-home__bot-performance' aria-labelledby='ctai-bot-performance-title'>
                <div className='ctai-home__panel-heading'><div><h2 id='ctai-bot-performance-title'>Strategy performance</h2><p>Results from settled trades on this account</p></div><button type='button' className='ctai-home__text-button' onClick={onOpenStrategies}>Browse strategies ›</button></div>
                {strategyPerformance.length ? <div className='ctai-home__table-wrap'><table><thead><tr><th>Strategy</th><th>Trades</th><th>Win rate</th><th>Result</th></tr></thead><tbody>{strategyPerformance.map(([name, stats]) => <tr key={name}><td>{name}</td><td>{stats.trades}</td><td>{Math.round((stats.wins / stats.trades) * 100)}%</td><td className={stats.profit < 0 ? 'is-negative' : 'is-positive'}>{money(stats.profit, currency, true)}</td></tr>)}</tbody></table></div> : <div className='ctai-home__table-empty'>Strategy results will appear here after trades settle.</div>}
            </section>
        </div>
    );
});

export default CloudTraderHome;

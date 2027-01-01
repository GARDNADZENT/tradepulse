import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { api_base, MessageTypes } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { derivBus } from '@/lib/deriv/tick-bus';
import { executeLiveDerivTrade } from '@/utils/ai-bot-xml-builder';
import { syncSavedBotWithRunner } from './cloud-runner-client';
import { triggerTpSlModal } from '@/components/tp-sl-modal';
import {
    AIScannerContractType,
    AIScannerRowEvaluation,
    marketsForBot,
    evaluateAIScannerMarket,
    evaluateSameDigitMarkets,
    RISK_MANAGER_AI_BOTS,
    RiskManagerAIBotCard,
    RiskManagerAIBotId,
    sameDigitSignal,
} from './ai-bot-presets';
import { advanceVirtualRecovery, VirtualRecoveryContract, VirtualRecoveryTrade } from './virtual-recovery';
import {
    applyVirtualOutcome,
    canPlaceRealOrder,
    getGateBlockedMessage,
    normalizeVirtualTarget,
    restoreVirtualGate,
} from './virtual-gate';
import { clearVirtualGate, readVirtualGate, writeVirtualGate } from './virtual-gate-storage';
import './ai-bots.scss';
import './cloud-bots.scss';
import CloudTraderHome from './cloud-trader-home';
import CloudTraderHistory from './cloud-trader-history';
import './cloud-trader-layout.scss';
import './cloud-trader-theme.scss';

type CloudTraderTelegramDetails = {
    strategy: string;
    market: string;
    contract: string;
    currency: string;
    account?: string;
    contractId?: string | number;
    barrier?: number | string;
    duration?: number;
    stake?: number;
    payout?: number;
    profit?: number;
    exitSpot?: string;
    dayProfit?: number;
    dayWins?: number;
    dayLosses?: number;
};

const TELEGRAM_DAILY_STATS_KEY = 'cloud_trader_telegram_daily_stats';
const recordCloudTraderDailyResult = (contractId: string, profit: number) => {
    const today = new Date().toISOString().slice(0, 10);
    let stats: { date: string; profit: number; wins: number; losses: number; contractIds: string[] } = {
        date: today, profit: 0, wins: 0, losses: 0, contractIds: [],
    };
    try {
        const stored = JSON.parse(window.localStorage.getItem(TELEGRAM_DAILY_STATS_KEY) || 'null');
        if (stored?.date === today && Array.isArray(stored.contractIds)) stats = stored;
    } catch {
        // Start a fresh local daily summary if stored browser data is invalid.
    }
    if (!stats.contractIds.includes(contractId)) {
        stats.contractIds = [...stats.contractIds, contractId].slice(-500);
        stats.profit = Number((stats.profit + profit).toFixed(2));
        if (profit > 0) stats.wins += 1;
        else if (profit < 0) stats.losses += 1;
        try { window.localStorage.setItem(TELEGRAM_DAILY_STATS_KEY, JSON.stringify(stats)); } catch {}
    }
    return { dayProfit: stats.profit, dayWins: stats.wins, dayLosses: stats.losses };
};

const sendCloudTraderTelegramAlert = (
    action: 'trade-purchased' | 'trade-settled',
    details: CloudTraderTelegramDetails,
    enabled = true
) => {
    if (!enabled || typeof window === 'undefined') return;
    const chatId = window.localStorage.getItem('cloud_trader_telegram_chat_id');
    if (!chatId) return;
    void fetch('/api/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, chatId, ...details }),
    }).catch(() => undefined);
};

type SavedCloudBot = {
    id: string;
    name: string;
    strategyId: RiskManagerAIBotId;
    marketScope: string;
    stake: string;
    ticks: string;
    takeProfit: string;
    stopLoss: string;
    martingale: string;
    entryCount: number;
    recoveryCount: number;
    matchDigitCount: number;
    virtualLosses: string;
    trades: number;
    wins: number;
    losses: number;
    profit: number;
    telegramAlertsEnabled: boolean;
    recoveryEnabled?: boolean;
    createdAt: number;
};

const getStrategyCategory = (bot: RiskManagerAIBotCard): 'digits' | 'price' | 'multi' =>
    bot.category || (bot.id === 'same-digit-differ' || bot.id === 'top-digit-matches'
        ? 'multi'
        : bot.id === 'rise-fall-ai' ? 'price' : 'digits');

const CLOUD_BOTS_STORAGE_KEY = 'cloud_trader_saved_bots';
const readSavedCloudBots = (): SavedCloudBot[] => {
    if (typeof window === 'undefined') return [];
    try {
        const saved = JSON.parse(window.localStorage.getItem(CLOUD_BOTS_STORAGE_KEY) || '[]');
        if (!Array.isArray(saved)) return [];
        const normalized: SavedCloudBot[] = saved.filter(bot => bot && typeof bot.id === 'string' && RISK_MANAGER_AI_BOTS.some(preset => preset.id === bot.strategyId)).map(bot => ({
            ...bot,
            name: String(bot.name || 'My bot').slice(0, 60),
            marketScope: String(bot.marketScope || 'ALL'),
            stake: String(bot.stake ?? '0.5'),
            ticks: String(bot.ticks ?? '1'),
            takeProfit: String(bot.takeProfit ?? '5'),
            stopLoss: String(bot.stopLoss ?? '30'),
            martingale: String(bot.martingale ?? '2'),
            entryCount: Number(bot.entryCount) || 5,
            recoveryCount: Number(bot.recoveryCount) || 3,
            matchDigitCount: Number(bot.matchDigitCount) || 5,
            virtualLosses: String(bot.virtualLosses ?? '1'),
            trades: Math.max(0, Number(bot.trades) || 0),
            wins: Math.max(0, Number(bot.wins) || 0),
            losses: Math.max(0, Number(bot.losses) || 0),
            profit: Number.isFinite(Number(bot.profit)) ? Number(bot.profit) : 0,
            telegramAlertsEnabled: bot.telegramAlertsEnabled === true,
            recoveryEnabled: bot.recoveryEnabled === true,
            createdAt: Number(bot.createdAt) || Date.now(),
        }));
        const unique = new Map<RiskManagerAIBotId, SavedCloudBot>();
        normalized.forEach(bot => {
            const existing = unique.get(bot.strategyId);
            if (!existing) unique.set(bot.strategyId, bot);
            else unique.set(bot.strategyId, {
                ...existing,
                trades: existing.trades + bot.trades,
                wins: existing.wins + bot.wins,
                losses: existing.losses + bot.losses,
                profit: Number((existing.profit + bot.profit).toFixed(2)),
                createdAt: Math.min(existing.createdAt, bot.createdAt),
            });
        });
        return [...unique.values()];
    } catch {
        return [];
    }
};
const writeSavedCloudBots = (bots: SavedCloudBot[]) => {
    try {
        window.localStorage.setItem(CLOUD_BOTS_STORAGE_KEY, JSON.stringify(bots));
    } catch {
        // Keep the in-memory bot usable if browser storage is full or unavailable.
    }
};
const recordSavedCloudBotTrade = (botId: string | null, profit: number) => {
    if (!botId || typeof window === 'undefined') return readSavedCloudBots();
    const bots = readSavedCloudBots();
    const updated = bots.map(bot => bot.id !== botId ? bot : {
        ...bot,
        trades: bot.trades + 1,
        wins: bot.wins + (profit > 0 ? 1 : 0),
        losses: bot.losses + (profit <= 0 ? 1 : 0),
        profit: Number((bot.profit + profit).toFixed(2)),
    });
    writeSavedCloudBots(updated);
    return updated;
};
const savedBotTelegramAlertsEnabled = (botId: string | null) =>
    botId ? readSavedCloudBots().find(bot => bot.id === botId)?.telegramAlertsEnabled === true : true;
const maskAccountId = (accountId: unknown) => {
    const value = String(accountId || '');
    return value.length > 6 ? `${value.slice(0, 4)}${'*'.repeat(Math.min(value.length - 6, 6))}${value.slice(-2)}` : value;
};

const RobotIcon: React.FC = () => (
    <svg
        className='rm-ai-bots__robot-icon'
        width='20'
        height='20'
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth='2'
        strokeLinecap='round'
        strokeLinejoin='round'
        aria-hidden='true'
    >
        <path d='M12 8V4H8' />
        <rect width='16' height='12' x='4' y='8' rx='2' />
        <path d='M2 14h2' />
        <path d='M20 14h2' />
        <path d='M15 13v2' />
        <path d='M9 13v2' />
    </svg>
);

// Keep the lock across AI Bots unmount/remounts while a real contract is unresolved.
// A full page reload clears it, so traders should check open contracts before restarting.
let virtualBotUnsettledOrder: symbol | null = null;
type SuspendedVirtualRecovery = {
    virtualMode: boolean;
    virtualLosses: number;
    virtualLossesRequired: number;
    stake: number;
    totalPL: number;
};
// Preserve a recovery gate across scanner stops and tab changes in this page session.
const virtualRecoveryByAccount = new Map<string, SuspendedVirtualRecovery>();

// Mirrors a gate into sessionStorage so a reload cannot forget the virtual losses
// the trader still owes, nor reset the configured target to the default.
const persistGate = (accountKey: string, gate: SuspendedVirtualRecovery) => {
    writeVirtualGate(accountKey, {
        virtualLossesRequired: gate.virtualLossesRequired,
        inRecovery: true,
        virtualLosses: gate.virtualLosses,
    });
};

const forgetGate = (accountKey: string) => {
    virtualRecoveryByAccount.delete(accountKey);
    clearVirtualGate(accountKey);
};

const PUBLIC_MAX_LOSS_PER_CYCLE = 2;
const PUBLIC_LOSING_CYCLES_BEFORE_PAUSE = 3;
const PUBLIC_CYCLE_PAUSE_MS = 15 * 60 * 1000;
const COUNT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const RISE_FALL_COUNT_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
// Bot 10 sets a counting window, not a run length, so it needs a different scale.
const DIGIT_WINDOW_OPTIONS = [10, 20, 50, 100, 120, 250, 500, 1000];
const MATCH_DIGIT_COUNT_OPTIONS = [5, 6, 7];

interface LiveMarketSnapshot {
    symbol: string;
    label: string;
    quoteDisplay: string;
    evalResult: AIScannerRowEvaluation;
}

const TradingRuleBox: React.FC<{
    bot: RiskManagerAIBotCard;
    entryCount: number;
    recoveryCount: number;
    matchDigitCount: number;
    disabled: boolean;
    onChangeEntryCount: (n: number) => void;
    onChangeRecoveryCount: (n: number) => void;
    onChangeMatchDigitCount: (n: number) => void;
    recoveryEnabled: boolean;
    onChangeRecoveryEnabled: (enabled: boolean) => void;
}> = ({
    bot,
    entryCount,
    recoveryCount,
    matchDigitCount,
    disabled,
    onChangeEntryCount,
    onChangeRecoveryCount,
    onChangeMatchDigitCount,
    recoveryEnabled,
    onChangeRecoveryEnabled,
}) => {
    const countOptions =
        bot.id === 'rise-fall-ai'
            ? RISE_FALL_COUNT_OPTIONS
            : bot.id === 'top-digit-matches'
              ? DIGIT_WINDOW_OPTIONS
              : COUNT_OPTIONS;

    const renderCountSelect = (value: number, onChange: (n: number) => void, ariaLabel: string) => (
        <select
            className='rm-ai-scanner__rule-select'
            value={value}
            disabled={disabled}
            aria-label={ariaLabel}
            onChange={e => onChange(Number(e.target.value) || 2)}
        >
            {countOptions.map(n => (
                <option key={n} value={n}>
                    {n}
                </option>
            ))}
        </select>
    );

    if (bot.supportsOptionalRecovery && bot.entryRule && bot.recoveryRule) {
        return (
            <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
                <div className='rm-ai-scanner__rule-heading'>PUBLISHED STRATEGY RULE</div>
                <p className='rm-ai-scanner__rule-line'>{bot.entryRule}</p>
                <label className='rm-ai-scanner__recovery-toggle'>
                    <input
                        type='checkbox'
                        checked={recoveryEnabled}
                        disabled={disabled}
                        onChange={event => onChangeRecoveryEnabled(event.target.checked)}
                    />
                    <span>Enable optional recovery (off by default)</span>
                </label>
                {recoveryEnabled && <p className='rm-ai-scanner__rule-line'>{bot.recoveryRule}</p>}
                <p className='rm-ai-scanner__rule-note'>Recovery timeout: {bot.recoveryTimeoutTicks || 200} fresh ticks.</p>
                {bot.implementationNotes && (
                    <details className='rm-ai-bots__assumption-details'>
                        <summary>Risk and implementation notes</summary>
                        <p>{bot.implementationNotes}</p>
                    </details>
                )}
            </div>
        );
    }

    if (bot.id === 'even-odd-ai') {
        return (
            <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
                <div className='rm-ai-scanner__rule-heading'>TRADING RULE</div>
                <p className='rm-ai-scanner__rule-line'>
                    If the last {renderCountSelect(entryCount, onChangeEntryCount, 'Entry digit count')} digits are{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>all Even</span> , then trade{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Odd</span> .
                </p>
                <p className='rm-ai-scanner__rule-line'>
                    Else, if they are <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>all Odd</span> ,
                    then trade <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Even</span> .
                </p>
                <p className='rm-ai-scanner__rule-note'>
                    Otherwise, continue scanning until either condition is confirmed.
                </p>
            </div>
        );
    }

    if (bot.id === 'over4-under5-ai') {
        return (
            <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
                <div className='rm-ai-scanner__rule-heading'>TRADING RULE</div>
                <p className='rm-ai-scanner__rule-line'>
                    If the last {renderCountSelect(entryCount, onChangeEntryCount, 'Entry digit count')} digits are{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>below 4</span> , then trade{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Over 4</span> .
                </p>
                <p className='rm-ai-scanner__rule-line'>
                    Else, if they are <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>above 5</span> ,
                    then trade <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Under 5</span> .
                </p>
                <p className='rm-ai-scanner__rule-note'>
                    Otherwise, continue scanning until either condition is confirmed.
                </p>
            </div>
        );
    }

    if (bot.id === 'top-digit-matches') {
        return (
            <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
                <div className='rm-ai-scanner__rule-heading'>TRADING RULE</div>
                <p className='rm-ai-scanner__rule-line'>
                    Rank this market's digits by how often they appear in the last{' '}
                    {renderCountSelect(entryCount, onChangeEntryCount, 'Counting window')} ticks, then trade{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Matches</span> on the{' '}
                    <select
                        className='rm-ai-scanner__rule-select'
                        value={matchDigitCount}
                        aria-label='Number of Match digits'
                        onChange={e => onChangeMatchDigitCount(Number(e.target.value) || 5)}
                    >
                        {MATCH_DIGIT_COUNT_OPTIONS.map(count => (
                            <option key={count} value={count}>{count}</option>
                        ))}
                    </select>{' '}
                    most frequent digits.
                </p>
                <p className='rm-ai-scanner__rule-note'>
                    One contract per selected digit, each at your chosen stake. Changing this selector while scanning
                    applies to the next batch; contracts already open are unchanged. The ranking is recomputed every
                    cycle from the selected counting window and excludes the newest tick. Ties go to the lower digit.
                    Selecting more digits raises the chance that at least one matches, but increases the total stake
                    for each batch.
                </p>
            </div>
        );
    }

    if (bot.id === 'same-digit-differ') {
        return (
            <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
                <div className='rm-ai-scanner__rule-heading'>TRADING RULE</div>
                <p className='rm-ai-scanner__rule-line'>
                    If a market's last {renderCountSelect(entryCount, onChangeEntryCount, 'Entry digit count')} digits
                    are <span className='rm-ai-scanner__badge rm-ai-scanner__badge--amber'>all the same</span>, then
                    trade <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Differs</span> on that
                    digit.
                </p>
                <p className='rm-ai-scanner__rule-note'>
                    Each market is checked on its own ticks, and every market that qualifies is traded. Only Differs is
                    traded — the bot never buys Match.
                </p>
            </div>
        );
    }

    if (bot.id === 'rise-fall-ai') {
        return (
            <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
                <div className='rm-ai-scanner__rule-heading'>TRADING RULE</div>
                <p className='rm-ai-scanner__rule-line'>
                    If the last {renderCountSelect(entryCount, onChangeEntryCount, 'Run tick count')} ticks form a{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>rising run</span> , then trade{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Fall</span> .
                </p>
                <p className='rm-ai-scanner__rule-line'>
                    Else, if they form a{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>falling run</span> , then trade{' '}
                    <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Rise</span> .
                </p>
                <p className='rm-ai-scanner__rule-note'>
                    Otherwise, continue scanning until either condition is confirmed.
                </p>
            </div>
        );
    }

    const isOver2Primary = bot.id === 'over2-rec-evenodd' || bot.id === 'over2-rec-range';
    const isEvenOddRecovery = ['over2-rec-evenodd', 'under7-rec-evenodd', 'under7-rec-evenodd-virtual'].includes(bot.id);

    return (
        <div className='rm-ai-scanner__rule-box' data-testid='ai-scanner-trading-rule'>
            <div className='rm-ai-scanner__rule-heading'>TRADING RULE</div>
            <p className='rm-ai-scanner__rule-line'>
                If the last {renderCountSelect(entryCount, onChangeEntryCount, 'Entry digit count')} digits are{' '}
                {isOver2Primary ? (
                    <>
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--amber'>below 2</span> , then trade{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Over 2</span> .
                    </>
                ) : (
                    <>
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>above 7</span> , then trade{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Under 7</span> .
                    </>
                )}
            </p>
            <p className='rm-ai-scanner__rule-line'>
                After a loss, if the last{' '}
                {renderCountSelect(recoveryCount, onChangeRecoveryCount, 'Recovery digit count')} digits are{' '}
                {isEvenOddRecovery ? (
                    <>
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>all Even</span> →{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Odd</span> , or{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>all Odd</span> →{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Even</span> .
                    </>
                ) : (
                    <>
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>below 4</span> →{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--green'>Over 4</span> , or{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>above 5</span> →{' '}
                        <span className='rm-ai-scanner__badge rm-ai-scanner__badge--red'>Under 5</span> .
                    </>
                )}
            </p>
            <p className='rm-ai-scanner__rule-note'>
                Resets to initial entry mode and base stake immediately after a {bot.id === 'under7-rec-evenodd-virtual' ? 'real ' : ''}recovery win.
            </p>
            {bot.id === 'under7-rec-evenodd-virtual' && (
                <p className='rm-ai-scanner__rule-note'>
                    After a real loss, simulate recovery signals until the chosen number of virtual losses;
                    virtual wins do not count. Then wait for the next recovery signal to trade real.
                    Virtual results do not change real P/L, recovery mode or stake.
                    Simulation uses subsequent market ticks and may differ from a real contract.
                    Stopping keeps the recovery gate while this page remains open; reloading resets it.
                    Check open contracts before restarting after a reload.
                </p>
            )}
        </div>
    );
};

const CloudTraderSideNav: React.FC<{
    activeSection: 'home' | 'cloud-bots' | 'strategies' | 'history';
    onNavigate: (section: 'home' | 'cloud-bots' | 'strategies' | 'history') => void;
}> = ({ activeSection, onNavigate }) => (
    <aside className='ctai-nav' aria-label='Cloud Trader AI navigation'>
        <div className='ctai-nav__brand'>
            <span className='ctai-nav__brand-mark' aria-hidden='true'><RobotIcon /></span>
            <span>Cloud Trader AI</span>
        </div>
        <nav>
            <button type='button' className={activeSection === 'home' ? 'is-active' : ''} aria-current={activeSection === 'home' ? 'page' : undefined} onClick={() => onNavigate('home')}>
                <svg viewBox='0 0 24 24' aria-hidden='true'><path d='m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z' /></svg><span>Home</span>
            </button>
            <button type='button' className={activeSection === 'cloud-bots' ? 'is-active' : ''} aria-current={activeSection === 'cloud-bots' ? 'page' : undefined} onClick={() => onNavigate('cloud-bots')}>
                <svg viewBox='0 0 24 24' aria-hidden='true'><rect x='4' y='5' width='16' height='14' rx='2' /><path d='M8 9h8M8 13h5' /></svg><span>Cloud Bots</span>
            </button>
            <button type='button' className={activeSection === 'strategies' ? 'is-active' : ''} aria-current={activeSection === 'strategies' ? 'page' : undefined} onClick={() => onNavigate('strategies')}>
                <svg viewBox='0 0 24 24' aria-hidden='true'><circle cx='12' cy='12' r='8.5' /><path d='m14.8 9.2-1.7 4-3.9 1.6 1.7-3.9z' /></svg><span>Strategies</span>
            </button>
            <button type='button' className={activeSection === 'history' ? 'is-active' : ''} aria-current={activeSection === 'history' ? 'page' : undefined} onClick={() => onNavigate('history')}>
                <svg viewBox='0 0 24 24' aria-hidden='true'><path d='M3 12a9 9 0 1 0 2.4-6.1L3 8' /><path d='M3 3v5h5M12 7v5l3 2' /></svg><span>History</span>
            </button>
        </nav>
    </aside>
);

const AIBots = observer(() => {
    const { client, journal, transactions, summary_card, run_panel } = useStore();
    const currency = client?.currency || 'USD';

    const [selectedBotId, setSelectedBotId] = useState<RiskManagerAIBotId | null>(null);
    const [activeSection, setActiveSection] = useState<'home' | 'cloud-bots' | 'strategies' | 'history'>('home');
    const [cloudBotStatusFilter, setCloudBotStatusFilter] = useState<'all' | 'running' | 'stopped'>('all');
    const [isStrategyWorkspaceOpen, setIsStrategyWorkspaceOpen] = useState(false);
    const [savedCloudBots, setSavedCloudBots] = useState<SavedCloudBot[]>(readSavedCloudBots);
    const [botNameInput, setBotNameInput] = useState('');
    const [activeSavedBotId, setActiveSavedBotId] = useState<string | null>(null);
    const [pendingAutoStartId, setPendingAutoStartId] = useState<string | null>(null);
    const [cloudBotSearch, setCloudBotSearch] = useState('');
    const [selectedSavedBotDetailsId, setSelectedSavedBotDetailsId] = useState<string | null>(null);
    const [savedBotDetailsTab, setSavedBotDetailsTab] = useState<'overview' | 'trades' | 'how' | 'settings'>('settings');
    const [openTelegramSettingsFromBot, setOpenTelegramSettingsFromBot] = useState(false);
    const selectedBot = useMemo(
        () => RISK_MANAGER_AI_BOTS.find(b => b.id === selectedBotId) || null,
        [selectedBotId]
    );
    const [strategyFilter, setStrategyFilter] = useState<'all' | 'digits' | 'price' | 'multi'>('all');
    const [strategySearch, setStrategySearch] = useState('');
    const [recoveryEnabled, setRecoveryEnabled] = useState(false);
    const visibleStrategies = useMemo(() => {
        const query = strategySearch.trim().toLowerCase();
        return RISK_MANAGER_AI_BOTS.filter(bot => {
            const category = getStrategyCategory(bot);
            const matchesFilter = strategyFilter === 'all' || category === strategyFilter;
            const matchesSearch =
                !query || `${bot.title} ${bot.description}`.toLowerCase().includes(query);
            return matchesFilter && matchesSearch;
        });
    }, [strategyFilter, strategySearch]);

    const [entryCount, setEntryCount] = useState(5);
    const [matchDigitCount, setMatchDigitCount] = useState(5);
    const [recoveryCount, setRecoveryCount] = useState(3);
    const [marketScope, setMarketScope] = useState<string>('ALL');
    const [stakeInput, setStakeInput] = useState('0.5');
    const [ticksInput, setTicksInput] = useState('1');
    const [takeProfitInput, setTakeProfitInput] = useState('5');
    const [stopLossInput, setStopLossInput] = useState('30');
    const [martingaleInput, setMartingaleInput] = useState('2');
    const [virtualLossesInput, setVirtualLossesInput] = useState('1');

    const [isRunning, setIsRunning] = useState(false);
    const [inRecovery, setInRecovery] = useState(false);
    const [virtualMode, setVirtualMode] = useState(false);
    const [owedVirtualLosses, setOwedVirtualLosses] = useState(0);
    const [isExecutingTrade, setIsExecutingTrade] = useState(false);
    const [totalPL, setTotalPL] = useState(0);
    const [footerMessage, setFooterMessage] = useState('Scanner idle — configure setup and start scanning.');
    const [tickVersion, setTickVersion] = useState(0);

    const runningRef = useRef(false);
    const inFlightRef = useRef(false);
    const inRecoveryRef = useRef(false);
    const virtualModeRef = useRef(false);
    const virtualLossesRef = useRef(0);
    const virtualLossesEditedRef = useRef(false);
    const virtualTradeRef = useRef<VirtualRecoveryTrade | null>(null);
    const virtualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // An unresolved real order must not be duplicated by stopping and restarting.
    const runGenerationRef = useRef(0);
    const runningAccountRef = useRef('');
    const currentStakeRef = useRef(0.5);
    const totalPLRef = useRef(0);
    const recoveryStartedAtRef = useRef(0);
    const publicCycleLossesRef = useRef(0);
    const publicCyclePLRef = useRef(0);
    const publicRiskPauseUntilRef = useRef(0);
    const publicWaitUntilTimeRef = useRef(0);
    const publicWaitFromTickRef = useRef(0);
    const publicWaitSymbolRef = useRef('');
    const lastFiredEpochBySymbolRef = useRef<Record<string, number>>({});
    // Bot 09 opens one contract per qualifying market; while any is still open a
    // restart would trade on top of an unsettled position.
    const openParallelLegsRef = useRef(0);

    // Restore a gate the previous page load left behind (same account) so a reload
    // cannot reset the target to 1 or forget a partially-completed virtual gate.
    const hydrateVirtualGate = useCallback(() => {
        const accountKey = configRef.current.accountKey;
        if (!accountKey || virtualRecoveryByAccount.has(accountKey)) return;
        const stored = readVirtualGate(accountKey);
        // A stored *target* is not a recovery gate: only `inRecovery` records carry
        // virtual losses still owed. Treating a bare target as a gate made the bot
        // believe a recovery was already running and skip its first entry.
        if (!stored || !stored.inRecovery) return;
        virtualRecoveryByAccount.set(accountKey, {
            virtualMode: stored.virtualLosses < stored.virtualLossesRequired,
            virtualLosses: stored.virtualLosses,
            virtualLossesRequired: stored.virtualLossesRequired,
            stake: 0,
            totalPL: 0,
        });
    }, []);

    const configRef = useRef({
        selectedBotId: null as RiskManagerAIBotId | null,
        hasRecovery: false,
        entryCount: 5,
        matchDigitCount: 5,
        recoveryCount: 3,
        marketScope: 'ALL',
        baseStake: 0.5,
        durationTicks: 1,
        takeProfit: 5,
        stopLoss: 30,
        martingale: 2,
        virtualLossesRequired: 1,
        currency: 'USD',
        accountKey: '',
        savedBotId: null as string | null,
    });

    configRef.current = {
        selectedBotId,
        hasRecovery: selectedBot?.supportsOptionalRecovery ? recoveryEnabled : Boolean(selectedBot?.hasRecovery),
        entryCount,
        matchDigitCount,
        recoveryCount,
        marketScope,
        baseStake: Math.max(0.35, Number(stakeInput) || 0.5),
        durationTicks: Math.max(1, Math.min(10, Math.round(Number(ticksInput) || 1))),
        takeProfit: Math.max(0.5, Number(takeProfitInput) || 5),
        stopLoss: Math.max(0.5, Number(stopLossInput) || 30),
        martingale: Math.max(1, Number(martingaleInput) || 2),
        virtualLossesRequired: Number(virtualLossesInput),
        currency,
        accountKey: String(client?.loginid || (api_base as any)?.account_info?.loginid ||
            (typeof window !== 'undefined' ? window.localStorage?.getItem('active_loginid') : '') || ''),
        savedBotId: activeSavedBotId,
    };

    const stopScannerInternal = useCallback((reason?: string) => {
        runningRef.current = false;
        runGenerationRef.current += 1;
        inFlightRef.current = false;
        virtualModeRef.current = false;
        virtualTradeRef.current = null;
        if (virtualTimerRef.current) clearTimeout(virtualTimerRef.current);
        virtualTimerRef.current = null;
        setVirtualMode(false);
        setIsRunning(false);
        setIsExecutingTrade(false);
        setActiveSavedBotId(null);
        if (reason) {
            setFooterMessage(reason);
        }
    }, []);

    // Bot 09 runs on its own board (all ten volatility indices); every other
    // preset keeps the original scanner list. One source of truth for the page.
    const activeMarkets = useMemo(() => marketsForBot(selectedBotId), [selectedBotId]);

    const handleCreateCloudBot = () => {
        if (!selectedBot) return;
        const name = botNameInput.trim();
        if (!name) {
            setFooterMessage('Enter a name for your bot before creating it.');
            return;
        }
        const existingBot = savedCloudBots.find(bot => bot.id === activeSavedBotId);
        const savedBot: SavedCloudBot = {
            id: existingBot?.id || `bot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name,
            strategyId: selectedBot.id,
            marketScope,
            stake: stakeInput,
            ticks: ticksInput,
            takeProfit: takeProfitInput,
            stopLoss: stopLossInput,
            martingale: martingaleInput,
            entryCount,
            recoveryCount,
            matchDigitCount,
            virtualLosses: virtualLossesInput,
            trades: existingBot?.trades ?? 0,
            wins: existingBot?.wins ?? 0,
            losses: existingBot?.losses ?? 0,
            profit: existingBot?.profit ?? 0,
            telegramAlertsEnabled: existingBot?.telegramAlertsEnabled ?? true,
            recoveryEnabled: selectedBot.supportsOptionalRecovery ? recoveryEnabled : existingBot?.recoveryEnabled,
            createdAt: existingBot?.createdAt ?? Date.now(),
        };
        const updatedBots = existingBot
            ? savedCloudBots.map(bot => bot.id === existingBot.id ? savedBot : bot)
            : [savedBot, ...savedCloudBots];
        writeSavedCloudBots(updatedBots);
        setSavedCloudBots(updatedBots);
        void syncSavedBotWithRunner(savedBot).then(result => {
            if (!result.ok) setFooterMessage(`Saved in this browser. Persistent Telegram controls were not synced: ${result.error}`);
        });
        setActiveSavedBotId(null);
        setActiveSection('cloud-bots');
        setIsStrategyWorkspaceOpen(false);
    };

    const handleDeleteCloudBot = (botId: string) => {
        if (activeSavedBotId === botId && isRunning) {
            setFooterMessage('Stop this bot before removing it.');
            return;
        }
        const updatedBots = savedCloudBots.filter(bot => bot.id !== botId);
        writeSavedCloudBots(updatedBots);
        setSavedCloudBots(updatedBots);
        if (selectedSavedBotDetailsId === botId) {
            void syncSavedBotWithRunner(null, true).then(result => {
                if (!result.ok) setFooterMessage(`Bot removed locally. Clear the server-side selection from Cloud Trader settings: ${result.error}`);
            });
        }
    };

    const handleShowSavedBotDetails = (savedBot: SavedCloudBot) => {
        setSelectedSavedBotDetailsId(savedBot.id);
        setSavedBotDetailsTab('overview');
        setActiveSection('cloud-bots');
        setIsStrategyWorkspaceOpen(false);
    };

    const handleUpdateSavedCloudBot = (botId: string, patch: Partial<SavedCloudBot>) => {
        if (isRunning && activeSavedBotId === botId) return;
        const updatedBots = savedCloudBots.map(bot => bot.id === botId ? { ...bot, ...patch } : bot);
        writeSavedCloudBots(updatedBots);
        setSavedCloudBots(updatedBots);
        if (selectedSavedBotDetailsId === botId) {
            const selected = updatedBots.find(bot => bot.id === botId);
            if (selected) void syncSavedBotWithRunner(selected).then(result => {
                if (!result.ok) setFooterMessage(`Settings saved locally. Persistent Telegram controls were not synced: ${result.error}`);
            });
        }
    };

    const handleToggleSavedBotTelegram = (botId: string, enabled: boolean) => {
        const updatedBots = savedCloudBots.map(bot => bot.id === botId ? { ...bot, telegramAlertsEnabled: enabled } : bot);
        writeSavedCloudBots(updatedBots);
        setSavedCloudBots(updatedBots);
    };

    const handleConnectTelegramFromSavedBot = () => {
        setSelectedSavedBotDetailsId(null);
        setOpenTelegramSettingsFromBot(true);
        setActiveSection('home');
        setIsStrategyWorkspaceOpen(false);
    };

    const handleOpenSavedCloudBot = (savedBot: SavedCloudBot, shouldStart = true, openEditor = false) => {
        if (isRunning) {
            setFooterMessage('Stop the running bot before switching to another saved bot.');
            return;
        }
        if (savedBot.strategyId === 'under7-rec-evenodd-virtual') {
            hydrateVirtualGate();
            const gate = virtualRecoveryByAccount.get(configRef.current.accountKey);
            const storedGate = readVirtualGate(configRef.current.accountKey);
            const required = gate?.virtualLossesRequired ?? storedGate?.virtualLossesRequired;
            if (required) savedBot = { ...savedBot, virtualLosses: String(required) };
        }
        const preset = RISK_MANAGER_AI_BOTS.find(bot => bot.id === savedBot.strategyId);
        if (!preset) return;
        void syncSavedBotWithRunner(savedBot).then(result => {
            if (!result.ok) setFooterMessage(`Selected for this browser only. Telegram runner sync failed: ${result.error}`);
        });
        stopScannerInternal();
        setSelectedBotId(savedBot.strategyId);
        setActiveSavedBotId(savedBot.id);
        setSelectedSavedBotDetailsId(savedBot.id);
        setSavedBotDetailsTab(openEditor ? 'settings' : 'overview');
        setActiveSection(openEditor ? 'strategies' : 'cloud-bots');
        setIsStrategyWorkspaceOpen(openEditor);
        setBotNameInput(savedBot.name);
        setMarketScope(marketsForBot(savedBot.strategyId).some(market => market.symbol === savedBot.marketScope) || savedBot.marketScope === 'ALL' ? savedBot.marketScope : 'ALL');
        setStakeInput(savedBot.stake);
        setTicksInput(savedBot.ticks);
        setTakeProfitInput(savedBot.takeProfit);
        setStopLossInput(savedBot.stopLoss);
        setMartingaleInput(savedBot.martingale);
        setEntryCount(savedBot.entryCount);
        setRecoveryCount(savedBot.recoveryCount);
        setMatchDigitCount(savedBot.matchDigitCount);
        setVirtualLossesInput(savedBot.virtualLosses);
        setRecoveryEnabled(Boolean(savedBot.recoveryEnabled));
        recoveryStartedAtRef.current = 0;
        publicCycleLossesRef.current = 0;
        publicCyclePLRef.current = 0;
        publicRiskPauseUntilRef.current = 0;
        publicWaitUntilTimeRef.current = 0;
        publicWaitFromTickRef.current = 0;
        publicWaitSymbolRef.current = '';
        setInRecovery(false);
        inRecoveryRef.current = false;
        setPendingAutoStartId(shouldStart ? savedBot.id : null);
    };

    const handleOpenBot = (bot: RiskManagerAIBotCard) => {
        const existingBot = savedCloudBots.find(saved => saved.strategyId === bot.id);
        if (existingBot) {
            handleOpenSavedCloudBot(existingBot, false);
            setFooterMessage('This strategy already has a saved bot. Reopened it instead of creating a duplicate.');
            return;
        }
        stopScannerInternal();
        const nextId = `bot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        let virtualLossTarget = 1;
        if (bot.id === 'under7-rec-evenodd-virtual') {
            hydrateVirtualGate();
            const stored = readVirtualGate(configRef.current.accountKey);
            const savedGate = virtualRecoveryByAccount.get(configRef.current.accountKey);
            virtualLossTarget = savedGate?.virtualLossesRequired ?? stored?.virtualLossesRequired ?? 1;
            setOwedVirtualLosses(savedGate && savedGate.virtualLosses < virtualLossTarget ? savedGate.virtualLosses : 0);
        }
        const startingScope = marketScope !== 'ALL' && marketsForBot(bot.id).some(market => market.symbol === marketScope) ? marketScope : 'ALL';
        const savedBot: SavedCloudBot = {
            id: nextId,
            name: bot.title,
            strategyId: bot.id,
            marketScope: startingScope,
            stake: '0.5',
            ticks: '1',
            takeProfit: '5',
            stopLoss: '30',
            martingale: '2',
            entryCount: bot.defaultEntryCount,
            recoveryCount: bot.defaultRecoveryCount,
            matchDigitCount: 5,
            virtualLosses: String(virtualLossTarget),
            trades: 0,
            wins: 0,
            losses: 0,
            profit: 0,
            telegramAlertsEnabled: true,
            recoveryEnabled: false,
            createdAt: Date.now(),
        };
        const updatedBots = [savedBot, ...savedCloudBots];
        writeSavedCloudBots(updatedBots);
        setSavedCloudBots(updatedBots);
        void syncSavedBotWithRunner(savedBot).then(result => {
            if (!result.ok) setFooterMessage(`Bot saved in this browser. Persistent Telegram controls were not synced: ${result.error}`);
        });
        setSelectedBotId(bot.id);
        setRecoveryEnabled(false);
        recoveryStartedAtRef.current = 0;
        publicCycleLossesRef.current = 0;
        publicCyclePLRef.current = 0;
        publicRiskPauseUntilRef.current = 0;
        publicWaitUntilTimeRef.current = 0;
        publicWaitFromTickRef.current = 0;
        publicWaitSymbolRef.current = '';
        setInRecovery(false);
        inRecoveryRef.current = false;
        setSelectedSavedBotDetailsId(savedBot.id);
        setSavedBotDetailsTab('overview');
        setActiveSavedBotId(savedBot.id);
        setBotNameInput(savedBot.name);
        setMarketScope(savedBot.marketScope);
        setStakeInput(savedBot.stake);
        setTicksInput(savedBot.ticks);
        setTakeProfitInput(savedBot.takeProfit);
        setStopLossInput(savedBot.stopLoss);
        setMartingaleInput(savedBot.martingale);
        setEntryCount(savedBot.entryCount);
        setRecoveryCount(savedBot.recoveryCount);
        setMatchDigitCount(savedBot.matchDigitCount);
        setVirtualLossesInput(savedBot.virtualLosses);
        setInRecovery(false);
        inRecoveryRef.current = false;
        setTotalPL(0);
        totalPLRef.current = 0;
        setFooterMessage('Bot created and paused. Review its overview or edit settings before starting.');
        setActiveSection('cloud-bots');
        setIsStrategyWorkspaceOpen(false);
        setPendingAutoStartId(null);
    };

    /**
     * Clears the recovery gate for this account. Needed when a reload interrupted a
     * real trade and the trader has confirmed there is no open contract: otherwise
     * the restored gate would keep simulating forever with no way out.
     */
    const handleClearVirtualGate = () => {
        const accountKey = configRef.current.accountKey;
        if (!accountKey) return;
        forgetGate(accountKey);
        virtualLossesRef.current = 0;
        virtualModeRef.current = false;
        inRecoveryRef.current = false;
        virtualLossesEditedRef.current = false;
        setOwedVirtualLosses(0);
        setVirtualMode(false);
        setInRecovery(false);
        setVirtualLossesInput(String(configRef.current.virtualLossesRequired));
        setFooterMessage('Virtual gate cleared for this account. The next signal trades for real.');
    };

    const handleBackToStrategies = () => {
        stopScannerInternal('Scanner stopped.');
        setActiveSection('strategies');
        setIsStrategyWorkspaceOpen(false);
        setSelectedBotId(null);
    };

    const attemptAutoTradeOnTick = useCallback(
        async (sym: string, latestTick?: { t: number; price: number }) => {
            if (!runningRef.current || inFlightRef.current) return;
            const cfg = configRef.current;
            if (!cfg.selectedBotId) return;
            if (cfg.selectedBotId === 'under7-rec-evenodd-virtual' && cfg.accountKey !== runningAccountRef.current) {
                stopScannerInternal('Account changed. Scanner stopped; check your account before restarting.');
                return;
            }
            if (cfg.marketScope !== 'ALL' && cfg.marketScope !== sym) return;

            const rawTicks = derivBus.getTicks(sym);
            if (!rawTicks.length) return;
            const pipSize = derivBus.getPipSize(sym);

            const selectedPreset = RISK_MANAGER_AI_BOTS.find(bot => bot.id === cfg.selectedBotId);
            if (selectedPreset?.supportsOptionalRecovery && publicRiskPauseUntilRef.current > Date.now()) {
                const remainingMinutes = Math.ceil((publicRiskPauseUntilRef.current - Date.now()) / 60000);
                setFooterMessage(`Risk pause active after ${PUBLIC_LOSING_CYCLES_BEFORE_PAUSE} losing cycles · resumes in about ${remainingMinutes} minute(s).`);
                return;
            }
            if (selectedPreset?.supportsOptionalRecovery && publicRiskPauseUntilRef.current > 0) {
                publicRiskPauseUntilRef.current = 0;
                publicCycleLossesRef.current = 0;
                publicCyclePLRef.current = 0;
                currentStakeRef.current = cfg.baseStake;
                setFooterMessage('Risk pause complete · returning to base stake and initial signals.');
            }
            if (selectedPreset?.supportsOptionalRecovery && publicWaitUntilTimeRef.current > Date.now()) {
                setFooterMessage('Recovery cooldown active · waiting 60 seconds before the next signal.');
                return;
            }
            if (selectedPreset?.supportsOptionalRecovery && publicWaitFromTickRef.current > 0) {
                const waitTicks = derivBus.getTicks(publicWaitSymbolRef.current).filter(tick => tick.t > publicWaitFromTickRef.current).length;
                if (waitTicks < 5) {
                    setFooterMessage(`Initial trade cooldown · waiting for ${5 - waitTicks} more fresh tick(s).`);
                    return;
                }
                publicWaitFromTickRef.current = 0;
                publicWaitSymbolRef.current = '';
            }
            if (cfg.hasRecovery && selectedPreset?.supportsOptionalRecovery && recoveryStartedAtRef.current > 0) {
                const recoveryTimeout = selectedPreset.recoveryTimeoutTicks || 200;
                const freshTickCount = rawTicks.filter(tick => tick.t > recoveryStartedAtRef.current).length;
                if (freshTickCount >= recoveryTimeout) {
                    recoveryStartedAtRef.current = 0;
                    currentStakeRef.current = cfg.baseStake;
                    inRecoveryRef.current = false;
                    setInRecovery(false);
                    publicCyclePLRef.current = 0;
                    publicCycleLossesRef.current += 1;
                    if (publicCycleLossesRef.current >= PUBLIC_LOSING_CYCLES_BEFORE_PAUSE) {
                        publicRiskPauseUntilRef.current = Date.now() + PUBLIC_CYCLE_PAUSE_MS;
                        setFooterMessage(`Recovery timed out · Risk pause active after ${PUBLIC_LOSING_CYCLES_BEFORE_PAUSE} losing cycles for 15 minutes.`);
                    } else {
                        setFooterMessage(`Recovery timed out after ${recoveryTimeout} fresh ticks · Returning to initial signals.`);
                    }
                    return;
                }
            }

            const latestEpoch = latestTick?.t ?? rawTicks[rawTicks.length - 1]?.t ?? 0;
            if (latestEpoch && lastFiredEpochBySymbolRef.current[sym] === latestEpoch) return;

            const evalResult = evaluateAIScannerMarket({
                botId: cfg.selectedBotId,
                rawTicks,
                pipSize,
                entryCount: cfg.entryCount,
                recoveryCount: cfg.recoveryCount,
                inRecovery: inRecoveryRef.current,
                recoveryStartedAt: recoveryStartedAtRef.current,
                matchDigitCount: cfg.matchDigitCount,
            });

            // Bot 09 judges each market on its own recent digits. When a market's
            // last N digits are all the same it buys Differs there — and because
            // every qualifying market is traded, the whole board is re-scanned to
            // collect them all rather than deciding from `sym` alone.
            const isSameDigitBot = cfg.selectedBotId === 'same-digit-differ';
            // Bot 10 buys the selected five, six, or seven Matches on ONE market. Bot 09 buys one contract on
            // each qualifying market. Both reuse the parallel/aggregate settlement
            // path below, but they build their legs differently.
            const isTopDigitBot = cfg.selectedBotId === 'top-digit-matches';
            // Every other preset keeps the per-market signal exactly as evaluated.
            let signalContract = isSameDigitBot
                ? (undefined as 'DIGITDIFF' | undefined)
                : evalResult.contractType;
            let signalBarrier: number | undefined = evalResult.barrier;
            let signalLabel = evalResult.actionLabel;
            let signalSymbol = sym;
            let firingSymbols: string[] = [sym];
            const signalsBySymbol: Record<string, { digit: number }> = {};
            // A leg is a single contract to buy. Bot 09 leaves this empty and keeps
            // using its per-market `signalsBySymbol`; Bot 10 fills it with five legs
            // that share one symbol, which is why a leg is identified by position
            // rather than by symbol.
            let legSignals: { symbol: string; contractType: AIScannerContractType; barrier?: number; position: number }[] = [];

            if (isSameDigitBot) {
                if (!evalResult.matched || !evalResult.contractType) return;
                const board = evaluateSameDigitMarkets({
                    symbols: activeMarkets.map(m => m.symbol),
                    // Call through the instance: passing `derivBus.getTicks`
                    // directly detaches the method, so `this` is undefined inside
                    // it and every evaluation threw before a trade could be placed.
                    getTicks: (symbol: string) => derivBus.getTicks(symbol),
                    getPipSize: (symbol: string) => derivBus.getPipSize(symbol),
                    count: cfg.entryCount,
                });
                // Respect the market scope: a scoped bot only ever trades that market.
                const inScope = board.matches.filter(
                    m => cfg.marketScope === 'ALL' || m.symbol === cfg.marketScope
                );
                if (!inScope.length) return;
                for (const match of inScope) signalsBySymbol[match.symbol] = { digit: match.digit };
                firingSymbols = inScope.map(m => m.symbol);
                const first = inScope[0];
                const decided = sameDigitSignal(first);
                signalContract = decided.contractType;
                signalBarrier = decided.barrier;
                signalLabel = decided.actionLabel;
                // The trade the triggering market receives is its own signal.
                signalSymbol = firingSymbols.includes(sym) ? sym : first.symbol;
            }

            if (isTopDigitBot) {
                if (!evalResult.matched || !evalResult.legs?.length) return;
                // One leg per ranked digit, all on the triggering market.
                legSignals = evalResult.legs.map((leg, position) => ({
                    symbol: sym,
                    contractType: leg.contractType,
                    barrier: leg.barrier,
                    position,
                }));
                firingSymbols = [sym];
                signalLabel = `Trade Match on ${evalResult.legs.map(leg => leg.barrier).join(', ')}`;
                signalSymbol = sym;
            }

            if (!legSignals.length && !signalContract) return;

            const marketMeta = activeMarkets.find(m => m.symbol === signalSymbol);
            const marketLabel = marketMeta?.label || signalSymbol;
            const stakeToUse = Math.max(0.35, Number(currentStakeRef.current.toFixed(2)));
            const isPublicPreset = Boolean(selectedPreset?.supportsOptionalRecovery);
            if (isPublicPreset && stakeToUse > PUBLIC_MAX_LOSS_PER_CYCLE) {
                setFooterMessage(`No order: stake ${stakeToUse.toFixed(2)} exceeds the ${PUBLIC_MAX_LOSS_PER_CYCLE}-unit maximum loss per cycle.`);
                return;
            }
            const isVirtualBot = cfg.selectedBotId === 'under7-rec-evenodd-virtual';

            // Single source of truth: a real order is allowed only once the required
            // virtual losses are on record. `virtualModeRef` is recomputed here so a
            // stale boolean, a restored flag or a target change can never bypass the
            // gate — that is what let Bot 08 buy real before its virtual losses.
            if (isVirtualBot) {
                const gate = {
                    inRecovery: inRecoveryRef.current,
                    virtualLosses: virtualLossesRef.current,
                    required: cfg.virtualLossesRequired,
                };
                const required = normalizeVirtualTarget(gate.required);
                if (!canPlaceRealOrder(true, gate)) {
                    // Hold the real order and fall through to the virtual simulation
                    // below, which books this signal as a virtual trade.
                    virtualModeRef.current = true;
                    const blockedMessage = getGateBlockedMessage(gate);
                    setFooterMessage(blockedMessage);
                    if (gate.virtualLosses < required) {
                        journal?.pushMessage?.(blockedMessage, MessageTypes.NOTIFY, '');
                    }
                } else if (gate.virtualLosses >= required) {
                    // Gate satisfied: this signal is the next real trade.
                    virtualModeRef.current = false;
                }
            }

            if (isVirtualBot && virtualModeRef.current) {
                // Use the same scanner and tick duration, but never call the buy API.
                if (
                    !latestEpoch || !Number.isFinite(latestEpoch) ||
                    !Number.isFinite(latestTick?.price ?? rawTicks[rawTicks.length - 1]?.price) ||
                    !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10 ||
                    !['DIGITEVEN', 'DIGITODD'].includes(evalResult.contractType)
                ) {
                    stopScannerInternal('Cannot safely simulate this recovery signal. Scanner stopped.');
                    return;
                }
                inFlightRef.current = true;
                setIsExecutingTrade(true);
                lastFiredEpochBySymbolRef.current[sym] = latestEpoch;
                virtualTradeRef.current = {
                    symbol: sym, marketLabel, contractType: evalResult.contractType as VirtualRecoveryContract,
                    pipSize, ticksRemaining: cfg.durationTicks, lastTickTime: latestEpoch,
                    entrySpot: latestTick?.price ?? rawTicks[rawTicks.length - 1].price,
                    currency: cfg.currency,
                };
                const message = `[VIRTUAL] Simulating ${evalResult.actionLabel.replace('Trade ', '')} on ${marketLabel} for ${cfg.durationTicks} tick(s) · ${virtualLossesRef.current}/${cfg.virtualLossesRequired} virtual losses. No contract purchased.`;
                setFooterMessage(message);
                journal?.pushMessage?.(message, MessageTypes.NOTIFY, '');
                virtualTimerRef.current = setTimeout(() => {
                    if (virtualTradeRef.current) {
                        stopScannerInternal('Virtual trade timed out without enough live ticks. Scanner stopped; no real trade placed.');
                    }
                }, 90000);
                return;
            }

            const wasRecoveryTrade = inRecoveryRef.current;
            const orderGeneration = runGenerationRef.current;
            const orderPriorPL = totalPLRef.current;
            const realOrderToken = isVirtualBot ? Symbol('ai-virtual-real-order') : null;
            if (realOrderToken) virtualBotUnsettledOrder = realOrderToken;
            inFlightRef.current = true;
            setIsExecutingTrade(true);
            if (latestEpoch) {
                // Mark both the market that ticked and the one being traded, so a
                // bot 09 trade on another market cannot re-fire off the same tick.
                lastFiredEpochBySymbolRef.current[sym] = latestEpoch;
                lastFiredEpochBySymbolRef.current[signalSymbol] = latestEpoch;
            }
            setFooterMessage(
                firingSymbols.length > 1
                    ? `Executing Differs on ${firingSymbols.length} markets (${cfg.currency} ${(stakeToUse * firingSymbols.length).toFixed(2)} total at risk)…`
                    : `Executing ${signalLabel} on ${marketLabel} (${cfg.currency} ${stakeToUse.toFixed(2)})…`
            );

            let settledHandled = false;
            let safetyTimer: ReturnType<typeof setTimeout> | undefined;

            // Bot 09 fires one Differs contract per qualifying market in the same
            // scan, so several contracts are open at once. Each leg settles on its
            // own, but take profit, martingale and the scanner lock stay aggregate:
            // the session is only finished once every leg has settled.
            // Every contract this scan buys, in one list. Bot 09 contributes one
            // leg per qualifying market; Bot 10 contributes five legs on one
            // market. Keying by position (not symbol) is what lets several legs
            // share a symbol without one settlement cancelling the others.
            const settledLegs =
                legSignals.length > 0
                    ? legSignals
                    : firingSymbols.map((symbol, position) => ({
                          symbol,
                          contractType: signalContract!,
                          barrier: signalsBySymbol[symbol]?.digit ?? signalBarrier,
                          position,
                      }));
            const parallelSettlements = settledLegs.length > 1;
            const legKey = (leg: { symbol: string; position?: number }, index?: number) =>
                `${leg.symbol}#${leg.position ?? index ?? 0}`;
            const legState: Record<string, { settled: boolean; timer?: ReturnType<typeof setTimeout> }> = {};
            let remainingLegs = settledLegs.length;
            let parallelStopReason: string | null = null;
            // Why a buy was refused. Shown to the trader instead of failing silently.
            const legErrors: string[] = [];
            // Counted separately from the deduplicated messages, so "how many
            // contracts actually opened" stays correct when several legs are
            // refused for the same reason.
            let refusedLegs = 0;

            // `opened` is false when Deriv refused the buy: no money moved, so the
            // result must not touch the P/L, the stake or the win/loss count.
            const notifyContractPurchased = (purchase: {
                contractId: number; buyPrice: number; payout: number; contractType: string;
                barrier?: number | string; duration: number; currency: string; symbol: string; longcode: string;
            }, symbol: string) => {
                const telegramMarket = activeMarkets.find(market => market.symbol === symbol)?.label || symbol;
                sendCloudTraderTelegramAlert('trade-purchased', {
                    strategy: RISK_MANAGER_AI_BOTS.find(bot => bot.id === cfg.selectedBotId)?.title || 'Cloud Trader AI strategy',
                    market: telegramMarket,
                    contract: purchase.contractType,
                    barrier: purchase.barrier,
                    duration: purchase.duration,
                    stake: purchase.buyPrice,
                    payout: purchase.payout,
                    currency: purchase.currency,
                    account: client?.is_virtual ? 'DEMO' : 'REAL',
                    contractId: purchase.contractId,
                }, savedBotTelegramAlertsEnabled(cfg.savedBotId));
            };

            const notifyContractSettled = (poc: any, profit: number, symbol: string, key = '') => {
                if (!Number.isFinite(Number(poc?.profit))) return;
                const contractId = String(poc?.contract_id || key || Date.now());
                const daily = recordCloudTraderDailyResult(contractId, profit);
                const telegramMarket = activeMarkets.find(market => market.symbol === symbol)?.label || symbol;
                sendCloudTraderTelegramAlert('trade-settled', {
                    strategy: RISK_MANAGER_AI_BOTS.find(bot => bot.id === cfg.selectedBotId)?.title || 'Cloud Trader AI strategy',
                    market: telegramMarket,
                    contract: String(poc?.contract_type || signalContract || 'Trade'),
                    barrier: poc?.barrier ?? signalBarrier,
                    duration: Number(poc?.tick_count || cfg.durationTicks),
                    contractId,
                    stake: Number(poc?.buy_price ?? stakeToUse),
                    payout: Number(poc?.payout ?? 0),
                    profit,
                    currency: String(poc?.currency || cfg.currency),
                    exitSpot: String(poc?.exit_spot_display_value ?? poc?.exit_tick_display_value ?? poc?.exit_spot ?? poc?.exit_tick ?? ''),
                    account: client?.is_virtual ? 'DEMO' : 'REAL',
                    ...daily,
                }, savedBotTelegramAlertsEnabled(cfg.savedBotId));
            };

            const finalizeSettlement = (profit: number, legSymbol = signalSymbol, opened = true, key = '', poc: any = {}) => {
                if (parallelSettlements) {
                    // No leg may settle twice: a duplicate terminal update or a late
                    // timer must never count the same money again.
                    const leg = legState[key || legSymbol];
                    if (!leg || leg.settled) return;
                    leg.settled = true;
                    if (leg.timer) clearTimeout(leg.timer);
                    remainingLegs -= 1;
                    openParallelLegsRef.current = Math.max(0, openParallelLegsRef.current - 1);

                    // A refused buy is not a loss and never moves the stake.
                    if (opened) {
                        setSavedCloudBots(recordSavedCloudBotTrade(cfg.savedBotId, profit));
                        notifyContractSettled(poc, profit, legSymbol, key);
                        const nextPL = Number((totalPLRef.current + profit).toFixed(2));
                        totalPLRef.current = nextPL;
                        setTotalPL(nextPL);

                        // Stop loss is checked on every leg and acted on at once, so a
                        // breach stops the bot even while other contracts are open. A
                        // later winning leg must never ease that worst case.
                        if (!parallelStopReason && nextPL <= -Math.abs(cfg.stopLoss)) {
                            parallelStopReason = `Stop loss reached: ${nextPL.toFixed(2)}`;
                            inRecoveryRef.current = false;
                            setInRecovery(false);
                            stopScannerInternal(parallelStopReason);
                            triggerTpSlModal({
                                type: 'sl',
                                amount: nextPL,
                                currency: cfg.currency,
                                source: 'ai-bots',
                            });
                            return;
                        }
                        if (parallelStopReason) return;
                    }

                    if (remainingLegs > 0) {
                        if (opened) {
                            setFooterMessage(
                                `Settled ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} ${cfg.currency} on ${marketLabel} · ${remainingLegs} contract${remainingLegs === 1 ? '' : 's'} still open · Total P/L ${totalPLRef.current.toFixed(2)}`
                            );
                        }
                        return;
                    }

                    // Every leg is closed. The session ends here, once.
                    inFlightRef.current = false;
                    setIsExecutingTrade(false);
                    if (!runningRef.current) return;
                    if (parallelStopReason) return;

                    // Nothing was bought at all: that is a failed attempt, not a lost
                    // session. Say exactly why instead of looking like nothing happened.
                    if (refusedLegs === settledLegs.length) {
                        stopScannerInternal(`Could not open any contract: ${legErrors[0]}`);
                        return;
                    }

                    const finalPL = totalPLRef.current;
                    if (finalPL >= cfg.takeProfit) {
                        inRecoveryRef.current = false;
                        setInRecovery(false);
                        stopScannerInternal(`Take profit reached: +${finalPL.toFixed(2)}`);
                        triggerTpSlModal({
                            type: 'tp',
                            amount: finalPL,
                            currency: cfg.currency,
                            source: 'ai-bots',
                        });
                        return;
                    }
                    const openedCountForStake = settledLegs.length - refusedLegs;
                    if (openedCountForStake === 0) {
                        // Nothing was bought, so the stake ladder must not move.
                    } else if (finalPL > orderPriorPL) {
                        currentStakeRef.current = cfg.baseStake;
                    } else {
                        currentStakeRef.current = Number((stakeToUse * cfg.martingale).toFixed(2));
                    }

                    const openedCount = settledLegs.length - refusedLegs;
                    if (finalPL > orderPriorPL) {
                        setFooterMessage(
                            `Won +${(finalPL - orderPriorPL).toFixed(2)} ${cfg.currency} on ${openedCount} contract${openedCount === 1 ? '' : 's'} · All settled · Total P/L ${finalPL.toFixed(2)} · Scanning for next signal…`
                        );
                    } else if (openedCount === 0) {
                        setFooterMessage(`No contract opened: ${legErrors[0] || 'the broker refused the buy.'}`);
                    } else if (refusedLegs > 0) {
                        setFooterMessage(
                            `Session lost ${(finalPL - orderPriorPL).toFixed(2)} ${cfg.currency} on ${openedCount} of ${settledLegs.length} contracts · ${refusedLegs} refused: ${legErrors[0]}`
                        );
                    } else {
                        setFooterMessage(
                            `Session lost ${(finalPL - orderPriorPL).toFixed(2)} ${cfg.currency} on ${openedCount} contract${openedCount === 1 ? '' : 's'} · All settled · Total P/L ${finalPL.toFixed(2)} · Next stake ${currentStakeRef.current.toFixed(2)}`
                        );
                    }
                    return;
                }

                if (settledHandled) return;
                settledHandled = true;
                if (opened) {
                    setSavedCloudBots(recordSavedCloudBotTrade(cfg.savedBotId, profit));
                    notifyContractSettled(poc, profit, legSymbol);
                }
                if (safetyTimer !== undefined) clearTimeout(safetyTimer);

                if (isVirtualBot) {
                    if (virtualBotUnsettledOrder === realOrderToken) virtualBotUnsettledOrder = null;
                    // Remember a late real loss even if the scanner was stopped or the tab closed.
                    if (!runningRef.current || runGenerationRef.current !== orderGeneration ||
                        configRef.current.accountKey !== cfg.accountKey) {
                        if (runningRef.current && runGenerationRef.current === orderGeneration) {
                            stopScannerInternal('Account changed. Scanner stopped; check your account before restarting.');
                        }
                        if (profit > 0) forgetGate(cfg.accountKey);
                        else {
                            const lateGate = {
                                virtualMode: true,
                                virtualLosses: 0,
                                virtualLossesRequired: normalizeVirtualTarget(cfg.virtualLossesRequired),
                                stake: Number((stakeToUse * cfg.martingale).toFixed(2)),
                                totalPL: Number((orderPriorPL + profit).toFixed(2)),
                            };
                            virtualRecoveryByAccount.set(cfg.accountKey, lateGate);
                            persistGate(cfg.accountKey, lateGate);
                        }
                        return;
                    }
                }
                const nextPL = Number((totalPLRef.current + profit).toFixed(2));
                totalPLRef.current = nextPL;
                setTotalPL(nextPL);
                setIsExecutingTrade(false);
                inFlightRef.current = false;

                if (!runningRef.current) return;

                if (selectedPreset?.supportsOptionalRecovery) {
                    if (wasRecoveryTrade) {
                        publicWaitUntilTimeRef.current = Date.now() + 60 * 1000;
                    } else {
                        publicWaitFromTickRef.current = derivBus.getTicks(signalSymbol).at(-1)?.t ?? latestEpoch;
                        publicWaitSymbolRef.current = signalSymbol;
                    }
                }

                if (nextPL >= cfg.takeProfit) {
                    if (isVirtualBot) forgetGate(cfg.accountKey);
                    inRecoveryRef.current = false;
                    setInRecovery(false);
                    stopScannerInternal(`Take profit reached: +${nextPL.toFixed(2)}`);
                    triggerTpSlModal({
                        type: 'tp',
                        amount: nextPL,
                        currency: cfg.currency,
                        source: 'ai-bots',
                    });
                    return;
                }

                if (nextPL <= -Math.abs(cfg.stopLoss)) {
                    if (isVirtualBot) forgetGate(cfg.accountKey);
                    inRecoveryRef.current = false;
                    setInRecovery(false);
                    stopScannerInternal(`Stop loss reached: ${nextPL.toFixed(2)}`);
                    triggerTpSlModal({
                        type: 'sl',
                        amount: nextPL,
                        currency: cfg.currency,
                        source: 'ai-bots',
                    });
                    return;
                }

                if (profit > 0) {
                    if (isVirtualBot) forgetGate(cfg.accountKey);
                    currentStakeRef.current = cfg.baseStake;
                    if (selectedPreset?.supportsOptionalRecovery) {
                        publicCycleLossesRef.current = 0;
                        publicCyclePLRef.current = 0;
                    }
                    recoveryStartedAtRef.current = 0;
                    inRecoveryRef.current = false;
                    setInRecovery(false);
                    setFooterMessage(
                        `Won +${profit.toFixed(2)} ${cfg.currency} on ${marketLabel} · Scanning for next signal…`
                    );
                } else {
                    const isPublicStrategy = Boolean(selectedPreset?.supportsOptionalRecovery);
                    if (isPublicStrategy) publicCyclePLRef.current = Number((publicCyclePLRef.current + profit).toFixed(2));
                    const publicCycleLossLimitReached = isPublicStrategy && publicCyclePLRef.current <= -PUBLIC_MAX_LOSS_PER_CYCLE;
                    const nextRecoveryStake = Math.max(0.35, Number((stakeToUse * cfg.martingale).toFixed(2)));
                    const nextStakeWouldBreachCycleCap = isPublicStrategy && publicCyclePLRef.current - nextRecoveryStake < -PUBLIC_MAX_LOSS_PER_CYCLE;
                    const shouldUseRecovery = cfg.hasRecovery && !publicCycleLossLimitReached && !nextStakeWouldBreachCycleCap;
                    if (isPublicStrategy && !shouldUseRecovery) {
                        publicCyclePLRef.current = 0;
                        publicCycleLossesRef.current += 1;
                        currentStakeRef.current = cfg.baseStake;
                        recoveryStartedAtRef.current = 0;
                        inRecoveryRef.current = false;
                        setInRecovery(false);
                        if (publicCycleLossesRef.current >= PUBLIC_LOSING_CYCLES_BEFORE_PAUSE) {
                            publicRiskPauseUntilRef.current = Date.now() + PUBLIC_CYCLE_PAUSE_MS;
                            setFooterMessage(`Risk pause active after ${PUBLIC_LOSING_CYCLES_BEFORE_PAUSE} losing cycles · pausing for 15 minutes.`);
                        } else {
                            const cycleReason = publicCycleLossLimitReached
                                ? ' at the 2-unit cycle loss limit'
                                : nextStakeWouldBreachCycleCap ? ' before the next stake would exceed the cycle loss limit' : '';
                            setFooterMessage(`Losing cycle closed${cycleReason} · ${publicCycleLossesRef.current}/${PUBLIC_LOSING_CYCLES_BEFORE_PAUSE} losing cycles before a 15-minute pause.`);
                        }
                        return;
                    }
                    currentStakeRef.current = Number((stakeToUse * cfg.martingale).toFixed(2));
                    if (shouldUseRecovery) {
                        recoveryStartedAtRef.current = latestEpoch;
                        inRecoveryRef.current = true;
                        setInRecovery(true);
                        if (isVirtualBot) {
                            // A real loss opens a fresh gate: zero virtual losses, all
                            // required losses still owed before the next real order.
                            const required = normalizeVirtualTarget(cfg.virtualLossesRequired);
                            virtualModeRef.current = true;
                            virtualLossesRef.current = 0;
                            const openedGate = {
                                virtualMode: true, virtualLosses: 0, virtualLossesRequired: required,
                                stake: currentStakeRef.current, totalPL: nextPL,
                            };
                            virtualRecoveryByAccount.set(cfg.accountKey, openedGate);
                            persistGate(cfg.accountKey, openedGate);
                            setVirtualMode(true);
                            const message = `Real loss ${profit.toFixed(2)} ${cfg.currency} on ${marketLabel} · Virtual recovery scanning (0/${cfg.virtualLossesRequired} virtual losses; next real stake ${currentStakeRef.current.toFixed(2)})`;
                            setFooterMessage(message);
                            journal?.pushMessage?.(`[VIRTUAL] ${message}`, MessageTypes.NOTIFY, '');
                        } else {
                            setFooterMessage(
                                `Lost ${profit.toFixed(2)} ${cfg.currency} on ${marketLabel} · Recovery mode active (next stake ${currentStakeRef.current.toFixed(2)})`
                            );
                        }
                    } else {
                        setFooterMessage(
                            `Lost ${profit.toFixed(2)} ${cfg.currency} on ${marketLabel} · Next stake ${currentStakeRef.current.toFixed(2)}`
                        );
                    }
                }
            };

            safetyTimer = setTimeout(() => {
                if (!settledHandled) {
                    if (isVirtualBot) {
                        // The outcome is unknown: never release the real-order lock on a timer.
                        if (runningRef.current && runGenerationRef.current === orderGeneration) {
                            stopScannerInternal('Real contract settlement timed out. Scanner stopped; wait for settlement before restarting.');
                        }
                    } else {
                        settledHandled = true;
                        inFlightRef.current = false;
                        setIsExecutingTrade(false);
                    }
                }
            }, 25000);
            if (parallelSettlements) {
                // Fire every qualifying market's contract side by side, then wait
                // for all of them. Individual rejections are swallowed so one failed
                // leg cannot stop the other contracts from being bought.
                openParallelLegsRef.current = settledLegs.length;
                await Promise.allSettled(
                    settledLegs.map((leg, legIndex) => {
                        const key = legKey(leg, legIndex);
                        const legSymbol = leg.symbol;
                        legState[key] = { settled: false };
                        return executeLiveDerivTrade({
                            symbol: legSymbol,
                            contractType: leg.contractType,
                            stake: stakeToUse,
                            duration: cfg.durationTicks,
                            barrier: leg.barrier,
                            currency: cfg.currency,
                            stores: { journal, transactions, summary_card, run_panel },
                            autoDockPanel: false,
                            onContractPurchased: (purchase: any) => notifyContractPurchased(purchase, legSymbol),
                            onContractUpdate: (poc: any, isTerminal: boolean) => {
                                if (!isTerminal) return;
                                const profit = poc?.profit;
                                const known = profit != null && Number.isFinite(Number(profit));
                                // A known result is booked exactly: a winning leg must
                                // reduce the session risk just as a losing one raises it.
                                finalizeSettlement(known ? Number(profit) : 0, legSymbol, true, key, poc);
                                if (!known) {
                                    // The session still closes, but the trader must check
                                    // the contract rather than trust a guessed number.
                                    stopScannerInternal(
                                        'A contract settled without a valid profit. Scanner stopped; check your open contracts before restarting.'
                                    );
                                }
                            },
                        })
                            .then(result => {
                                // Safety net: a contract that never reports a terminal
                                // update must not hold the scanner lock forever.
                                if (!legState[key].settled) {
                                    legState[key].timer = setTimeout(() => {
                                        if (!legState[key].settled) {
                                            stopScannerInternal(
                                                'Contract settlement timed out. Scanner stopped; check your open contracts before restarting.'
                                            );
                                        }
                                    }, 30000);
                                }
                                return result;
                            })
                            .catch((err: any) => {
                                // Keep the reason: a refused buy must not look like a
                                // signal that never fired. It still releases its share
                                // of the lock so the scanner cannot jam.
                                const msg = String(err?.message || 'Trade failed.').trim();
                                if (!legErrors.includes(msg)) legErrors.push(msg);
                                refusedLegs += 1;
                                finalizeSettlement(0, legSymbol, false, key);
                            });
                    })
                );
                // A stop reason raised above has already stopped the scanner at the
                // moment it was triggered; nothing is held back until this point.
                parallelStopReason = null;
                return;
            }

            try {
                await executeLiveDerivTrade({
                    symbol: signalSymbol,
                    contractType: signalContract,
                    stake: stakeToUse,
                    duration: cfg.durationTicks,
                    barrier: signalBarrier,
                    currency: cfg.currency,
                    stores: { journal, transactions, summary_card, run_panel },
                    autoDockPanel: false,
                    onContractPurchased: (purchase: any) => notifyContractPurchased(purchase, signalSymbol),
                    onContractUpdate: (poc, isTerminal) => {
                        if (isTerminal) {
                            if (settledHandled) return;
                            if (isVirtualBot && (poc?.profit == null || !Number.isFinite(Number(poc.profit)))) {
                                if (safetyTimer !== undefined) clearTimeout(safetyTimer);
                                // The outcome is unknown, so keep the lock and allow a later valid update.
                                if (runningRef.current && runGenerationRef.current === orderGeneration) {
                                    stopScannerInternal('Real settlement has no valid profit. Scanner stopped; check the contract before restarting.');
                                }
                                return;
                            }
                            finalizeSettlement(Number(poc?.profit ?? 0), signalSymbol, true, '', poc);
                        }
                    },
                });
            } catch (err: any) {
                if (settledHandled) return;
                if (safetyTimer !== undefined) clearTimeout(safetyTimer);
                settledHandled = !isVirtualBot;
                // A failed network request may still have reached Deriv. Keep the lock until
                // a known settlement or page reload, after manually checking open contracts.
                inFlightRef.current = false;
                setIsExecutingTrade(false);
                const msg = err?.message || 'Trade execution failed.';
                stopScannerInternal(isVirtualBot ? `${msg} Check your account for an open contract before reloading or restarting.` : msg);
            }
        },
        // activeMarkets must be listed: bot 09 evaluates its cross-market board
        // inside this callback, and a stale (pre-switch) list would make it scan
        // the wrong markets.
        [stopScannerInternal, journal, transactions, summary_card, run_panel, activeMarkets]
    );

    useEffect(() => {
        if (!selectedBotId) return;

        const allSymbols = activeMarkets.map(m => m.symbol);
        let flushScheduled = false;
        const scheduleRefresh = () => {
            if (flushScheduled) return;
            flushScheduled = true;
            requestAnimationFrame(() => {
                flushScheduled = false;
                setTickVersion(v => v + 1);
            });
        };

        const unsubHist = derivBus.onHistory(() => {
            scheduleRefresh();
        });
        const unsubTick = derivBus.onTick((sym, tk) => {
            scheduleRefresh();
            const pending = virtualTradeRef.current;
            if (pending && configRef.current.accountKey !== runningAccountRef.current) {
                stopScannerInternal('Account changed. Scanner stopped; check your account before restarting.');
                return;
            }
            if (pending) {
                const result = advanceVirtualRecovery(pending, sym, tk);
                virtualTradeRef.current = result.trade;
                if (result.outcome) {
                    virtualTradeRef.current = null;
                    if (virtualTimerRef.current) clearTimeout(virtualTimerRef.current);
                    virtualTimerRef.current = null;
                    inFlightRef.current = false;
                    setIsExecutingTrade(false);
                    const didWin = result.outcome === 'won';
                    const required = normalizeVirtualTarget(configRef.current.virtualLossesRequired);
                    const advanced = applyVirtualOutcome(
                        {
                            inRecovery: true,
                            virtualLosses: virtualLossesRef.current,
                            required,
                        },
                        result.outcome
                    );
                    const virtualLosses = advanced.virtualLosses;
                    // A win never advances the gate; only the required losses do.
                    const keepVirtual = advanced.virtualMode;
                    virtualLossesRef.current = virtualLosses;
                    virtualModeRef.current = keepVirtual;
                    setOwedVirtualLosses(keepVirtual ? virtualLosses : 0);
                    const saved = virtualRecoveryByAccount.get(runningAccountRef.current);
                    const nextGateRecord = saved ?? {
                        stake: currentStakeRef.current,
                        totalPL: totalPLRef.current,
                    };
                    const settledGate = {
                        ...nextGateRecord, virtualMode: keepVirtual, virtualLosses, virtualLossesRequired: required,
                    };
                    virtualRecoveryByAccount.set(runningAccountRef.current, settledGate);
                    persistGate(runningAccountRef.current, settledGate);
                    setVirtualMode(keepVirtual);
                    transactions?.pushVirtualTransaction?.({
                        display_name: pending.marketLabel,
                        underlying_symbol: pending.symbol,
                        contract_type: pending.contractType,
                        entry_spot: pending.entrySpot.toFixed(pending.pipSize),
                        exit_spot: tk.price.toFixed(pending.pipSize),
                        currency: pending.currency,
                        outcome: result.outcome,
                    }, runningAccountRef.current);
                    const action = keepVirtual ? 'Continue virtual scanning' : 'Wait for the next real recovery signal';
                    const message = `[VIRTUAL] ${pending.contractType === 'DIGITEVEN' ? 'Even' : 'Odd'} on ${pending.marketLabel} · digit ${result.digit} · ${didWin ? 'WIN' : 'LOSS'} · ${virtualLosses}/${required} virtual losses · ${action}. No money wagered.`;
                    setFooterMessage(message);
                    journal?.pushMessage?.(message, MessageTypes.NOTIFY, '');
                }
                return;
            }
            void attemptAutoTradeOnTick(sym, tk);
        });
        const release = derivBus.subscribe(allSymbols);
        scheduleRefresh();

        return () => {
            unsubHist();
            unsubTick();
            release();
        };
    }, [selectedBotId, attemptAutoTradeOnTick, journal, transactions]);

    useEffect(() => {
        return () => {
            runningRef.current = false;
            runGenerationRef.current += 1;
            inFlightRef.current = false;
            virtualTradeRef.current = null;
            if (virtualTimerRef.current) clearTimeout(virtualTimerRef.current);
        };
    }, []);

    const handleToggleScanner = () => {
        if (isRunning) {
            stopScannerInternal(virtualBotUnsettledOrder
                ? 'Scanner stopped. The real contract is still settling; wait before restarting.'
                : 'Scanner stopped by user.');
            return;
        }

        if (virtualBotUnsettledOrder) {
            setFooterMessage('A real contract is still unsettled. Wait for settlement before restarting.');
            return;
        }
        if (openParallelLegsRef.current > 0) {
            // Bot 09 can have several contracts open at once; starting again would
            // stack new trades on top of positions that are still settling.
            setFooterMessage(
                `${openParallelLegsRef.current} contract${openParallelLegsRef.current === 1 ? '' : 's'} from the last signal are still settling. Wait before restarting.`
            );
            return;
        }
        const hasAuth =
            Boolean(client?.is_logged_in) ||
            Boolean((api_base as any)?.is_authorized) ||
            Boolean(typeof window !== 'undefined' && window.localStorage?.getItem('authToken'));

        if (!hasAuth) {
            setFooterMessage('Please log in with Deriv or PAT Login first to start live AI Scanner trading.');
            return;
        }

        const isVirtualBot = selectedBotId === 'under7-rec-evenodd-virtual';
        const accountKey = configRef.current.accountKey;
        if (isVirtualBot && !accountKey) {
            setFooterMessage('Wait for your account ID to load before starting this strategy.');
            return;
        }
        // A reload leaves the module-level Map empty; rebuild it from sessionStorage
        // before deciding real vs virtual, otherwise the outstanding virtual losses
        // are forgotten and the bot buys real immediately.
        if (isVirtualBot) hydrateVirtualGate();
        const saved = isVirtualBot ? virtualRecoveryByAccount.get(accountKey) : undefined;
        // A late settlement may create a saved gate after the card was opened.
        // Preserve its target unless the user explicitly edited it while stopped.
        const required = saved && !virtualLossesEditedRef.current
            ? saved.virtualLossesRequired
            : configRef.current.virtualLossesRequired;
        if (isVirtualBot && (!Number.isSafeInteger(required) || required < 1)) {
            setFooterMessage('Virtual losses required must be a whole number of at least 1.');
            return;
        }
        if (saved && (saved.totalPL >= configRef.current.takeProfit || saved.totalPL <= -Math.abs(configRef.current.stopLoss))) {
            forgetGate(accountKey);
            setFooterMessage('The previous run reached its take profit or stop loss while stopped. Review it before starting a new run.');
            return;
        }
        if (isVirtualBot) {
            configRef.current.virtualLossesRequired = required;
            setVirtualLossesInput(String(required));
            virtualLossesEditedRef.current = false;
        }
        if (saved) {
            saved.virtualLossesRequired = required;
            saved.virtualLosses = Math.max(0, Math.floor(Number(saved.virtualLosses) || 0));
            // The gate is open only when the required virtual losses are already on
            // record; otherwise the next signals stay virtual.
            saved.virtualMode = saved.virtualLosses < required;
            virtualRecoveryByAccount.set(accountKey, saved);
            persistGate(accountKey, saved);
        }
        const baseStake = Math.max(0.35, Number(stakeInput) || 0.5);
        currentStakeRef.current = saved?.stake ?? baseStake;
        inRecoveryRef.current = Boolean(saved);
        setInRecovery(Boolean(saved));
        totalPLRef.current = saved?.totalPL ?? 0;
        setTotalPL(totalPLRef.current);
        inFlightRef.current = false;
        // Derive the gate from the persisted loss count, never from `saved.virtualMode`
        // alone: a stale/incorrect flag would otherwise permit a real order before
        // the virtual losses were completed.
        const restoredGate = restoreVirtualGate(saved, configRef.current.virtualLossesRequired, isVirtualBot);
        virtualModeRef.current = isVirtualBot ? restoredGate.inRecovery && !canPlaceRealOrder(true, restoredGate) : false;
        virtualLossesRef.current = restoredGate.virtualLosses;
        setOwedVirtualLosses(virtualModeRef.current ? restoredGate.virtualLosses : 0);
        virtualTradeRef.current = null;
        setVirtualMode(virtualModeRef.current);
        runningAccountRef.current = accountKey;
        runGenerationRef.current += 1;
        runningRef.current = true;
        setIsRunning(true);
        setFooterMessage(saved
            ? `Resuming ${virtualModeRef.current ? 'virtual' : 'real'} recovery scanning · ${restoredGate.virtualLosses}/${restoredGate.required} virtual losses · next real stake ${saved.stake.toFixed(2)}. Waiting for a new signal.`
            : `Scanning ${marketScope === 'ALL' ? 'All Markets' : marketScope} for confirmed ${selectedBot?.title || 'AI'} signal…`
        );
        // A restarted recovery must wait for a new live tick, not reuse a stale signal.
        if (saved) return;

        const candidateSymbols =
            marketScope === 'ALL' ? activeMarkets.map(m => m.symbol) : [marketScope];
        for (const sym of candidateSymbols) {
            if (inFlightRef.current || !runningRef.current) break;
            const ticks = derivBus.getTicks(sym);
            if (ticks.length > 0) {
                void attemptAutoTradeOnTick(sym, ticks[ticks.length - 1]);
                if (inFlightRef.current) break;
            }
        }
    };

    useEffect(() => {
        const openingSavedBotOverview = activeSection === 'cloud-bots' && selectedSavedBotDetailsId === pendingAutoStartId;
        if (!pendingAutoStartId || (!isStrategyWorkspaceOpen && !openingSavedBotOverview) || selectedBotId !== savedCloudBots.find(bot => bot.id === pendingAutoStartId)?.strategyId) return;
        setPendingAutoStartId(null);
        handleToggleScanner();
    }, [pendingAutoStartId, isStrategyWorkspaceOpen, activeSection, selectedSavedBotDetailsId, selectedBotId]);

    const marketRows: LiveMarketSnapshot[] = useMemo(() => {
        if (!selectedBot) return [];
        // Reference tickVersion so memo updates as live ticks stream in
        void tickVersion;

        return activeMarkets.map(m => {
            const rawTicks = derivBus.getTicks(m.symbol);
            const pipSize = derivBus.getPipSize(m.symbol);
            const lastPrice = rawTicks.length ? rawTicks[rawTicks.length - 1].price : null;
            const quoteDisplay = lastPrice !== null ? String(Math.trunc(lastPrice)) : '—';
            const evalResult = evaluateAIScannerMarket({
                botId: selectedBot.id,
                rawTicks,
                pipSize,
                // Bot 09 repeats the last N digits, so it reads its own history with
                // the same count the engine uses, and needs no recovery count.
                ...(selectedBot.id === 'same-digit-differ'
                    ? { entryCount, recoveryCount: entryCount, inRecovery: false }
                    : { entryCount, recoveryCount, inRecovery, recoveryStartedAt: recoveryStartedAtRef.current }),
                matchDigitCount,
            });
            return {
                symbol: m.symbol,
                label: m.label,
                quoteDisplay,
                evalResult,
            };
        });
    }, [selectedBot, tickVersion, entryCount, matchDigitCount, recoveryCount, inRecovery]);

    const signalsReadyCount = useMemo(
        () =>
            marketRows.filter(
                r => (marketScope === 'ALL' || r.symbol === marketScope) && r.evalResult.matched
            ).length,
        [marketRows, marketScope]
    );

    const visibleCloudBots = useMemo(() => {
        const query = cloudBotSearch.trim().toLowerCase();
        return savedCloudBots.filter(bot => {
            const running = isRunning && activeSavedBotId === bot.id;
            const matchesStatus = cloudBotStatusFilter === 'all' || (cloudBotStatusFilter === 'running' ? running : !running);
            const matchesQuery = !query || `${bot.name} ${RISK_MANAGER_AI_BOTS.find(preset => preset.id === bot.strategyId)?.title || ''}`.toLowerCase().includes(query);
            return matchesStatus && matchesQuery;
        });
    }, [savedCloudBots, cloudBotSearch, cloudBotStatusFilter, isRunning, activeSavedBotId]);
    const savedBotDetails = savedCloudBots.find(bot => bot.id === selectedSavedBotDetailsId) || null;
    const savedBotDetailsPreset = savedBotDetails ? RISK_MANAGER_AI_BOTS.find(bot => bot.id === savedBotDetails.strategyId) || null : null;
    const telegramChatConnected = typeof window !== 'undefined' && Boolean(window.localStorage.getItem('cloud_trader_telegram_chat_id'));

    const handleNavigateSection = (section: 'home' | 'cloud-bots' | 'strategies' | 'history') => {
        setActiveSection(section);
        if (section === 'strategies') setIsStrategyWorkspaceOpen(isRunning);
        if (section !== 'strategies') setIsStrategyWorkspaceOpen(false);
        if (section === 'cloud-bots') setSelectedSavedBotDetailsId(null);
    };
    const handleOpenStrategiesFromHome = () => {
        setActiveSection('strategies');
        setIsStrategyWorkspaceOpen(isRunning);
    };
    const handleOpenHistory = () => {
        setActiveSection('history');
        setIsStrategyWorkspaceOpen(false);
    };

    if (!selectedBot || activeSection === 'home' || activeSection === 'cloud-bots' || !isStrategyWorkspaceOpen) {
        return (
            <div className='ctai-layout' data-testid='rm-ai-bots-page'>
                <CloudTraderSideNav activeSection={activeSection} onNavigate={handleNavigateSection} />
                <main className='ctai-layout__main'>
                    {activeSection === 'home' ? (
                        <CloudTraderHome
                            isBotRunning={isRunning}
                            activeBotName={isRunning ? selectedBot?.title ?? null : null}
                            savedBotCount={savedCloudBots.length}
                            onOpenStrategies={handleOpenStrategiesFromHome}
                            onOpenHistory={handleOpenHistory}
                            openTelegramSettings={openTelegramSettingsFromBot}
                            onTelegramSettingsOpened={() => setOpenTelegramSettingsFromBot(false)}
                        />
                    ) : activeSection === 'history' ? (
                        <CloudTraderHistory onBack={() => setActiveSection('home')} />
                    ) : activeSection === 'cloud-bots' ? (
                        <div className='rm-ai-bots rm-ai-bots--catalog ctai-cloud-bots' data-testid='cloud-bots-page'>
                            {savedBotDetails && savedBotDetailsPreset && <header className='rm-ai-bots__page-header'>
                                <div>
                                    <button type='button' className='ctai-cloud-bots__back' onClick={() => setSelectedSavedBotDetailsId(null)}>‹ Cloud Bots</button>
                                    <h1 className='rm-ai-bots__page-title'>{savedBotDetails.name}</h1>
                                    <p className='rm-ai-bots__page-subtitle'>{savedBotDetailsPreset.title} · {isRunning && activeSavedBotId === savedBotDetails.id ? 'Running' : 'Paused'} · {client?.is_logged_in ? 'Account connected' : 'Sign in required'}</p>
                                </div>
                                <div className='ctai-cloud-bots__detail-actions'>
                                    <button type='button' className='ctai-cloud-bots__start' onClick={() => isRunning && activeSavedBotId === savedBotDetails.id ? handleToggleScanner() : handleOpenSavedCloudBot(savedBotDetails, true)}>{isRunning && activeSavedBotId === savedBotDetails.id ? 'Ⅱ Pause' : '▶ Start'}</button>
                                    <button type='button' className='ctai-cloud-bots__details' onClick={() => setSavedBotDetailsTab('settings')}>⚙ Edit settings</button>
                                </div>
                            </header>}
                            {savedBotDetails && savedBotDetailsPreset ? <>
                                <div className='ctai-cloud-bots__summary'>
                                    <div className='ctai-cloud-bots__profit'><span>Cumulative profit</span><strong>{savedBotDetails.profit.toFixed(2)} <small>{currency}</small></strong></div>
                                    <div><span>Runtime</span><b>{isRunning && activeSavedBotId === savedBotDetails.id ? 'Active' : 'Not tracked'}</b></div>
                                    <div><span>Settled trades</span><b>{savedBotDetails.trades}</b></div>
                                    <div><span>Win / loss</span><b><i>{savedBotDetails.wins}</i> / <em>{savedBotDetails.losses}</em></b></div>
                                    <div><span>Take profit</span><b>{savedBotDetails.takeProfit} {currency}</b></div>
                                    <div><span>Stop loss</span><b>{savedBotDetails.stopLoss} {currency}</b></div>
                                </div>
                                <div className='ctai-cloud-bots__detail-tabs' role='tablist' aria-label='Bot details'>
                                    {([['overview', 'Overview'], ['trades', 'Trades'], ['how', 'How it trades'], ['settings', 'Settings']] as const).map(([tab, label]) => <button key={tab} type='button' role='tab' aria-selected={savedBotDetailsTab === tab} className={savedBotDetailsTab === tab ? 'is-active' : ''} onClick={() => setSavedBotDetailsTab(tab)}>{label}{tab === 'trades' ? ` ${savedBotDetails.trades}` : ''}</button>)}
                                </div>
                                {savedBotDetailsTab === 'settings' ? <div className='ctai-cloud-bots__settings-grid'>
                                    <div className='ctai-cloud-bots__settings-main'>
                                        <section className='ctai-cloud-bots__settings-card'><h2>Bot identity</h2><p>Give your strategy a name you recognise.</p><label htmlFor='saved-cloud-bot-name'>Bot name</label><input id='saved-cloud-bot-name' value={savedBotDetails.name} maxLength={60} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { name: event.target.value })} /><small>Changes save automatically. Only you see this name.</small></section>
                                        <section className='ctai-cloud-bots__settings-card'><h2>Trading controls</h2><p>Take profit and stop loss apply to this session. Stop the bot before changing its settings.</p><div className='ctai-cloud-bots__settings-values'>
                                            <label>Stake<input aria-label='Bot stake' type='number' min='0.35' step='0.1' value={savedBotDetails.stake} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { stake: event.target.value })} /></label>
                                            <label>Take profit<input aria-label='Bot take profit' type='number' min='0.5' step='0.5' value={savedBotDetails.takeProfit} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { takeProfit: event.target.value })} /></label>
                                            <label>Stop loss<input aria-label='Bot stop loss' type='number' min='0.5' step='1' value={savedBotDetails.stopLoss} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { stopLoss: event.target.value })} /></label>
                                            <label>Contract length<input aria-label='Bot contract length' type='number' min='1' max='10' step='1' value={savedBotDetails.ticks} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { ticks: event.target.value })} /></label>
                                            <label>After loss<input aria-label='Bot martingale' type='number' min='1' step='0.1' value={savedBotDetails.martingale} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { martingale: event.target.value })} /></label>
                                            <label>Market scope<select aria-label='Bot market scope' value={savedBotDetails.marketScope} disabled={isRunning && activeSavedBotId === savedBotDetails.id} onChange={event => handleUpdateSavedCloudBot(savedBotDetails.id, { marketScope: event.target.value })}><option value='ALL'>All markets</option>{marketsForBot(savedBotDetails.strategyId).map(market => <option key={market.symbol} value={market.symbol}>{market.label}</option>)}</select></label>
                                        </div><small>Changes save automatically. Risk controls do not guarantee a profit.</small></section>
                                    </div>
                                    <div className='ctai-cloud-bots__settings-side'>
                                        <section className='ctai-cloud-bots__settings-card'><h2>Trading account</h2><p>Where this bot places its trades.</p><div className='ctai-cloud-bots__account-status'><strong>{client?.is_logged_in ? 'Connected' : 'Sign in required'}</strong><span>{client?.loginid ? maskAccountId(client.loginid) : 'Connect a Deriv account to run this bot.'}</span></div></section>
                                        <section className='ctai-cloud-bots__settings-card'><h2>Strategy</h2><p>Change the rules that generate your entries.</p><button type='button' className='ctai-cloud-bots__details' onClick={() => handleOpenSavedCloudBot(savedBotDetails, false, true)}>⚙ Edit strategy</button></section>
                                        <section className='ctai-cloud-bots__settings-card ctai-cloud-bots__alerts'><h2>Trade alerts</h2><label className='ctai-cloud-bots__switch'><input type='checkbox' checked={savedBotDetails.telegramAlertsEnabled} onChange={event => handleToggleSavedBotTelegram(savedBotDetails.id, event.target.checked)} /><span aria-hidden='true' />Send this bot’s trades to Telegram</label><p>{telegramChatConnected ? 'Telegram chat is connected.' : 'Telegram is not connected yet.'}</p>{!telegramChatConnected && <button type='button' className='ctai-cloud-bots__connect' onClick={handleConnectTelegramFromSavedBot}>Connect Telegram</button>}</section>
                                        <button type='button' className='ctai-cloud-bots__remove' onClick={() => { handleDeleteCloudBot(savedBotDetails.id); setSelectedSavedBotDetailsId(null); }}>Remove bot</button>
                                    </div>
                                </div> : savedBotDetailsTab === 'overview' ? <div className='ctai-cloud-bots__overview'>
                                    <section className='ctai-cloud-bots__overview-card'><h2>Session readiness</h2><p>Current status and checks to review before starting.</p><div className='ctai-cloud-bots__readiness-grid'><div><strong>✓ Strategy code</strong><span>Built in and saved</span></div><div><strong>{client?.is_logged_in ? '✓ Selected account' : '!'}</strong><span>{client?.is_logged_in ? 'Connected account' : 'Connect a Deriv account to start'}</span></div><div><strong>ⓘ Recorded test</strong><span>No market replay recorded for this bot</span></div></div><small>Markets: {savedBotDetails.marketScope === 'ALL' ? `All ${marketsForBot(savedBotDetails.strategyId).length} strategy markets` : marketsForBot(savedBotDetails.strategyId).find(market => market.symbol === savedBotDetails.marketScope)?.label || savedBotDetails.marketScope}. Stake {savedBotDetails.stake} {currency}; loss and profit limits apply per session. Test results do not predict future results.</small></section>
                                    <section className='ctai-cloud-bots__overview-card'><h2>Session summary</h2><p>Recorded settled trades for this bot.</p>{savedBotDetails.trades === 0 ? <p className='ctai-cloud-bots__no-results'>No settled trade results yet. Start the bot to record results here.</p> : <div className='ctai-cloud-bots__session-stats'><div><span>Settled trades</span><b>{savedBotDetails.trades}</b></div><div><span>Win rate</span><b>{(savedBotDetails.wins / savedBotDetails.trades * 100).toFixed(1)}%</b></div><div><span>Wins / losses</span><b><i>{savedBotDetails.wins}</i> / <em>{savedBotDetails.losses}</em></b></div><div><span>Net P/L</span><b className={savedBotDetails.profit < 0 ? 'is-negative' : 'is-positive'}>{savedBotDetails.profit > 0 ? '+' : ''}{savedBotDetails.profit.toFixed(2)} {currency}</b></div><div><span>Take profit / stop loss</span><b>{savedBotDetails.takeProfit} / {savedBotDetails.stopLoss} {currency}</b></div><div><span>Contract length</span><b>{savedBotDetails.ticks} tick(s)</b></div></div>}</section>
                                </div> : savedBotDetailsTab === 'trades' ? <section className='ctai-cloud-bots__settings-card'><h2>Trades</h2><p>{savedBotDetails.trades ? 'Settled trade totals are shown above.' : 'No settled trades recorded for this bot yet.'}</p></section> : <section className='ctai-cloud-bots__settings-card'><h2>How it trades</h2><p>{savedBotDetailsPreset.description}</p><p>Markets: {savedBotDetails.marketScope === 'ALL' ? 'All available strategy markets' : savedBotDetails.marketScope} · Contract length: {savedBotDetails.ticks} tick(s).</p></section>}
                            </> : <>
                            <div className='ctai-cloud-bots__toolbar'>
                                <div className='ctai-cloud-bots__tabs' role='group' aria-label='Filter bots by status'>
                                    <button type='button' aria-pressed={cloudBotStatusFilter === 'all'} className={cloudBotStatusFilter === 'all' ? 'is-active' : ''} onClick={() => setCloudBotStatusFilter('all')}>All ({savedCloudBots.length})</button>
                                    <button type='button' aria-pressed={cloudBotStatusFilter === 'running'} className={cloudBotStatusFilter === 'running' ? 'is-active' : ''} onClick={() => setCloudBotStatusFilter('running')}>Running ({isRunning && activeSavedBotId ? 1 : 0})</button>
                                    <button type='button' aria-pressed={cloudBotStatusFilter === 'stopped'} className={cloudBotStatusFilter === 'stopped' ? 'is-active' : ''} onClick={() => setCloudBotStatusFilter('stopped')}>Not running ({savedCloudBots.length - (isRunning && activeSavedBotId ? 1 : 0)})</button>
                                </div>
                                <label className='ctai-cloud-bots__search'><span aria-hidden='true'>⌕</span><input type='search' aria-label='Search saved bots' placeholder='Search bots' value={cloudBotSearch} onChange={event => setCloudBotSearch(event.target.value)} /></label>
                                <button type='button' className='ctai-cloud-bots__new' onClick={() => { setSelectedSavedBotDetailsId(null); setActiveSection('strategies'); setIsStrategyWorkspaceOpen(false); }}>＋ New bot</button>
                            </div>
                            {visibleCloudBots.length ? (
                                <div className='ctai-cloud-bots__grid'>
                                    {visibleCloudBots.map(savedBot => {
                                        const preset = RISK_MANAGER_AI_BOTS.find(bot => bot.id === savedBot.strategyId)!;
                                        const running = isRunning && activeSavedBotId === savedBot.id;
                                        const marketLabel = savedBot.marketScope === 'ALL' ? 'All markets' : marketsForBot(savedBot.strategyId).find(market => market.symbol === savedBot.marketScope)?.label || savedBot.marketScope;
                                        const profitLabel = `${savedBot.profit > 0 ? '+' : savedBot.profit < 0 ? '−' : ''}${Math.abs(savedBot.profit).toFixed(2)} ${currency}`;
                                        return <article className='ctai-cloud-bots__card' key={savedBot.id}>
                                            <div className='ctai-cloud-bots__card-head'>
                                                <h2>{savedBot.name}</h2>
                                                <div className='ctai-cloud-bots__card-tools'>
                                                    <svg className='ctai-cloud-bots__pin' viewBox='0 0 20 20' aria-hidden='true'><path d='M13.7 2.5 17.5 6l-2 1.3-.6 4.2-2.2 2.2-2.6-2.4-4.8 5.2-.8-.8 5.1-4.9-2.4-2.4 2.2-2.3 4.1-.6z' /></svg>
                                                    <span className='ctai-cloud-bots__account-pill'>{client?.is_virtual === true ? 'Demo' : client?.is_virtual === false ? 'Real' : 'Account'}</span>
                                                </div>
                                            </div>
                                            <div className='ctai-cloud-bots__strategy-line'>
                                                <span className={running ? 'ctai-cloud-bots__run-state is-running' : 'ctai-cloud-bots__run-state'}><i />{running ? 'Running' : 'Paused'}</span>
                                                <span className='ctai-cloud-bots__strategy'>{preset.title} · {marketLabel}</span>
                                            </div>
                                            <p className='ctai-cloud-bots__description'>{preset.description}</p>
                                            <div className='ctai-cloud-bots__metrics'>
                                                <span>Settled trades <b>{savedBot.trades}</b></span>
                                                <span>Win/Loss <b><i>{savedBot.wins}</i>/{savedBot.losses}</b></span>
                                                <span>Profit <b className={savedBot.profit < 0 ? 'is-negative' : savedBot.profit > 0 ? 'is-positive' : ''}>{profitLabel}</b></span>
                                            </div>
                                            <div className='ctai-cloud-bots__risk'>
                                                <span>Take profit <b>{savedBot.takeProfit} {currency}</b></span>
                                                <span>Stop loss <b>{savedBot.stopLoss} {currency}</b></span>
                                                <span>Stake <b>{savedBot.stake} {currency}</b></span>
                                                <span>After loss <b>{savedBot.martingale}× stake</b></span>
                                            </div>
                                            <div className='ctai-cloud-bots__actions'>
                                                <button type='button' className='ctai-cloud-bots__start' onClick={() => running ? handleToggleScanner() : handleOpenSavedCloudBot(savedBot, true)}>{running ? '■ Stop' : '▶ Start'}</button>
                                                <button type='button' className='ctai-cloud-bots__details' onClick={() => handleShowSavedBotDetails(savedBot)}>ⓘ View bot details</button>
                                            </div>
                                        </article>;
                                    })}
                                </div>
                            ) : (
                                <div className='ctai-cloud-bots__empty'><h2>{savedCloudBots.length ? 'No bots match that search' : 'No saved bots yet'}</h2><p>Choose a strategy, configure its markets and risk limits, then create a bot to see it here.</p><button type='button' className='ctai-cloud-bots__start' onClick={() => { setActiveSection('strategies'); setIsStrategyWorkspaceOpen(false); }}>Browse strategies</button></div>
                            )}
                            <p className='ctai-cloud-bots__note'>Bots run in this browser session using your connected Deriv account; they are not 24/7 background cloud processes.</p>
                            </>}
                        </div>
                    ) : (
                        <div className='rm-ai-bots rm-ai-bots--catalog'>
                            <header className='rm-ai-bots__page-header'>
                                <div>
                                    <span className='rm-ai-bots__eyebrow'>TRADESPULSE · AI STRATEGY DESK</span>
                                    <h1 className='rm-ai-bots__page-title'>Strategies</h1>
                                    <p className='rm-ai-bots__page-subtitle'>Select a strategy to create its bot and open the Overview. Configure it before starting.</p>
                                </div>
                                <span className='rm-ai-bots__session-pill' title='Strategies use the Deriv session in this browser'>
                                    <i /> {client?.is_logged_in ? 'Deriv session ready' : 'Sign in to run strategies'}
                                </span>
                            </header>

                            <div className='rm-ai-bots__session-note' role='note'>
                                Strategy execution stays in this app’s browser session while connected; this is not a persistent 24/7 cloud runner.
                            </div>
                            <div className='rm-ai-bots__risk-note' role='note'>
                                High risk: a losing contract can lose its full stake. These rule sets are not trading recommendations or guarantees. Use Demo first; session stake and loss limits remain separate from strategy signals.
                            </div>

                            <section className='rm-ai-bots__strategies' aria-labelledby='rm-ai-bots-strategies-title'>
                                <div className='rm-ai-bots__section-heading'>
                                    <div>
                                        <h2 id='rm-ai-bots-strategies-title'>Your strategies</h2>
                                        <p>Ready-to-configure strategies for digit and tick markets.</p>
                                    </div>
                                    <span className='rm-ai-bots__strategy-count'>{visibleStrategies.length} strategies</span>
                                </div>

                                <div className='rm-ai-bots__catalog-toolbar'>
                                    <div className='rm-ai-bots__filters' role='group' aria-label='Filter strategies'>
                                        {([
                                            ['all', `All ${RISK_MANAGER_AI_BOTS.length}`],
                                            ['digits', `Digit patterns ${RISK_MANAGER_AI_BOTS.filter(bot => getStrategyCategory(bot) === 'digits').length}`],
                                            ['price', `Price & digit ${RISK_MANAGER_AI_BOTS.filter(bot => getStrategyCategory(bot) === 'price').length}`],
                                            ['multi', `Multi-market & ensemble ${RISK_MANAGER_AI_BOTS.filter(bot => getStrategyCategory(bot) === 'multi').length}`],
                                        ] as const).map(([filter, label]) => (
                                            <button
                                                key={filter}
                                                type='button'
                                                className={`rm-ai-bots__filter${strategyFilter === filter ? ' rm-ai-bots__filter--active' : ''}`}
                                                aria-pressed={strategyFilter === filter}
                                                onClick={() => setStrategyFilter(filter)}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    <label className='rm-ai-bots__search'>
                                        <svg viewBox='0 0 24 24' aria-hidden='true'><circle cx='10.8' cy='10.8' r='6.8' /><path d='m16 16 5 5' /></svg>
                                        <input
                                            type='search'
                                            aria-label='Search strategies'
                                            placeholder='Search strategies'
                                            value={strategySearch}
                                            onChange={event => setStrategySearch(event.target.value)}
                                        />
                                    </label>
                                </div>

                                {visibleStrategies.length > 0 ? (
                                    <div className='rm-ai-bots__grid'>
                                        {visibleStrategies.map(bot => (
                                            <article
                                                key={bot.id}
                                                className={`rm-ai-bots__card rm-ai-bots__card--${bot.accent}`}
                                                data-testid={`ai-bot-card-${bot.number}`}
                                            >
                                                <div className='rm-ai-bots__card-body'>
                                                    <div className='rm-ai-bots__card-head'>
                                                        <div className='rm-ai-bots__title-wrap'>
                                                            <span className='rm-ai-bots__number'>{bot.number}.</span>
                                                            <h3 className='rm-ai-bots__title'>{bot.title}</h3>
                                                        </div>
                                                    </div>
                                                    <p className='rm-ai-bots__desc'>{bot.description}</p>
                                                    {bot.entryRule && bot.recoveryRule && (
                                                        <details className='rm-ai-bots__public-rules'>
                                                            <summary>View entry and optional recovery rules</summary>
                                                            <p><strong>Entry:</strong> {bot.entryRule}</p>
                                                            <p><strong>Recovery:</strong> {bot.recoveryRule} (off by default)</p>
                                                            {bot.implementationNotes && <p><strong>Limits:</strong> {bot.implementationNotes}</p>}
                                                        </details>
                                                    )}
                                                    <div className='rm-ai-bots__card-meta'>
                                                        <span>{bot.supportsOptionalRecovery ? 'Optional recovery · off by default' : bot.hasRecovery ? 'Recovery rules' : 'Entry rules'}</span>
                                                        <span>{getStrategyCategory(bot) === 'multi' ? 'Multi-market & ensemble' : getStrategyCategory(bot) === 'price' ? 'Price & digit' : 'Digit pattern'}</span>
                                                        {bot.supportsOptionalRecovery && <span>High risk</span>}
                                                    </div>
                                                    <details className='rm-ai-bots__how-it-works'>
                                                        <summary>How it trades</summary>
                                                        <p>{bot.description} Review the market scope and risk settings before starting.</p>
                                                    </details>
                                                </div>

                                                <button
                                                    type='button'
                                                    className='rm-ai-bots__load-btn'
                                                    onClick={() => handleOpenBot(bot)}
                                                >
                                                    <span>Select strategy</span>
                                                    <span className='rm-ai-bots__arrow' aria-hidden='true'>→</span>
                                                </button>
                                            </article>
                                        ))}
                                    </div>
                                ) : (
                                    <div className='rm-ai-bots__empty'>No strategies match that search.</div>
                                )}
                            </section>
                        </div>
                    )}
                </main>
            </div>
        );
    }

    const statusBadgeLabel = isExecutingTrade
        ? virtualMode ? 'VIRTUAL TRADE' : 'EXECUTING TRADE'
        : isRunning
          ? virtualMode ? 'VIRTUAL SCANNING' : inRecovery ? 'RECOVERY SCANNING' : 'SCANNER ACTIVE'
          : 'SCANNER IDLE';

    return (
        <div className='ctai-layout' data-testid='rm-ai-scanner-workspace'>
            <CloudTraderSideNav activeSection={activeSection} onNavigate={handleNavigateSection} />
            <main className='ctai-layout__main'>
                <div className='rm-ai-bots rm-ai-bots--scanner'>
                    <div className='rm-ai-scanner'>
                {/* Top Strategy Header Bar */}
                <header className='rm-ai-scanner__topbar'>
                    <div className='rm-ai-scanner__topbar-info'>
                        <h2 className='rm-ai-scanner__topbar-title'>{selectedBot.title}</h2>
                        <p className='rm-ai-scanner__topbar-desc'>{selectedBot.description}</p>
                        <div className='ctai-strategy-tags' aria-label='Strategy characteristics'>
                            <span>{getStrategyCategory(selectedBot) === 'price' ? 'Price & digit' : getStrategyCategory(selectedBot) === 'multi' ? 'Multi-market' : 'Digit patterns'}</span><span>{selectedBot.supportsOptionalRecovery ? recoveryEnabled ? 'Recovery on' : 'Recovery off' : selectedBot.hasRecovery ? 'Recovery rules' : 'Entry rules'}</span><span>Risk limits configurable</span>
                        </div>
                    </div>
                    <div className='rm-ai-scanner__topbar-actions'>
                        <button
                            type='button'
                            className='rm-ai-scanner__back-btn'
                            aria-label='Back to strategies'
                            onClick={handleBackToStrategies}
                        >
                            <span aria-hidden='true'>←</span>
                            <span>Strategies</span>
                        </button>
                        <div
                            className={`rm-ai-scanner__status-pill${
                                isRunning ? ' rm-ai-scanner__status-pill--active' : ''
                            }${inRecovery ? ' rm-ai-scanner__status-pill--recovery' : ''}`}
                            data-testid='ai-scanner-status-pill'
                        >
                            <span className='rm-ai-scanner__status-dot' />
                            <span>{statusBadgeLabel}</span>
                        </div>
                    </div>
                </header>

                {/* Main 2-Column Scanner Grid */}
                <div className='rm-ai-scanner__main'>
                    {/* Left Panel: Scanner setup */}
                    <section className='rm-ai-scanner__setup-card'>
                        <div className='rm-ai-scanner__setup-head'>
                            <span className='rm-ai-scanner__setup-icon' aria-hidden='true'>
                                <svg width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
                                    <circle cx='12' cy='12' r='9' />
                                    <circle cx='12' cy='12' r='4' />
                                </svg>
                            </span>
                            <div>
                                <h3 className='rm-ai-scanner__setup-title'>Scanner setup</h3>
                                <div className='rm-ai-scanner__setup-sub'>CONFIGURE ENTRY CONFIRMATION</div>
                            </div>
                        </div>

                        <button
                            type='button'
                            className={`rm-ai-scanner__start-btn${
                                isRunning ? ' rm-ai-scanner__start-btn--running' : ''
                            }`}
                            onClick={handleToggleScanner}
                            data-testid='ai-scanner-toggle-btn'
                        >
                            <span aria-hidden='true'>{isRunning ? '■' : '▶'}</span>
                            <span>{isRunning ? 'STOP AI SCANNER' : 'START AI SCANNER'}</span>
                        </button>

                        <TradingRuleBox
                            bot={selectedBot}
                            entryCount={entryCount}
                            recoveryCount={recoveryCount}
                            matchDigitCount={matchDigitCount}
                            disabled={isRunning}
                            onChangeEntryCount={setEntryCount}
                            onChangeRecoveryCount={setRecoveryCount}
                            onChangeMatchDigitCount={setMatchDigitCount}
                            recoveryEnabled={recoveryEnabled}
                            onChangeRecoveryEnabled={enabled => {
                                setRecoveryEnabled(enabled);
                                if (activeSavedBotId) {
                                    const updated = savedCloudBots.map(bot => bot.id === activeSavedBotId ? { ...bot, recoveryEnabled: enabled } : bot);
                                    setSavedCloudBots(updated);
                                    writeSavedCloudBots(updated);
                                }
                            }}
                        />

                        <div className='rm-ai-scanner__field'>
                            <label className='rm-ai-scanner__label' htmlFor='ai-scanner-market-scope'>
                                MARKET SCOPE
                            </label>
                            <select
                                id='ai-scanner-market-scope'
                                className='rm-ai-scanner__select'
                                value={marketScope}
                                disabled={isRunning}
                                onChange={e => setMarketScope(e.target.value)}
                            >
                                <option value='ALL'>All Markets</option>
                                {activeMarkets.map(m => (
                                    <option key={m.symbol} value={m.symbol}>
                                        {m.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className='rm-ai-scanner__inputs-grid'>
                            <div className='rm-ai-scanner__field'>
                                <label className='rm-ai-scanner__label' htmlFor='ai-scanner-stake'>
                                    STAKE
                                </label>
                                <input
                                    id='ai-scanner-stake'
                                    className='rm-ai-scanner__input'
                                    type='number'
                                    min='0.35'
                                    step='0.1'
                                    disabled={isRunning}
                                    value={stakeInput}
                                    onChange={e => setStakeInput(e.target.value)}
                                />
                            </div>
                            <div className='rm-ai-scanner__field'>
                                <label className='rm-ai-scanner__label' htmlFor='ai-scanner-ticks'>
                                    TICKS
                                </label>
                                <input
                                    id='ai-scanner-ticks'
                                    className='rm-ai-scanner__input'
                                    type='number'
                                    min='1'
                                    max='10'
                                    step='1'
                                    disabled={isRunning}
                                    value={ticksInput}
                                    onChange={e => setTicksInput(e.target.value)}
                                />
                            </div>
                            <div className='rm-ai-scanner__field'>
                                <label className='rm-ai-scanner__label' htmlFor='ai-scanner-tp'>
                                    TAKE PROFIT
                                </label>
                                <input
                                    id='ai-scanner-tp'
                                    className='rm-ai-scanner__input'
                                    type='number'
                                    min='0.5'
                                    step='0.5'
                                    disabled={isRunning}
                                    value={takeProfitInput}
                                    onChange={e => setTakeProfitInput(e.target.value)}
                                />
                            </div>
                            <div className='rm-ai-scanner__field'>
                                <label className='rm-ai-scanner__label' htmlFor='ai-scanner-sl'>
                                    STOP LOSS
                                </label>
                                <input
                                    id='ai-scanner-sl'
                                    className='rm-ai-scanner__input'
                                    type='number'
                                    min='0.5'
                                    step='1'
                                    disabled={isRunning}
                                    value={stopLossInput}
                                    onChange={e => setStopLossInput(e.target.value)}
                                />
                            </div>
                            <div className='rm-ai-scanner__field'>
                                <label className='rm-ai-scanner__label' htmlFor='ai-scanner-martingale'>
                                    MARTINGALE
                                </label>
                                <input
                                    id='ai-scanner-martingale'
                                    className='rm-ai-scanner__input'
                                    type='number'
                                    min='1'
                                    step='0.1'
                                    disabled={isRunning}
                                    value={martingaleInput}
                                    onChange={e => setMartingaleInput(e.target.value)}
                                />
                            </div>
                            {selectedBot.id === 'under7-rec-evenodd-virtual' && (
                                <div className='rm-ai-scanner__field'>
                                    <label className='rm-ai-scanner__label' htmlFor='ai-scanner-virtual-losses'>
                                        VIRTUAL LOSSES REQUIRED
                                    </label>
                                    <input
                                        id='ai-scanner-virtual-losses'
                                        className='rm-ai-scanner__input'
                                        type='number'
                                        min='1'
                                        step='1'
                                        disabled={isRunning}
                                        value={virtualLossesInput}
                                        onChange={e => {
                                            virtualLossesEditedRef.current = true;
                                            setVirtualLossesInput(e.target.value);
                                            // Forget any gate opened under a different target; the
                                            // new target must be honoured from the next run.
                                            const nextTarget = normalizeVirtualTarget(e.target.value);
                                            const gateAccount = configRef.current.accountKey;
                                            const pending = virtualRecoveryByAccount.get(gateAccount);
                                            if (pending) {
                                                const updated = {
                                                    ...pending,
                                                    virtualLossesRequired: nextTarget,
                                                    virtualMode: pending.virtualLosses < nextTarget,
                                                };
                                                virtualRecoveryByAccount.set(gateAccount, updated);
                                                persistGate(gateAccount, updated);
                                            } else if (gateAccount) {
                                                writeVirtualGate(gateAccount, {
                                                    virtualLossesRequired: nextTarget,
                                                    inRecovery: false,
                                                    virtualLosses: 0,
                                                });
                                            }
                                        }}
                                        aria-describedby='ai-scanner-virtual-losses-help'
                                        data-testid='ai-scanner-virtual-losses'
                                    />
                                    <p id='ai-scanner-virtual-losses-help' className='rm-ai-scanner__rule-note'>
                                        After this many virtual losses, wait for the next real signal. Wins do not count.
                                    </p>
                                    {owedVirtualLosses > 0 && owedVirtualLosses < Number(virtualLossesInput || 1) && !isRunning && (
                                        <p className='rm-ai-scanner__rule-note'>
                                            This account still owes {owedVirtualLosses} of{' '}
                                            {virtualLossesInput || '1'} virtual losses from an unfinished run.{' '}
                                            <button
                                                type='button'
                                                className='rm-ai-scanner__link-button'
                                                onClick={handleClearVirtualGate}
                                                data-testid='ai-scanner-clear-virtual-gate'
                                            >
                                                Clear gate
                                            </button>{' '}
                                            only if you have confirmed there is no open real contract.
                                        </p>
                                    )}
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Right Panel: Live market scan */}
                    <section className='rm-ai-scanner__live-card'>
                        <div className='rm-ai-scanner__live-head'>
                            <div className='rm-ai-scanner__live-title-wrap'>
                                <svg
                                    className='rm-ai-scanner__live-icon'
                                    width='16'
                                    height='16'
                                    viewBox='0 0 24 24'
                                    fill='none'
                                    stroke='currentColor'
                                    strokeWidth='2.2'
                                    aria-hidden='true'
                                >
                                    <path d='M2 12h4l3-7 4 14 3-7h6' />
                                </svg>
                                <h3 className='rm-ai-scanner__live-title'>Live market scan</h3>
                            </div>
                            <span
                                className={`rm-ai-scanner__signals-pill${
                                    signalsReadyCount > 0 ? ' rm-ai-scanner__signals-pill--ready' : ''
                                }`}
                                data-testid='ai-scanner-signals-ready'
                            >
                                {signalsReadyCount} {signalsReadyCount === 1 ? 'SIGNAL READY' : 'SIGNALS READY'}
                            </span>
                        </div>

                        <div className='rm-ai-scanner__rows'>
                            {marketRows.map(row => {
                                const inScope = marketScope === 'ALL' || marketScope === row.symbol;
                                const isReady = inScope && row.evalResult.matched;
                                const boxSlots = row.evalResult.requiredCount;
                                const paddedDigits = Array.from({ length: boxSlots }, (_, idx) => {
                                    const offset = idx - (boxSlots - row.evalResult.recentDigits.length);
                                    return offset >= 0 ? row.evalResult.recentDigits[offset] : undefined;
                                });

                                return (
                                    <div
                                        key={row.symbol}
                                        className={`rm-ai-scanner__row${
                                            isReady ? ' rm-ai-scanner__row--matched' : ''
                                        }${!inScope ? ' rm-ai-scanner__row--dimmed' : ''}`}
                                        data-testid={`scanner-row-${row.symbol}`}
                                    >
                                        <div className='rm-ai-scanner__row-market'>
                                            <span
                                                className={`rm-ai-scanner__row-dot${
                                                    isReady ? ' rm-ai-scanner__row-dot--matched' : ''
                                                }`}
                                            />
                                            <div>
                                                <div className='rm-ai-scanner__row-name'>{row.label}</div>
                                                <div className='rm-ai-scanner__row-quote'>{row.quoteDisplay}</div>
                                            </div>
                                        </div>

                                        <div className='rm-ai-scanner__row-digits'>
                                            {paddedDigits.map((digit, i) => (
                                                <span
                                                    key={i}
                                                    className={`rm-ai-scanner__digit-box${
                                                        isReady ? ' rm-ai-scanner__digit-box--matched' : ''
                                                    }`}
                                                >
                                                    {digit !== undefined ? digit : '·'}
                                                </span>
                                            ))}
                                        </div>

                                        <div className='rm-ai-scanner__row-status'>
                                            <div className='rm-ai-scanner__row-action'>
                                                {inScope ? row.evalResult.actionLabel : 'Paused'}
                                            </div>
                                            <div className='rm-ai-scanner__row-sub'>
                                                {inScope ? row.evalResult.subLabel : 'Outside scope'}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                    <section className='rm-ai-scanner__deploy-card' aria-labelledby='ai-scanner-deploy-title'>
                        <h3 id='ai-scanner-deploy-title'>Deploy</h3>
                        <label htmlFor='ai-scanner-bot-name'>Bot name</label>
                        <input id='ai-scanner-bot-name' type='text' maxLength={60} value={botNameInput} disabled={isRunning} onChange={event => setBotNameInput(event.target.value)} placeholder={selectedBot.title} />
                        <p>Uses the Deriv account selected in the header. Saved bots stay stopped until you start them from Cloud Bots.</p>
                        <button type='button' onClick={handleCreateCloudBot} disabled={isRunning || !botNameInput.trim()}>▣ {activeSavedBotId ? 'Save changes' : 'Create bot'}</button>
                        <small>Local Start runs in this browser. Persistent Telegram starts require a synced saved bot, linked private chat, and an online worker; otherwise /startbot safely rejects the request.</small>
                    </section>
                </div>

                {/* Bottom Status & Total P/L Bar */}
                <footer className='rm-ai-scanner__footer' data-testid='ai-scanner-footer'>
                    <div className='rm-ai-scanner__footer-msg'>{footerMessage}</div>
                    <div
                        className={`rm-ai-scanner__footer-pl${
                            totalPL < 0 ? ' rm-ai-scanner__footer-pl--neg' : ''
                        }`}
                    >
                        Total P/L {totalPL > 0 ? `+${totalPL.toFixed(2)}` : totalPL.toFixed(2)}
                    </div>
                </footer>
                    </div>
                </div>
            </main>
        </div>
    );
});

export default AIBots;

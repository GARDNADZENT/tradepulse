import React, { useEffect, useState } from 'react';
import { generateOAuthURL } from '@/components/shared';
import { useStore } from '@/hooks/useStore';
import { DBOT_TABS } from '@/constants/bot-contents';
import CloudTradingGuide from '../tutorials/cloud-trading-guide';
import './cloud-trader.scss';

type CloudSection = 'home' | 'cloud-bots' | 'bots' | 'quick-bot' | 'bot-import' | 'ai-build' | 'strategies' | 'history' | 'guide';
type StrategyFilter = 'all' | 'digit' | 'risk' | 'multi';

const NAV_ITEMS: Array<{ id: CloudSection; label: string; icon: string }> = [
    { id: 'home', label: 'Home', icon: '⌂' },
    { id: 'cloud-bots', label: 'Cloud Bots', icon: '☁' },
    { id: 'quick-bot', label: 'Quick Bot', icon: 'ϟ' },
    { id: 'bot-import', label: 'AI Bot Import', icon: '↥' },
    { id: 'ai-build', label: 'AI Build', icon: '✦' },
    { id: 'bots', label: 'My Bots', icon: '▣' },
    { id: 'strategies', label: 'Strategies', icon: '◇' },
    { id: 'history', label: 'History', icon: '⌁' },
];

const BOT_TEMPLATES = [
    { id: 'extreme-digit-reversal', name: 'Extreme Digit Reversal', accent: 'blue', category: 'digit', summary: 'Looks for a snapback after a digit becomes unusually common or rare.', signals: 'Recent digit frequency · reversal threshold', risk: 'High variance · demo first', market: 'Derived indices', detail: 'Waits for an extreme digit distribution before flagging a possible reversal setup.' },
    { id: 'digit-frequency-imbalance', name: 'Digit Frequency Imbalance', accent: 'blue', category: 'digit', summary: 'Compares recent digit counts with a rolling baseline.', signals: 'Frequency window · deviation score', risk: 'High variance · demo first', market: 'Digit markets', detail: 'Highlights when the latest digit mix departs from its recent rolling average.' },
    { id: 'alternating-digit-pattern', name: 'Alternating Digit Pattern', accent: 'blue', category: 'digit', summary: 'Scans for repeated alternation between digit groups.', signals: 'Alternation count · sequence length', risk: 'High variance · demo first', market: 'Digit markets', detail: 'Marks alternating sequences for review; it does not predict or guarantee the next tick.' },
    { id: 'digit-momentum-exhaustion', name: 'Digit Momentum Exhaustion', accent: 'blue', category: 'digit', summary: 'Looks for a slowdown after a short burst in digit frequency.', signals: 'Momentum window · exhaustion threshold', risk: 'High variance · demo first', market: 'Derived indices', detail: 'Uses a short frequency burst and a configurable slowdown condition as a research signal.' },
    { id: 'multi-window-digit-consensus', name: 'Multi-Window Digit Consensus', accent: 'blue', category: 'digit', summary: 'Compares digit distributions across short and longer windows.', signals: 'Fast window · slow window · agreement', risk: 'High variance · demo first', market: 'Digit markets', detail: 'Shows when more than one observation window points to a similar distribution.' },
    { id: 'statistical-regime-switcher', name: 'Statistical Regime Switcher', accent: 'risk', category: 'risk', summary: 'Separates quiet and volatile periods using a rolling measure.', signals: 'Volatility band · regime threshold', risk: 'Risk guard · demo first', market: 'Derived indices', detail: 'Changes its research state when the measured activity crosses configured bands.' },
    { id: 'trend-ema-confirmation', name: 'Trend and EMA Confirmation', accent: 'risk', category: 'risk', summary: 'Uses moving-average direction as a second trend check.', signals: 'EMA fast/slow · direction filter', risk: 'Moderate · demo first', market: 'Synthetic indices', detail: 'Requires a directional trend and moving-average confirmation before showing a setup.' },
    { id: 'digit-transition-matrix', name: 'Digit Transition Matrix', accent: 'blue', category: 'digit', summary: 'Summarizes which digits followed other digits in a sample.', signals: 'Transition counts · sample window', risk: 'High variance · demo first', market: 'Digit markets', detail: 'Displays historical transition frequencies as context, not as a reliable forecast.' },
    { id: 'cross-market-opportunity-scanner', name: 'Cross-Market Opportunity Scanner', accent: 'multi', category: 'multi', summary: 'Compares configured markets for simultaneous signal conditions.', signals: 'Market comparison · signal agreement', risk: 'Risk guard · demo first', market: 'Multiple markets', detail: 'Surfaces coincident conditions across markets for manual review.' },
    { id: 'volatility-compression-breakout', name: 'Volatility Compression Breakout', accent: 'risk', category: 'risk', summary: 'Flags a range contraction followed by a possible expansion.', signals: 'Range width · volatility expansion', risk: 'Risk guard · demo first', market: 'Synthetic indices', detail: 'Looks for compressed ranges and a later move outside a defined boundary.' },
    { id: 'mean-reversion-channel', name: 'Mean Reversion Channel', accent: 'risk', category: 'risk', summary: 'Tracks distance from a rolling center line and channel.', signals: 'Rolling mean · channel width', risk: 'Risk guard · demo first', market: 'Derived indices', detail: 'Highlights when price moves far from a rolling center; reversals are not assured.' },
    { id: 'adaptive-ensemble-strategy', name: 'Adaptive Ensemble Strategy', accent: 'multi', category: 'multi', summary: 'Combines several configurable signals into one review score.', signals: 'Weighted signals · agreement score', risk: 'Risk guard · demo first', market: 'Multiple markets', detail: 'Combines selected indicators as a research aid; it does not auto-select a safe trade.' },
];

const STRATEGY_FILTERS: Array<{ id: StrategyFilter; label: string }> = [
    { id: 'all', label: 'All · 12' },
    { id: 'digit', label: 'Digit patterns · 6' },
    { id: 'risk', label: 'Risk guard · 4' },
    { id: 'multi', label: 'Multi-market & ensemble · 2' },
];

const COPIED_BOTS_STORAGE_KEY = 'tradepulse-cloud-trader-copied-bots';

const CloudTrader = () => {
    const { client, dashboard } = useStore();
    const [section, setSection] = useState<CloudSection>('strategies');
    const [strategyFilter, setStrategyFilter] = useState<StrategyFilter>('all');
    const [copiedNotice, setCopiedNotice] = useState('');
    const [isSigningIn, setIsSigningIn] = useState(false);
    const [signInError, setSignInError] = useState('');
    const [copiedBots, setCopiedBots] = useState<string[]>(() => {
        try {
            const stored = JSON.parse(window.localStorage.getItem(COPIED_BOTS_STORAGE_KEY) || '[]');
            return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
        } catch {
            return [];
        }
    });
    const accountId = client?.loginid || 'No Deriv account connected';
    const accountType = client?.is_virtual ? 'Demo' : client?.loginid ? 'Real' : 'Not connected';
    const sectionTitle = section === 'guide' ? 'How Cloud Trading works' : NAV_ITEMS.find(item => item.id === section)?.label || 'Overview';

    useEffect(() => {
        try {
            window.localStorage.setItem(COPIED_BOTS_STORAGE_KEY, JSON.stringify(copiedBots));
        } catch {
            // Keep bot copying available in-memory when browser storage is disabled.
        }
    }, [copiedBots]);

    const copyBot = (templateId: string) => {
        const strategy = BOT_TEMPLATES.find(bot => bot.id === templateId);
        setCopiedBots(current => [...current, `${templateId}-${Date.now()}`]);
        setCopiedNotice(`${strategy?.name || 'Strategy'} loaded to My Bots preview. It has not been deployed or started.`);
    };

    const startDerivSignIn = async () => {
        setIsSigningIn(true);
        setSignInError('');
        try {
            const oauthUrl = await generateOAuthURL();
            if (!oauthUrl) throw new Error('Deriv sign-in is not configured for this site.');
            window.location.replace(oauthUrl);
        } catch (error) {
            setSignInError(error instanceof Error ? error.message : 'Unable to start Deriv sign-in.');
            setIsSigningIn(false);
        }
    };

    const goToLocalTab = (tab: number) => dashboard.setActiveTab(tab);

    const renderEmptyState = (title: string, description: string, action?: { label: string; onClick: () => void }) => (
        <div className='cloud-trader__empty-state'>
            <div className='cloud-trader__empty-icon' aria-hidden='true'>☁</div>
            <h2>{title}</h2>
            <p>{description}</p>
            {action && (
                    <button type='button' className='cloud-trader__primary-button' onClick={action.onClick}>
                    {action.label}
                </button>
            )}
        </div>
    );

    const renderHome = () => (
        <>
            <div className='cloud-trader__preview-alert' role='note'>
                <span className='cloud-trader__alert-icon' aria-hidden='true'>i</span>
                <div>
                    <strong>Cloud execution is not connected on this site.</strong>
                    <span>This workspace is a standalone preview and does not store API tokens, run server bots, or place trades.</span>
                </div>
                <button type='button' className='cloud-trader__text-button' onClick={() => setSection('guide')}>
                    Learn how it works <span aria-hidden='true'>›</span>
                </button>
            </div>

            <section className='cloud-trader__telegram-card' aria-label='Telegram notifications status'>
                <div className='cloud-trader__telegram-icon' aria-hidden='true'>➤</div>
                <div className='cloud-trader__telegram-copy'>
                    <strong>Telegram notifications</strong>
                    <span>Cloud alert delivery is not connected</span>
                </div>
                <span className='cloud-trader__status-pill'><i /> Not connected</span>
                <button type='button' className='cloud-trader__secondary-button' onClick={() => setSection('guide')}>
                    View guide
                </button>
            </section>

            <section className='cloud-trader__stats' aria-label='Cloud trading summary'>
                {[
                    { label: 'Cloud bots', value: '—', caption: 'No cloud runner connected' },
                    { label: 'Total result', value: '—', caption: 'Cloud results unavailable' },
                    { label: 'Trades today', value: '—', caption: 'No cloud trade history' },
                    { label: 'Win rate', value: '—', caption: 'No settled cloud trades' },
                ].map(stat => (
                    <article className='cloud-trader__stat-card' key={stat.label}>
                        <span>{stat.label}</span>
                        <strong>{stat.value}</strong>
                        <small>{stat.caption}</small>
                    </article>
                ))}
            </section>

            <div className='cloud-trader__dashboard-grid'>
                <section className='cloud-trader__panel cloud-trader__performance'>
                    <div className='cloud-trader__panel-heading'>
                        <div><h2>Performance</h2><p>Cumulative cloud profit &amp; loss</p></div>
                        <span className='cloud-trader__period-label'>No data yet</span>
                    </div>
                    <div className='cloud-trader__chart-empty'>
                        <svg viewBox='0 0 600 150' role='img' aria-label='Empty performance chart'>
                            <path d='M8 25H592M8 62H592M8 99H592M8 136H592' />
                            <path className='cloud-trader__chart-dash' d='M8 99H592' />
                        </svg>
                        <span>Performance appears here when a cloud runner is connected.</span>
                    </div>
                </section>

                <section className='cloud-trader__panel cloud-trader__recent'>
                    <div className='cloud-trader__panel-heading'>
                        <div><h2>Recent trades</h2><p>Latest cloud-runner activity</p></div>
                    </div>
                    <div className='cloud-trader__list-empty'>No cloud trades to show.</div>
                </section>
            </div>

            <section className='cloud-trader__panel cloud-trader__bot-performance'>
                <div className='cloud-trader__panel-heading'>
                    <div><h2>Bot performance</h2><p>Cloud sessions linked to this workspace</p></div>
                    <button type='button' className='cloud-trader__text-button' onClick={() => setSection('bots')}>
                        Manage bots <span aria-hidden='true'>›</span>
                    </button>
                </div>
                <div className='cloud-trader__table-wrap'>
                    <table>
                        <thead><tr><th>Bot</th><th>Status</th><th>Trades</th><th>Wins</th><th>Losses</th><th>Win rate</th><th>Profit</th></tr></thead>
                        <tbody><tr><td colSpan={7}>No cloud bot sessions are connected.</td></tr></tbody>
                    </table>
                </div>
            </section>
        </>
    );

    const renderMyBots = () => (
        <div className='cloud-trader__catalog'>
            <div className='cloud-trader__catalog-notice' role='note'>Preview workspace · these saved strategy cards are local only and do not launch a cloud bot.</div>
            {copiedBots.length ? (
                <div className='cloud-trader__strategy-grid'>
                    {copiedBots.map((copyId, index) => {
                        const strategy = BOT_TEMPLATES.find(bot => copyId.startsWith(`${bot.id}-`));
                        if (!strategy) return null;
                        return (
                            <article className='cloud-trader__strategy-card' key={copyId}>
                                <header><span>{String(index + 1).padStart(2, '0')}.</span><h3>{strategy.name}</h3></header>
                                <p>{strategy.summary}</p>
                                <div className='cloud-trader__strategy-detail'><b>Signal inputs</b><span>{strategy.signals}</span></div>
                                <div className='cloud-trader__strategy-detail'><b>Risk profile</b><span>{strategy.risk}</span></div>
                                <button type='button' className='cloud-trader__load-button' onClick={() => setCopiedBots(current => current.filter(id => id !== copyId))}>
                                    Remove from My Bots
                                </button>
                            </article>
                        );
                    })}
                </div>
            ) : (
                <div className='cloud-trader__catalog-empty'>
                    <h2>No strategies loaded</h2>
                    <p>Choose a strategy from the catalog. Loading only saves a preview card in this browser; it does not create a bot.</p>
                    <button type='button' className='cloud-trader__load-button' onClick={() => setSection('strategies')}>Browse strategies</button>
                </div>
            )}
        </div>
    );

    const renderStrategyCatalog = () => {
        const strategies = strategyFilter === 'all'
            ? BOT_TEMPLATES
            : BOT_TEMPLATES.filter(strategy => strategy.category === strategyFilter);

        return (
            <div className='cloud-trader__catalog'>
                <div className='cloud-trader__filter-row' role='group' aria-label='Filter strategy catalog'>
                    {STRATEGY_FILTERS.map(filter => (
                        <button
                            type='button'
                            key={filter.id}
                            className={`cloud-trader__filter${strategyFilter === filter.id ? ' cloud-trader__filter--active' : ''}`}
                            aria-pressed={strategyFilter === filter.id}
                            onClick={() => setStrategyFilter(filter.id)}
                        >
                            {filter.label}
                        </button>
                    ))}
                </div>
                {copiedNotice && (
                    <div className='cloud-trader__catalog-success' role='status'>
                        <span>{copiedNotice}</span>
                        <button type='button' onClick={() => setSection('bots')}>View My Bots</button>
                    </div>
                )}
                <div className='cloud-trader__strategy-grid'>
                    {strategies.map(strategy => (
                        <article className={`cloud-trader__strategy-card cloud-trader__strategy-card--${strategy.accent}`} key={strategy.id}>
                            <header><span>{String(BOT_TEMPLATES.indexOf(strategy) + 1).padStart(2, '0')}.</span><h3>{strategy.name}</h3></header>
                            <span className='cloud-trader__strategy-kicker'>How it works</span>
                            <p>{strategy.summary}</p>
                            <div className='cloud-trader__strategy-detail'><b>Strategy</b><span>{strategy.signals}</span></div>
                            <div className='cloud-trader__strategy-detail'><b>Market</b><span>{strategy.market}</span></div>
                            <div className='cloud-trader__strategy-detail'><b>Risk</b><span>{strategy.risk}</span></div>
                            <div className='cloud-trader__strategy-rule' />
                            <p className='cloud-trader__strategy-description'>Experimental strategy; historical patterns are not guarantees. Review risk and test in demo mode.</p>
                            <button type='button' className='cloud-trader__load-button' onClick={() => copyBot(strategy.id)}>
                                <span aria-hidden='true'>▣</span> Load strategy <span className='cloud-trader__load-arrow' aria-hidden='true'>›</span>
                            </button>
                        </article>
                    ))}
                </div>
            </div>
        );
    };

    const renderSection = () => {
        switch (section) {
            case 'home':
                return renderHome();
            case 'cloud-bots':
                return renderEmptyState(
                    'Cloud Bots are not connected',
                    'This workspace is a visual preview only. It has no cloud runner and cannot store a trade token or run server-side strategies.',
                    { label: 'Browse strategy previews', onClick: () => setSection('strategies') }
                );
            case 'bots':
                return renderMyBots();
            case 'quick-bot':
                return renderEmptyState(
                    'Quick Bot is not connected to a cloud runner',
                    'You can still build and run browser-based strategies in Bot Builder. Those strategies stop running when their browser session ends; they are not server bots.',
                    { label: 'Open Bot Builder', onClick: () => goToLocalTab(DBOT_TABS.BOT_BUILDER) }
                );
            case 'bot-import':
                return renderEmptyState(
                    'Import a bot to the local library',
                    'XML imports in this app load into the local Bot Builder workflow; they are not uploaded to a cloud runner.',
                    { label: 'Open Free Bots', onClick: () => goToLocalTab(DBOT_TABS.FREE_BOTS) }
                );
            case 'ai-build':
                return renderEmptyState(
                    'AI cloud builds are not connected',
                    'The server-side build and deployment pipeline described in the guide is not available in this workspace. Use the local AI tools to explore strategies without implying a cloud deployment.',
                    { label: 'Open AI Developer', onClick: () => goToLocalTab(DBOT_TABS.AI_DEVELOPER) }
                );
            case 'strategies':
                return renderStrategyCatalog();
            case 'history':
                return renderEmptyState(
                    'No cloud history available',
                    'Trade history will appear when a cloud service is connected. This page does not infer cloud results from your Deriv account.'
                );
            case 'guide':
                return <CloudTradingGuide />;
            default:
                return renderHome();
        }
    };

    return (
        <div className='cloud-trader' data-testid='cloud-trader-page'>
            <header className='cloud-trader__globalbar'>
                <div className='cloud-trader__global-brand'><span aria-hidden='true'>☁</span><strong>Cloud Trader</strong><small>Strategies workspace</small></div>
                <div className='cloud-trader__global-status'>
                    <span><i /> Preview · Cloud execution off</span>
                    <strong>{accountId}</strong>
                    <button type='button' className='cloud-trader__deriv-signin' onClick={startDerivSignIn} disabled={isSigningIn}>
                        {isSigningIn ? 'Opening Deriv…' : client?.loginid ? 'Switch account' : 'Sign in with Deriv'}
                    </button>
                </div>
            </header>
            <div className='cloud-trader__workspace'>
            <aside className='cloud-trader__sidebar' aria-label='Cloud Trader navigation'>
                <div className='cloud-trader__brand'>
                    <span className='cloud-trader__brand-mark' aria-hidden='true'>☁</span>
                    <span><strong>Cloud Trader</strong><small>Trading workspace</small></span>
                </div>
                <div className='cloud-trader__account'>
                    <span className='cloud-trader__account-avatar' aria-hidden='true'>◉</span>
                    <span className='cloud-trader__account-copy'><strong>{accountId}</strong><small>{accountType} account · {client?.currency || '—'}</small></span>
                    <span className='cloud-trader__account-check' aria-label='Current account'>✓</span>
                </div>
                <nav className='cloud-trader__nav' aria-label='Cloud Trader sections'>
                    {NAV_ITEMS.map(item => (
                        <button
                            type='button'
                            key={item.id}
                            className={`cloud-trader__nav-item${section === item.id ? ' cloud-trader__nav-item--active' : ''}`}
                            aria-current={section === item.id ? 'page' : undefined}
                            onClick={() => setSection(item.id)}
                        >
                            <span className='cloud-trader__nav-icon' aria-hidden='true'>{item.icon}</span>
                            {item.label}
                        </button>
                    ))}
                </nav>
                <div className='cloud-trader__sidebar-footer'>
                    <span className='cloud-trader__preview-badge'>PREVIEW</span>
                    <p>Cloud execution is not configured here.</p>
                    <button type='button' onClick={() => setSection('guide')}>Read the safety guide</button>
                </div>
            </aside>

            <main className={`cloud-trader__main${section === 'strategies' ? ' cloud-trader__main--catalog' : ''}`}>
                <header className='cloud-trader__topbar'>
                    <div><span className='cloud-trader__crumb'>CLOUD TRADER</span><h1>{sectionTitle}</h1></div>
                    <div className='cloud-trader__topbar-status'><span className='cloud-trader__status-dot' /> Cloud session not linked</div>
                </header>
                {section !== 'guide' && <div className='cloud-trader__account-note'>Account in main app: <strong>{accountId}</strong><span>{accountType}</span> · Cloud access is separate and not connected.</div>}
                {signInError && <div className='cloud-trader__signin-error' role='alert'>{signInError}</div>}
                <div className={`cloud-trader__content${section === 'guide' ? ' cloud-trader__content--guide' : section === 'strategies' || section === 'bots' ? ' cloud-trader__content--catalog' : ''}`}>
                    {renderSection()}
                </div>
                {section === 'strategies' && (
                    <div className='cloud-trader__floating-tools' aria-label='Quick actions'>
                        <button type='button' aria-label='Open Cloud Trading help' onClick={() => setSection('guide')}>?</button>
                        <button type='button' aria-label='Open AI Builder' onClick={() => setSection('ai-build')}>AI</button>
                    </div>
                )}
            </main>
            </div>
        </div>
    );
};

export default CloudTrader;

import React, { useEffect, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { DBOT_TABS } from '@/constants/bot-contents';
import CloudTradingGuide from '../tutorials/cloud-trading-guide';
import './cloud-trader.scss';

type CloudSection = 'home' | 'bots' | 'quick-bot' | 'bot-import' | 'ai-build' | 'strategies' | 'history' | 'guide';

const NAV_ITEMS: Array<{ id: CloudSection; label: string; icon: string }> = [
    { id: 'home', label: 'Overview', icon: '⌂' },
    { id: 'bots', label: 'My Bots', icon: '▣' },
    { id: 'quick-bot', label: 'Quick Bot', icon: 'ϟ' },
    { id: 'bot-import', label: 'Import Bot', icon: '↥' },
    { id: 'ai-build', label: 'AI Builder', icon: '✦' },
    { id: 'strategies', label: 'Bot Library', icon: '◇' },
    { id: 'history', label: 'Trade History', icon: '⌁' },
];

const BOT_TEMPLATES = [
    { id: 'even-odd', name: 'Even & Odd', accent: 'blue', description: 'Digit contract starter · demo template', tags: ['Digits', 'Even/Odd'] },
    { id: 'over-under', name: 'Over & Under', accent: 'green', description: 'Digit contract starter · demo template', tags: ['Digits', 'Over/Under'] },
    { id: 'digit-match', name: 'Digit Match', accent: 'violet', description: 'Digit contract starter · demo template', tags: ['Digits', 'Match'] },
    { id: 'rise-fall', name: 'Rise & Fall', accent: 'orange', description: 'Direction contract starter · demo template', tags: ['Up/Down', 'Ticks'] },
];

const COPIED_BOTS_STORAGE_KEY = 'tradepulse-cloud-trader-copied-bots';

const CloudTrader = () => {
    const { client, dashboard } = useStore();
    const [section, setSection] = useState<CloudSection>('home');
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
        setCopiedBots(current => [...current, `${templateId}-${Date.now()}`]);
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

    const renderBotLibrary = (showCopiedBots: boolean) => (
        <div className='cloud-trader__library'>
            <header className='cloud-trader__library-heading'>
                <div>
                    <span className='cloud-trader__eyebrow'>{showCopiedBots ? 'YOUR WORKSPACE' : 'STARTER STRATEGIES'}</span>
                    <h2>{showCopiedBots ? 'My Bots' : 'Copy a starter bot'}</h2>
                    <p>{showCopiedBots ? 'Preview copies are saved in this browser only.' : 'Browse a template and add a preview copy to My Bots.'}</p>
                </div>
                {showCopiedBots && (
                    <button type='button' className='cloud-trader__secondary-button' onClick={() => setSection('strategies')}>
                        Browse templates
                    </button>
                )}
            </header>

            <div className='cloud-trader__local-copy-note' role='note'>
                <strong>Local preview only.</strong> Copying adds an example to this browser; it does not create a cloud bot, connect a trade token, or start trading.
            </div>

            {showCopiedBots ? (
                copiedBots.length ? (
                    <div className='cloud-trader__template-grid'>
                        {copiedBots.map((copyId, index) => {
                            const template = BOT_TEMPLATES.find(bot => copyId.startsWith(`${bot.id}-`));
                            if (!template) return null;
                            return (
                                <article className={`cloud-trader__template-card cloud-trader__template-card--${template.accent}`} key={copyId}>
                                    <div className='cloud-trader__template-visual' aria-hidden='true'><span>{template.name === 'Even & Odd' ? 'E / O' : template.name === 'Over & Under' ? 'O / U' : template.name === 'Digit Match' ? '0 = ?' : '↑ / ↓'}</span></div>
                                    <div className='cloud-trader__template-body'>
                                        <span className='cloud-trader__template-label'>LOCAL COPY {index + 1}</span>
                                        <h3>{template.name} (copy)</h3>
                                        <p>Preview card only—not bot XML, and it cannot run or trade.</p>
                                        <button
                                            type='button'
                                            className='cloud-trader__secondary-button'
                                            onClick={() => setCopiedBots(current => current.filter(id => id !== copyId))}
                                        >
                                            Remove copy
                                        </button>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                ) : (
                    <div className='cloud-trader__library-empty'>
                        <span aria-hidden='true'>▣</span>
                        <h3>No copied bots yet</h3>
                        <p>Pick a starter template from the library. The saved card is only a preview; it does not create or run a trading bot.</p>
                        <button type='button' className='cloud-trader__primary-button' onClick={() => setSection('strategies')}>
                            Explore bot library
                        </button>
                    </div>
                )
            ) : (
                <div className='cloud-trader__template-grid'>
                    {BOT_TEMPLATES.map(template => (
                        <article className={`cloud-trader__template-card cloud-trader__template-card--${template.accent}`} key={template.id}>
                            <div className='cloud-trader__template-visual' aria-hidden='true'>
                                <span>{template.name === 'Even & Odd' ? 'E / O' : template.name === 'Over & Under' ? 'O / U' : template.name === 'Digit Match' ? '0 = ?' : '↑ / ↓'}</span>
                                <i>DEMO</i>
                            </div>
                            <div className='cloud-trader__template-body'>
                                <span className='cloud-trader__template-label'>STARTER TEMPLATE</span>
                                <h3>{template.name}</h3>
                                <p>{template.description}</p>
                                <div className='cloud-trader__template-tags'>{template.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
                                <button type='button' className='cloud-trader__primary-button' onClick={() => copyBot(template.id)}>
                                    Copy bot
                                </button>
                            </div>
                        </article>
                    ))}
                </div>
            )}
        </div>
    );

    const renderSection = () => {
        switch (section) {
            case 'home':
                return renderHome();
            case 'bots':
                return renderBotLibrary(true);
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
                return renderBotLibrary(false);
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

            <main className='cloud-trader__main'>
                <header className='cloud-trader__topbar'>
                    <div><span className='cloud-trader__crumb'>CLOUD TRADER</span><h1>{sectionTitle}</h1></div>
                    <div className='cloud-trader__topbar-status'><span className='cloud-trader__status-dot' /> Cloud session not linked</div>
                </header>
                {section !== 'guide' && <div className='cloud-trader__account-note'>Account in main app: <strong>{accountId}</strong><span>{accountType}</span> · Cloud access is separate and not connected.</div>}
                <div className={`cloud-trader__content${section === 'guide' ? ' cloud-trader__content--guide' : ''}`}>
                    {renderSection()}
                </div>
            </main>
        </div>
    );
};

export default CloudTrader;

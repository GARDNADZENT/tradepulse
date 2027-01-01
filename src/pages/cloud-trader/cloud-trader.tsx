import React, { useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { DBOT_TABS } from '@/constants/bot-contents';
import CloudTradingGuide from '../tutorials/cloud-trading-guide';
import './cloud-trader.scss';

type CloudSection = 'home' | 'bots' | 'quick-bot' | 'bot-import' | 'ai-build' | 'strategies' | 'history' | 'guide';

const NAV_ITEMS: Array<{ id: CloudSection; label: string; icon: string }> = [
    { id: 'home', label: 'Home', icon: '⌂' },
    { id: 'bots', label: 'Cloud Bots', icon: '▣' },
    { id: 'quick-bot', label: 'Quick Bot', icon: 'ϟ' },
    { id: 'bot-import', label: 'AI Bot Import', icon: '↥' },
    { id: 'ai-build', label: 'AI Build', icon: '✦' },
    { id: 'strategies', label: 'Strategies', icon: '◇' },
    { id: 'history', label: 'History', icon: '⌁' },
];

const CloudTrader = () => {
    const { client, dashboard } = useStore();
    const [section, setSection] = useState<CloudSection>('home');
    const accountId = client?.loginid || 'No Deriv account connected';
    const accountType = client?.is_virtual ? 'Demo' : client?.loginid ? 'Real' : 'Not connected';
    const sectionTitle = section === 'guide' ? 'How Cloud Trading works' : NAV_ITEMS.find(item => item.id === section)?.label || 'Home';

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

    const renderSection = () => {
        switch (section) {
            case 'home':
                return renderHome();
            case 'bots':
                return renderEmptyState(
                    'No cloud bots connected',
                    'Cloud Bots will list server-run strategies and their live status once this site is connected to a cloud execution service. Nothing is running from this preview.',
                    { label: 'See how cloud bots work', onClick: () => setSection('guide') }
                );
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
                return renderEmptyState(
                    'Cloud strategy library is not connected',
                    'This app’s Free Bots and AI Bots libraries are local workflows. They do not start a private server runner or connect a cloud trade token.',
                    { label: 'Browse local strategies', onClick: () => goToLocalTab(DBOT_TABS.FREE_BOTS) }
                );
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

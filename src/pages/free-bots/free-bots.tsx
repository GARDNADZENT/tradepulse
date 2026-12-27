import React, { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { buildRiskManagerAIBotXml, RISK_MANAGER_AI_BOTS } from '../ai-bots/ai-bot-presets';
import type { RiskManagerAIBotId } from '../ai-bots/ai-bot-presets';
import './free-bots.scss';

type BotCategory = 'all' | 'core' | 'recovery';

interface AIBotXmlEntry {
    id: RiskManagerAIBotId;
    name: string;
    category: Exclude<BotCategory, 'all'>;
    strategy: string;
    description: string;
}

// These seven presets have faithful single-symbol Blockly XML equivalents. The
// remaining three AI Scanner strategies need multi-market or virtual execution
// that Blockly XML cannot currently represent without changing their behavior.
const XML_BOT_IDS = new Set<RiskManagerAIBotId>([
    'even-odd-ai',
    'over4-under5-ai',
    'rise-fall-ai',
    'over2-rec-evenodd',
    'over2-rec-range',
    'under7-rec-evenodd',
    'under7-rec-range',
]);

const AI_XML_BOT_CATALOG: AIBotXmlEntry[] = RISK_MANAGER_AI_BOTS.filter(bot => XML_BOT_IDS.has(bot.id)).map(bot => ({
    id: bot.id,
    name: bot.title,
    category: bot.hasRecovery ? 'recovery' : 'core',
    strategy: bot.hasRecovery ? 'AI Recovery Strategy' : 'AI Entry Strategy',
    description: bot.description,
}));

const CANDLES: Array<{ x: number; wTop: number; wBot: number; bTop: number; bH: number; bull: boolean }> = [
    { x: 20, wTop: 72, wBot: 96, bTop: 78, bH: 12, bull: true },
    { x: 35, wTop: 65, wBot: 92, bTop: 71, bH: 15, bull: false },
    { x: 50, wTop: 55, wBot: 86, bTop: 62, bH: 16, bull: true },
    { x: 65, wTop: 54, wBot: 84, bTop: 60, bH: 16, bull: false },
    { x: 80, wTop: 48, wBot: 80, bTop: 54, bH: 18, bull: true },
    { x: 180, wTop: 40, wBot: 70, bTop: 46, bH: 16, bull: true },
    { x: 195, wTop: 44, wBot: 74, bTop: 50, bH: 15, bull: false },
    { x: 210, wTop: 32, wBot: 62, bTop: 38, bH: 15, bull: false },
    { x: 225, wTop: 36, wBot: 66, bTop: 42, bH: 15, bull: false },
    { x: 240, wTop: 20, wBot: 52, bTop: 26, bH: 17, bull: true },
];

const BotCardArtwork: React.FC<{ number: number }> = ({ number }) => {
    const auraId = `tp-bot-aura-${number}`;
    const numGradId = `tp-bot-num-${number}`;
    const isDoubleDigit = number >= 10;

    return (
        <div className='free-bot-card__artwork' aria-hidden='true'>
            <svg viewBox='0 0 260 112' className='free-bot-card__svg' preserveAspectRatio='xMidYMid meet'>
                <defs>
                    <radialGradient id={auraId} cx='50%' cy='56%' r='46%'>
                        <stop offset='0%' stopColor='#0f52ba' stopOpacity='0.52' />
                        <stop offset='58%' stopColor='#082a6b' stopOpacity='0.22' />
                        <stop offset='100%' stopColor='#040b1a' stopOpacity='0' />
                    </radialGradient>
                    <linearGradient id={numGradId} x1='0%' y1='0%' x2='0%' y2='100%'>
                        <stop offset='0%' stopColor='#2575fc' />
                        <stop offset='55%' stopColor='#0e47b8' />
                        <stop offset='100%' stopColor='#08276e' />
                    </linearGradient>
                </defs>

                <ellipse cx='130' cy='62' rx='82' ry='48' fill={`url(#${auraId})`} />

                {CANDLES.map(c => {
                    const color = c.bull ? '#1d6bf3' : '#d93438';
                    return (
                        <g key={c.x}>
                            <line
                                x1={c.x}
                                y1={c.wTop}
                                x2={c.x}
                                y2={c.wBot}
                                stroke={color}
                                strokeWidth='1.35'
                                strokeLinecap='round'
                                opacity='0.92'
                            />
                            <rect
                                x={c.x - 4}
                                y={c.bTop}
                                width='8'
                                height={c.bH}
                                rx='1.5'
                                fill={color}
                                opacity='0.95'
                            />
                        </g>
                    );
                })}

                <ellipse
                    cx='130'
                    cy='91'
                    rx={isDoubleDigit ? '31' : '25'}
                    ry='7.2'
                    fill='rgba(14, 71, 184, 0.2)'
                    stroke='#2b8aff'
                    strokeWidth='1.75'
                />
                <ellipse
                    cx='130'
                    cy='91'
                    rx={isDoubleDigit ? '21' : '16.5'}
                    ry='4.1'
                    fill='none'
                    stroke='rgba(125, 211, 252, 0.42)'
                    strokeWidth='1'
                />

                <text
                    x='130'
                    y='80'
                    textAnchor='middle'
                    fill={`url(#${numGradId})`}
                    stroke='#47a8ff'
                    strokeWidth='2.2'
                    paintOrder='stroke fill'
                    fontFamily="'Inter', system-ui, -apple-system, sans-serif"
                    fontWeight='900'
                    fontSize={isDoubleDigit ? '54' : '64'}
                    letterSpacing={isDoubleDigit ? '-2' : '0'}
                    style={{ filter: 'drop-shadow(0 0 12px rgba(0, 114, 255, 0.65))' }}
                >
                    {number}
                </text>
            </svg>
        </div>
    );
};

const FreeBots = observer(() => {
    const { dashboard, load_modal } = useStore();
    const { setActiveTab } = dashboard;

    const [activeCategory, setActiveCategory] = useState<BotCategory>(() => {
        try {
            const saved = sessionStorage.getItem('tp_ai_xml_bots_filter') as BotCategory | null;
            if (saved && ['all', 'core', 'recovery'].includes(saved)) {
                sessionStorage.removeItem('tp_ai_xml_bots_filter');
                return saved;
            }
        } catch {}
        return 'all';
    });
    const [searchQuery, setSearchQuery] = useState('');
    const [loadingBotId, setLoadingBotId] = useState<string | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const xmlInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        const onFilterEvent = (e: Event) => {
            const detail = (e as CustomEvent<string>).detail as BotCategory;
            if (detail && ['all', 'core', 'recovery'].includes(detail)) setActiveCategory(detail);
        };
        window.addEventListener('tp-ai-xml-bots-filter', onFilterEvent);
        return () => window.removeEventListener('tp-ai-xml-bots-filter', onFilterEvent);
    }, []);

    const filteredBots = useMemo(() => {
        return AI_XML_BOT_CATALOG.filter(bot => {
            const matchesCategory = activeCategory === 'all' || bot.category === activeCategory;
            const q = searchQuery.trim().toLowerCase();
            const matchesSearch = !q || bot.name.toLowerCase().includes(q) || bot.strategy.toLowerCase().includes(q) || bot.description.toLowerCase().includes(q);
            return matchesCategory && matchesSearch;
        });
    }, [activeCategory, searchQuery]);

    const loadXmlIntoVisibleBuilder = async (id: string, name: string, xml: string, saveType: 'pending' | 'local') => {
        setActiveTab(DBOT_TABS.BOT_BUILDER);

        for (let attempt = 0; attempt < 20; attempt++) {
            if ((window as any).Blockly?.derivWorkspace) break;
            await new Promise(resolve => setTimeout(resolve, 60));
        }

        await new Promise(resolve => setTimeout(resolve, 60));
        await load_modal.loadStrategyToBuilder({ id, xml, name, save_type: saveType }, true);

        const ws = (window as any).Blockly?.derivWorkspace;
        if (ws) {
            try {
                ws.getAllBlocks?.().forEach((b: any) => b.setErrorHighlighted?.(false));
                (window as any).Blockly?.svgResize?.(ws);
            } catch {}
        }
    };

    const handleLoadBot = async (bot: AIBotXmlEntry) => {
        setLoadingBotId(bot.id);
        setLoadError(null);
        try {
            const xml = buildRiskManagerAIBotXml(bot.id);
            const tempId = `ai_xml_bot_${bot.id}_${Date.now()}`;
            await loadXmlIntoVisibleBuilder(tempId, bot.name, xml, 'pending');
        } catch (err) {
            console.error('[AIBotXmlCatalog] Error loading bot:', err);
            setLoadError(`Failed to generate or load "${bot.name}" into Bot Builder.`);
        } finally {
            setLoadingBotId(null);
        }
    };

    const handleImportDeviceXml = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setLoadError(null);
        try {
            const xml = await file.text();
            const botName = file.name.replace(/\.xml$/i, '');
            const tempId = `local_${Date.now()}`;
            await loadXmlIntoVisibleBuilder(tempId, botName, xml, 'local');
        } catch {
            setLoadError('Failed to import XML file from device.');
        }
    };

    return (
        <div className='free-bots ai-xml-bots'>
            <div className='free-bots__container'>
                <input
                    ref={xmlInputRef}
                    type='file'
                    accept='.xml,text/xml,application/xml'
                    style={{ display: 'none' }}
                    onChange={handleImportDeviceXml}
                />

                <header className='ai-xml-bots__intro'>
                    <h1>AI Bots for Bot Builder</h1>
                    <p>Choose an AI strategy to load its editable XML into Bot Builder. Review the market, stake, entry rules, and risk controls before running; historical patterns are not predictive.</p>
                    <p className='ai-xml-bots__compatibility'>Seven AI strategies have a faithful single-market XML version. Multi-market and virtual-recovery strategies remain in AI Scanner because a single Bot Builder XML cannot reproduce them faithfully.</p>
                </header>

                <div className='free-bots__toolbar'>
                    <div className='free-bots__filters'>
                        <button
                            type='button'
                            className={`free-bots__filter-pill${activeCategory === 'all' ? ' free-bots__filter-pill--active' : ''}`}
                            onClick={() => setActiveCategory('all')}
                        >
                            All AI Bots ({AI_XML_BOT_CATALOG.length})
                        </button>
                        <button
                            type='button'
                            className={`free-bots__filter-pill${activeCategory === 'core' ? ' free-bots__filter-pill--active' : ''}`}
                            onClick={() => setActiveCategory('core')}
                        >
                            Core ({AI_XML_BOT_CATALOG.filter(bot => bot.category === 'core').length})
                        </button>
                        <button
                            type='button'
                            className={`free-bots__filter-pill${activeCategory === 'recovery' ? ' free-bots__filter-pill--active' : ''}`}
                            onClick={() => setActiveCategory('recovery')}
                        >
                            Recovery ({AI_XML_BOT_CATALOG.filter(bot => bot.category === 'recovery').length})
                        </button>
                    </div>

                    <div className='free-bots__toolbar-right'>
                        <input
                            type='search'
                            className='free-bots__search'
                            placeholder='Search bots…'
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                        />
                        <button
                            type='button'
                            className='free-bots__import-btn'
                            onClick={() => xmlInputRef.current?.click()}
                        >
                            Import XML ↑
                        </button>
                    </div>
                </div>

                {loadError && <div className='free-bots__error-banner'>{loadError}</div>}

                {filteredBots.length === 0 ? (
                    <div className='free-bots__empty'>No bots match your current search filter.</div>
                ) : (
                    <div className='free-bots__panel'>
                        <div className='free-bots__grid'>
                            {filteredBots.map((bot, idx) => {
                                const botNumber = idx + 1;
                                const isLoadingThis = loadingBotId === bot.id;

                                return (
                                    <article key={bot.id} className='free-bot-card'>
                                        <BotCardArtwork number={botNumber} />

                                        <h3 className='free-bot-card__title' title={bot.description}>
                                            {bot.name}
                                        </h3>
                                        <p className='free-bot-card__description'>{bot.description}</p>

                                        <button
                                            type='button'
                                            className='free-bot-card__load-btn'
                                            disabled={isLoadingThis}
                                            onClick={() => handleLoadBot(bot)}
                                        >
                                            <span className='free-bot-card__load-icon' aria-hidden='true'>
                                                <svg width='14' height='14' viewBox='0 0 16 16' fill='none'>
                                                    <path
                                                        d='M8 2.2v7.6m0 0L5.2 7m2.8 2.8L10.8 7M3 13h10'
                                                        stroke='currentColor'
                                                        strokeWidth='1.75'
                                                        strokeLinecap='round'
                                                        strokeLinejoin='round'
                                                    />
                                                </svg>
                                            </span>
                                            <span className='free-bot-card__load-label'>
                                                {isLoadingThis ? 'LOADING…' : 'CONFIGURE IN BUILDER'}
                                            </span>
                                            <span className='free-bot-card__load-chevron' aria-hidden='true'>
                                                <svg width='13' height='13' viewBox='0 0 16 16' fill='none'>
                                                    <path
                                                        d='M6 3.5L10.5 8 6 12.5'
                                                        stroke='currentColor'
                                                        strokeWidth='1.9'
                                                        strokeLinecap='round'
                                                        strokeLinejoin='round'
                                                    />
                                                </svg>
                                            </span>
                                        </button>
                                    </article>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
});

export default FreeBots;

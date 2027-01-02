import React, { useEffect, useRef, useState } from 'react';
import { compileAIBotToXml, loadXmlIntoBotBuilder } from '@/utils/ai-bot-xml-builder';
import { describeEntryCondition, describeEntryRule } from './ai-rule-description';
import { AIStrategy, sensitive, specProblem, validateAnswer, validateSpec } from './ai-strategy-validation';

type Message = { role: 'user' | 'assistant'; content: string; display?: string };
type SavedChat = { id: string; title: string; messages: Message[]; spec: AIStrategy | null; updatedAt: number };
const HISTORY_KEY = 'tradepulse.ai-developer.chats.v1';
const MAX_HISTORY_CHATS = 40;
const MAX_MESSAGES_PER_CHAT = 32;

const readChatHistory = (): SavedChat[] => {
    if (typeof window === 'undefined') return [];
    try {
        const stored = JSON.parse(window.localStorage.getItem(HISTORY_KEY) || '[]');
        if (!Array.isArray(stored)) return [];
        return stored
            .filter((chat): chat is SavedChat =>
                chat && typeof chat.id === 'string' && typeof chat.title === 'string' && Array.isArray(chat.messages) &&
                chat.messages.every((message: any) => message && ['user', 'assistant'].includes(message.role) &&
                    typeof message.content === 'string' && (message.display === undefined || typeof message.display === 'string')) &&
                (chat.spec === null || validateSpec(chat.spec)) && Number.isFinite(chat.updatedAt)
            )
            .slice(0, MAX_HISTORY_CHATS);
    } catch {
        return [];
    }
};

const titleFor = (text: string) => {
    const title = text.replace(/\s+/g, ' ').trim();
    return title.length > 56 ? `${title.slice(0, 53)}…` : title || 'New chat';
};
const newChatId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;

export default function AIAssistant({ dashboard, load_modal, run_panel }: { dashboard: any; load_modal: any; run_panel: any }) {
    const [chats, setChats] = useState<SavedChat[]>(readChatHistory);
    const [activeChatId, setActiveChatId] = useState<string | null>(() => readChatHistory()[0]?.id || null);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [showXml, setShowXml] = useState(false);
    const [loadingBot, setLoadingBot] = useState(false);
    const abortRef = useRef<AbortController | null>(null);
    const activeChat = chats.find(chat => chat.id === activeChatId) || null;
    const messages = activeChat?.messages || [];
    const spec = activeChat?.spec || null;

    useEffect(() => {
        try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(chats.slice(0, MAX_HISTORY_CHATS))); } catch { /* storage may be disabled or full */ }
    }, [chats]);
    useEffect(() => () => abortRef.current?.abort(), []);

    const saveChat = (id: string, title: string, updatedMessages: Message[], updatedSpec: AIStrategy | null) => {
        setChats(previous => {
            const existing = previous.find(chat => chat.id === id);
            const updated: SavedChat = {
                id,
                title: existing?.title || title,
                messages: updatedMessages.slice(-MAX_MESSAGES_PER_CHAT),
                spec: updatedSpec,
                updatedAt: Date.now(),
            };
            return [updated, ...previous.filter(chat => chat.id !== id)].slice(0, MAX_HISTORY_CHATS);
        });
    };
    const updateChat = (id: string, patch: Partial<Pick<SavedChat, 'messages' | 'spec'>>) => {
        setChats(previous => {
            const existing = previous.find(chat => chat.id === id);
            if (!existing) return previous;
            const updated = { ...existing, ...patch, updatedAt: Date.now() };
            return [updated, ...previous.filter(chat => chat.id !== id)].slice(0, MAX_HISTORY_CHATS);
        });
    };
    const stopCurrentRequest = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setBusy(false);
    };
    const startNewChat = () => {
        stopCurrentRequest();
        setActiveChatId(null);
        setInput('');
        setShowXml(false);
        setError('');
    };
    const openChat = (id: string) => {
        stopCurrentRequest();
        setActiveChatId(id);
        setInput('');
        setShowXml(false);
        setError('');
    };

    const sendMessage = async (event?: React.FormEvent) => {
        event?.preventDefault();
        const text = input.trim();
        if (!text || busy) return;
        if (sensitive(text)) { setError('Please never send API keys or login tokens in chat. Revoke any exposed key.'); return; }

        const id = activeChatId || newChatId();
        const existing = chats.find(chat => chat.id === id);
        const title = existing?.title || titleFor(text);
        const next: Message[] = [...(existing?.messages || messages), { role: 'user', content: text }];
        if (!activeChatId) setActiveChatId(id);
        saveChat(id, title, next, null);
        setInput('');
        setShowXml(false);
        setError('');
        setBusy(true);
        const controller = new AbortController();
        abortRef.current = controller;
        try {
            const response = await fetch('/api/ai-developer', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messages: next.slice(-16).map(({ role, content }) => ({ role, content })) }),
                signal: controller.signal,
            });
            let data: any;
            try { data = await response.json(); } catch { throw new Error('AI Developer is unavailable. Please try again later.'); }
            const showReply = () => {
                if (typeof data?.reply === 'string' && data.reply.trim()) {
                    updateChat(id, { messages: [...next, { role: 'assistant', content: data.reply, display: data.reply }], spec: null });
                }
            };
            if (!response.ok) {
                showReply();
                const titleText = typeof data?.error === 'string' ? data.error : 'AI Developer is unavailable.';
                const reason = typeof data?.reason === 'string' && data.reason.trim() ? data.reason.trim() : '';
                throw new Error(reason ? `${titleText} Reason: ${reason}` : titleText);
            }
            if (!validateAnswer(data)) {
                showReply();
                const detail = specProblem(data?.spec);
                throw new Error(`The AI returned an invalid strategy${detail ? `: ${detail}` : ''}. Please clarify and try again.`);
            }
            updateChat(id, {
                messages: [...next, { role: 'assistant', content: JSON.stringify(data), display: data.reply }],
                spec: data.spec,
            });
        } catch (err) {
            if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'AI Developer is unavailable.');
        } finally {
            if (!controller.signal.aborted) setBusy(false);
        }
    };

    const xml = spec ? compileAIBotToXml({ ...spec, virtualHookEnabled: false, assistantVirtualHook: spec.virtualHook || undefined }) : '';
    const xmlValid = !!xml && !new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror');
    const load = async (runNow = false) => {
        if (!spec || !xmlValid || !load_modal?.loadStrategyToBuilder || loadingBot) return;
        if (run_panel?.is_running || run_panel?.has_open_contract) {
            setError('Stop the current bot and wait for open contracts to settle before loading this draft.');
            return;
        }
        setLoadingBot(true);
        setError('');
        try {
            await loadXmlIntoBotBuilder({ xml, name: spec.name, dashboard, load_modal, run_panel, runNow });
        } catch {
            setError('Could not load the bot. Please try again.');
        } finally { setLoadingBot(false); }
    };
    const onComposerKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        void sendMessage();
    };
    const downloadXml = () => {
        if (!spec || !xmlValid) return;
        const blob = new Blob([xml], { type: 'application/xml' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${spec.name.replace(/[^a-z0-9_-]+/gi, '_')}.xml`;
        anchor.click();
        URL.revokeObjectURL(url);
    };

    const prediction = spec && ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(spec.contractType);
    const rules = spec?.rules || [];
    const hedge = spec?.hedge;
    const basket = spec?.basket;
    const basketLabel = (Array.isArray(basket) ? basket : [])
        .map(leg => `${leg.contractType === 'DIGITMATCH' ? 'Matches' : 'Differs'} ${leg.barrier}`)
        .join(' + ');
    const perLegStake = basket && basket.length > 0 ? Number(spec!.baseStake.toFixed(2)) : 0;
    const basketTotal = basket && basket.length > 0 ? Number((spec!.baseStake * basket.length).toFixed(2)) : 0;
    const hedgeLegLabel = (contractType?: string, barrier?: number) =>
        contractType
            ? `${contractType === 'CALL' ? 'Rise' : contractType === 'PUT' ? 'Fall' : contractType.replace('DIGIT', '')}${
                  ['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].includes(contractType) ? ` ${barrier ?? 0}` : ''
              }`
            : '';

    return (
        <section className='ai-chat' aria-label='AI Developer chat'>
            <aside className='ai-chat__history' aria-label='Chat history'>
                <div className='ai-chat__history-header'><h2>Chats</h2><button type='button' onClick={startNewChat} disabled={busy}>New</button></div>
                <nav className='ai-chat__history-list' aria-label='Saved chats'>
                    {chats.map(chat => <button
                        type='button'
                        key={chat.id}
                        className={chat.id === activeChatId ? 'ai-chat__history-item ai-chat__history-item--active' : 'ai-chat__history-item'}
                        aria-current={chat.id === activeChatId ? 'page' : undefined}
                        onClick={() => openChat(chat.id)}
                        disabled={busy}
                        title={chat.title}
                    >
                        <span>{chat.title}</span>
                        <time dateTime={new Date(chat.updatedAt).toISOString()}>{new Date(chat.updatedAt).toLocaleDateString()}</time>
                    </button>)}
                </nav>
            </aside>
            <div className='ai-chat__conversation'>
                <div className='ai-chat__heading'><h1>AI Developer</h1><button type='button' onClick={startNewChat} disabled={busy}>New chat</button></div>
                <div className='ai-chat__messages' aria-live='polite'>
                    {messages.map((message, index) => <div key={`${activeChatId}-${index}`} className={`ai-chat__message ai-chat__message--${message.role}`}>
                        <strong>{message.role === 'user' ? 'You' : 'Assistant'}</strong><p>{message.display || message.content}</p>
                    </div>)}
                    {busy && <div className='ai-chat__thinking' role='status'>Thinking…</div>}
                    {spec && xmlValid && <div className='ai-chat__draft'>
                        <details className='ai-chat__draft-details'>
                            <summary>Draft details · {spec.name}</summary>
                            <dl>
                                <div><dt>Market</dt><dd>{spec.symbol}</dd></div>
                                {spec.marketRotation && <div><dt>Rotation</dt><dd>Every {spec.marketRotation.everyTrades} trade(s): {spec.marketRotation.markets.join(' → ')}</dd></div>}
                                {spec.marketOutcomeRouting && <div><dt>Next market</dt><dd>Win → {spec.marketOutcomeRouting.onWin}; loss → {spec.marketOutcomeRouting.onLoss}</dd></div>}
                                {spec.contractOutcomeRouting && <div><dt>Next contract</dt><dd>Win → {spec.contractOutcomeRouting.onWin.contractType === 'DIGITOVER' ? 'Over' : 'Under'} {spec.contractOutcomeRouting.onWin.barrier} at {spec.contractOutcomeRouting.onWin.stake}; loss → {spec.contractOutcomeRouting.onLoss.contractType === 'DIGITOVER' ? 'Over' : 'Under'} {spec.contractOutcomeRouting.onLoss.barrier} at {spec.contractOutcomeRouting.onLoss.stake}</dd></div>}
                                {spec.stopAfterWins && <div><dt>Win limit</dt><dd>Stop after {spec.stopAfterWins} wins</dd></div>}
                                {spec.maxTrades && <div><dt>Trade limit</dt><dd>{spec.maxTrades} contracts</dd></div>}
                                <div><dt>Contract</dt><dd>{spec.contractType}{prediction ? ` ${spec.barrier}` : ''} · {spec.durationTicks} tick(s)</dd></div>
                                <div><dt>Entry</dt><dd>{spec.entryConditions?.length ? `Every cycle when ${spec.entryConditions.map(describeEntryCondition).join(' and ')}` : spec.entryFilter === 'INSTANT' ? 'Every cycle' : `Latest digit ${spec.entryDigit}`}</dd></div>
                                <div><dt>Stake / multiplier</dt><dd>{spec.baseStake} / ×{spec.martingaleMultiplier}{spec.martingaleAfterLosses && spec.martingaleAfterLosses > 1 ? ` after ${spec.martingaleAfterLosses} consecutive losses` : ''}</dd></div>
                                {hedge && <div><dt>Hedge</dt><dd>{hedgeLegLabel(spec.contractType, spec.barrier)} + {hedgeLegLabel(hedge.secondContractType, hedge.secondBarrier)}</dd></div>}
                                {basket && basket.length > 0 && <div><dt>Basket</dt><dd>{`${basketLabel} — ${perLegStake} per leg (${basketTotal} total per cycle)`}</dd></div>}
                                {rules.length > 0 && <div className='ai-chat__detail-rules'><dt>Rules</dt><dd><ol>{rules.map((rule, index) => <li key={index}>{describeEntryRule(rule)}</li>)}</ol></dd></div>}
                                <div><dt>Virtual Hook</dt><dd>{spec.virtualHook ? `On · ${spec.virtualHook.virtualLosses} losses / ${spec.virtualHook.virtualWins} wins` : 'Off'}</dd></div>
                                <div><dt>TP / SL</dt><dd>{spec.takeProfit} / {spec.stopLoss} (account currency)</dd></div>
                            </dl>
                            <div className='ai-chat__actions'>
                                <button type='button' onClick={() => setShowXml(value => !value)}>{showXml ? 'Hide XML' : 'Preview XML'}</button>
                                <button type='button' onClick={downloadXml}>Download XML</button>
                                <button type='button' className='ai-chat__primary' disabled={busy || loadingBot} onClick={() => void load(false)}>{loadingBot ? 'Loading…' : 'Load into Bot Builder'}</button>
                                <button type='button' className='ai-chat__run' disabled={busy || loadingBot} onClick={() => void load(true)}>Load & Run</button>
                            </div>
                            {showXml && <div className='ai-chat__xml'><pre>{xml}</pre></div>}
                        </details>
                    </div>}
                </div>
                {error && <div className='ai-chat__error' role='alert'>{error}</div>}
                <form className='ai-chat__form' onSubmit={sendMessage}>
                    <label className='ai-chat__sr-only' htmlFor='ai-chat-input'>Message</label>
                    <textarea id='ai-chat-input' value={input} maxLength={4000} onChange={event => setInput(event.target.value)} onKeyDown={onComposerKeyDown} placeholder='Message…' rows={2} />
                    <button type='submit' disabled={busy || !input.trim()}>{busy ? 'Thinking…' : 'Send'}</button>
                </form>
            </div>
        </section>
    );
}

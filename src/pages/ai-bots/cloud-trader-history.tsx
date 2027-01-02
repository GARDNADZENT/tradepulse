import React, { useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { formatTradeTime, getClosedTrades } from './cloud-trader-data';
import './cloud-trader-history.scss';

type HistoryRange = 'today' | '7d' | '30d' | 'all';
const RANGES: Array<{ id: HistoryRange; label: string }> = [
    { id: 'today', label: 'Today' }, { id: '7d', label: '7 days' }, { id: '30d', label: '30 days' }, { id: 'all', label: 'All time' },
];
const money = (value: number, currency: string) => `${value < 0 ? '−' : value > 0 ? '+' : ''}${Math.abs(value).toFixed(2)} ${currency}`;
const maskAccountId = (accountId: unknown) => {
    const value = String(accountId || '');
    return value.length > 6 ? `${value.slice(0, 4)}${'•'.repeat(Math.min(value.length - 6, 6))}${value.slice(-2)}` : value;
};

const CloudTraderHistory = observer(({ onBack }: { onBack: () => void }) => {
    const { client, transactions } = useStore();
    const [range, setRange] = useState<HistoryRange>('all');
    const [query, setQuery] = useState('');
    const currency = client?.currency || 'USD';
    const allTrades = getClosedTrades(transactions?.transactions).slice().reverse();
    const todayStart = (() => {
        const now = new Date();
        return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    })();
    const since = range === 'today' ? todayStart : range === '7d' ? Date.now() - 7 * 86400000 : range === '30d' ? Date.now() - 30 * 86400000 : 0;
    const trades = useMemo(() => allTrades.filter(trade => {
        const searchText = `${trade.market} ${trade.type} ${trade.strategy} ${trade.id}`.toLowerCase();
        return trade.timestamp >= since && (!query.trim() || searchText.includes(query.trim().toLowerCase()));
    }), [allTrades, query, since]);
    const totalProfit = trades.reduce((sum, trade) => sum + trade.profit, 0);
    const wins = trades.filter(trade => trade.profit > 0).length;
    const losses = trades.filter(trade => trade.profit < 0).length;

    return <section className='ctai-history' data-testid='cloud-trader-history'>
        <header className='ctai-history__header'>
            <div><button type='button' className='ctai-history__back' onClick={onBack}>← Home</button><h1>Trade history</h1><p>{client?.is_virtual ? 'Demo account' : 'Live account'}{client?.loginid ? ` · ${maskAccountId(client.loginid)}` : ''}</p></div>
            <div className='ctai-history__summary' aria-label='History summary'><div><span>Settled trades</span><strong>{trades.length}</strong></div><div><span>Wins / losses</span><strong><i>{wins}</i> / <em>{losses}</em></strong></div><div><span>Net result</span><strong className={totalProfit < 0 ? 'is-negative' : totalProfit > 0 ? 'is-positive' : 'is-neutral'}>{money(totalProfit, currency)}</strong></div></div>
        </header>
        <section className='ctai-history__panel' aria-label='Settled trade history'>
            <div className='ctai-history__toolbar'>
                <div className='ctai-history__ranges' role='group' aria-label='Filter trade history by date'>
                    {RANGES.map(item => <button type='button' key={item.id} aria-pressed={range === item.id} className={range === item.id ? 'is-active' : ''} onClick={() => setRange(item.id)}>{item.label}</button>)}
                </div>
                <label className='ctai-history__search'><span aria-hidden='true'>⌕</span><input type='search' aria-label='Search trade history' placeholder='Search market, strategy, contract' value={query} onChange={event => setQuery(event.target.value)} /></label>
            </div>
            <div className='ctai-history__table-wrap'>
                {trades.length ? <table><thead><tr><th>Settled</th><th>Market</th><th>Contract</th><th>Strategy</th><th>Stake</th><th>Result</th><th>Contract ID</th></tr></thead><tbody>
                    {trades.map(trade => {
                        const outcomeClass = trade.profit > 0 ? 'is-win' : trade.profit < 0 ? 'is-loss' : 'is-flat';
                        const resultClass = trade.profit > 0 ? 'is-positive' : trade.profit < 0 ? 'is-negative' : 'is-neutral';
                        return <tr key={trade.id} className={outcomeClass}>
                            <td>{formatTradeTime(trade.timestamp)}</td><td><strong>{trade.market}</strong></td><td>{trade.type}</td><td>{trade.strategy}</td>
                            <td>{Math.abs(trade.stake).toFixed(2)} {currency}</td><td className={resultClass}>{money(trade.profit, currency)}</td><td><code>{trade.id}</code></td>
                        </tr>;
                    })}
                </tbody></table> : <div className='ctai-history__empty'>{allTrades.length ? 'No settled trades match those filters.' : 'Settled trades will appear here as your account activity updates.'}</div>}
            </div>
        </section>
        <p className='ctai-history__note'>Trade history reflects settled contracts visible in the currently connected account session.</p>
    </section>;
});

export default CloudTraderHistory;

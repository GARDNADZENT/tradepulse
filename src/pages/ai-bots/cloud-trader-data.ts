export type ClosedTrade = {
    id: string;
    market: string;
    type: string;
    strategy: string;
    profit: number;
    stake: number;
    timestamp: number;
};

const TYPE_LABELS: Record<string, string> = {
    CALL: 'Rise', PUT: 'Fall', CALLE: 'Rise Equal', PUTE: 'Fall Equal',
    DIGITEVEN: 'Even', DIGITODD: 'Odd', DIGITOVER: 'Over', DIGITUNDER: 'Under',
    DIGITMATCH: 'Matches', DIGITDIFF: 'Differs', ONETOUCH: 'Touch', NOTOUCH: 'No Touch',
};

const numberValue = (value: unknown) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
};

const timestampValue = (record: Record<string, any>) => {
    const raw = record.exit_tick_time || record.sell_time || record.date_expiry || record.date_start || record.purchase_time;
    if (typeof raw === 'number') return raw > 1e12 ? raw : raw * 1000;
    if (typeof raw === 'string') {
        const parsed = Date.parse(raw);
        if (Number.isFinite(parsed)) return parsed;
        const numeric = Number(raw);
        if (Number.isFinite(numeric)) return numeric > 1e12 ? numeric : numeric * 1000;
    }
    return 0;
};

/** Reads the live observable transaction list on each render so settled contracts appear without waiting for a page reload. */
export const getClosedTrades = (transactions: unknown): ClosedTrade[] => {
    const rawTransactions = Array.isArray(transactions) ? transactions : [];
    return rawTransactions
        .filter((item: any) => item?.type === 'contract' && item.data && typeof item.data === 'object')
        .map((item: any, index: number): ClosedTrade | null => {
            const record = item.data as Record<string, any>;
            const isClosed = Boolean(record.is_completed || record.is_sold || record.is_expired || record.exit_tick_time);
            if (!isClosed || record.is_virtual) return null;
            return {
                id: String(record.contract_id || record.transaction_ids?.buy || index),
                market: String(record.underlying_symbol || record.symbol || 'Market'),
                type: TYPE_LABELS[String(record.contract_type || '').toUpperCase()] || String(record.contract_type || 'Trade'),
                strategy: String(record.display_name || record.strategy_name || 'Cloud Trader AI strategy'),
                profit: numberValue(record.profit),
                stake: numberValue(record.buy_price),
                timestamp: timestampValue(record),
            };
        })
        .filter((trade: ClosedTrade | null): trade is ClosedTrade => Boolean(trade))
        .sort((a, b) => a.timestamp - b.timestamp);
};

export const formatTradeTime = (timestamp: number) => timestamp
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)
    : '—';

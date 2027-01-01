export const hasAmbiguousOrder = snapshot => Boolean(snapshot?.inFlight);

export const restoreOpenContracts = snapshot => {
    const contracts = new Map();
    const detailed = Array.isArray(snapshot?.openContracts) ? snapshot.openContracts : [];
    for (const saved of detailed) {
        const contractId = String(saved?.contractId || '');
        if (!/^\d+$/.test(contractId)) continue;
        contracts.set(contractId, { ...saved, contractId, openedAt: Number(saved.openedAt) || Date.now() });
    }
    const ids = Array.isArray(snapshot?.openContractIds) ? snapshot.openContractIds : [];
    for (const rawId of ids) {
        const contractId = String(rawId || '');
        if (!/^\d+$/.test(contractId) || contracts.has(contractId)) continue;
        contracts.set(contractId, { contractId, openedAt: Date.now() });
    }
    return [...contracts.entries()];
};

export const hasPersistedOpenContracts = snapshot => restoreOpenContracts(snapshot).length > 0;

export const isVirtualTradeTimedOut = (trade, now = Date.now(), timeoutMs = 90_000) =>
    Boolean(trade && now - Number(trade.startedAt || now) > timeoutMs);

export const advanceBatchSettlement = (batch, profit) => {
    if (!batch || !Number.isFinite(Number(profit))) throw new Error('A valid persisted batch and settlement profit are required.');
    const next = {
        ...batch,
        settled: Math.max(0, Number(batch.settled) || 0) + 1,
        totalProfit: Number((Number(batch.totalProfit || 0) + Number(profit)).toFixed(2)),
    };
    return { batch: next, complete: next.settled >= Number(next.expected) };
};

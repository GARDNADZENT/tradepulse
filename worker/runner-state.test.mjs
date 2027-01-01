import test from 'node:test';
import assert from 'node:assert/strict';
import {
    advanceBatchSettlement,
    hasAmbiguousOrder,
    hasPersistedOpenContracts,
    isVirtualTradeTimedOut,
    restoreOpenContracts,
} from './runner-state.mjs';

test('virtual simulation timeout uses its persisted start timestamp', () => {
    const trade = { startedAt: 10_000 };
    assert.equal(isVirtualTradeTimedOut(trade, 100_001), true);
    assert.equal(isVirtualTradeTimedOut(trade, 100_000, 100_001), false);
    assert.equal(isVirtualTradeTimedOut(null, 1_000_000), false);
});

test('batch settlements retain partial accounting until every expected leg settles', () => {
    const original = { expected: 2, settled: 0, totalProfit: 0, stake: 1.5, wasRecovery: true };
    const first = advanceBatchSettlement(original, -1.5);
    assert.equal(first.complete, false);
    assert.deepEqual(first.batch, { ...original, settled: 1, totalProfit: -1.5 });
    assert.equal(original.settled, 0, 'persisted source state is immutable');

    const second = advanceBatchSettlement(first.batch, 2.7);
    assert.equal(second.complete, true);
    assert.equal(second.batch.totalProfit, 1.2);
    assert.equal(second.batch.wasRecovery, true);
    assert.throws(() => advanceBatchSettlement(null, 1), /persisted batch/);
    assert.throws(() => advanceBatchSettlement(original, Number.NaN), /settlement profit/);
});

test('restart restoration recovers only numeric open-contract IDs with batch metadata', () => {
    const restored = restoreOpenContracts({
        openContracts: [
            { contractId: '123456', symbol: 'R_100', openedAt: 1234, stake: 2 },
            { contractId: 'bad-id', symbol: 'R_50', openedAt: 1234 },
        ],
    });
    assert.deepEqual(restored, [['123456', { contractId: '123456', symbol: 'R_100', openedAt: 1234, stake: 2 }]]);

    const fallback = restoreOpenContracts({ openContractIds: ['991', 'not-an-id'] });
    assert.equal(fallback.length, 1);
    assert.equal(fallback[0][0], '991');
    assert.ok(Number.isFinite(fallback[0][1].openedAt));
    assert.equal(hasPersistedOpenContracts({ openContracts: [{ contractId: '321' }] }), true);
    const merged = restoreOpenContracts({ openContracts: [{ contractId: '111', openedAt: 500 }], openContractIds: ['111', '654'] });
    assert.deepEqual(merged.map(([id]) => id), ['111', '654']);
    assert.equal(merged[0][1].openedAt, 500);
    assert.equal(hasPersistedOpenContracts({ openContracts: [{ contractId: 'bad' }], openContractIds: ['654'] }), true);
    assert.equal(hasPersistedOpenContracts({ openContractIds: ['bad'] }), false);
});

test('restart blocks uncertain orders rather than replaying them', () => {
    assert.equal(hasAmbiguousOrder({ inFlight: true, pendingOrder: { symbol: 'R_100' } }), true);
    assert.equal(hasAmbiguousOrder({ inFlight: false }), false);
    assert.equal(hasAmbiguousOrder(null), false);
});

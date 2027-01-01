import { getClosedTrades } from '../cloud-trader-data';

describe('live settled-trade projection', () => {
    it('re-reads mutable transaction entries and includes a trade as soon as it settles', () => {
        const contract: Record<string, unknown> = {
            contract_id: 123,
            underlying_symbol: 'R_50',
            contract_type: 'DIGITUNDER',
            buy_price: 0.5,
            profit: 0,
            is_completed: false,
        };
        const transactions = [{ type: 'contract', data: contract }];
        expect(getClosedTrades(transactions)).toHaveLength(0);

        Object.assign(contract, { is_completed: true, profit: 0.4, exit_tick_time: 1_800_000_000 });
        const settled = getClosedTrades(transactions);
        expect(settled).toHaveLength(1);
        expect(settled[0]).toMatchObject({ id: '123', market: 'R_50', type: 'Under', profit: 0.4, stake: 0.5 });
    });

    it('excludes virtual and still-open contracts from account history', () => {
        const records = [
            { type: 'contract', data: { contract_id: 1, is_completed: true, is_virtual: true, profit: 1 } },
            { type: 'contract', data: { contract_id: 2, is_completed: false, profit: 1 } },
            { type: 'balance', data: { transaction_id: 3 } },
        ];
        expect(getClosedTrades(records)).toEqual([]);
    });
});

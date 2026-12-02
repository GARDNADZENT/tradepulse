import { api_base } from '../../api/api-base';
import { contract as broadcastContract, contractStatus, info, log } from '../utils/broadcast';
import { LogTypes } from '../../../constants/messages';
import { doUntilDone, tradeOptionToBuy } from '../utils/helpers';
import { getRoundedNumber } from '@/components/shared';
import { openContractReceived, purchaseSuccessful, sell } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';
import { combineBasketLegs, perLegStake, basketTotalStake } from './basket-maths';

/**
 * Buys 2-5 digit contracts in parallel as ONE cycle.
 *
 * Every leg must settle before the cycle counts, and the cycle result is the
 * combined profit — so martingale, stake recovery, take profit/stop loss and the
 * virtual hook see one outcome, exactly like the paired hedge does for two legs.
 *
 * Mixed with the existing Purchase engine, which supplies the interpreter
 * variable, virtual-trade and market-rotation helpers.
 */
export default Engine =>
    class Basket extends Engine {
        async purchaseBasket(legs) {
            this.applyMarketRotation();
            if (this.vh_state.enabled && this.vh_state.is_virtual) {
                return this.virtualPurchaseBasket(legs);
            }
            return this.realPurchaseBasket(legs);
        }

        async virtualPurchaseBasket(legs) {
            // beginVirtualTrade simulates every leg on the same ticks and books one
            // combined outcome, so the basket needs no separate simulation path.
            return this.beginVirtualTrade(
                legs.map(leg => ({
                    contract_type: leg.contractType,
                    prediction: this.resolveLivePrediction(leg.barrier),
                }))
            );
        }

        basketStake(legs) {
            return perLegStake(this.tradeOptions.amount, legs.length);
        }

        async realPurchaseBasket(legs) {
            this.setInterpreterVariable('BinaryBotPrivateLastTradeVirtual', false);

            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            this.applyAlternateMarketsToCurrentTradeOptions();

            if (this.vh_state.needs_stake_reset) {
                this.tradeOptions.amount = this.vh_state.initial_stake || this.tradeOptions.amount || 1;
            }

            const stake = this.basketStake(legs);
            const buyRequests = legs.map(leg => {
                const prediction = Number(leg.barrier);
                const opts = {
                    ...this.tradeOptions,
                    amount: stake,
                    prediction: Number.isFinite(prediction) ? prediction : undefined,
                };
                return { leg, opts, request: tradeOptionToBuy(leg.contractType, opts) };
            });

            this.isSold = false;
            this.expectedBasketIds = new Set();
            this.basketSettledContracts = [];
            this.basketContext = { legs, stake };

            contractStatus({
                id: 'contract.purchase_sent',
                data: basketTotalStake(stake, legs.length),
            });

            // All legs go out together so they share one entry tick where possible.
            const responses = await Promise.all(
                buyRequests.map(item => doUntilDone(() => api_base.api.send(item.request)))
            );

            const bought = [];
            responses.forEach((res, index) => {
                const buy = res?.buy;
                if (!buy || !buy.contract_id) return;
                const { leg } = buyRequests[index];
                bought.push({ buy, leg });

                this.expectedBasketIds.add(buy.contract_id);

                contractStatus({ id: 'contract.purchase_received', data: buy.transaction_id, buy });
                log(LogTypes.PURCHASE, {
                    longcode: buy.longcode || `${leg.contractType} ${leg.barrier}`,
                    transaction_id: buy.transaction_id,
                });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type: leg.contractType,
                    buy_price: buy.buy_price,
                });
            });

            // A partially filled basket would be counted as a complete cycle with
            // missing legs, so stop instead of trading on an unknown position.
            if (bought.length !== legs.length) {
                this.basketContext = null;
                this.expectedBasketIds = new Set();
                this.basketSettledContracts = [];
                throw new Error(
                    `Only ${bought.length} of ${legs.length} basket legs were bought. The bot stopped to avoid a partial cycle.`
                );
            }

            this.store.dispatch(purchaseSuccessful());

            if (this.is_proposal_subscription_required) {
                this.renewProposalsOnPurchase();
            }

            return responses;
        }

        /**
         * Called from open-contract settlement. Returns null when the contract is
         * not part of the current basket.
         */
        recordBasketSettlement(contract) {
            if (!this.expectedBasketIds || this.expectedBasketIds.size === 0) return null;
            if (!this.expectedBasketIds.has(contract.contract_id)) return null;

            broadcastContract({ accountID: api_base.account_info.loginid, ...contract });
            if (!contract.is_sold) {
                this.data.contract = contract;
                this.store.dispatch(openContractReceived());
                return { settled: false };
            }

            this.expectedBasketIds.delete(contract.contract_id);
            this.basketSettledContracts.push(contract);
            this.updateTotals(contract);

            if (this.expectedBasketIds.size > 0) {
                this.contractId = Array.from(this.expectedBasketIds)[0] || '';
                return { settled: false };
            }

            const settledLegs = this.basketSettledContracts;
            const totalBuy = settledLegs.reduce((sum, c) => sum + Number(c.buy_price || 0), 0);
            const totalSell = settledLegs.reduce((sum, c) => sum + Number(c.sell_price || 0), 0);
            const combinedProfit = getRoundedNumber(totalSell - totalBuy, contract.currency);

            this.isSold = true;
            this.contractId = '';
            clearTimeout(this.transaction_recovery_timeout);

            this.data.contract = {
                ...contract,
                buy_price: Number(totalBuy.toFixed(2)),
                sell_price: Number(totalSell.toFixed(2)),
                profit: combinedProfit,
                // One cycle result: martingale and the virtual hook must not fire per leg.
                contract_type: settledLegs
                    .map(settled => settled.contract_type)
                    .filter(Boolean)
                    .join('+'),
                basket_legs: settledLegs.length,
            };

            this.onRealContractSettled?.(this.data.contract);

            this.basketSettledContracts = [];
            this.expectedBasketIds = new Set();
            this.basketContext = null;

            contractStatus({
                id: 'contract.sold',
                data: contract.transaction_ids?.sell,
                contract: this.data.contract,
            });

            if (this.afterPromise) this.afterPromise();
            this.store.dispatch(sell());
            return { settled: true, contract: this.data.contract };
        }

        /** Combined simulation of every leg, for unit tests and previews. */
        simulateBasket(legs, entrySpot, exitSpot, pipSize) {
            const stake = perLegStake(this.tradeOptions.amount, legs.length);
            return combineBasketLegs(legs, stake, entrySpot, exitSpot, pipSize);
        }
    };

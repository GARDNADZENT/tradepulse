import { observer as globalObserver } from '../../../utils/observer';
import { createDetails } from '../utils/helpers';

const getBotInterface = tradeEngine => {
    const getDetail = i => {
        const contract = tradeEngine.data.contract;
        if (!contract || Object.keys(contract).length === 0) {
            return '';
        }
        return createDetails(contract)[i];
    };

    return {
        init: (...args) => tradeEngine.init(...args),
        start: (...args) => tradeEngine.start(...args),
        stop: (...args) => tradeEngine.stop(...args),
        isFreshCycleDigit: (digit1, digit2) => tradeEngine.isFreshCycleDigit(digit1, digit2),
        purchase: (contract_type, custom_prediction) => tradeEngine.purchase(contract_type, custom_prediction),
        purchaseHedge: (contract_type_1, pred_1, contract_type_2, pred_2) =>
            tradeEngine.purchaseHedge(contract_type_1, pred_1, contract_type_2, pred_2),
        purchaseBasket: legs => tradeEngine.purchaseBasket(legs),
        setPrediction: value => {
            if (tradeEngine && value !== undefined && value !== null && Number.isFinite(Number(value))) {
                tradeEngine._overridePrediction = Number(value);
            }
        },
        getAskPrice: contract_type => Number(getProposal(contract_type, tradeEngine).ask_price),
        getPayout: contract_type => Number(getProposal(contract_type, tradeEngine).payout),
        getPurchaseReference: () => tradeEngine.getPurchaseReference(),
        isSellAvailable: () => tradeEngine.isSellAtMarketAvailable(),
        sellAtMarket: () => tradeEngine.sellAtMarket(),
        getSellPrice: () => getSellPrice(tradeEngine),
        isResult: result => getDetail(10) === result,
        isTradeAgain: result => globalObserver.emit('bot.trade_again', result),
        readDetails: i => getDetail(i - 1),
        setVirtualHook: settings => {
            if (tradeEngine.vh_state && settings) {
                const startMode = settings.startMode === 'real' ? 'real' : 'virtual';
                if (typeof settings.enabled !== 'undefined') {
                    tradeEngine.vh_state.enabled = !!settings.enabled;
                    tradeEngine.vh_state.start_mode = startMode;
                    tradeEngine.vh_state.is_virtual = settings.enabled ? startMode === 'virtual' : false;
                    tradeEngine.vh_state.loss_count = 0;
                    tradeEngine.vh_state.virtual_win_count = 0;
                    tradeEngine.vh_state.real_loss_count = 0;
                    tradeEngine.vh_state.step_count = 0;
                    tradeEngine.vh_state.initial_stake = 0;
                    tradeEngine.vh_state.current_stake = 0;
                }
                // Opt-in rule used by AI Developer; other virtual-hook modes retain their existing behavior.
                tradeEngine.vh_state.ai_either_mode = settings.aiEitherMode === true;
                if (tradeEngine.vh_state.ai_either_mode) {
                    tradeEngine.vh_state.ai_virtual_loss_target = Math.max(1, Math.min(10, Number(settings.virtualLosses) || 1));
                    tradeEngine.vh_state.ai_virtual_win_target = Math.max(1, Math.min(10, Number(settings.virtualWins) || 1));
                    tradeEngine.vh_state.threshold = 0;
                    tradeEngine.vh_state.needs_stake_reset = false;
                }
                if (typeof settings.enterAfterActualLosses !== 'undefined') {
                    tradeEngine.vh_state.enter_after_actual_losses = Math.max(
                        1,
                        Number(settings.enterAfterActualLosses) || 1
                    );
                }
                if (typeof settings.returnAfterVirtualWins !== 'undefined') {
                    tradeEngine.vh_state.return_after_virtual_wins = Math.max(
                        1,
                        Number(settings.returnAfterVirtualWins) || 1
                    );
                }
                if (typeof settings.threshold !== 'undefined')
                    tradeEngine.vh_state.threshold = Number(settings.threshold);
                if (typeof settings.martingaleFactor !== 'undefined')
                    tradeEngine.vh_state.martingaleFactor = Number(settings.martingaleFactor);
                if (typeof settings.maxSteps !== 'undefined')
                    tradeEngine.vh_state.maxSteps = Number(settings.maxSteps);
                if (typeof settings.minTradesOnReal !== 'undefined')
                    tradeEngine.vh_state.minTradesOnReal = Number(settings.minTradesOnReal);
                if (typeof settings.takeProfit !== 'undefined')
                    tradeEngine.vh_state.takeProfit = Number(settings.takeProfit);
                if (typeof settings.stopLoss !== 'undefined')
                    tradeEngine.vh_state.stopLoss = Number(settings.stopLoss);

                if (tradeEngine.vh_state.enabled) {
                    globalObserver.emit('ui.log.success', {
                        log_type: 'virtual_hook',
                        extra: {
                            event: 'configured',
                            mode: tradeEngine.vh_state.is_virtual ? 'VIRTUAL' : 'REAL',
                            enter_losses: tradeEngine.vh_state.enter_after_actual_losses,
                            return_wins: tradeEngine.vh_state.return_after_virtual_wins,
                        },
                    });
                }
            }
        },
        setMarketRotation: settings => {
            if (tradeEngine && typeof tradeEngine.setMarketRotation === 'function') {
                tradeEngine.setMarketRotation(settings);
            }
        },
        setMarketOutcomeRouting: settings => {
            if (tradeEngine && typeof tradeEngine.setMarketOutcomeRouting === 'function') {
                tradeEngine.setMarketOutcomeRouting(settings);
            }
        },
        setContractOutcomeRouting: settings => {
            if (tradeEngine && typeof tradeEngine.setContractOutcomeRouting === 'function') {
                tradeEngine.setContractOutcomeRouting(settings);
            }
        },
        setMaximumTrades: count => {
            if (tradeEngine && typeof tradeEngine.setMaximumTrades === 'function') {
                tradeEngine.setMaximumTrades(count);
            }
        },
        setJournalDigitWindow: count => {
            if (tradeEngine) {
                tradeEngine.journal_digit_window = Math.max(1, Math.min(10, Number(count) || 1));
            }
        },
        logBotCondition: (condition, digits, result, summary) => {
            if (tradeEngine && typeof tradeEngine.logBotCondition === 'function') {
                tradeEngine.logBotCondition(condition, digits, result, summary);
            }
        },
    };
};

const getProposal = (contract_type, tradeEngine) => {
    return tradeEngine.data.proposals.find(
        proposal =>
            proposal.contract_type === contract_type &&
            proposal.purchase_reference === tradeEngine.getPurchaseReference()
    );
};

const getSellPrice = tradeEngine => {
    return tradeEngine.getSellPrice();
};

export default getBotInterface;

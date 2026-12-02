// Re-exported so the AI Developer page and its tests share one implementation of
// the basket money maths with the trade engine.
export {
    BASKET_CONTRACT_TYPES,
    BASKET_MAX_LEGS,
    BASKET_MIN_LEGS,
    combineBasketLegs,
    describeBasket,
    normaliseBasketLegs,
    perLegStake,
    basketTotalStake,
} from '@/external/bot-skeleton/services/tradeEngine/trade/basket-maths';

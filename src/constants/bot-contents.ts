type TTabsTitle = {
    [key: string]: string | number;
};

type TDashboardTabIndex = {
    [key: string]: number;
};

export const tabs_title: TTabsTitle = Object.freeze({
    WORKSPACE: 'Workspace',
    CHART: 'Chart',
});

export const DBOT_TABS: TDashboardTabIndex = Object.freeze({
    DASHBOARD: 0,
    BOT_BUILDER: 1,
    AI_DEVELOPER: 1,
    AI_XML_BOTS: 2,
    FREE_BOTS: 2,
    TRADING_BOTS: 2,
    DTRADER: 3,
    MANUAL_TRADE: 3,
    AI_BOTS: 4,
    AUTO_TRADES: 5,
    TICK_PULSE: 6,
    TRADING_VIEW: 7,
    COPY_TRADING: 8,
    CALCULATOR: 9,
    RISK_CALCULATOR: 9,
    ANALYSIS_TOOL: 10,
    CHART: 10,
    DIGITS_ANALYSIS: 11,
    TRADEPULSE: 12,
    MARKET_SCANNER: 13,
    TUTORIAL: 99,
});

export const MAX_STRATEGIES = 10;

export const DEBOUNCE_INTERVAL_TIME = 500;

import { DBOT_TABS } from '@/constants/bot-contents';

export const getActiveTabUrl = () => {
    const current_tab_number = localStorage.getItem('active_tab');
    const TAB_NAMES = [
        'dashboard',
        'bot_builder',
        'special_bots',
        'digits_analysis',
        'copy_trading',
        'risk_calculator',
        'trading_view',
        'chart',
        'manual_trade',
        'tradepulse',
        'auto_trades',
        'tutorial',
    ] as const;
    const getTabName = (index: number) =>
        index === DBOT_TABS.MARKET_SCANNER ? 'market_scanner' : TAB_NAMES[index] || 'dashboard';
    const current_tab_name = getTabName(Number(current_tab_number));

    const current_url = window.location.href.split('#')[0];
    const active_tab_url = `${current_url}#${current_tab_name}`;
    return active_tab_url;
};

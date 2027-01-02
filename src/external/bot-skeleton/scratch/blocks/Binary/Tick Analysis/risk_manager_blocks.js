import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';
import { contractOutcomeRoutingCode, marketOutcomeRoutingCode, maxTradesCode } from './ai_market_config_generators';

const getGenerator = () => window.Blockly.JavaScript.javascriptGenerator;

// 1. Virtual Hook: Streak Trigger (checks whether recent N virtual ticks failed condition so real entry can trigger)
window.Blockly.Blocks.vh_virtual_streak_ready = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('Virtual Hook Ready: last %1 digits all %2 %3'),
            args0: [
                {
                    type: 'field_number',
                    name: 'STREAK',
                    value: 2,
                    min: 1,
                    max: 20,
                    precision: 1,
                },
                {
                    type: 'field_dropdown',
                    name: 'CONDITION',
                    options: [
                        [localize('<= (Under/Equal)'), 'LTE'],
                        [localize('>= (Over/Equal)'), 'GTE'],
                        [localize('Even'), 'EVEN'],
                        [localize('Odd'), 'ODD'],
                    ],
                },
                {
                    type: 'field_number',
                    name: 'BARRIER',
                    value: 2,
                    min: 0,
                    max: 9,
                    precision: 1,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns true when the last N digits match the virtual loss streak condition'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    meta() {
        return {
            display_name: localize('Virtual Hook Streak Trigger'),
            description: localize('Waits for N consecutive virtual losses before triggering a real-stake entry.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.vh_virtual_streak_ready = block => {
    const streak = Math.max(1, Number(block.getFieldValue('STREAK')) || 2);
    const cond = block.getFieldValue('CONDITION') || 'LTE';
    const barrier = Number(block.getFieldValue('BARRIER')) || 0;
    const condLabel =
        cond === 'LTE'
            ? '<= ' + barrier
            : cond === 'GTE'
              ? '>= ' + barrier
              : cond === 'EVEN'
                ? 'all even'
                : 'all odd';

    const code =
        '(function(){var l=Bot.getLastDigitList();if(!l||l.length<' +
        streak +
        '){return false;}var s=l.slice(-' +
        streak +
        ');var ok=true;for(var i=0;i<s.length;i++){var d=Number(s[i]);' +
        (cond === 'LTE'
            ? 'if(!(d<=' + barrier + ')){ok=false;break;}'
            : cond === 'GTE'
              ? 'if(!(d>=' + barrier + ')){ok=false;break;}'
              : cond === 'EVEN'
                ? 'if(d%2!==0){ok=false;break;}'
                : 'if(d%2===0){ok=false;break;}') +
        '}if(Bot.logBotCondition){Bot.logBotCondition(' +
        JSON.stringify(condLabel) +
        ',s,ok);}return ok;})()';

    return [code, getGenerator().ORDER_ATOMIC];
};

// 2. Virtual Hook: Stake Router (routes Real Stake when hook triggered, else Virtual Min Stake)
window.Blockly.Blocks.vh_stake_router = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('Virtual Hook Stake: Real $ %1 | Virtual $ %2 when %3'),
            args0: [
                {
                    type: 'field_number',
                    name: 'REAL_STAKE',
                    value: 2,
                    min: 0.35,
                    precision: 0.01,
                },
                {
                    type: 'field_number',
                    name: 'VIRTUAL_STAKE',
                    value: 0.35,
                    min: 0.35,
                    precision: 0.01,
                },
                {
                    type: 'input_value',
                    name: 'HOOK_READY',
                    check: 'Boolean',
                },
            ],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Outputs Real Stake when Virtual Hook condition is true, otherwise Virtual Stake'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    meta() {
        return {
            display_name: localize('Virtual Hook Stake Router'),
            description: localize('Switches between minimal probe stake and full real entry stake.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.vh_stake_router = block => {
    const realStake = Number(block.getFieldValue('REAL_STAKE')) || 1;
    const virtualStake = Number(block.getFieldValue('VIRTUAL_STAKE')) || 0.35;
    const cond = getGenerator().valueToCode(block, 'HOOK_READY', getGenerator().ORDER_NONE) || 'false';
    const code = '((' + cond + ') ? ' + realStake + ' : ' + virtualStake + ')';
    return [code, getGenerator().ORDER_CONDITIONAL];
};

// 3. Analysis Logics: Even / Odd Majority Percentage Check
window.Blockly.Blocks.al_parity_majority = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('Last %1 ticks %2 rate >= %3 %'),
            args0: [
                {
                    type: 'field_number',
                    name: 'WINDOW',
                    value: 50,
                    min: 5,
                    max: 1000,
                    precision: 1,
                },
                {
                    type: 'field_dropdown',
                    name: 'PARITY',
                    options: [
                        [localize('Even'), 'EVEN'],
                        [localize('Odd'), 'ODD'],
                    ],
                },
                {
                    type: 'field_number',
                    name: 'THRESHOLD',
                    value: 56,
                    min: 1,
                    max: 100,
                    precision: 1,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks if Even or Odd digit percentage over the last N ticks meets threshold'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    meta() {
        return {
            display_name: localize('Parity Percentage Filter'),
            description: localize('Evaluates Even/Odd dominance over a sliding tick window.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.al_parity_majority = block => {
    const win = Math.max(5, Number(block.getFieldValue('WINDOW')) || 50);
    const parity = block.getFieldValue('PARITY') || 'EVEN';
    const threshold = Number(block.getFieldValue('THRESHOLD')) || 55;
    const rem = parity === 'EVEN' ? '0' : '1';
    const parityLabel = parity === 'EVEN' ? 'Even' : 'Odd';

    const code =
        '(function(){var l=Bot.getLastDigitList();if(!l||!l.length){return false;}var s=l.slice(-' +
        win +
        ');var c=0;for(var i=0;i<s.length;i++){if(Math.abs(Number(s[i]))%2===' +
        rem +
        ')c++;}var pct=(c/s.length)*100;var ok=pct>=' +
        threshold +
        ';var lastD=s[s.length-1];if(Bot.logBotCondition){Bot.logBotCondition(' +
        JSON.stringify(parityLabel + '>=' + threshold + '%') +
        ',[lastD],ok,' +
        JSON.stringify('Last digit: ') +
        '+lastD+' +
        JSON.stringify(' · ' + parityLabel + ' (' + win + 't): ') +
        '+pct.toFixed(1)+' +
        JSON.stringify('% >= ' + threshold + '%: ') +
        ');}return ok;})()';

    return [code, getGenerator().ORDER_ATOMIC];
};

// 4. Experimental low-digit frequency gate used by the Over 2 Recovery Over 4 free bot.
// It requires a complete window and deliberately labels the threshold as descriptive, not predictive.
window.Blockly.Blocks.al_low_digit_frequency_gate = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('Digits 0–2 in last %1 ticks < %2 %'),
            args0: [
                {
                    type: 'field_number',
                    name: 'WINDOW',
                    value: 300,
                    min: 100,
                    max: 1000,
                    precision: 1,
                },
                {
                    type: 'field_number',
                    name: 'MAX_PERCENT',
                    value: 23,
                    min: 1,
                    max: 50,
                    precision: 0.1,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Experimental historical-frequency gate. Needs the full window; past frequency does not predict the next tick.'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    meta() {
        return {
            display_name: localize('Low-Digit Frequency Gate'),
            description: localize('Checks whether digits 0–2 were below a threshold in a complete recent window. This is descriptive and is not a prediction of the next digit.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.al_low_digit_frequency_gate = block => {
    const win = Math.max(100, Math.min(1000, Number(block.getFieldValue('WINDOW')) || 300));
    const threshold = Math.max(1, Math.min(50, Number(block.getFieldValue('MAX_PERCENT')) || 23));
    const code =
        '(function(){var l=Bot.getLastDigitList();if(!l||l.length<' +
        win +
        '){return false;}var s=l.slice(-' +
        win +
        ');var c=0;for(var i=0;i<s.length;i++){var d=Number(s[i]);if(d>=0&&d<=2)c++;}var pct=(c/s.length)*100;var ok=pct<' +
        threshold +
        ';if(Bot.logBotCondition){Bot.logBotCondition(' +
        JSON.stringify('Digits 0–2 < ' + threshold + '% (' + win + ' ticks)') +
        ',s,ok,' +
        JSON.stringify('Observed low-digit frequency: ') +
        '+pct.toFixed(1)+' +
        JSON.stringify('%; this filter is not predictive.') +
        ');}return ok;})()';

    return [code, getGenerator().ORDER_ATOMIC];
};

// 5. Analysis Logics: Over / Under Dominance Check
window.Blockly.Blocks.al_over_under_majority = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('Last %1 ticks %2 digit %3 >= %4 %'),
            args0: [
                {
                    type: 'field_number',
                    name: 'WINDOW',
                    value: 50,
                    min: 5,
                    max: 1000,
                    precision: 1,
                },
                {
                    type: 'field_dropdown',
                    name: 'DIR',
                    options: [
                        [localize('Over (>)'), 'OVER'],
                        [localize('Under (<)'), 'UNDER'],
                    ],
                },
                {
                    type: 'field_number',
                    name: 'BARRIER',
                    value: 4,
                    min: 0,
                    max: 9,
                    precision: 1,
                },
                {
                    type: 'field_number',
                    name: 'THRESHOLD',
                    value: 55,
                    min: 1,
                    max: 100,
                    precision: 1,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks if Over or Under barrier percentage over last N ticks meets threshold'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    meta() {
        return {
            display_name: localize('Over/Under Dominance Filter'),
            description: localize('Evaluates Over/Under barrier frequency across recent ticks.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.al_over_under_majority = block => {
    const win = Math.max(5, Number(block.getFieldValue('WINDOW')) || 50);
    const dir = block.getFieldValue('DIR') || 'OVER';
    const barrier = Number(block.getFieldValue('BARRIER')) || 4;
    const threshold = Number(block.getFieldValue('THRESHOLD')) || 55;
    const op = dir === 'OVER' ? '>' : '<';
    const dirLabel = (dir === 'OVER' ? 'Over ' : 'Under ') + barrier;

    const code =
        '(function(){var l=Bot.getLastDigitList();if(!l||!l.length){return false;}var s=l.slice(-' +
        win +
        ');var c=0;for(var i=0;i<s.length;i++){if(Number(s[i])' +
        op +
        barrier +
        ')c++;}var pct=(c/s.length)*100;var ok=pct>=' +
        threshold +
        ';var lastD=s[s.length-1];if(Bot.logBotCondition){Bot.logBotCondition(' +
        JSON.stringify(dirLabel + '>=' + threshold + '%') +
        ',[lastD],ok,' +
        JSON.stringify('Last digit: ') +
        '+lastD+' +
        JSON.stringify(' · ' + dirLabel + ' (' + win + 't): ') +
        '+pct.toFixed(1)+' +
        JSON.stringify('% >= ' + threshold + '%: ') +
        ');}return ok;})()';

    return [code, getGenerator().ORDER_ATOMIC];
};

// 5. Analysis Logics: Hottest or Coldest Digit (0–9)
window.Blockly.Blocks.al_extreme_digit = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('%1 digit in last %2 ticks'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'MODE',
                    options: [
                        [localize('Hottest (Most Frequent)'), 'HOT'],
                        [localize('Coldest (Least Frequent)'), 'COLD'],
                    ],
                },
                {
                    type: 'field_number',
                    name: 'WINDOW',
                    value: 100,
                    min: 10,
                    max: 1000,
                    precision: 1,
                },
            ],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the most or least frequent digit (0–9) across the last N ticks'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    meta() {
        return {
            display_name: localize('Hottest / Coldest Digit'),
            description: localize('Outputs the statistical hottest or coldest digit (0–9) for dynamic barriers.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.al_extreme_digit = block => {
    const mode = block.getFieldValue('MODE') || 'HOT';
    const win = Math.max(10, Number(block.getFieldValue('WINDOW')) || 100);
    const cmp = mode === 'HOT' ? '>' : '<';

    const code =
        '(function(){var l=Bot.getLastDigitList();if(!l||!l.length){return 0;}var s=l.slice(-' +
        win +
        ');var f=[0,0,0,0,0,0,0,0,0,0];for(var i=0;i<s.length;i++){var d=Number(s[i]);if(d>=0&&d<=9)f[d]++;}var b=0;for(var k=1;k<10;k++){if(f[k]' +
        cmp +
        'f[b])b=k;}return b;})()';

    return [code, getGenerator().ORDER_ATOMIC];
};

// 6. Compatibility Block: digit_frequency_analysis (used by 2026 Turbo & Special Bots)
window.Blockly.Blocks.digit_frequency_analysis = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('Digit Frequency (%1) in last %2 ticks'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'ANALYSIS_TYPE',
                    options: [
                        [localize('Most Frequent'), 'MOST_FREQUENT'],
                        [localize('2nd Most Frequent'), 'SECOND_MOST_FREQUENT'],
                        [localize('Least Frequent'), 'LEAST_FREQUENT'],
                        [localize('2nd Least Frequent'), 'SECOND_LEAST_FREQUENT'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'N',
                    check: 'Number',
                },
            ],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns ranked digit (0–9) by frequency across the last N ticks'),
            category: window.Blockly.Categories.Tick_Analysis,
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.digit_frequency_analysis = block => {
    const analysisType = block.getFieldValue('ANALYSIS_TYPE') || 'MOST_FREQUENT';
    const nExpr = getGenerator().valueToCode(block, 'N', getGenerator().ORDER_ATOMIC) || '1000';
    let rankIdx = 0;
    let desc = 'true';
    if (analysisType === 'SECOND_MOST_FREQUENT') {
        rankIdx = 1;
        desc = 'true';
    } else if (analysisType === 'LEAST_FREQUENT') {
        rankIdx = 0;
        desc = 'false';
    } else if (analysisType === 'SECOND_LEAST_FREQUENT') {
        rankIdx = 1;
        desc = 'false';
    }

    const code =
        '(function(){var l=Bot.getLastDigitList();if(!l||!l.length){return 0;}var n=Math.max(1,Number(' +
        nExpr +
        ')||100);var s=l.slice(-n);var f=[0,0,0,0,0,0,0,0,0,0];for(var i=0;i<s.length;i++){var d=Number(s[i]);if(d>=0&&d<=9)f[d]++;}var a=[0,1,2,3,4,5,6,7,8,9];a.sort(function(x,y){return ' +
        (desc === 'true' ? 'f[y]-f[x]' : 'f[x]-f[y]') +
        ';});return a[' +
        rankIdx +
        '];})()';

    return [code, getGenerator().ORDER_ATOMIC];
};

// 7. Compatibility Block: set_tp (Target Profit Reached statement block)
window.Blockly.Blocks.set_tp = {
    init() {
        this.jsonInit({
            message0: localize('Target Profit Reached (Stop Session)'),
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special3.colour,
            colourSecondary: window.Blockly.Colours.Special3.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special3.colourTertiary,
            tooltip: localize('Logs session take-profit completion'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.set_tp = () =>
    "Bot.notify({ className: 'success', message: 'Target Profit Reached!', sound: 'silent' });\n";

// 8. Compatibility Block: btnotify (Custom notification block used in Simba AI & Wealth Generator)
window.Blockly.Blocks.btnotify = {
    init() {
        this.jsonInit({
            message0: localize('Notify %1 with sound %2: %3'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'NOTIFICATION_TYPE',
                    options: [
                        [localize('Success'), 'success'],
                        [localize('Info'), 'info'],
                        [localize('Warning'), 'warn'],
                        [localize('Error'), 'error'],
                    ],
                },
                {
                    type: 'field_dropdown',
                    name: 'NOTIFICATION_SOUND',
                    options: [
                        [localize('Silent'), 'silent'],
                        [localize('Announcement'), 'announcement'],
                        [localize('Earned money'), 'earned-money'],
                        [localize('Job done'), 'job-done'],
                        [localize('Error'), 'error'],
                        [localize('Severe error'), 'severe-error'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'MESSAGE',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special3.colour,
            colourSecondary: window.Blockly.Colours.Special3.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special3.colourTertiary,
            tooltip: localize('Displays a notification in the journal/toast'),
            category: window.Blockly.Categories.Tools,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.btnotify = block => {
    const notificationType = block.getFieldValue('NOTIFICATION_TYPE') || 'info';
    const sound = block.getFieldValue('NOTIFICATION_SOUND') || 'silent';
    const message = getGenerator().valueToCode(block, 'MESSAGE', getGenerator().ORDER_NONE) || "''";
    return `Bot.notify({ className: '${notificationType}', message: ${message}, sound: '${sound}' });\n`;
};

// 9. Compatibility Block: active_symbol_changer (Market rotation block used in Simba AI v1)
window.Blockly.Blocks.active_symbol_changer = {
    init() {
        this.jsonInit({
            message0: localize('Active Symbol Changer: %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'SYMBOL_ACTIVE_TYPE',
                    options: [
                        ['Disable', 'disable'],
                        ['Volatility 10 Index', 'R_10'],
                        ['Volatility 10 (1s) Index', '1HZ10V'],
                        ['Volatility 15 (1s) Index', '1HZ15V'],
                        ['Volatility 25 Index', 'R_25'],
                        ['Volatility 25 (1s) Index', '1HZ25V'],
                        ['Volatility 30 (1s) Index', '1HZ30V'],
                        ['Volatility 50 Index', 'R_50'],
                        ['Volatility 50 (1s) Index', '1HZ50V'],
                        ['Volatility 75 Index', 'R_75'],
                        ['Volatility 75 (1s) Index', '1HZ75V'],
                        ['Volatility 90 (1s) Index', '1HZ90V'],
                        ['Volatility 100 Index', 'R_100'],
                        ['Volatility 100 (1s) Index', '1HZ100V'],
                        ['Jump 10 Index', 'JD10'],
                        ['Jump 25 Index', 'JD25'],
                        ['Jump 50 Index', 'JD50'],
                        ['Jump 75 Index', 'JD75'],
                        ['Jump 100 Index', 'JD100'],
                        ['Bull Market Index', 'RDBULL'],
                        ['Bear Market Index', 'RDBEAR'],
                    ],
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special2.colour,
            colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
            tooltip: localize('Selects active synthetic symbol for multi-market strategies'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.active_symbol_changer = () => '';

// 10. RiskManager Pro Virtual Hook Block (matches riskmanagers.site Startup Virtual Hook card)
window.Blockly.Blocks.virtual_hook_config = {
    init() {
        this.jsonInit({
            message0: localize('Virtual Hook %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'VH_ENABLED',
                    options: [
                        [localize('Enabled'), 'ENABLED'],
                        [localize('Disabled'), 'DISABLED'],
                    ],
                },
            ],
            message1: localize('Start execution %1'),
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'START_MODE',
                    options: [
                        [localize('Virtual'), 'virtual'],
                        [localize('Real'), 'real'],
                    ],
                },
            ],
            message2: localize('Enter after actual losses %1'),
            args2: [
                {
                    type: 'input_value',
                    name: 'ENTER_AFTER_LOSSES',
                    check: 'Number',
                },
            ],
            message3: localize('Return to real after consecutive virtual wins %1'),
            args3: [
                {
                    type: 'input_value',
                    name: 'RETURN_AFTER_WINS',
                    check: 'Number',
                },
            ],
            inputsInline: false,
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Configures Virtual Hook execution: simulates contracts on live market ticks until virtual win criteria are met.'
            ),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    meta() {
        return {
            display_name: localize('Virtual Hook'),
            description: localize(
                'Enables Virtual Hook protection with virtual start mode, loss trigger, and consecutive virtual win recovery.'
            ),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.virtual_hook_config = block => {
    const enabled = (block.getFieldValue('VH_ENABLED') || 'ENABLED') === 'ENABLED';
    const startMode = block.getFieldValue('START_MODE') || 'virtual';
    const enterLosses =
        getGenerator().valueToCode(block, 'ENTER_AFTER_LOSSES', getGenerator().ORDER_ATOMIC) || '2';
    const returnWins =
        getGenerator().valueToCode(block, 'RETURN_AFTER_WINS', getGenerator().ORDER_ATOMIC) || '1';
    return (
        'Bot.setVirtualHook({ enabled: ' +
        (enabled ? 'true' : 'false') +
        ", startMode: '" +
        startMode +
        "', enterAfterActualLosses: Number(" +
        enterLosses +
        ') || 2, returnAfterVirtualWins: Number(' +
        returnWins +
        ') || 1 });\n'
    );
};

// 11. Compatibility Blocks: vh_settings & enable_virtual_hook
window.Blockly.Blocks.vh_settings = {
    init() {
        this.jsonInit({
            message0: localize('set Virtual Hook Settings'),
            message1: localize('No. of Virtual losses %1'),
            args1: [{ type: 'input_value', name: 'MAX_STEPS', check: 'Number' }],
            message2: localize('No. of Wins on Real Trades %1'),
            args2: [{ type: 'input_value', name: 'MIN_TRADES', check: 'Number' }],
            inputsInline: true,
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Configure virtual loss and real-trade win thresholds.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.vh_settings = block => {
    const maxSteps = getGenerator().valueToCode(block, 'MAX_STEPS', getGenerator().ORDER_ATOMIC) || '2';
    const minTrades = getGenerator().valueToCode(block, 'MIN_TRADES', getGenerator().ORDER_ATOMIC) || '1';
    return (
        'Bot.setVirtualHook({ threshold: Number(' +
        maxSteps +
        ') || 2, minTradesOnReal: Number(' +
        minTrades +
        ') || 1 });\n'
    );
};

window.Blockly.Blocks.enable_virtual_hook = {
    init() {
        this.jsonInit({
            message0: localize('Enable/Disable VH %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'ENABLE_VIRTUAL_HOOK',
                    options: [
                        [localize('enable'), 'enable'],
                        [localize('disable'), 'disable'],
                    ],
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Enable or disable Virtual Hook.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.enable_virtual_hook = block => {
    const enabled = block.getFieldValue('ENABLE_VIRTUAL_HOOK') === 'enable';
    return 'Bot.setVirtualHook({ enabled: ' + (enabled ? 'true' : 'false') + ' });\n';
};

// 12. Journal Live Digit Window Configurer
window.Blockly.Blocks.journal_digit_window = {
    init() {
        this.jsonInit({
            message0: localize('Journal live stream: Last %1 digits'),
            args0: [
                {
                    type: 'field_number',
                    name: 'DIGIT_WINDOW',
                    value: 2,
                    min: 1,
                    max: 10,
                    precision: 1,
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Sets how many recent tick digits are streamed to the Journal on every tick.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.journal_digit_window = block => {
    const win = Math.max(1, Math.min(10, Number(block.getFieldValue('DIGIT_WINDOW')) || 2));
    return 'Bot.setJournalDigitWindow(' + win + ');\n';
};

// 13. AI Bots: Consecutive Digit Threshold Condition (below/above barrier)
window.Blockly.Blocks.ai_digits_threshold = {
    init() {
        this.jsonInit({
            message0: localize('Last %1 digits are %2 %3'),
            args0: [
                {
                    type: 'input_value',
                    name: 'N',
                    check: 'Number',
                },
                {
                    type: 'field_dropdown',
                    name: 'OP',
                    options: [
                        [localize('below (<)'), 'LT'],
                        [localize('above (>)'), 'GT'],
                        [localize('at most (<=)'), 'LTE'],
                        [localize('at least (>=)'), 'GTE'],
                    ],
                },
                {
                    type: 'field_number',
                    name: 'BARRIER',
                    value: 4,
                    min: 0,
                    max: 9,
                    precision: 1,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks if the last N digits are all below or above the target digit'),
            category: window.Blockly.Categories.Before_Purchase,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.ai_digits_threshold = block => {
    const nExpr = getGenerator().valueToCode(block, 'N', getGenerator().ORDER_ATOMIC) || '2';
    const op = block.getFieldValue('OP') || 'LT';
    const barrier = Number(block.getFieldValue('BARRIER') ?? 4);
    const code = `Bot.areLastDigitsThreshold(${nExpr}, '${op}', ${barrier})`;
    return [code, getGenerator().ORDER_ATOMIC];
};

// 14. AI Bots: Consecutive Rising / Falling Tick Run Condition
window.Blockly.Blocks.ai_tick_run_direction = {
    init() {
        this.jsonInit({
            message0: localize('Last %1 ticks are %2'),
            args0: [
                {
                    type: 'input_value',
                    name: 'N',
                    check: 'Number',
                },
                {
                    type: 'field_dropdown',
                    name: 'DIR',
                    options: [
                        [localize('rising'), 'RISE'],
                        [localize('falling'), 'FALL'],
                    ],
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks if the market moved in a consecutive rising or falling run over N ticks'),
            category: window.Blockly.Categories.Before_Purchase,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

getGenerator().forBlock.ai_tick_run_direction = block => {
    const nExpr = getGenerator().valueToCode(block, 'N', getGenerator().ORDER_ATOMIC) || '3';
    const dir = block.getFieldValue('DIR') || 'RISE';
    const code = `Bot.isTickRunDirection(${nExpr}, '${dir}')`;
    return [code, getGenerator().ORDER_ATOMIC];
};

// 15. AI Bots: Dynamic Digit Barrier Purchase Block (Over/Under/Matches/Differs with explicit barrier)
window.Blockly.Blocks.ai_purchase_barrier = {
    init() {
        this.jsonInit({
            message0: localize('Purchase %1 %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'PURCHASE_LIST',
                    options: [
                        [localize('Over'), 'DIGITOVER'],
                        [localize('Under'), 'DIGITUNDER'],
                        [localize('Matches'), 'DIGITMATCH'],
                        [localize('Differs'), 'DIGITDIFF'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'PREDICTION',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Purchases a digit contract with a specific dynamic barrier prediction'),
            category: window.Blockly.Categories.Before_Purchase,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

getGenerator().forBlock.ai_purchase_barrier = block => {
    const contractType = block.getFieldValue('PURCHASE_LIST') || 'DIGITOVER';
    const predExpr = getGenerator().valueToCode(block, 'PREDICTION', getGenerator().ORDER_ATOMIC) || '4';
    return `Bot.purchase('${contractType}', ${predExpr});\n`;
};

window.Blockly.Blocks.purchase_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase Hedge: %1 %2 + %3 %4', {
                '%1': '%1',
                '%2': '%2',
                '%3': '%3',
                '%4': '%4',
            }),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'PURCHASE_LIST_1',
                    options: [
                        [localize('Over'), 'DIGITOVER'],
                        [localize('Under'), 'DIGITUNDER'],
                        [localize('Matches'), 'DIGITMATCH'],
                        [localize('Differs'), 'DIGITDIFF'],
                        [localize('Even'), 'DIGITEVEN'],
                        [localize('Odd'), 'DIGITODD'],
                        [localize('Rise'), 'CALL'],
                        [localize('Fall'), 'PUT'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'PREDICTION_1',
                    check: 'Number',
                },
                {
                    type: 'field_dropdown',
                    name: 'PURCHASE_LIST_2',
                    options: [
                        [localize('Under'), 'DIGITUNDER'],
                        [localize('Over'), 'DIGITOVER'],
                        [localize('Matches'), 'DIGITMATCH'],
                        [localize('Differs'), 'DIGITDIFF'],
                        [localize('Even'), 'DIGITEVEN'],
                        [localize('Odd'), 'DIGITODD'],
                        [localize('Rise'), 'CALL'],
                        [localize('Fall'), 'PUT'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'PREDICTION_2',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Submits two contract purchases in parallel; their entry and settlement ticks may differ.'),
            category: window.Blockly.Categories.Before_Purchase,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

getGenerator().forBlock.purchase_hedge = block => {
    const ct1 = block.getFieldValue('PURCHASE_LIST_1') || 'DIGITOVER';
    const p1 = getGenerator().valueToCode(block, 'PREDICTION_1', getGenerator().ORDER_ATOMIC) || '4';
    const ct2 = block.getFieldValue('PURCHASE_LIST_2') || 'DIGITUNDER';
    const p2 = getGenerator().valueToCode(block, 'PREDICTION_2', getGenerator().ORDER_ATOMIC) || '5';
    return `Bot.purchaseHedge('${ct1}', ${p1}, '${ct2}', ${p2});\n`;
};

window.Blockly.Blocks.purchase_basket = {
    init() {
        this.jsonInit({
            message0: localize('Purchase a basket of %1 contracts on one cycle', { '%1': '%1' }),
            args0: [{ type: 'field_number', name: 'LEGS', value: 5, min: 2, max: 5, precision: 1 }],
            message1: localize('Legs: %1'),
            args1: [{ type: 'field_input', name: 'BASKET', text: 'DIGITMATCH:1,DIGITMATCH:2,DIGITMATCH:3,DIGITMATCH:4,DIGITMATCH:5' }],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Buys every listed contract together as one cycle. The cycle result is the combined profit of all legs, so martingale and take profit/stop loss act once per cycle.'
            ),
            category: window.Blockly.Categories.Before_Purchase,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
    restricted_parents: ['before_purchase'],
};

// Format: DIGITMATCH:3,DIGITDIFF:7 — legacy "DIGITMATCH:3,7" digits inherit the previous type.
const parseBasketLegs = raw => {
    const legs = [];
    let currentType = '';
    String(raw || '')
        .split(/[,;|]/)
        .map(token => token.trim().toUpperCase())
        .filter(Boolean)
        .forEach(token => {
            const [head, tail] = token.split(':').map(part => (part === undefined ? '' : part.trim()));
            if (tail === undefined) {
                if (!currentType) return;
                if (!/^[0-9]$/.test(head)) return;
                legs.push({ contractType: currentType, barrier: Number(head) });
                return;
            }
            if (!['DIGITMATCH', 'DIGITDIFF'].includes(head)) return;
            if (!/^[0-9]$/.test(tail)) return;
            currentType = head;
            legs.push({ contractType: head, barrier: Number(tail) });
        });
    const count = Math.max(2, Math.min(5, legs.length));
    return legs.slice(0, count);
};

getGenerator().forBlock.purchase_basket = block => {
    const legs = parseBasketLegs(block.getFieldValue('BASKET'));
    if (legs.length < 2) return "throw new Error('A basket needs at least two legs.');\n";
    return `Bot.purchaseBasket(${JSON.stringify(legs)});\n`;
};




// A synchronous snapshot of a live tick received after this purchase cycle began.
window.Blockly.Blocks.fresh_cycle_digit = {
    init() {
        this.jsonInit({
            message0: localize('Fresh cycle last digit is %1 or %2'),
            args0: [
                { type: 'field_number', name: 'DIGIT_1', value: 4, min: 0, max: 9, precision: 1 },
                { type: 'field_number', name: 'DIGIT_2', value: 5, min: 0, max: 9, precision: 1 },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks a live tick received after the current purchase cycle began.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
};

getGenerator().forBlock.fresh_cycle_digit = block => [
    `Bot.isFreshCycleDigit(${Number(block.getFieldValue('DIGIT_1'))}, ${Number(block.getFieldValue('DIGIT_2'))})`,
    getGenerator().ORDER_ATOMIC,
];

// Market rotation: switch to the next listed market every N purchase cycles.
window.Blockly.Blocks.ai_market_rotation = {
    init() {
        this.jsonInit({
            message0: localize('Rotate market every %1 trade(s) through: %2'),
            args0: [
                { type: 'field_number', name: 'EVERY', value: 1, min: 1, max: 100, precision: 1 },
                { type: 'field_input', name: 'MARKETS', text: 'R_10,R_25,R_50' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Trades the listed markets in order, switching after the configured number of trades.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
};
getGenerator().forBlock.ai_market_rotation = block => {
    const every = Math.max(1, Math.min(100, Number(block.getFieldValue('EVERY')) || 1));
    const markets = String(block.getFieldValue('MARKETS') || '')
        .split(',')
        .map(symbol => symbol.trim().toUpperCase())
        .filter(symbol => /^[A-Z0-9_]{2,12}$/.test(symbol));
    if (markets.length < 2) return '';
    return `Bot.setMarketRotation({enabled: true, everyTrades: ${every}, markets: ${JSON.stringify(markets)}});\n`;
};

// Outcome-based market routing for single-contract strategies. The configured
// first market remains the initial market; subsequent markets follow real results.
window.Blockly.Blocks.ai_market_outcome_routing = {
    init() {
        this.jsonInit({
            message0: localize('After a win use %1; after a loss use %2'),
            args0: [
                { type: 'field_input', name: 'ON_WIN', text: '1HZ100V' },
                { type: 'field_input', name: 'ON_LOSS', text: '1HZ25V' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Choose the next market from the last real settled single-contract result.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
};
getGenerator().forBlock.ai_market_outcome_routing = block =>
    marketOutcomeRoutingCode(block.getFieldValue('ON_WIN'), block.getFieldValue('ON_LOSS'));

window.Blockly.Blocks.ai_contract_outcome_routing = {
    init() {
        this.jsonInit({
            message0: localize('Route next contract by result: win %1 %2 at %3; loss %4 %5 at %6'),
            args0: [
                { type: 'field_dropdown', name: 'WIN_TYPE', options: [[localize('Over'), 'DIGITOVER'], [localize('Under'), 'DIGITUNDER']] },
                { type: 'field_number', name: 'WIN_BARRIER', value: 3, min: 0, max: 9, precision: 1 },
                { type: 'field_number', name: 'WIN_STAKE', value: 1, min: 0.35, max: 10000, precision: 0.01 },
                { type: 'field_dropdown', name: 'LOSS_TYPE', options: [[localize('Over'), 'DIGITOVER'], [localize('Under'), 'DIGITUNDER']] },
                { type: 'field_number', name: 'LOSS_BARRIER', value: 6, min: 0, max: 9, precision: 1 },
                { type: 'field_number', name: 'LOSS_STAKE', value: 2, min: 0.35, max: 10000, precision: 0.01 },
            ],
            message1: localize('Initial: %1 %2 at %3'),
            args1: [
                { type: 'field_dropdown', name: 'INITIAL_TYPE', options: [[localize('Over'), 'DIGITOVER'], [localize('Under'), 'DIGITUNDER']] },
                { type: 'field_number', name: 'INITIAL_BARRIER', value: 3, min: 0, max: 9, precision: 1 },
                { type: 'field_number', name: 'INITIAL_STAKE', value: 1, min: 0.35, max: 10000, precision: 0.01 },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('On each settled result, select the next Over or Under contract and its exact stake. This is not martingale.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
};
getGenerator().forBlock.ai_contract_outcome_routing = block => contractOutcomeRoutingCode({
    winType: block.getFieldValue('WIN_TYPE'),
    winBarrier: block.getFieldValue('WIN_BARRIER'),
    winStake: block.getFieldValue('WIN_STAKE'),
    lossType: block.getFieldValue('LOSS_TYPE'),
    lossBarrier: block.getFieldValue('LOSS_BARRIER'),
    lossStake: block.getFieldValue('LOSS_STAKE'),
    initialType: block.getFieldValue('INITIAL_TYPE'),
    initialBarrier: block.getFieldValue('INITIAL_BARRIER'),
    initialStake: block.getFieldValue('INITIAL_STAKE'),
});

window.Blockly.Blocks.ai_max_trades = {
    init() {
        this.jsonInit({
            message0: localize('Stop after %1 purchased contracts'),
            args0: [{ type: 'field_number', name: 'MAX_TRADES', value: 5, min: 1, max: 1000, precision: 1 }],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Prevents another purchase after the configured number of contracts has been bought.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
};
getGenerator().forBlock.ai_max_trades = block => maxTradesCode(block.getFieldValue('MAX_TRADES'));

// Separate opt-in mode: virtual loss OR win target; preserve real martingale state.
window.Blockly.Blocks.ai_virtual_either_config = {
    init() {
        this.jsonInit({
            message0: localize('Start virtual; return to real after %1 consecutive virtual losses or %2 consecutive virtual wins'),
            args0: [
                { type: 'field_number', name: 'LOSSES', value: 2, min: 1, max: 10, precision: 1 },
                { type: 'field_number', name: 'WINS', value: 1, min: 1, max: 10, precision: 1 },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('After a real loss return to virtual. Virtual results do not change the real stake.'),
            category: window.Blockly.Categories.Tick_Analysis,
        });
    },
    customContextMenu(menu) { modifyContextMenu(menu); },
};
getGenerator().forBlock.ai_virtual_either_config = block =>
    `Bot.setVirtualHook({enabled: true, startMode: 'virtual', aiEitherMode: true, virtualLosses: ${Math.max(1, Math.min(10, Number(block.getFieldValue('LOSSES')) || 1))}, virtualWins: ${Math.max(1, Math.min(10, Number(block.getFieldValue('WINS')) || 1))}});\n`;

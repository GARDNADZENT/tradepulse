/**
 * The basket block must generate runnable JavaScript for the interpreter:
 * one Bot.purchaseBasket([...]) call carrying every leg.
 */
describe('purchase_basket Blockly code generation', () => {
    const generators: Array<(block: any) => string> = [];
    let parse: (raw: string) => any;

    beforeAll(() => {
        (global as any).window = global;
        const forBlock: Record<string, (block: any) => string> = {};
        (global as any).Blockly = {
            Blocks: {},
            JavaScript: { javascriptGenerator: { forBlock } },
            Colours: {
                Special1: { colour: '#000', colourSecondary: '#111', colourTertiary: '#222' },
            },
            Categories: { Before_Purchase: 'Before Purchase' },
        };
        const localize = (text: string) => text;
        // Minimal stand-ins for the Blockly helpers the block file uses.
        (global as any).localize = localize;
        (global as any).modifyContextMenu = () => undefined;
        (global as any).getGenerator = () => (global as any).Blockly.JavaScript.javascriptGenerator;

        jest.isolateModules(() => {
            require('@/external/bot-skeleton/scratch/blocks/Binary/Tick Analysis/risk_manager_blocks');
        });
        generators.push(forBlock.purchase_basket);
    });

    const blockWith = (basket: string) => ({ getFieldValue: (name: string) => (name === 'BASKET' ? basket : 5) });

    it('registers the block and a generator', () => {
        expect((global as any).Blockly.Blocks.purchase_basket).toBeDefined();
        expect(typeof generators[0]).toBe('function');
    });

    it('emits one purchaseBasket call with every leg', () => {
        const code = generators[0](blockWith('DIGITMATCH:1,DIGITMATCH:2,DIGITMATCH:3,DIGITMATCH:4,DIGITMATCH:5'));
        expect(code).toContain('Bot.purchaseBasket(');
        const json = code.slice(code.indexOf('(') + 1, code.lastIndexOf(')'));
        expect(JSON.parse(json)).toEqual([
            { contractType: 'DIGITMATCH', barrier: 1 },
            { contractType: 'DIGITMATCH', barrier: 2 },
            { contractType: 'DIGITMATCH', barrier: 3 },
            { contractType: 'DIGITMATCH', barrier: 4 },
            { contractType: 'DIGITMATCH', barrier: 5 },
        ]);
    });

    it('accepts a shorthand digit list and Differs legs', () => {
        const shorthand = generators[0](blockWith('DIGITMATCH:3,4,5'));
        expect(JSON.parse(shorthand.slice(shorthand.indexOf('(') + 1, shorthand.lastIndexOf(')')))).toEqual([
            { contractType: 'DIGITMATCH', barrier: 3 },
            { contractType: 'DIGITMATCH', barrier: 4 },
            { contractType: 'DIGITMATCH', barrier: 5 },
        ]);
        const differs = generators[0](blockWith('DIGITDIFF:0;DIGITDIFF:9'));
        expect(JSON.parse(differs.slice(differs.indexOf('(') + 1, differs.lastIndexOf(')')))).toEqual([
            { contractType: 'DIGITDIFF', barrier: 0 },
            { contractType: 'DIGITDIFF', barrier: 9 },
        ]);
    });

    it('refuses to generate a one-legged basket', () => {
        expect(generators[0](blockWith('DIGITMATCH:4'))).toContain('A basket needs at least two legs');
    });
});

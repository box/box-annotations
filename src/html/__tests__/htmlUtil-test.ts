import {
    createHighlightSnapshot,
    findTextRanges,
    getFrameOffset,
    getHighlightShapes,
    getPromotionShapes,
    getScrollParent,
    getSelection,
    scrollWindowToLocation,
} from '../htmlUtil';
import { TargetHighlight } from '../../@types';
import { TARGET_TYPE } from '../../constants';

const getRangeRect = (range: Range): DOMRect => {
    const top = Number((range.startContainer.parentElement?.closest('[data-top]') as HTMLElement)?.dataset.top);
    const left = 100 + range.startOffset * 10;
    return { bottom: top + 20, height: 20, left, right: left + 200, top, width: 200, x: left, y: top } as DOMRect;
};
const mockRangeLayout = (RangeClass: typeof Range): void => {
    RangeClass.prototype.getBoundingClientRect = function getBoundingClientRect() {
        return getRangeRect(this);
    };
    RangeClass.prototype.getClientRects = function getClientRects() {
        return [getRangeRect(this)] as unknown as DOMRectList;
    };
};

describe('html/htmlUtil', () => {
    const contentEl = document.createElement('div');
    const getTarget = (target: Partial<TargetHighlight>): TargetHighlight => ({
        location: { type: TARGET_TYPE.PAGE, value: 1 },
        shapes: [],
        type: 'highlight',
        ...target,
    });

    beforeAll(() => {
        mockRangeLayout(Range);
    });

    beforeEach(() => {
        contentEl.innerHTML = `
            <p data-top="100">Hello <b>wor</b>ld</p>
            <p data-top="300">target and target</p>
            <p data-top="500">Hello world</p>
            <div class="ba-PopupPortal"><span>Hello world</span></div>
        `;
        document.body.appendChild(contentEl);
        jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({
            height: 1000,
            left: 0,
            top: 0,
            width: 1000,
            x: 0,
            y: 0,
        } as DOMRect);
    });

    afterEach(() => {
        contentEl.remove();
        window.getSelection()?.removeAllRanges();
    });

    const getPortal = (): HTMLElement => contentEl.querySelector('.ba-PopupPortal') as HTMLElement;

    describe('findTextRanges()', () => {
        test('should find text that spans several text nodes', () => {
            const ranges = findTextRanges(contentEl, 'lo world', getPortal());

            expect(ranges.map(range => range.toString())).toEqual(['lo world', 'lo world']);
        });

        test('should skip text inside the excluded element', () => {
            expect(findTextRanges(contentEl, 'Hello world', getPortal())).toHaveLength(2);
            expect(findTextRanges(contentEl, 'Hello world')).toHaveLength(3);
        });

        test('should return nothing for empty or missing text', () => {
            expect(findTextRanges(contentEl, '')).toEqual([]);
            expect(findTextRanges(contentEl, 'missing')).toEqual([]);
        });
    });

    describe('getHighlightShapes()', () => {
        test('should return shapes relative to the content element', () => {
            expect(getHighlightShapes(contentEl, getTarget({ text: 'Hello world' }), getPortal())).toEqual([
                { height: 2, type: 'rect', width: 20, x: 10, y: 10 },
            ]);
        });

        test('should return null when the content element has no size', () => {
            jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({
                height: 0,
                left: 0,
                top: 0,
                width: 0,
            } as DOMRect);

            expect(getHighlightShapes(contentEl, getTarget({ text: 'Hello world' }), getPortal())).toBeNull();
        });

        test('should reuse a snapshot instead of walking the content again', () => {
            const snapshot = createHighlightSnapshot(contentEl, getPortal());
            const createTreeWalker = jest.spyOn(document, 'createTreeWalker');

            expect(getHighlightShapes(contentEl, getTarget({ text: 'Hello world' }), getPortal(), snapshot)).toEqual([
                { height: 2, type: 'rect', width: 20, x: 10, y: 10 },
            ]);
            expect(createTreeWalker).not.toHaveBeenCalled();
            createTreeWalker.mockRestore();
        });

        test('should return the same shapes when a snapshot is reused after scrolling', () => {
            const target = getTarget({ text: 'Hello world' });
            const snapshot = createHighlightSnapshot(contentEl, getPortal());
            const before = getHighlightShapes(contentEl, target, getPortal(), snapshot);
            const scrollDelta = -500;

            contentEl.querySelectorAll<HTMLElement>('[data-top]').forEach(el => {
                el.dataset.top = String(Number(el.dataset.top) + scrollDelta);
            });
            jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({
                height: 1000,
                left: 0,
                top: scrollDelta,
                width: 1000,
                x: 0,
                y: scrollDelta,
            } as DOMRect);

            expect(getHighlightShapes(contentEl, target, getPortal(), snapshot)).toEqual(before);
        });

        test('should pick the match nearest the stored first shape', () => {
            const target = getTarget({ shapes: [{ height: 2, type: 'rect', width: 20, x: 16, y: 45 }], text: 'world' });

            expect(getHighlightShapes(contentEl, target, getPortal())).toEqual([
                { height: 2, type: 'rect', width: 20, x: 16, y: 50 },
            ]);
        });

        test.each`
            storedX | expectedX
            ${10}   | ${10}
            ${20}   | ${21}
        `('should pick the match at x $expectedX for a word repeated on one line', ({ storedX, expectedX }) => {
            const target = getTarget({
                shapes: [{ height: 2, type: 'rect', width: 20, x: storedX, y: 30 }],
                text: 'target',
            });

            expect(getHighlightShapes(contentEl, target)).toEqual([
                { height: 2, type: 'rect', width: 20, x: expectedX, y: 30 },
            ]);
        });

        describe('with a repeated text', () => {
            const mockMatchLayout = (layouts: Record<number, DOMRect[]>): void => {
                const getRects = (range: Range): DOMRect[] => layouts[range.startOffset] ?? [];
                const getBounds = (rects: DOMRect[]): DOMRect => {
                    const left = Math.min(...rects.map(rect => rect.left));
                    const top = Math.min(...rects.map(rect => rect.top));
                    const right = Math.max(...rects.map(rect => rect.right));
                    const bottom = Math.max(...rects.map(rect => rect.bottom));
                    return rects.length
                        ? ({
                              bottom,
                              height: bottom - top,
                              left,
                              right,
                              top,
                              width: right - left,
                              x: left,
                              y: top,
                          } as DOMRect)
                        : ({ bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0 } as DOMRect);
                };

                jest.spyOn(Range.prototype, 'getClientRects').mockImplementation(function getClientRects(this: Range) {
                    return getRects(this) as unknown as DOMRectList;
                });
                jest.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect(
                    this: Range,
                ) {
                    return getBounds(getRects(this));
                });
            };
            const getRect = (left: number, top: number, width: number): DOMRect =>
                ({ bottom: top + 20, height: 20, left, right: left + width, top, width, x: left, y: top }) as DOMRect;

            test('should keep the stored match of a highlight that wraps onto the next line', () => {
                mockMatchLayout({ 0: [getRect(700, 300, 300), getRect(0, 320, 100)], 11: [getRect(600, 400, 200)] });
                const target = getTarget({
                    shapes: [{ height: 2, type: 'rect', width: 30, x: 70, y: 30 }],
                    text: 'target',
                });

                expect(getHighlightShapes(contentEl, target)).toEqual([
                    { height: 2, type: 'rect', width: 30, x: 70, y: 30 },
                    { height: 2, type: 'rect', width: 10, x: 0, y: 32 },
                ]);
            });

            test('should skip a match that is not rendered', () => {
                mockMatchLayout({ 0: [getRect(500, 300, 200)] });
                const target = getTarget({
                    shapes: [{ height: 2, type: 'rect', width: 20, x: 5, y: 5 }],
                    text: 'target',
                });

                expect(getHighlightShapes(contentEl, target)).toEqual([
                    { height: 2, type: 'rect', width: 20, x: 50, y: 30 },
                ]);
            });

            test('should return null when no match is rendered', () => {
                mockMatchLayout({});

                expect(getHighlightShapes(contentEl, getTarget({ text: 'target' }))).toBeNull();
            });
        });

        test.each([undefined, '', 'missing'])('should return null when the text is %p', text => {
            expect(getHighlightShapes(contentEl, getTarget({ text }), getPortal())).toBeNull();
        });

        describe('with script text inside a saved quote', () => {
            beforeEach(() => {
                contentEl.innerHTML = '<p data-top="100">Alpha <script>injected()</script>beta</p>';
            });

            test('should keep matching a quote that spans the script text', () => {
                const text = 'Alpha injected()beta';

                expect(findTextRanges(contentEl, text)).toHaveLength(1);
                expect(getHighlightShapes(contentEl, getTarget({ text }))).toEqual([
                    { height: 2, type: 'rect', width: 20, x: 10, y: 10 },
                ]);
                expect(createHighlightSnapshot(contentEl).fullText).toBe(text);
            });

            test('should not match a quote that skips the script text', () => {
                expect(findTextRanges(contentEl, 'Alpha beta')).toHaveLength(0);
            });
        });
    });

    describe('getPromotionShapes()', () => {
        const shape = { height: 2, width: 20, x: 10, y: 10 };
        const getRequest = (overrides = {}): { shape: typeof shape; text: string } => ({
            shape,
            text: 'Alpha betagamma',
            ...overrides,
        });
        const getContext = (text: string, occurrence = 0): { prefix: string; suffix: string } => {
            const clone = contentEl.cloneNode(true) as HTMLElement;
            clone.querySelectorAll('.ba-PopupPortal, script, noscript').forEach(el => el.remove());

            const body = clone.textContent as string;
            let index = body.indexOf(text);

            for (let i = 0; i < occurrence; i += 1) {
                index = body.indexOf(text, index + 1);
            }

            return {
                prefix: body.slice(Math.max(0, index - 64), index),
                suffix: body.slice(index + text.length, index + text.length + 64),
            };
        };
        const promote = (
            request: { shape?: unknown; text: unknown },
            occurrence = 0,
        ): ReturnType<typeof getPromotionShapes> =>
            getPromotionShapes(
                contentEl,
                { context: getContext(String(request.text), occurrence), ...request } as never,
                getPortal(),
            );

        beforeEach(() => {
            contentEl.innerHTML = `
                <p data-top="100">Alpha <b>beta</b>gamma</p>
                <p data-top="300">delta delta</p>
                <div class="ba-PopupPortal"><span>Alpha betagamma</span></div>
            `;
        });

        test('should return the fresh shapes of text that spans inline nodes and ignores the popup portal', () => {
            expect(promote(getRequest())).toEqual([{ ...shape, type: 'rect' }]);
        });

        test('should accept a position within the tolerance', () => {
            expect(promote(getRequest({ shape: { ...shape, x: 10.5, y: 10.4 } }))).not.toBeNull();
        });

        test('should return the shapes of the local range, not the sender values', () => {
            const [result] = promote(getRequest({ shape: { ...shape, x: 10.5 } })) ?? [];

            expect(result.x).toBe(10);
        });

        test.each([
            ['repeated text at another position', { text: 'delta' }],
            ['missing text', { text: 'nothing' }],
            ['empty text', { text: '' }],
            ['blank text', { text: '   ' }],
            ['non-string text', { text: 5 }],
            ['over-long text', { text: 'a'.repeat(4097) }],
            ['missing shape', { shape: undefined }],
            ['NaN shape', { shape: { ...shape, x: NaN } }],
            ['out-of-range shape', { shape: { ...shape, width: 101 } }],
            ['negative shape', { shape: { ...shape, y: -1 } }],
            ['zero-size shape', { shape: { ...shape, height: 0 } }],
            ['mismatched position', { shape: { ...shape, x: 40 } }],
            ['mismatched size', { shape: { ...shape, height: 10 } }],
        ])('should return null for %s', (name, overrides) => {
            const request = getRequest(overrides);

            expect(promote(request as never)).toBeNull();
        });

        test('should use the first non-empty rect', () => {
            const empty = { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0 } as DOMRect;
            const rect = { bottom: 20, height: 20, left: 100, right: 300, top: 0, width: 200, x: 100, y: 0 } as DOMRect;
            jest.spyOn(Range.prototype, 'getClientRects').mockReturnValueOnce([empty, rect] as unknown as DOMRectList);

            expect(promote(getRequest({ shape: { ...shape, y: 0 } }))).toEqual([
                { height: 2, type: 'rect', width: 20, x: 10, y: 0 },
            ]);
        });

        test('should return null when the text has no rects', () => {
            jest.spyOn(Range.prototype, 'getClientRects').mockReturnValueOnce([] as unknown as DOMRectList);

            expect(promote(getRequest())).toBeNull();
        });

        test('should return null when the text is invisible', () => {
            (contentEl.querySelector('p') as HTMLElement).style.visibility = 'hidden';

            expect(promote(getRequest())).toBeNull();
        });

        describe('context', () => {
            const getContextRequest = (context: unknown, overrides = {}): never =>
                ({ context, shape, text: 'Alpha betagamma', ...overrides }) as never;
            const promoteWith = (context: unknown, overrides = {}): ReturnType<typeof getPromotionShapes> =>
                getPromotionShapes(contentEl, getContextRequest(context, overrides), getPortal());

            beforeEach(() => {
                contentEl.innerHTML = `<p data-top="100">Alpha <b>beta</b>gamma</p><p data-top="300">delta delta</p>`;
            });

            test('should accept the exact surrounding text, empty at the document start', () => {
                expect(getContext('Alpha betagamma').prefix).toBe('');
                expect(promoteWith(getContext('Alpha betagamma'))).not.toBeNull();
            });

            test('should accept an empty suffix at the document end', () => {
                const selectedShape = { height: 2, width: 20, x: 16, y: 30 };

                expect(getContext('delta', 1).suffix).toBe('');
                expect(promoteWith(getContext('delta', 1), { shape: selectedShape, text: 'delta' })).not.toBeNull();
            });

            test('should bound the context to 64 UTF-16 code units either side', () => {
                const emoji = '😀'.repeat(31);
                contentEl.innerHTML = `<p data-top="500">P${emoji}ab</p><p data-top="100">Alpha betagamma</p><p data-top="700">cd${emoji}S</p>`;
                const context = getContext('Alpha betagamma');

                expect(context).toEqual({ prefix: `${emoji}ab`, suffix: `cd${emoji}` });
                expect(context.prefix).toHaveLength(64);
                expect(context.suffix).toHaveLength(64);
                expect(promoteWith(context)).not.toBeNull();
                expect(promoteWith({ ...context, prefix: `x${context.prefix}` })).toBeNull();
                expect(promoteWith({ ...context, suffix: `${context.suffix}x` })).toBeNull();
                expect(promoteWith({ ...context, prefix: context.prefix.slice(1) })).toBeNull();
                expect(promoteWith({ ...context, suffix: context.suffix.slice(0, -1) })).toBeNull();
            });

            test('should reject the same text and position with different surrounding text', () => {
                contentEl.innerHTML = '<p data-top="100">Total for January</p>';
                const context = getContext('Total');
                contentEl.innerHTML = '<p data-top="100">Total for February</p>';

                expect(promoteWith(context, { text: 'Total' })).toBeNull();
                expect(promoteWith(getContext('Total'), { text: 'Total' })).not.toBeNull();
            });

            test('should reject the context of another occurrence at that occurrence position', () => {
                const second = { height: 2, width: 20, x: 16, y: 30 };

                expect(promoteWith(getContext('delta', 0), { shape: second, text: 'delta' })).toBeNull();
                expect(promoteWith(getContext('delta', 1), { shape: second, text: 'delta' })).not.toBeNull();
            });

            test('should not let the context rescue two occurrences at one position', () => {
                contentEl.innerHTML = '<p data-top="300">delta</p><p data-top="300">delta</p>';
                const repeated = { height: 2, width: 20, x: 10, y: 30 };

                expect(promoteWith(getContext('delta', 0), { shape: repeated, text: 'delta' })).toBeNull();
                expect(promoteWith(getContext('delta', 1), { shape: repeated, text: 'delta' })).toBeNull();
            });

            test('should match the body text without script or noscript text', () => {
                contentEl.innerHTML =
                    '<p data-top="100">Alpha <script>injected()</script><noscript>fallback</noscript>betagamma</p>';

                expect(promoteWith(getContext('Alpha '), { text: 'Alpha ' })).not.toBeNull();
                expect(
                    promoteWith({ prefix: '', suffix: 'injected()fallbackbetagamma' }, { text: 'Alpha ' }),
                ).toBeNull();
            });

            test('should not trim or fold the case of the context', () => {
                const context = getContext('Alpha betagamma');
                contentEl.innerHTML = '<p data-top="100">Alpha betagamma</p><p data-top="300">Tail text</p>';

                expect(promoteWith({ ...context, suffix: 'tail text' })).toBeNull();
                expect(promoteWith({ ...context, suffix: ' Tail text' })).toBeNull();
                expect(promoteWith(getContext('Alpha betagamma'))).not.toBeNull();
            });

            test.each([
                ['missing', undefined],
                ['null', null],
                ['a string', 'Alpha'],
                ['without a prefix', { suffix: '' }],
                ['without a suffix', { prefix: '' }],
                ['with a non-string prefix', { prefix: 1, suffix: '' }],
                ['with a non-string suffix', { prefix: '', suffix: [] }],
                ['with an over-long prefix', { prefix: 'x'.repeat(65), suffix: '' }],
                ['with an over-long suffix', { prefix: '', suffix: 'x'.repeat(65) }],
            ])('should return null when the context is %s', (name, context) => {
                expect(promoteWith(context)).toBeNull();
            });
        });

        describe('position tolerance', () => {
            test.each([
                ['x', { x: 10.8 }],
                ['y', { y: 10.8 }],
                ['width', { width: 20.8 }],
                ['height', { height: 2.8 }],
            ])('should accept %s off by exactly 8px', (name, change) => {
                expect(promote(getRequest({ shape: { ...shape, ...change } }))).not.toBeNull();
            });

            test.each([
                ['x', { x: 10.9 }],
                ['y', { y: 10.9 }],
                ['width', { width: 20.9 }],
                ['height', { height: 2.9 }],
            ])('should reject %s off by 9px', (name, change) => {
                expect(promote(getRequest({ shape: { ...shape, ...change } }))).toBeNull();
            });

            test('should reject a move toward the content edge that the percentage clamp would hide', () => {
                jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({
                    height: 1000,
                    left: 140,
                    top: 0,
                    width: 1000,
                    x: 140,
                    y: 0,
                } as DOMRect);

                expect(promote(getRequest({ shape: { ...shape, x: 0 } }))).toBeNull();
            });

            test('should accept a selection at the content edge that has not moved', () => {
                jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({
                    height: 1000,
                    left: 100,
                    top: 0,
                    width: 1000,
                    x: 100,
                    y: 0,
                } as DOMRect);

                expect(promote(getRequest({ shape: { ...shape, x: 0 } }))).not.toBeNull();
            });
        });

        describe('every selected line', () => {
            const firstLine = { bottom: 120, height: 20, left: 100, right: 300, top: 100, width: 200, x: 100, y: 100 };
            const secondLine = { ...firstLine, bottom: 160, top: 140, y: 140 };
            const paragraph = (): HTMLElement => contentEl.querySelector('p') as HTMLElement;

            beforeEach(() => {
                contentEl.innerHTML = `
                    <p data-top="100">Alpha betagamma</p>
                    <div class="ba-PopupPortal"><span>Alpha betagamma</span></div>
                `;
            });

            const withLines = (cover: Element, run: () => void): void => {
                jest.spyOn(Range.prototype, 'getClientRects').mockReturnValue([
                    firstLine,
                    secondLine,
                ] as unknown as DOMRectList);
                document.elementFromPoint = jest.fn((x: number, y: number) => (y > 130 ? cover : paragraph()));

                try {
                    run();
                } finally {
                    delete (document as Partial<Document>).elementFromPoint;
                }
            };

            test('should return null when an element covers a later line', () => {
                withLines(document.createElement('span'), () => {
                    expect(promote(getRequest())).toBeNull();
                });
            });

            test('should accept when every line is hit by the selected text', () => {
                withLines(paragraph(), () => {
                    expect(promote(getRequest())).not.toBeNull();
                });
            });
        });

        describe('repeated text', () => {
            const repeated = { height: 2, width: 20, x: 10, y: 30 };

            test.each([
                ['first', 10, 0],
                ['second', 16, 1],
            ])('should promote the %s occurrence the position identifies', (name, x, occurrence) => {
                expect(promote({ shape: { ...repeated, x }, text: 'delta' }, occurrence)).toEqual([
                    { ...repeated, type: 'rect', x },
                ]);
            });

            test('should measure the position against the fresh content rect', () => {
                jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({
                    height: 1000,
                    left: 60,
                    top: 0,
                    width: 1000,
                    x: 60,
                    y: 0,
                } as DOMRect);

                expect(promote({ shape: { ...repeated, x: 16 }, text: 'delta' }, 1)).toBeNull();
                expect(promote({ shape: { ...repeated, x: 4 }, text: 'delta' })).toEqual([
                    { ...repeated, type: 'rect', x: 4 },
                ]);
            });

            test('should return null when the position matches neither occurrence', () => {
                expect(promote({ shape: { ...repeated, x: 13 }, text: 'delta' })).toBeNull();
            });

            test('should return null when another occurrence shares the origin at a different size', () => {
                contentEl.innerHTML = '<p data-top="300">delta</p><p data-top="300">delta</p>';
                jest.spyOn(Range.prototype, 'getClientRects').mockImplementation(function getClientRects(this: Range) {
                    const rect = { bottom: 320, height: 20, left: 100, top: 300, x: 100, y: 300 };
                    const isFirst = this.startContainer === contentEl.firstElementChild?.firstChild;

                    return [
                        { ...rect, right: isFirst ? 400 : 300, width: isFirst ? 300 : 200 },
                    ] as unknown as DOMRectList;
                });

                expect(promote({ shape: { ...repeated, width: 20 }, text: 'delta' }, 1)).toBeNull();
            });

            test('should return null when two occurrences share the position', () => {
                contentEl.innerHTML = '<p data-top="300">delta</p><p data-top="300">delta</p>';

                expect(promote({ shape: repeated, text: 'delta' })).toBeNull();
            });

            test('should return null when a transparent slide stacks a duplicate at the same position', () => {
                contentEl.innerHTML = `
                    <div style="opacity: 1"><p data-top="300">delta</p></div>
                    <div style="opacity: 0"><p data-top="300">delta</p></div>
                `;

                expect(promote({ shape: repeated, text: 'delta' })).toBeNull();
            });

            test('should return null when the matching occurrence is the transparent one', () => {
                contentEl.innerHTML = `
                    <div style="opacity: 1"><p data-top="500">delta</p></div>
                    <div style="opacity: 0"><p data-top="300">delta</p></div>
                `;

                expect(promote({ shape: repeated, text: 'delta' }, 1)).toBeNull();
            });

            test('should return every rect of a wrapped occurrence and no other', () => {
                const getRect = (left: number, top: number, width: number): DOMRect =>
                    ({
                        bottom: top + 20,
                        height: 20,
                        left,
                        right: left + width,
                        top,
                        width,
                        x: left,
                        y: top,
                    }) as DOMRect;
                jest.spyOn(Range.prototype, 'getClientRects').mockImplementation(function getClientRects(this: Range) {
                    return (this.startOffset === 6
                        ? [getRect(160, 300, 200), getRect(0, 320, 100)]
                        : [getRect(900, 700, 50)]) as unknown as DOMRectList;
                });

                expect(promote({ shape: { ...repeated, x: 16 }, text: 'delta' }, 1)).toEqual([
                    { height: 2, type: 'rect', width: 20, x: 16, y: 30 },
                    { height: 2, type: 'rect', width: 10, x: 0, y: 32 },
                ]);
            });
        });

        describe('stacked slides', () => {
            const slideShape = { height: 2, width: 20, x: 10, y: 10 };

            beforeEach(() => {
                contentEl.innerHTML = `
                    <div class="slide active" style="opacity: 1"><p data-top="100">Slide one</p></div>
                    <div class="slide" style="opacity: 0"><p data-top="100">Slide <em>two <b>unique</b></em></p></div>
                `;
            });

            test('should reject a nested match on a transparent slide even with identical geometry', () => {
                expect(promote({ shape: slideShape, text: 'Slide two unique' })).toBeNull();
            });

            test('should reject text whose own element is transparent', () => {
                (contentEl.querySelectorAll('.slide')[1] as HTMLElement).style.opacity = '1';

                expect(promote({ shape: slideShape, text: 'unique' })).not.toBeNull();

                (contentEl.querySelector('b') as HTMLElement).style.opacity = '0';

                expect(promote({ shape: slideShape, text: 'unique' })).toBeNull();
            });

            test('should accept a nested match on the visible slide', () => {
                (contentEl.querySelectorAll('.slide')[1] as HTMLElement).style.opacity = '1';
                (contentEl.querySelector('.active') as HTMLElement).style.opacity = '0';

                expect(promote({ shape: slideShape, text: 'Slide two unique' })).not.toBeNull();
            });

            test('should reject text covered by another element when the document can hit test', () => {
                const cover = contentEl.querySelector('.active') as HTMLElement;
                (contentEl.querySelectorAll('.slide')[1] as HTMLElement).style.opacity = '1';
                document.elementFromPoint = jest.fn().mockReturnValue(cover);

                try {
                    expect(promote({ shape: slideShape, text: 'Slide two unique' })).toBeNull();
                } finally {
                    delete (document as Partial<Document>).elementFromPoint;
                }
            });
        });

        test('should return null when the content has no size', () => {
            jest.spyOn(contentEl, 'getBoundingClientRect').mockReturnValue({ height: 0, width: 0 } as DOMRect);

            expect(promote(getRequest())).toBeNull();
        });

        describe('painted text', () => {
            const withHit = (hit: Element | null, run: () => void): void => {
                document.elementFromPoint = jest.fn().mockReturnValue(hit);

                try {
                    run();
                } finally {
                    delete (document as Partial<Document>).elementFromPoint;
                }
            };

            test('should return null when a fragment between visible endpoints is transparent', () => {
                (contentEl.querySelector('b') as HTMLElement).style.opacity = '0';

                expect(promote(getRequest())).toBeNull();
            });

            const withCheckVisibility = (run: () => void): void => {
                const { checkVisibility } = Element.prototype;
                Element.prototype.checkVisibility = function check(this: Element, options?: CheckVisibilityOptions) {
                    const style = window.getComputedStyle(this);
                    return (
                        style.display !== 'contents' &&
                        !(options?.checkVisibilityCSS && style.visibility === 'hidden') &&
                        !(options?.checkOpacity && parseFloat(style.opacity) === 0)
                    );
                };

                try {
                    run();
                } finally {
                    if (checkVisibility) {
                        Element.prototype.checkVisibility = checkVisibility;
                    } else {
                        delete (Element.prototype as Partial<Element>).checkVisibility;
                    }
                }
            };

            test('should accept text under a display: contents parent that has no box of its own', () => {
                (contentEl.querySelector('b') as HTMLElement).style.display = 'contents';

                withCheckVisibility(() => {
                    expect(promote(getRequest({ text: 'beta' }))).not.toBeNull();
                });
            });

            test('should accept display: contents text that is visible inside a hidden box', () => {
                (contentEl.querySelector('p') as HTMLElement).style.visibility = 'hidden';
                Object.assign((contentEl.querySelector('b') as HTMLElement).style, {
                    display: 'contents',
                    visibility: 'visible',
                });

                withCheckVisibility(() => {
                    expect(promote(getRequest({ text: 'beta' }))).not.toBeNull();
                });
            });

            test.each([
                ['hidden', { visibility: 'hidden' }],
                ['transparent', { opacity: '0' }],
            ])('should return null for display: contents text inside a %s box', (name, style) => {
                Object.assign((contentEl.querySelector('p') as HTMLElement).style, style);
                (contentEl.querySelector('b') as HTMLElement).style.display = 'contents';

                withCheckVisibility(() => {
                    expect(promote(getRequest({ text: 'beta' }))).toBeNull();
                });
            });

            describe('with skipped contents', () => {
                const withContentVisibility = (el: Element, value: string, run: () => void): void => {
                    const getComputedStyle = window.getComputedStyle.bind(window);
                    jest.spyOn(window, 'getComputedStyle').mockImplementation(target => {
                        const style = getComputedStyle(target);

                        if (target === el) {
                            const getPropertyValue = style.getPropertyValue.bind(style);
                            jest.spyOn(style, 'getPropertyValue').mockImplementation(name =>
                                name === 'content-visibility' ? value : getPropertyValue(name),
                            );
                        }

                        return style;
                    });
                    run();
                };

                test('should return null when a fragment between visible endpoints has skipped contents', () => {
                    const middle = contentEl.querySelector('b') as HTMLElement;

                    withContentVisibility(middle, 'hidden', () => {
                        expect(promote(getRequest())).toBeNull();
                    });
                });

                test('should accept contents that are not skipped', () => {
                    const middle = contentEl.querySelector('b') as HTMLElement;

                    withContentVisibility(middle, 'auto', () => {
                        expect(promote(getRequest())).not.toBeNull();
                    });
                });

                test('should ignore content-visibility on a display: contents element', () => {
                    const middle = contentEl.querySelector('b') as HTMLElement;
                    middle.style.display = 'contents';

                    withContentVisibility(middle, 'hidden', () => {
                        expect(promote(getRequest())).not.toBeNull();
                    });
                });
            });

            test('should return null when a descendant without the selected text covers it', () => {
                const paragraph = contentEl.querySelector('p') as HTMLElement;
                const cover = document.createElement('span');
                paragraph.appendChild(cover);

                withHit(cover, () => {
                    expect(promote(getRequest())).toBeNull();
                });
            });

            test('should accept a hit on the element that holds the text', () => {
                withHit(contentEl.querySelector('b'), () => {
                    expect(promote(getRequest({ text: 'beta' }))).not.toBeNull();
                });
            });

            test('should accept an ancestor hit for text that excludes itself from pointer hit testing', () => {
                contentEl.innerHTML = `
                    <p data-top="100"><span style="pointer-events: none">Alpha betagamma</span></p>
                    <div class="ba-PopupPortal"><span>Alpha betagamma</span></div>
                `;

                withHit(contentEl.querySelector('p'), () => {
                    expect(promote(getRequest())).not.toBeNull();
                });
            });

            test('should return null for display: none text when checkVisibility is unavailable', () => {
                (contentEl.querySelector('b') as HTMLElement).style.display = 'none';

                expect(promote(getRequest())).toBeNull();
            });

            test('should return null when a clipped element lets an ancestor take the hit', () => {
                withHit(contentEl, () => {
                    expect(promote(getRequest())).toBeNull();
                });
            });

            test('should return null when an overlay holding one fragment covers another', () => {
                contentEl.innerHTML = `
                    <div class="overlay" data-top="100">Alpha </div><p data-top="300">betagamma</p>
                    <div class="ba-PopupPortal"><span>Alpha betagamma</span></div>
                `;

                withHit(contentEl.querySelector('.overlay'), () => {
                    expect(promote(getRequest())).toBeNull();
                });
            });

            test('should accept each fragment hit on its own element', () => {
                contentEl.innerHTML = `
                    <div data-top="100">Alpha </div><p data-top="300">betagamma</p>
                    <div class="ba-PopupPortal"><span>Alpha betagamma</span></div>
                `;
                document.elementFromPoint = jest.fn((x: number, y: number) =>
                    contentEl.querySelector(y < 200 ? 'div' : 'p'),
                );

                try {
                    expect(promote(getRequest())).not.toBeNull();
                } finally {
                    delete (document as Partial<Document>).elementFromPoint;
                }
            });
        });
    });

    describe('getSelection()', () => {
        const select = (node: Node, start: number, end: number): void => {
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, end);
            window.getSelection()?.addRange(range);
        };

        test('should return the selection with its text on page 1, in client coordinates', () => {
            select(contentEl.querySelectorAll('p')[2].firstChild as Node, 0, 5);

            const selection = getSelection(contentEl);

            expect(selection).toMatchObject({ containerRect: { left: 0, top: 0 }, location: 1, text: 'Hello' });
            expect(Array.from(selection?.range.getClientRects() ?? [])).toEqual([
                expect.objectContaining({ left: 100, top: 500 }),
            ]);
        });

        test('should return null when nothing is selected', () => {
            expect(getSelection(contentEl)).toBeNull();
        });

        test('should return null when the selection is outside the content element', () => {
            const outsideEl = document.createElement('p');
            outsideEl.textContent = 'outside';
            document.body.appendChild(outsideEl);
            select(outsideEl.firstChild as Node, 0, 3);

            expect(getSelection(contentEl)).toBeNull();
            outsideEl.remove();
        });

        test('should return null without a content element', () => {
            expect(getSelection(null)).toBeNull();
        });
    });

    describe('getScrollParent()', () => {
        test('should return the nearest scrolling ancestor', () => {
            const scrollEl = document.createElement('div');
            scrollEl.style.overflowY = 'auto';
            scrollEl.appendChild(contentEl);
            document.body.appendChild(scrollEl);

            expect(getScrollParent(contentEl)).toBe(scrollEl);
            scrollEl.remove();
        });

        test('should not treat the document element as a scroll parent', () => {
            document.documentElement.style.overflowY = 'auto';

            expect(getScrollParent(contentEl)).toBeNull();
            document.documentElement.style.overflowY = '';
        });

        test('should return null when no ancestor scrolls', () => {
            expect(getScrollParent(contentEl)).toBeNull();
        });
    });

    describe('in an iframe document', () => {
        let iframe: HTMLIFrameElement;
        let frameDocument: Document;

        beforeEach(() => {
            iframe = document.createElement('iframe');
            document.body.appendChild(iframe);
            frameDocument = iframe.contentDocument as Document;
            frameDocument.body.innerHTML = '<p data-top="100">Hello <b>wor</b>ld</p>';
        });

        afterEach(() => {
            iframe.remove();
        });

        test('should find text in the iframe document', () => {
            const ranges = findTextRanges(frameDocument.body, 'Hello world');

            expect(ranges.map(range => range.toString())).toEqual(['Hello world']);
            expect(ranges[0].startContainer.ownerDocument).toBe(frameDocument);
        });

        test('should include iframe border and padding in the frame offset', () => {
            jest.spyOn(iframe, 'getBoundingClientRect').mockReturnValue({ left: 50, top: 70 } as DOMRect);
            Object.defineProperty(iframe, 'clientLeft', { value: 2 });
            Object.defineProperty(iframe, 'clientTop', { value: 4 });
            iframe.style.paddingLeft = '12px';
            iframe.style.paddingTop = '8px';

            expect(getFrameOffset(frameDocument)).toEqual({ x: 64, y: 82 });
        });

        test('should read the selection of the iframe document, shifted into page coordinates', () => {
            mockRangeLayout((iframe.contentWindow as Window & typeof globalThis).Range);
            jest.spyOn(iframe, 'getBoundingClientRect').mockReturnValue({ left: 50, top: 70 } as DOMRect);
            Object.defineProperty(iframe, 'clientLeft', { value: 6 });
            Object.defineProperty(iframe, 'clientTop', { value: 6 });
            jest.spyOn(frameDocument.body, 'getBoundingClientRect').mockReturnValue({
                height: 1000,
                left: 8,
                top: 8,
                width: 800,
            } as DOMRect);
            const range = frameDocument.createRange();
            range.selectNodeContents(frameDocument.querySelector('b') as Node);
            frameDocument.getSelection()?.addRange(range);

            const selection = getSelection(frameDocument.body);

            expect(selection).toMatchObject({ containerRect: { left: 64, top: 84 }, location: 1, text: 'wor' });
            expect(Array.from(selection?.range.getClientRects() ?? [])).toEqual([
                expect.objectContaining({ height: 20, left: 156, top: 176, width: 200 }),
            ]);
            expect(window.getSelection()?.rangeCount).toBe(0);
        });

        test('should return null for the scroll parent when the content scrolls with the frame', () => {
            expect(getScrollParent(frameDocument.body)).toBeNull();
        });

        test('should scroll the frame window to center the location', () => {
            const frameWindow = iframe.contentWindow as Window;
            frameWindow.scrollBy = jest.fn();
            Object.defineProperty(frameDocument.documentElement, 'clientWidth', { value: 800 });
            Object.defineProperty(frameDocument.documentElement, 'clientHeight', { value: 600 });
            jest.spyOn(frameDocument.body, 'getBoundingClientRect').mockReturnValue({
                height: 2000,
                left: 0,
                top: -200,
                width: 1000,
            } as DOMRect);

            scrollWindowToLocation(frameDocument.body, { x: 50, y: 50 });

            expect(frameWindow.scrollBy).toHaveBeenCalledWith(100, 500);
        });
    });
});

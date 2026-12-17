import {
    createHighlightSnapshot,
    findTextRanges,
    getFrameOffset,
    getHighlightShapes,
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

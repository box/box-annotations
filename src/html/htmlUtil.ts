import { combineRects, getShapeRelativeToContainer } from '../highlight/highlightUtil';
import { getShape, SelectionArg } from '../store/highlight/actions';
import { Position, Rect, Shape, TargetHighlight } from '../@types';

export const HTML_LOCATION = 1;

type TextNodeOffset = {
    node: Text;
    start: number;
};

const getTextNodes = (contentEl: HTMLElement, excludeEl?: HTMLElement | null): TextNodeOffset[] => {
    const walker = contentEl.ownerDocument.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT, {
        acceptNode: node => (excludeEl?.contains(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes: TextNodeOffset[] = [];
    let start = 0;
    let node = walker.nextNode() as Text | null;

    while (node) {
        if (node.data.length) {
            nodes.push({ node, start });
            start += node.data.length;
        }
        node = walker.nextNode() as Text | null;
    }

    return nodes;
};

const findNodeIndex = (nodes: TextNodeOffset[], isBefore: (node: TextNodeOffset) => boolean): number => {
    let low = 0;
    let high = nodes.length;

    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (isBefore(nodes[mid])) {
            low = mid + 1;
        } else {
            high = mid;
        }
    }

    return low;
};

const toRange = (nodes: TextNodeOffset[], start: number, end: number): Range | null => {
    const startNode = nodes[findNodeIndex(nodes, ({ node, start: s }) => start >= s + node.data.length)];
    const endNode = nodes[findNodeIndex(nodes, ({ node, start: s }) => end > s + node.data.length)];

    if (!startNode || !endNode) {
        return null;
    }

    const range = startNode.node.ownerDocument.createRange();
    range.setStart(startNode.node, start - startNode.start);
    range.setEnd(endNode.node, end - endNode.start);
    return range;
};

const findRanges = (nodes: TextNodeOffset[], fullText: string, text: string): Range[] => {
    if (!text) {
        return [];
    }

    const ranges: Range[] = [];
    let index = fullText.indexOf(text);

    while (index !== -1) {
        const range = toRange(nodes, index, index + text.length);
        if (range) {
            ranges.push(range);
        }
        index = fullText.indexOf(text, index + 1);
    }

    return ranges;
};

export const findTextRanges = (contentEl: HTMLElement, text: string, excludeEl?: HTMLElement | null): Range[] => {
    const nodes = getTextNodes(contentEl, excludeEl);
    return findRanges(nodes, nodes.map(({ node }) => node.data).join(''), text);
};

export type HighlightSnapshot = {
    fullText: string;
    nodes: TextNodeOffset[];
};

export const createHighlightSnapshot = (contentEl: HTMLElement, excludeEl?: HTMLElement | null): HighlightSnapshot => {
    const nodes = getTextNodes(contentEl, excludeEl);

    return {
        fullText: nodes.map(({ node }) => node.data).join(''),
        nodes,
    };
};

export const getHighlightShapes = (
    contentEl: HTMLElement,
    { shapes = [], text = '' }: TargetHighlight,
    excludeEl?: HTMLElement | null,
    snapshot: HighlightSnapshot = createHighlightSnapshot(contentEl, excludeEl),
): Rect[] | null => {
    const { fullText, nodes } = snapshot;
    const contentShape = getShape(contentEl.getBoundingClientRect());

    if (!contentShape.width || !contentShape.height) {
        return null;
    }

    const matches = findRanges(nodes, fullText, text)
        .map(range =>
            combineRects(Array.from(range.getClientRects()).map(getShape)).map(rect => ({
                ...getShapeRelativeToContainer(rect, contentShape),
                type: 'rect' as const,
            })),
        )
        .filter(matchShapes => matchShapes.length);

    if (!matches.length) {
        return null;
    }

    const { x: storedX = 0, y: storedY = 0 } = shapes[0] ?? {};
    const getDistance = ([{ x, y }]: Rect[]): number => Math.hypot(x - storedX, y - storedY);

    return matches.reduce((best, matchShapes) => (getDistance(matchShapes) < getDistance(best) ? matchShapes : best));
};

export const MAX_PROMOTE_TEXT_LENGTH = 4096;

const PROMOTE_SHAPE_TOLERANCE_PX = 8;

const isFiniteIn = (value: unknown, min: number, max: number): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const getElement = (node: Node): Element | null =>
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;

// A range is only promotable when its text is actually painted: not visibility hidden, not inside a transparent
// ancestor (e.g. an inactive stacked slide), and, where the browser can hit test, not covered by another element.
const isRangeVisible = (range: Range, firstRect: Shape, excludeEl?: HTMLElement | null): boolean => {
    const doc = range.startContainer.ownerDocument;
    const view = doc?.defaultView;

    if (!doc || !view) {
        return false;
    }

    const isPainted = [range.startContainer, range.endContainer].every(node => {
        const el = getElement(node);

        if (!el) {
            return false;
        }

        if (
            typeof el.checkVisibility === 'function' &&
            !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        ) {
            return false;
        }

        const { visibility } = view.getComputedStyle(el);

        if (visibility === 'hidden' || visibility === 'collapse') {
            return false;
        }

        for (let current: Element | null = el; current; current = current.parentElement) {
            if (parseFloat(view.getComputedStyle(current).opacity) === 0) {
                return false;
            }
        }

        return true;
    });

    if (!isPainted) {
        return false;
    }

    const owner = getElement(range.commonAncestorContainer);
    const hit =
        typeof doc.elementFromPoint === 'function'
            ? doc.elementFromPoint(firstRect.x + firstRect.width / 2, firstRect.y + firstRect.height / 2)
            : null;

    // Ignore the popup, click-through layers and anything unrelated to the range's own subtree
    if (!hit || !owner || excludeEl?.contains(hit) || view.getComputedStyle(hit).pointerEvents === 'none') {
        return true;
    }

    return hit.contains(owner) || owner.contains(hit);
};

export const getPromotionShapes = (
    contentEl: HTMLElement,
    { shape, text }: { shape: Shape; text: string },
    excludeEl?: HTMLElement | null,
): Rect[] | null => {
    if (
        typeof text !== 'string' ||
        !text.trim() ||
        text.length > MAX_PROMOTE_TEXT_LENGTH ||
        !shape ||
        !isFiniteIn(shape.x, 0, 100) ||
        !isFiniteIn(shape.y, 0, 100) ||
        !isFiniteIn(shape.width, 0, 100) ||
        !isFiniteIn(shape.height, 0, 100) ||
        !shape.width ||
        !shape.height
    ) {
        return null;
    }

    const contentShape = getShape(contentEl.getBoundingClientRect());

    if (!contentEl.isConnected || !contentShape.width || !contentShape.height) {
        return null;
    }

    const { fullText, nodes } = createHighlightSnapshot(contentEl, excludeEl);
    const isPositionMatch = (rect: Shape): boolean => {
        const actual = getShapeRelativeToContainer(rect, contentShape);

        return (
            Math.abs(actual.x - shape.x) * (contentShape.width / 100) <= PROMOTE_SHAPE_TOLERANCE_PX &&
            Math.abs(actual.width - shape.width) * (contentShape.width / 100) <= PROMOTE_SHAPE_TOLERANCE_PX &&
            Math.abs(actual.y - shape.y) * (contentShape.height / 100) <= PROMOTE_SHAPE_TOLERANCE_PX &&
            Math.abs(actual.height - shape.height) * (contentShape.height / 100) <= PROMOTE_SHAPE_TOLERANCE_PX
        );
    };
    let match: { first: Shape; range: Range; rects: Shape[] } | null = null;

    for (let index = fullText.indexOf(text); index !== -1; index = fullText.indexOf(text, index + 1)) {
        const range = toRange(nodes, index, index + text.length);
        const rects = range ? Array.from(range.getClientRects(), getShape) : [];
        const first = rects.find(rect => rect.width && rect.height);

        if (range && first && isPositionMatch(first) && range.toString() === text) {
            if (match) {
                return null;
            }
            match = { first, range, rects };
        }
    }

    if (!match || !isRangeVisible(match.range, match.first, excludeEl)) {
        return null;
    }

    const shapes = combineRects(match.rects).map(rect => ({
        ...getShapeRelativeToContainer(rect, contentShape),
        type: 'rect' as const,
    }));

    return shapes.length ? shapes : null;
};

export const getFrameOffset = (ownerDocument: Document): Position => {
    const frameEl = ownerDocument === document ? null : ownerDocument.defaultView?.frameElement;

    if (!frameEl) {
        return { x: 0, y: 0 };
    }

    const { left, top } = frameEl.getBoundingClientRect();
    const { paddingLeft, paddingTop } = (frameEl.ownerDocument.defaultView ?? window).getComputedStyle(frameEl);
    return {
        x: left + frameEl.clientLeft + (parseFloat(paddingLeft) || 0),
        y: top + frameEl.clientTop + (parseFloat(paddingTop) || 0),
    };
};

const offsetRect = ({ height, left, top, width }: DOMRect, { x, y }: Position): DOMRect =>
    ({
        bottom: top + y + height,
        height,
        left: left + x,
        right: left + x + width,
        top: top + y,
        width,
        x: left + x,
        y: top + y,
    }) as DOMRect;

export const getSelection = (contentEl?: HTMLElement | null): SelectionArg | null => {
    const selection = contentEl?.ownerDocument.getSelection();

    if (!contentEl || !selection || selection.isCollapsed || !selection.rangeCount) {
        return null;
    }

    const range = selection.getRangeAt(selection.rangeCount - 1);
    const text = range.toString();

    if (!contentEl.contains(range.commonAncestorContainer) || !text.trim()) {
        return null;
    }

    const offset = getFrameOffset(contentEl.ownerDocument);
    const rects = Array.from(range.getClientRects(), rect => offsetRect(rect, offset));

    return {
        containerRect: offsetRect(contentEl.getBoundingClientRect(), offset),
        location: HTML_LOCATION,
        range: Object.assign(range.cloneRange(), { getClientRects: () => rects as unknown as DOMRectList }),
        text,
    };
};

export const getScrollParent = (el: HTMLElement): HTMLElement | null => {
    const view = el.ownerDocument.defaultView ?? window;

    for (
        let parent = el.parentElement;
        parent && parent !== el.ownerDocument.documentElement;
        parent = parent.parentElement
    ) {
        if (/auto|scroll|overlay/.test(view.getComputedStyle(parent).overflowY)) {
            return parent;
        }
    }

    return null;
};

export const scrollWindowToLocation = (contentEl: HTMLElement, { x, y }: Position): void => {
    const { defaultView, documentElement } = contentEl.ownerDocument;
    const { height, left, top, width } = contentEl.getBoundingClientRect();

    defaultView?.scrollBy(
        left + (width * x) / 100 - documentElement.clientWidth / 2,
        top + (height * y) / 100 - documentElement.clientHeight / 2,
    );
};

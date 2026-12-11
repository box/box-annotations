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
    contentShape: Shape;
    fullText: string;
    nodes: TextNodeOffset[];
};

export const createHighlightSnapshot = (contentEl: HTMLElement, excludeEl?: HTMLElement | null): HighlightSnapshot => {
    const nodes = getTextNodes(contentEl, excludeEl);

    return {
        contentShape: getShape(contentEl.getBoundingClientRect()),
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
    const { contentShape, fullText, nodes } = snapshot;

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

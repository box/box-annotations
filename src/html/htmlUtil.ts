import { combineRects, getShapeRelativeToContainer } from '../highlight/highlightUtil';
import { getShape, SelectionArg } from '../store/highlight/actions';
import { Position, Rect, Shape, TargetHighlight } from '../@types';

export const HTML_LOCATION = 1;

type TextNodeOffset = {
    node: Text;
    start: number;
};

const getTextNodes = (
    contentEl: HTMLElement,
    excludeEl?: HTMLElement | null,
    skipScripts = false,
): TextNodeOffset[] => {
    const walker = contentEl.ownerDocument.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT, {
        acceptNode: node =>
            excludeEl?.contains(node) || (skipScripts && node.parentElement?.closest('script, noscript'))
                ? NodeFilter.FILTER_REJECT
                : NodeFilter.FILTER_ACCEPT,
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

const toSnapshot = (nodes: TextNodeOffset[]): HighlightSnapshot => ({
    fullText: nodes.map(({ node }) => node.data).join(''),
    nodes,
});

export const createHighlightSnapshot = (contentEl: HTMLElement, excludeEl?: HTMLElement | null): HighlightSnapshot =>
    toSnapshot(getTextNodes(contentEl, excludeEl));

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

export const MAX_PROMOTE_CONTEXT_LENGTH = 64;

export type PromotionContext = {
    prefix: string;
    suffix: string;
};

const PROMOTE_SHAPE_TOLERANCE_PX = 8;

const PROMOTE_SHAPE_EPSILON_PX = 1e-6;

const PROMOTE_ORIGIN_TIE_PX = 1;

const isFiniteIn = (value: unknown, min: number, max: number): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const getSelectedTextNodes = (range: Range): Text[] => {
    const { commonAncestorContainer: root, endContainer, endOffset, startContainer, startOffset } = range;
    const candidates: Text[] = [];

    if (root.nodeType === Node.TEXT_NODE) {
        candidates.push(root as Text);
    } else {
        const walker = root.ownerDocument?.createTreeWalker(root, NodeFilter.SHOW_TEXT);

        for (let node = walker?.nextNode(); node; node = walker?.nextNode()) {
            if (range.intersectsNode(node)) {
                candidates.push(node as Text);
            }
        }
    }

    return candidates.filter(node => {
        const from = node === startContainer ? startOffset : 0;
        const to = node === endContainer ? endOffset : node.data.length;

        return !!node.data.slice(from, to).trim();
    });
};

// display: contents generates no box, so checkVisibility reports false for it even when its text is painted
const getBoxElement = (el: Element, view: Window): Element | null => {
    let current: Element | null = el;

    while (current && view.getComputedStyle(current).display === 'contents') {
        current = current.parentElement;
    }

    return current;
};

const isElementPainted = (el: Element, view: Window): boolean => {
    const boxEl = getBoxElement(el, view);

    if (!boxEl) {
        return false;
    }

    if (typeof boxEl.checkVisibility === 'function' && !boxEl.checkVisibility({ checkOpacity: true })) {
        return false;
    }

    const { visibility } = view.getComputedStyle(el);

    if (visibility === 'hidden' || visibility === 'collapse') {
        return false;
    }

    for (let current: Element | null = el; current; current = current.parentElement) {
        const style = view.getComputedStyle(current);

        if (
            parseFloat(style.opacity) === 0 ||
            style.display === 'none' ||
            (style.display !== 'contents' && style.getPropertyValue('content-visibility') === 'hidden')
        ) {
            return false;
        }
    }

    return true;
};

const isRangeVisible = (range: Range, excludeEl?: HTMLElement | null): boolean => {
    const doc = range.startContainer.ownerDocument;
    const view = doc?.defaultView;

    if (!doc || !view) {
        return false;
    }

    const { endContainer, endOffset, startContainer, startOffset } = range;
    const textNodes = getSelectedTextNodes(range);
    const elements = new Set(textNodes.map(node => node.parentElement));

    if (!textNodes.length || !Array.from(elements).every(el => !!el && isElementPainted(el, view))) {
        return false;
    }

    if (typeof doc.elementFromPoint !== 'function') {
        return true;
    }

    return textNodes.every(node => {
        const boxEl = getBoxElement(node.parentElement as Element, view);
        const isHittable = !!boxEl && view.getComputedStyle(boxEl).pointerEvents !== 'none';
        const nodeRange = doc.createRange();

        nodeRange.setStart(node, node === startContainer ? startOffset : 0);
        nodeRange.setEnd(node, node === endContainer ? endOffset : node.data.length);

        return Array.from(nodeRange.getClientRects()).every(rect => {
            if (!rect.width || !rect.height) {
                return true;
            }

            const hit = doc.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);

            if (!hit || excludeEl?.contains(hit) || view.getComputedStyle(hit).pointerEvents === 'none') {
                return true;
            }

            return hit.contains(node) && (!isHittable || !!boxEl?.contains(hit));
        });
    });
};

export const getPromotionShapes = (
    contentEl: HTMLElement,
    { context, shape, text }: { context: PromotionContext; shape: Shape; text: string },
    excludeEl?: HTMLElement | null,
): Rect[] | null => {
    if (
        typeof context?.prefix !== 'string' ||
        typeof context.suffix !== 'string' ||
        context.prefix.length > MAX_PROMOTE_CONTEXT_LENGTH ||
        context.suffix.length > MAX_PROMOTE_CONTEXT_LENGTH ||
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

    const { fullText, nodes } = toSnapshot(getTextNodes(contentEl, excludeEl, true));
    const isNear = (actual: number, expected: number): boolean =>
        Math.abs(actual - expected) <= PROMOTE_SHAPE_TOLERANCE_PX + PROMOTE_SHAPE_EPSILON_PX;
    const isPositionMatch = (rect: Shape): boolean =>
        isNear(rect.x, contentShape.x + (shape.x * contentShape.width) / 100) &&
        isNear(rect.y, contentShape.y + (shape.y * contentShape.height) / 100) &&
        isNear(rect.width, (shape.width * contentShape.width) / 100) &&
        isNear(rect.height, (shape.height * contentShape.height) / 100);
    const origins: Shape[] = [];
    let match: { first: Shape; index: number; range: Range; rects: Shape[] } | null = null;

    for (let index = fullText.indexOf(text); index !== -1; index = fullText.indexOf(text, index + 1)) {
        const range = toRange(nodes, index, index + text.length);
        const rects = range ? Array.from(range.getClientRects(), getShape) : [];
        const first = rects.find(rect => rect.width && rect.height);

        if (first && range?.toString() === text) {
            origins.push(first);
        }

        if (range && first && isPositionMatch(first) && range.toString() === text) {
            if (match) {
                return null;
            }
            match = { first, index, range, rects };
        }
    }

    // The saved-highlight reader ranks occurrences by origin alone, so another occurrence at the same origin could be read back instead
    const { first: chosen } = match ?? {};
    const isOriginShared =
        !!chosen &&
        origins.filter(
            origin =>
                Math.abs(origin.x - chosen.x) <= PROMOTE_ORIGIN_TIE_PX &&
                Math.abs(origin.y - chosen.y) <= PROMOTE_ORIGIN_TIE_PX,
        ).length > 1;

    if (!match || isOriginShared || !isRangeVisible(match.range, excludeEl)) {
        return null;
    }

    const end = match.index + text.length;

    if (
        fullText.slice(Math.max(0, match.index - MAX_PROMOTE_CONTEXT_LENGTH), match.index) !== context.prefix ||
        fullText.slice(end, end + MAX_PROMOTE_CONTEXT_LENGTH) !== context.suffix
    ) {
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

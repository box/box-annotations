export const POPUP_OFFSET = 8;

export type Placement = 'bottom' | 'top';

export type Box = {
    bottom: number;
    left: number;
    right: number;
    top: number;
};

type Input = {
    avoid?: Box | null;
    clip: Box;
    popup: { height: number; left: number; width: number };
    reference: Box;
};

const getArea = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);

const getOverlap = (a: Box, b: Box): number =>
    getArea({
        bottom: Math.min(a.bottom, b.bottom),
        left: Math.max(a.left, b.left),
        right: Math.min(a.right, b.right),
        top: Math.max(a.top, b.top),
    });

export const choosePlacement = ({ avoid, clip, popup, reference }: Input): Placement => {
    const { height, left, width } = popup;
    const right = left + width;
    const below = {
        bottom: reference.bottom + POPUP_OFFSET + height,
        left,
        right,
        top: reference.bottom + POPUP_OFFSET,
    };
    const above = { bottom: reference.top - POPUP_OFFSET, left, right, top: reference.top - POPUP_OFFSET - height };
    const getCost = (box: Box): number => getArea(box) - getOverlap(box, clip) + (avoid ? getOverlap(box, avoid) : 0);

    return getCost(above) < getCost(below) ? 'top' : 'bottom';
};

import { Box, choosePlacement, POPUP_OFFSET } from '../popupPlacement';

describe('components/Popups/popupPlacement', () => {
    const clip: Box = { bottom: 600, left: 0, right: 1000, top: 0 };
    const reference: Box = { bottom: 320, left: 200, right: 300, top: 300 };
    const popup = { height: 40, left: 150, width: 200 };

    test('should prefer below when it fits', () => {
        expect(choosePlacement({ clip, popup, reference })).toBe('bottom');
    });

    test('should go above when the rendered popup does not fit below', () => {
        const nearBottom = { ...reference, bottom: 580, top: 560 };

        expect(choosePlacement({ clip, popup, reference: nearBottom })).toBe('top');
    });

    test('should decide with the rendered height and the shared offset', () => {
        const fitsExactly = 600 - reference.bottom - POPUP_OFFSET;

        expect(choosePlacement({ clip, popup: { ...popup, height: fitsExactly }, reference })).toBe('bottom');
        expect(choosePlacement({ clip, popup: { ...popup, height: fitsExactly + 1 }, reference })).toBe('top');
    });

    test('should go above when the avoided element covers the area below', () => {
        const avoid: Box = { bottom: 400, left: 0, right: 1000, top: 330 };

        expect(choosePlacement({ avoid, clip, popup, reference })).toBe('top');
    });

    test('should ignore an avoided element the popup does not overlap horizontally', () => {
        const avoid: Box = { bottom: 400, left: 700, right: 1000, top: 330 };

        expect(choosePlacement({ avoid, clip, popup, reference })).toBe('bottom');
    });

    test('should stay below when both sides are blocked and below is no worse', () => {
        const avoid: Box = { bottom: 400, left: 0, right: 1000, top: 0 };

        expect(choosePlacement({ avoid, clip, popup, reference })).toBe('bottom');
    });

    test('should choose the side that overlaps the avoided element less', () => {
        const avoid: Box = { bottom: 530, left: 0, right: 1000, top: 250 };
        const tall = { ...popup, height: 120 };

        expect(choosePlacement({ avoid, clip, popup: tall, reference: { ...reference, bottom: 560, top: 540 } })).toBe(
            'bottom',
        );
    });

    test('should go above when the clip leaves no room below the selection', () => {
        const small: Box = { bottom: 330, left: 0, right: 1000, top: 0 };

        expect(choosePlacement({ clip: small, popup, reference })).toBe('top');
    });

    test('should go below when the clip leaves no room above the selection', () => {
        const small: Box = { bottom: 600, left: 0, right: 1000, top: 310 };

        expect(choosePlacement({ clip: small, popup, reference })).toBe('bottom');
    });
});

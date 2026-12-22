import React from 'react';
import noop from 'lodash/noop';
import TextHighlight from '@box/blueprint-web-assets/icons/Medium/TextHighlight';
import { Toolbar } from '@box/blueprint-web';
import type { Modifier } from '@popperjs/core';
import { useIntl } from 'react-intl';
import messages from './messages';
import PopupBase from './PopupBase';
import PopupToolbar from './PopupToolbar';
import useOutsideEvent from '../../common/useOutsideEvent';
import { Box, choosePlacement, POPUP_OFFSET } from './popupPlacement';
import { clientBoundingRect, Options } from './Popper';
import { Shape } from '../../@types/model';
import './PopupHighlightV2.scss';

export type Props = {
    avoid?: HTMLElement;
    boundary?: HTMLElement;
    onCancel?: () => void;
    onSubmit?: () => void;
    shape: Shape;
    submitOnEnter?: boolean;
};

const options: Partial<Options> = {
    modifiers: [
        {
            name: 'arrow',
            options: {
                element: '.ba-Popup-arrow',
            },
        },
        {
            name: 'eventListeners',
            options: {
                scroll: false,
            },
        },
        {
            name: 'offset',
            options: {
                offset: [0, POPUP_OFFSET],
            },
        },
        {
            name: 'preventOverflow',
            options: {
                padding: 5,
            },
        },
    ],
    placement: 'bottom',
};

const getBox = (el: Element): Box => {
    const { bottom, left, right, top } = el.getBoundingClientRect();

    return { bottom, left, right, top };
};

const getClip = (boundary: HTMLElement): Box => {
    const { bottom, left, right, top } = getBox(boundary);
    const { clientHeight, clientWidth } = boundary.ownerDocument.documentElement;

    return {
        bottom: Math.min(bottom, clientHeight),
        left: Math.max(left, 0),
        right: Math.min(right, clientWidth),
        top: Math.max(top, 0),
    };
};

const updateOnResize: Modifier<'updateOnResize', Record<string, never>>['effect'] = ({ instance, state }) => {
    const popup = state.elements.popper;
    const ResizeObserverImpl = popup.ownerDocument.defaultView?.ResizeObserver;

    if (!ResizeObserverImpl) {
        return undefined;
    }

    const getSize = (): string => {
        const { height, width } = popup.getBoundingClientRect();

        return `${width}x${height}`;
    };
    let size = getSize();
    const observer = new ResizeObserverImpl(() => {
        const nextSize = getSize();

        if (nextSize !== size) {
            size = nextSize;
            instance.update();
        }
    });

    observer.observe(popup);

    return () => observer.disconnect();
};

export default function PopupHighlightV2({
    avoid,
    boundary,
    onCancel = noop,
    onSubmit = noop,
    shape,
    submitOnEnter = true,
}: Props): JSX.Element {
    const intl = useIntl();
    const toolbarRef = React.useRef<HTMLDivElement>(null);
    const { height, width, x, y } = shape;
    const isMeasured = !!boundary || !!avoid;
    const popperOptions = React.useMemo<Partial<Options>>(() => {
        if (!isMeasured) {
            return options;
        }

        return {
            modifiers: [
                ...(options.modifiers ?? []).filter(({ name }) => name !== 'preventOverflow'),
                { name: 'flip', enabled: false },
                { name: 'updateOnResize', enabled: true, phase: 'main', fn: noop, effect: updateOnResize },
                {
                    name: 'preventOverflow',
                    options: { boundary: boundary ?? 'clippingParents', padding: 5 },
                },
                {
                    name: 'measuredPlacement',
                    enabled: true,
                    phase: 'main',
                    requiresIfExists: ['preventOverflow'],
                    fn: ({ state }) => {
                        const popupOffsets = state.modifiersData.popperOffsets;

                        if (!popupOffsets) {
                            return;
                        }

                        const referenceEl = state.elements.reference as Element;
                        const viewport = state.elements.popper.ownerDocument.documentElement;
                        const referenceBox = getBox(referenceEl);
                        const placement = choosePlacement({
                            avoid: avoid ? getBox(avoid) : null,
                            clip: boundary
                                ? getClip(boundary)
                                : { bottom: viewport.clientHeight, left: 0, right: viewport.clientWidth, top: 0 },
                            popup: {
                                height: state.rects.popper.height,
                                left: referenceBox.left + popupOffsets.x - state.rects.reference.x,
                                width: state.rects.popper.width,
                            },
                            reference: referenceBox,
                        });

                        if (placement !== state.placement) {
                            state.placement = placement;
                            state.reset = true;
                        }
                    },
                },
            ],
            placement: 'bottom',
        };
    }, [avoid, boundary, isMeasured]);

    const reference = {
        getBoundingClientRect: () => clientBoundingRect(height, width, x, y),
    };

    const handleKeydownOutside = (event: Event): void => {
        if (!(event instanceof KeyboardEvent) || event.key !== 'Enter' || event.ctrlKey || event.metaKey) {
            return;
        }

        event.preventDefault(); // Consume any enter keydown event if the promoter is open
        event.stopPropagation(); // Prevent the enter keydown event from adding a new line to the textarea

        onSubmit();
    };

    useOutsideEvent('keydown', toolbarRef, submitOnEnter ? handleKeydownOutside : undefined);
    useOutsideEvent('mousedown', toolbarRef, onCancel);

    return (
        <PopupBase
            aria-label={intl.formatMessage(messages.popupHighlightPromoter)}
            aria-live="polite"
            className="ba-PopupHighlightBlueprint"
            options={popperOptions}
            reference={reference}
            role="dialog"
        >
            <PopupToolbar ref={toolbarRef}>
                <Toolbar.Button
                    aria-haspopup="dialog"
                    className="ba-PopupToolbar-textButton"
                    data-testid="ba-PopupHighlight-button"
                    onClick={onSubmit}
                >
                    <Toolbar.Icon icon={TextHighlight} />
                    {intl.formatMessage(messages.popupHighlightPromoter)}
                </Toolbar.Button>
            </PopupToolbar>
        </PopupBase>
    );
}

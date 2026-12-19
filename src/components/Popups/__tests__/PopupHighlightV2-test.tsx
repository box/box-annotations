import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import * as Popper from '../Popper';
import PopupHighlightV2, { Props } from '../PopupHighlightV2';

describe('PopupHighlightV2', () => {
    const renderPopup = (props: Partial<Props> = {}): ReturnType<typeof render> =>
        render(
            <PopupHighlightV2
                onCancel={jest.fn()}
                onSubmit={jest.fn()}
                shape={{
                    height: 10,
                    width: 100,
                    x: 200,
                    y: 200,
                }}
                {...props}
            />,
        );

    describe('event handlers', () => {
        test('should handle outside mousedown events', () => {
            const onCancel = jest.fn();
            renderPopup({ onCancel });

            fireEvent.mouseDown(document.body);

            expect(onCancel).toHaveBeenCalled();
        });

        test('should not cancel on mousedown inside the toolbar around the button', () => {
            const onCancel = jest.fn();
            renderPopup({ onCancel });

            fireEvent.mouseDown(screen.getByRole('toolbar'));

            expect(onCancel).not.toHaveBeenCalled();
        });

        test('should handle outside keydown events', () => {
            const onSubmit = jest.fn();
            const event = new KeyboardEvent('keydown', { key: 'Enter' });
            renderPopup({ onSubmit });

            jest.spyOn(event, 'preventDefault');
            jest.spyOn(event, 'stopPropagation');

            document.dispatchEvent(event);

            expect(event.preventDefault).toHaveBeenCalled();
            expect(event.stopPropagation).toHaveBeenCalled();
            expect(onSubmit).toHaveBeenCalled();
        });

        test('should leave Enter on the button to the button so it submits once', () => {
            const onSubmit = jest.fn();
            renderPopup({ onSubmit });

            fireEvent.keyDown(screen.getByTestId('ba-PopupHighlight-button'), { key: 'Enter' });

            expect(onSubmit).not.toHaveBeenCalled();
        });
    });

    describe('options', () => {
        test('should place the popup below the selection by default', () => {
            const createPopper = jest.spyOn(Popper, 'default');
            renderPopup();

            expect(createPopper.mock.calls[0][2]).toMatchObject({ placement: 'bottom' });
        });

        test('should keep the default Popper behavior without a boundary or an element to avoid', () => {
            const createPopper = jest.spyOn(Popper, 'default');
            renderPopup();

            const names = (createPopper.mock.calls[0][2]?.modifiers ?? []).map(modifier => modifier.name);

            expect(names).not.toContain('measuredPlacement');
            expect(names).not.toContain('updateOnResize');
            expect(names).not.toContain('flip');
        });

        describe('measured placement', () => {
            const getBox = (top: number, bottom: number, left = 0, right = 1000): DOMRect =>
                ({ bottom, height: bottom - top, left, right, top, width: right - left }) as DOMRect;
            const setup = (
                props: Partial<Props>,
            ): { run: (popup: DOMRect) => void; createPopper: jest.SpyInstance } => {
                const createPopper = jest.spyOn(Popper, 'default');
                renderPopup({ shape: { height: 20, width: 100, x: 200, y: 300 }, ...props });

                const { modifiers = [] } = createPopper.mock.calls[0][2] ?? {};
                const measure = modifiers.find(modifier => modifier.name === 'measuredPlacement');
                const run = (popup: DOMRect): void => {
                    measure?.fn?.({
                        name: 'measuredPlacement',
                        options: {},
                        state: {
                            elements: {
                                popper: { getBoundingClientRect: () => popup, ownerDocument: document },
                                reference: { getBoundingClientRect: () => getBox(300, 320, 200, 300) },
                            },
                        },
                    } as never);
                };

                return { createPopper, run };
            };
            const boundaryEl = (): HTMLElement => {
                const el = document.createElement('div');
                jest.spyOn(el, 'getBoundingClientRect').mockReturnValue(getBox(0, 600));
                return el;
            };
            const avoidEl = (top: number, bottom: number): HTMLElement => {
                const el = document.createElement('div');
                jest.spyOn(el, 'getBoundingClientRect').mockReturnValue(getBox(top, bottom));
                return el;
            };

            beforeEach(() => {
                jest.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
                jest.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
            });

            test('should start below the selection, bound the popup to the boundary and replace flip', () => {
                const { createPopper } = setup({ boundary: boundaryEl() });
                const options = createPopper.mock.calls[0][2];

                expect(options).toMatchObject({ placement: 'bottom' });
                expect(
                    options?.modifiers?.filter((modifier: { name: string }) => modifier.name === 'preventOverflow'),
                ).toHaveLength(1);
                expect(options?.modifiers).toEqual(
                    expect.arrayContaining([
                        { name: 'flip', enabled: false },
                        { name: 'preventOverflow', options: { boundary: expect.any(HTMLElement), padding: 5 } },
                    ]),
                );
            });

            test('should keep the popup below when it fits and clears the avoided element', () => {
                const { createPopper, run } = setup({ avoid: avoidEl(0, 60), boundary: boundaryEl() });

                run(getBox(328, 368, 150, 350));

                expect(createPopper).toHaveBeenCalledTimes(1);
                expect(createPopper.mock.calls[0][2]).toMatchObject({ placement: 'bottom' });
            });

            test.each([
                ['the controls cover the area below the selection', [322, 420], 40, 'top'],
                ['a tall popup does not fit below the boundary', undefined, 280, 'top'],
                ['a short popup still fits below the boundary', undefined, 100, 'bottom'],
            ])('should choose by the rendered size when %s', (name, avoidRange, height, expected) => {
                const avoid = avoidRange ? avoidEl(avoidRange[0], avoidRange[1]) : undefined;
                const { createPopper, run } = setup({ avoid, boundary: boundaryEl() });
                const popper = createPopper.mock.results[0].value;

                act(() => run(getBox(328, 328 + height, 150, 350)));

                if (expected === 'top') {
                    expect(popper.setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ placement: 'top' }));
                } else {
                    expect(popper.setOptions).not.toHaveBeenCalled();
                }
            });
        });

        describe('live size changes', () => {
            type Effect = (args: { instance: { update: jest.Mock }; state: unknown }) => (() => void) | undefined;

            const popupEl = (sizes: Array<[number, number]>): HTMLElement => {
                const el = document.createElement('div');
                const read = jest.fn();
                sizes.forEach(([width, height]) => read.mockReturnValueOnce({ height, width }));
                read.mockReturnValue({ height: sizes[sizes.length - 1][1], width: sizes[sizes.length - 1][0] });
                el.getBoundingClientRect = read;
                return el;
            };
            const getEffect = (): Effect => {
                const createPopper = jest.spyOn(Popper, 'default');
                renderPopup({ boundary: document.createElement('div') });

                const modifier = createPopper.mock.calls[0][2]?.modifiers?.find(
                    ({ name }) => name === 'updateOnResize',
                );

                return modifier?.effect as unknown as Effect;
            };
            const originalObserver = window.ResizeObserver;
            let notify: () => void = () => undefined;
            const disconnect = jest.fn();
            const observe = jest.fn();

            beforeEach(() => {
                window.ResizeObserver = jest.fn().mockImplementation(callback => {
                    notify = () => callback();
                    return { disconnect, observe, unobserve: jest.fn() };
                });
            });

            afterEach(() => {
                window.ResizeObserver = originalObserver;
                disconnect.mockClear();
                observe.mockClear();
            });

            test('should observe the rendered popup and update Popper when its size changes', () => {
                const popper = popupEl([
                    [225, 42],
                    [320, 76],
                ]);
                const instance = { update: jest.fn() };

                getEffect()({ instance, state: { elements: { popper } } });
                expect(observe).toHaveBeenCalledWith(popper);

                notify();

                expect(instance.update).toHaveBeenCalledTimes(1);
            });

            test('should not update for the initial observation or a repeat of the same size', () => {
                const popper = popupEl([[225, 42]]);
                const instance = { update: jest.fn() };

                getEffect()({ instance, state: { elements: { popper } } });
                notify();
                notify();

                expect(instance.update).not.toHaveBeenCalled();
            });

            test('should update once per distinct size without looping on its own writes', () => {
                const popper = popupEl([
                    [225, 42],
                    [320, 76],
                ]);
                const instance = { update: jest.fn() };

                getEffect()({ instance, state: { elements: { popper } } });
                notify();
                notify();
                notify();

                expect(instance.update).toHaveBeenCalledTimes(1);
            });

            test('should disconnect the observer on cleanup', () => {
                const cleanup = getEffect()({
                    instance: { update: jest.fn() },
                    state: { elements: { popper: popupEl([[225, 42]]) } },
                });

                cleanup?.();

                expect(disconnect).toHaveBeenCalledTimes(1);
            });

            test('should do nothing where ResizeObserver is unavailable', () => {
                const effect = getEffect();
                (window as { ResizeObserver?: unknown }).ResizeObserver = undefined;

                const cleanup = effect({
                    instance: { update: jest.fn() },
                    state: { elements: { popper: popupEl([[225, 42]]) } },
                });

                expect(cleanup).toBeUndefined();
            });
        });

        test('should ignore Enter outside the popup when submitOnEnter is off', () => {
            const onSubmit = jest.fn();
            renderPopup({ onSubmit, submitOnEnter: false });

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

            expect(onSubmit).not.toHaveBeenCalled();
        });
    });

    describe('mouse events', () => {
        test('should call onSubmit when the button is clicked', () => {
            const onSubmit = jest.fn();
            renderPopup({ onSubmit });

            fireEvent.click(screen.getByTestId('ba-PopupHighlight-button'));

            expect(onSubmit).toHaveBeenCalled();
        });
    });

    describe('render()', () => {
        test('should render the promoter as a toolbar button inside the dialog', () => {
            renderPopup();
            const button = screen.getByRole('button', { name: 'Highlight and Comment' });

            expect(button).toHaveAttribute('aria-haspopup', 'dialog');
            expect(button).toHaveAttribute('data-testid', 'ba-PopupHighlight-button');
            expect(button.querySelector('svg')).toBeInTheDocument();
            expect(screen.getByRole('dialog')).toContainElement(screen.getByRole('toolbar'));
        });

        test('should name the dialog for screen readers', () => {
            renderPopup();

            expect(screen.getByRole('dialog', { name: 'Highlight and Comment' })).toBeInTheDocument();
        });

        test('should position the popup against the selection rect', () => {
            const createPopper = jest.spyOn(Popper, 'default');
            renderPopup();

            const [reference] = createPopper.mock.calls[0];
            const rect = reference.getBoundingClientRect();

            expect(rect.height).toEqual(10);
            expect(rect.width).toEqual(100);
            expect(rect.left).toEqual(200);
            expect(rect.top).toEqual(200);
        });
    });
});

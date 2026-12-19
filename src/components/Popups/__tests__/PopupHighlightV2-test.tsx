import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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
            ): {
                createPopper: jest.SpyInstance;
                options?: Partial<Popper.Options>;
                measure?: NonNullable<Popper.Options['modifiers']>[number];
                run: (
                    popup: { height: number; width: number },
                    placement?: string,
                ) => { placement: string; reset: boolean };
            } => {
                const createPopper = jest.spyOn(Popper, 'default');
                renderPopup({ shape: { height: 20, width: 100, x: 200, y: 300 }, ...props });

                const options = createPopper.mock.calls[0][2];
                const measure = options?.modifiers?.find(modifier => modifier.name === 'measuredPlacement');
                const run = (
                    popup: { height: number; width: number },
                    placement = 'bottom',
                ): { placement: string; reset: boolean } => {
                    const state = {
                        elements: {
                            popper: { ownerDocument: document },
                            reference: { getBoundingClientRect: () => getBox(300, 320, 200, 300) },
                        },
                        modifiersData: { popperOffsets: { x: 150, y: 328 } },
                        placement,
                        rects: { popper: popup, reference: { x: 200 } },
                        reset: false,
                    };

                    measure?.fn?.({ name: 'measuredPlacement', options: {}, state } as never);

                    return state;
                };

                return { createPopper, measure, options, run };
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

            afterEach(() => {
                document.body.innerHTML = '';
            });

            test('should start below the selection, bound the popup to the boundary and replace flip', () => {
                const { options } = setup({ boundary: boundaryEl() });

                expect(options).toMatchObject({ placement: 'bottom' });
                expect(options?.modifiers?.filter(modifier => modifier.name === 'preventOverflow')).toHaveLength(1);
                expect(options?.modifiers).toEqual(
                    expect.arrayContaining([
                        { name: 'flip', enabled: false },
                        { name: 'preventOverflow', options: { boundary: expect.any(HTMLElement), padding: 5 } },
                    ]),
                );
            });

            test.each([
                ['the popup fits below and clears the avoided element', [0, 60], 40, 'bottom'],
                ['the controls cover the area below the selection', [322, 420], 40, 'top'],
                ['a tall popup does not fit below the boundary', undefined, 280, 'top'],
                ['a short popup still fits below the boundary', undefined, 100, 'bottom'],
            ])(
                'should choose the side from the rendered size during the cycle when %s',
                (name, avoidRange, height, expected) => {
                    const avoid = avoidRange ? avoidEl(avoidRange[0], avoidRange[1]) : undefined;
                    const { run } = setup({ avoid, boundary: boundaryEl() });

                    const state = run({ height, width: 200 });

                    expect(state.placement).toBe(expected);
                    expect(state.reset).toBe(expected === 'top');
                },
            );

            test('should run in the main phase so Popper recomputes before anything is written', () => {
                const { measure } = setup({ avoid: avoidEl(322, 420), boundary: boundaryEl() });

                expect(measure).toMatchObject({ phase: 'main', requiresIfExists: ['preventOverflow'] });
            });

            test('should not reset again once the chosen side is current', () => {
                const { run } = setup({ avoid: avoidEl(322, 420), boundary: boundaryEl() });

                const state = run({ height: 40, width: 200 }, 'top');

                expect(state.placement).toBe('top');
                expect(state.reset).toBe(false);
            });

            test('should move back below when the rendered size shrinks', () => {
                const { run } = setup({ boundary: boundaryEl() });

                expect(run({ height: 280, width: 200 }).placement).toBe('top');
                expect(run({ height: 40, width: 200 }, 'top')).toMatchObject({ placement: 'bottom', reset: true });
            });

            test('should wait for the first offsets before choosing', () => {
                const { measure } = setup({ boundary: boundaryEl() });
                const state = { elements: {}, modifiersData: {}, placement: 'bottom', reset: false };

                measure?.fn?.({ name: 'measuredPlacement', options: {}, state } as never);

                expect(state).toMatchObject({ placement: 'bottom', reset: false });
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

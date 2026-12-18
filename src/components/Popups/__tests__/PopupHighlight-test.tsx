import React, { act } from 'react';
import { mount, ReactWrapper } from 'enzyme';
import PopupBase from '../PopupBase';
import PopupHighlight from '../PopupHighlight';

jest.mock('../PopupBase');

describe('PopupHighlight', () => {
    const getWrapper = (props = {}): ReactWrapper =>
        mount(
            <PopupHighlight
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

    const buttonRef = React.createRef();

    beforeEach(() => {
        jest.spyOn(React, 'useRef').mockImplementationOnce(() => buttonRef);
    });

    describe('event handlers', () => {
        test('should handle outside mousedown events', () => {
            const onCancel = jest.fn();
            const wrapper = getWrapper({ onCancel });

            act(() => {
                document.dispatchEvent(new MouseEvent('mousedown'));
            });
            wrapper.update();

            expect(onCancel).toBeCalled();
        });

        test('should handle outside keydown events', () => {
            const event = new KeyboardEvent('keydown', { key: 'Enter' });
            const wrapper = getWrapper();

            jest.spyOn(event, 'preventDefault');
            jest.spyOn(event, 'stopPropagation');

            act(() => {
                document.dispatchEvent(event);
            });
            wrapper.update();

            expect(event.preventDefault).toBeCalled();
            expect(event.stopPropagation).toBeCalled();
        });
    });

    describe('options', () => {
        test('should place the popup below the selection by default', () => {
            expect(getWrapper().find(PopupBase).prop('options')).toMatchObject({ placement: 'bottom' });
        });

        test('should place the popup above the selection when asked', () => {
            expect(getWrapper({ placement: 'top' }).find(PopupBase).prop('options')).toMatchObject({
                placement: 'top',
            });
        });

        test('should ignore Enter outside the popup when submitOnEnter is off', () => {
            const onSubmit = jest.fn();
            const wrapper = getWrapper({ onSubmit, submitOnEnter: false });

            act(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            });
            wrapper.update();

            expect(onSubmit).not.toBeCalled();
        });
    });

    describe('mouse events', () => {
        test('should call onClick', () => {
            const onSubmit = jest.fn();
            const wrapper = getWrapper({ onSubmit });

            wrapper.find('[data-testid="ba-PopupHighlight-button"]').simulate('click');

            expect(onSubmit).toBeCalled();
        });
    });

    describe('render()', () => {
        test('should render correct rect', () => {
            const wrapper = getWrapper();

            const newVirtualElement = wrapper.find(PopupBase).prop('reference');
            const rect = newVirtualElement.getBoundingClientRect();

            expect(rect.height).toEqual(10);
            expect(rect.width).toEqual(100);
            expect(rect.left).toEqual(200);
            expect(rect.top).toEqual(200);
        });
    });
});

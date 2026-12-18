import { act, fireEvent, screen } from '@testing-library/react';
import APIFactory, { AnnotationsAPI } from '../../api';
import HtmlAnnotator from '../HtmlAnnotator';
import { getCreatorStaged, getIsPromoting } from '../../store';

jest.mock('@box/threaded-annotations', () => ({}));
jest.mock('react-intl', () => ({
    ...jest.requireActual('../../../scripts/jest/react-intl-mock'),
    FormattedMessage: ({ defaultMessage }: { defaultMessage: string }) => defaultMessage,
    RawIntlProvider: ({ children }: { children: unknown }) => children,
}));

describe('HtmlAnnotator.showHighlightPopup', () => {
    const permissions = { can_create_annotations: true, can_download: true, can_view_annotations: true };
    const shape = { height: 10, width: 100, x: 200, y: 200 };
    let container: HTMLElement;

    const getAnnotator = (options: Record<string, unknown> = {}, permissionOverrides = {}): HtmlAnnotator =>
        new HtmlAnnotator({
            apiHost: 'https://api.box.com',
            container: document.createElement('div'),
            file: { id: '1', file_version: { id: '2' }, permissions: { ...permissions, ...permissionOverrides } },
            intl: { messages: {} },
            locale: 'en-US',
            token: 'token',
            ...options,
        } as never);
    const show = (annotator: HtmlAnnotator, props = {}): ReturnType<HtmlAnnotator['showHighlightPopup']> => {
        let unmount = (): void => undefined;

        act(() => {
            unmount = annotator.showHighlightPopup({
                container,
                onCancel: jest.fn(),
                onSubmit: jest.fn(),
                placement: 'top',
                shape,
                ...props,
            });
        });

        return unmount;
    };

    beforeEach(() => {
        jest.spyOn(APIFactory.prototype, 'getAnnotationsAPI').mockImplementation(
            () =>
                ({
                    destroy: jest.fn(),
                    getAnnotations: jest.fn((fileId, versionId, perms, resolve) =>
                        resolve({ entries: [], limit: 1000, next_marker: null, previous_marker: null }),
                    ),
                }) as unknown as AnnotationsAPI,
        );
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        container.remove();
    });

    test.each([
        ['the PDF button', {}, false],
        ['the toolbar', { features: { blueprintMigrationControlsBar: true } }, true],
    ])('should show %s before init, scoped to .ba, without staging', (name, options, isToolbar) => {
        const annotator = getAnnotator(options);
        const onSubmit = jest.fn();
        show(annotator, { onSubmit });

        const button = screen.getByTestId('ba-PopupHighlight-button');
        expect(button).toHaveTextContent('Highlight and Comment');
        expect(container.querySelector('.ba .ba-Popup')).toBeInTheDocument();
        expect(!!screen.queryByRole('toolbar')).toBe(isToolbar);
        expect(container.querySelectorAll('button')).toHaveLength(1);
        expect(getCreatorStaged(annotator.store.getState())).toBeNull();
        expect(getIsPromoting(annotator.store.getState())).toBe(false);

        fireEvent.click(button);

        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(onSubmit).toHaveBeenCalledWith();
        expect(getCreatorStaged(annotator.store.getState())).toBeNull();
    });

    test('should call onCancel without arguments on an outside mousedown', () => {
        const onCancel = jest.fn();
        show(getAnnotator(), { onCancel });

        fireEvent.mouseDown(document.body);

        expect(onCancel).toHaveBeenCalledWith();
    });

    test('should not submit on an Enter outside the popup', () => {
        const onSubmit = jest.fn();
        show(getAnnotator(), { onSubmit });

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

        expect(onSubmit).not.toHaveBeenCalled();
    });

    test('should unmount idempotently and survive a remount', () => {
        const annotator = getAnnotator();
        const unmount = show(annotator);

        act(() => {
            unmount();
            unmount();
        });
        expect(container.firstChild).toBeNull();

        show(annotator);
        expect(screen.getAllByRole('button')).toHaveLength(1);
    });

    test('should replace the previous popup and let the stale unmount do nothing', () => {
        const annotator = getAnnotator();
        const first = show(annotator);
        show(annotator);

        act(() => first());

        expect(screen.getAllByRole('button')).toHaveLength(1);
    });

    test('should unmount when the annotator is destroyed', () => {
        const annotator = getAnnotator();
        show(annotator);

        act(() => annotator.destroy());

        expect(container.firstChild).toBeNull();
    });

    test.each([
        ['the annotator is destroyed', 'destroyed', {}, {}],
        ['the controls are disabled', 'options', { showAnnotationsControls: false }, {}],
        ['can_create_annotations is missing', 'permissions', {}, { can_create_annotations: undefined }],
        ['can_download is missing', 'permissions', {}, { can_download: false }],
    ])('should show nothing when %s', (name, kind, options, permissionOverrides) => {
        const annotator = getAnnotator(options, permissionOverrides);

        if (kind === 'destroyed') {
            annotator.destroy();
        }

        const unmount = show(annotator);

        expect(container.firstChild).toBeNull();
        expect(() => unmount()).not.toThrow();
    });

    test.each([[{ ...shape, x: NaN }], [undefined]])('should show nothing for the shape %p', badShape => {
        show(getAnnotator(), { shape: badShape });

        expect(container.firstChild).toBeNull();
    });
});

import APIFactory, { AnnotationsAPI, APICollection } from '../../api';
import DeselectManager from '../../common/DeselectManager';
import eventManager from '../../common/EventManager';
import HtmlDrawingManager from '../HtmlDrawingManager';
import HtmlAnnotator from '../HtmlAnnotator';
import HtmlHighlightCreatorManager from '../HtmlHighlightCreatorManager';
import HtmlHighlightListener from '../HtmlHighlightListener';
import HtmlHighlightManager from '../HtmlHighlightManager';
import PopupManager from '../../popup/PopupManager';
import { Annotation, Event } from '../../@types';
import { annotation as highlight } from '../../highlight/__mocks__/data';
import { annotations as drawings } from '../../drawing/__mocks__/drawingData';
import { annotations as regions } from '../../region/__mocks__/data';
import { RegionCreationManager, RegionManager } from '../../region';
import {
    CreatorStatus,
    fetchAnnotationsAction,
    getCreatorStaged,
    getCreatorStatus,
    getIsInitialized,
    getIsPromoting,
    Mode,
    setStagedAction,
    setActiveAnnotationIdAction,
    setStatusAction,
    toggleAnnotationModeAction,
} from '../../store';
import { getHighlightShapes, getPromotionShapes, scrollWindowToLocation } from '../htmlUtil';
import { Manager } from '../../common/BaseManager';
import { scrollToLocation } from '../../utils/scroll';

jest.mock('@box/blueprint-web', () => ({}));
jest.mock('@box/threaded-annotations', () => ({}));
jest.mock('../../common/DeselectManager');
jest.mock('../../popup/PopupManager');
jest.mock('../HtmlHighlightManager');
jest.mock('../../utils/scroll');
jest.mock('../htmlUtil', () => ({
    ...jest.requireActual('../htmlUtil'),
    getHighlightShapes: jest.fn(),
    getPromotionShapes: jest.fn(),
    scrollWindowToLocation: jest.fn(),
}));

describe('HtmlAnnotator', () => {
    const resizeObserver = { disconnect: jest.fn(), observe: jest.fn() };
    const scrollEl = document.createElement('div');
    const contentEl = document.createElement('div');
    const pageOverlayEl = document.createElement('div');
    const defaults = {
        apiHost: 'https://api.box.com',
        container: pageOverlayEl,
        contentEl,
        file: {
            id: '12345',
            file_version: { id: '98765' },
            permissions: {
                can_create_annotations: true,
                can_view_annotations: true,
            },
        },
        intl: {
            messages: {},
        },
        locale: 'en-US',
        token: '1234567890',
    };
    const mockManager = {
        destroy: jest.fn(),
        exists: jest.fn(),
        render: jest.fn(),
        style: jest.fn(),
    };
    const getAnnotator = (options = {}): HtmlAnnotator => new HtmlAnnotator({ ...defaults, ...options });
    const getPage = (entries: Annotation[] = []): APICollection<Annotation> => ({
        entries,
        limit: 1000,
        next_marker: null,
        previous_marker: null,
    });
    const setOffsets = (el: HTMLElement, offsets: Record<string, number>): void =>
        Object.entries(offsets).forEach(([name, value]) =>
            Object.defineProperty(el, name, { configurable: true, value }),
        );

    let annotator: HtmlAnnotator;
    let getAnnotations: jest.Mock;
    let frameCallbacks: FrameRequestCallback[];
    let resizeCallback: ResizeObserverCallback;

    const flushPromises = (): Promise<void> =>
        new Promise(resolve => {
            setTimeout(resolve);
        });
    const initAnnotator = async (): Promise<void> => {
        annotator.init();
        await flushPromises();
    };

    const replaceManagers = (managers: Manager[]): void => {
        const created = annotator.managers;
        annotator.managers = new Set(managers);
        created.forEach(manager => manager.destroy());
    };

    const runAnimationFrame = (): void => frameCallbacks.splice(0).forEach(callback => callback(0));
    const triggerResize = (): void => resizeCallback([], resizeObserver as unknown as ResizeObserver);

    beforeAll(() => {
        window.ResizeObserver = jest.fn().mockImplementation((callback: ResizeObserverCallback) => {
            resizeCallback = callback;
            return resizeObserver;
        });
    });

    beforeEach(() => {
        frameCallbacks = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frameCallbacks.push(callback));
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(jest.fn());

        getAnnotations = jest.fn((fileId, fileVersionId, permissions, resolve) => resolve(getPage()));
        jest.spyOn(APIFactory.prototype, 'getAnnotationsAPI').mockImplementation(
            () => ({ destroy: jest.fn(), getAnnotations }) as unknown as AnnotationsAPI,
        );

        contentEl.innerHTML = '<p>Hello world</p>';
        scrollEl.style.overflowY = 'auto';
        scrollEl.appendChild(contentEl);
        document.body.append(scrollEl, pageOverlayEl);
        setOffsets(contentEl, { offsetHeight: 800, offsetLeft: 20, offsetTop: 10, offsetWidth: 600 });
        jest.spyOn(contentEl, 'getBoundingClientRect').mockImplementation(
            () =>
                ({
                    height: contentEl.offsetHeight,
                    left: contentEl.offsetLeft,
                    top: contentEl.offsetTop,
                    width: contentEl.offsetWidth,
                }) as DOMRect,
        );

        annotator = getAnnotator();
    });

    afterEach(() => {
        annotator.destroy();
        scrollEl.remove();
        pageOverlayEl.remove();
    });

    describe('with an overlay in the same document (Markdown)', () => {
        test('should annotate the content element and render layers and popups in the overlay', async () => {
            await initAnnotator();

            const { layersEl, popupPortalEl, referenceEl } = annotator;

            expect(annotator.annotatedEl).toBe(contentEl);
            expect(pageOverlayEl.classList.contains('ba')).toBe(true);
            expect(layersEl?.parentElement).toBe(pageOverlayEl);
            expect(popupPortalEl?.parentElement).toBe(pageOverlayEl);
            expect(referenceEl?.parentElement).toBe(layersEl);
            expect(layersEl?.querySelector('[data-testid="ba-Layer--region"]')).not.toBeNull();
            expect(contentEl.querySelector('.ba-Layer')).toBeNull();
            expect(contentEl.nextElementSibling).toBeNull();
            expect(HtmlHighlightManager).toHaveBeenCalledWith(
                expect.objectContaining({ contentEl, location: 1, referenceEl }),
            );
            expect(DeselectManager).toHaveBeenCalledWith({ referenceEl });
        });

        test('should create the managers once, with input bound to the content element', () => {
            const managers = Array.from(annotator.getManagers(contentEl));

            expect(managers[0]).toBeInstanceOf(PopupManager);
            expect(managers[1]).toBeInstanceOf(HtmlDrawingManager);
            expect(managers[2]).toBeInstanceOf(RegionManager);
            expect(managers[3]).toBeInstanceOf(RegionCreationManager);
            expect((managers[3] as RegionCreationManager).referenceEl).toBe(annotator.referenceEl);
            expect(managers[4]).toBeInstanceOf(HtmlHighlightCreatorManager);
            expect((managers[4] as HtmlHighlightCreatorManager).referenceEl).toBe(contentEl);
            expect(managers[5]).toBeInstanceOf(HtmlHighlightManager);
            expect(Array.from(annotator.getManagers(contentEl))).toEqual(managers);
        });

        test('should not create the creators or listener when annotation controls are off', async () => {
            annotator.destroy();
            annotator = getAnnotator({ showAnnotationsControls: false });
            await initAnnotator();

            const managers = Array.from(annotator.managers);

            expect(annotator.highlightListener).toBeUndefined();
            expect(managers.some(m => m instanceof HtmlHighlightCreatorManager)).toBe(false);
            expect(managers.some(m => m instanceof RegionCreationManager)).toBe(false);
            expect(managers.some(m => m instanceof RegionManager)).toBe(true);
        });

        test('should size the layers to the content rect and render them', async () => {
            jest.spyOn(annotator, 'getManagers').mockImplementation(() => new Set([mockManager]));

            await initAnnotator();

            expect(mockManager.style).toHaveBeenCalledWith({
                height: '800px',
                left: '20px',
                top: '10px',
                width: '600px',
            });
            expect(mockManager.render).toHaveBeenCalledWith({
                callbacks: { onCopyLink: undefined },
                intl: annotator.intl,
                store: annotator.store,
            });
        });

        test('should place the layers at the content rect minus the overlay rect when the scroller scrolls', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            jest.spyOn(annotator.layersEl as HTMLElement, 'getBoundingClientRect').mockReturnValue({
                left: 5,
                top: 60,
            } as DOMRect);
            setOffsets(contentEl, { offsetTop: -290 });
            jest.clearAllMocks();

            scrollEl.dispatchEvent(new window.Event('scroll'));
            runAnimationFrame();

            expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
            expect(mockManager.style).toHaveBeenCalledWith({
                height: '800px',
                left: '15px',
                top: '-350px',
                width: '600px',
            });
        });

        test('should not schedule another update for the scroll it signals on the layers box', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            jest.clearAllMocks();

            scrollEl.dispatchEvent(new window.Event('scroll'));
            runAnimationFrame();
            runAnimationFrame();

            expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
            expect(mockManager.style).toHaveBeenCalledTimes(1);
        });

        test('should forward the wheel over the layers to the content scroller', async () => {
            await initAnnotator();
            scrollEl.scrollBy = jest.fn();
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 3, deltaY: 40 });

            annotator.referenceEl?.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(true);
            expect(scrollEl.scrollBy).toHaveBeenCalledWith(3, 40);
        });

        test('should scale page-mode wheel deltas by the scroller viewport dimensions', async () => {
            await initAnnotator();
            setOffsets(scrollEl, { clientHeight: 800, clientWidth: 600 });
            scrollEl.scrollBy = jest.fn();
            const event = new WheelEvent('wheel', {
                bubbles: true,
                cancelable: true,
                deltaMode: WheelEvent.DOM_DELTA_PAGE,
                deltaX: 1,
                deltaY: 2,
            });

            annotator.referenceEl?.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(true);
            expect(scrollEl.scrollBy).toHaveBeenCalledWith(600, 1600);
        });

        test('should leave the wheel alone when the content is gone', async () => {
            await initAnnotator();
            scrollEl.scrollBy = jest.fn();
            annotator.annotatedEl = undefined;
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 });

            annotator.referenceEl?.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
        });

        test('should stop forwarding the wheel after destroy', async () => {
            await initAnnotator();
            const { layersEl } = annotator;
            scrollEl.scrollBy = jest.fn();
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 });

            annotator.destroy();
            layersEl?.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(scrollEl.scrollBy).not.toHaveBeenCalled();
        });

        test('should apply the current mode class when initialized', async () => {
            annotator.store.dispatch(toggleAnnotationModeAction(Mode.HIGHLIGHT));
            await initAnnotator();

            expect(contentEl.classList.contains('ba-is-create--highlight')).toBe(true);
        });

        test.each(['ctrlKey', 'metaKey'])('should leave a zoom wheel (%s) to the browser', async modifier => {
            await initAnnotator();
            scrollEl.scrollBy = jest.fn();
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40, [modifier]: true });

            annotator.referenceEl?.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(scrollEl.scrollBy).not.toHaveBeenCalled();
        });

        test('should leave mousedown in this document to the deselect listener', async () => {
            await initAnnotator();
            jest.spyOn(annotator.store, 'dispatch');

            contentEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

            expect(annotator.store.dispatch).not.toHaveBeenCalled();
        });

        test('should listen for selection changes and resizes of the content in this document', async () => {
            await initAnnotator();

            expect(annotator.highlightListener).toBeInstanceOf(HtmlHighlightListener);
            expect(annotator.highlightListener?.ownerDocument).toBe(document);
            expect(window.ResizeObserver).toHaveBeenCalledTimes(1);
            expect(resizeObserver.observe).toHaveBeenCalledWith(contentEl);
        });

        test('should mark the content element and add the mode class to it', async () => {
            await initAnnotator();

            expect(contentEl.classList.contains('ba-HtmlAnnotator-content')).toBe(true);

            annotator.emit(Event.ANNOTATIONS_MODE_CHANGE, { mode: Mode.HIGHLIGHT });
            expect(contentEl.classList.contains('ba-is-create--highlight')).toBe(true);

            annotator.emit(Event.ANNOTATIONS_MODE_CHANGE, { mode: Mode.NONE });
            expect(contentEl.classList.contains('ba-is-create--highlight')).toBe(false);

            annotator.destroy();
            expect(contentEl.classList.contains('ba-HtmlAnnotator-content')).toBe(false);
        });
    });

    describe('position updates', () => {
        const highlightManager = Object.assign(Object.create(HtmlHighlightManager.prototype), mockManager, {
            updateShapes: jest.fn(),
        });

        beforeEach(async () => {
            jest.spyOn(annotator, 'getManagers').mockImplementation(() => new Set([mockManager, highlightManager]));
            await initAnnotator();
            annotator.managers = new Set([mockManager, highlightManager]);
            jest.spyOn(annotator, 'render');
            jest.spyOn(annotator, 'postRender');
            jest.spyOn(annotator.store, 'dispatch');
            jest.clearAllMocks();
        });

        test('should coalesce resizes to one update per animation frame', () => {
            triggerResize();
            triggerResize();

            expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
        });

        test('should skip a resize that keeps the content size', () => {
            triggerResize();
            runAnimationFrame();

            expect(mockManager.style).not.toHaveBeenCalled();
            expect(highlightManager.updateShapes).not.toHaveBeenCalled();
        });

        test('should update positions and highlight shapes when only the content height changes', () => {
            setOffsets(contentEl, { offsetHeight: 1200 });

            triggerResize();
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledWith(expect.objectContaining({ height: '1200px' }));
            expect(highlightManager.updateShapes).toHaveBeenCalledTimes(1);
            expect(annotator.render).not.toHaveBeenCalled();
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
        });

        test('should update positions and highlight shapes when the content width changes', () => {
            setOffsets(contentEl, { offsetWidth: 400 });

            triggerResize();
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledWith(expect.objectContaining({ width: '400px' }));
            expect(highlightManager.updateShapes).toHaveBeenCalledTimes(1);
            expect(mockManager.render).not.toHaveBeenCalled();
            expect(annotator.render).not.toHaveBeenCalled();
            expect(annotator.postRender).not.toHaveBeenCalled();
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
        });

        test('should move the layers and find highlight shapes again when a window resize keeps the content size', () => {
            setOffsets(contentEl, { offsetLeft: 120 });

            window.dispatchEvent(new window.Event('resize'));
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledWith(expect.objectContaining({ left: '120px' }));
            expect(highlightManager.updateShapes).toHaveBeenCalledTimes(1);
            expect(annotator.render).not.toHaveBeenCalled();
        });

        test('should find highlight shapes again without clearing the selection when fonts load', () => {
            annotator.handleFontsLoaded();
            runAnimationFrame();

            expect(annotator.render).not.toHaveBeenCalled();
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
            expect(mockManager.style).toHaveBeenCalled();
            expect(highlightManager.updateShapes).toHaveBeenCalledTimes(1);
        });
    });

    describe('initialization', () => {
        let rejectFetch: (error: Error) => void;
        let resolveFetch: (payload: unknown) => void;

        beforeEach(() => {
            getAnnotations.mockImplementation((fileId, fileVersionId, permissions, resolve, reject) => {
                resolveFetch = resolve;
                rejectFetch = reject;
            });
            annotator.destroy();
            annotator = getAnnotator();
            jest.spyOn(eventManager, 'emit');
        });

        test('should initialize when the annotations fetch is fulfilled and emit the fetched annotations', async () => {
            await initAnnotator();

            expect(annotator.annotatedEl).toBeUndefined();
            expect(getIsInitialized(annotator.store.getState())).toBe(false);

            resolveFetch(getPage([highlight]));
            await flushPromises();

            expect(annotator.annotatedEl).toBe(contentEl);
            expect(eventManager.emit).toHaveBeenCalledWith(Event.ANNOTATIONS_INITIALIZED, {
                annotations: [expect.objectContaining({ id: highlight.id })],
            });
        });

        test('should initialize when the annotations fetch is rejected', async () => {
            await initAnnotator();

            expect(annotator.annotatedEl).toBeUndefined();

            rejectFetch(new Error('fetch failed'));
            await flushPromises();

            expect(annotator.annotatedEl).toBe(contentEl);
            expect(eventManager.emit).toHaveBeenCalledWith(Event.ANNOTATIONS_INITIALIZED, { annotations: [] });
        });

        test('should bind the content listeners once when init is called again before the fetch settles', async () => {
            annotator.init(1);
            annotator.init(2);

            resolveFetch(getPage());
            await flushPromises();

            expect(window.ResizeObserver).toHaveBeenCalledTimes(1);
            expect(annotator.highlightListener).toBeInstanceOf(HtmlHighlightListener);
            expect(annotator.store.getState().options.scale).toBe(2);
        });

        test('should not initialize when destroyed before the fetch settles', async () => {
            annotator.init();
            annotator.destroy();

            resolveFetch(getPage([highlight]));
            await flushPromises();

            expect(annotator.annotatedEl).toBeUndefined();
            expect(annotator.highlightListener).toBeUndefined();
            expect(window.ResizeObserver).not.toHaveBeenCalled();
            expect(eventManager.emit).not.toHaveBeenCalledWith(Event.ANNOTATIONS_INITIALIZED, expect.anything());
        });

        test('should fetch at construction and initialize at once on content set after the fetch settled', async () => {
            const lateContentEl = document.createElement('div');
            const overlayEl = document.createElement('div');
            document.body.append(lateContentEl, overlayEl);
            annotator.destroy();
            getAnnotations.mockClear();
            annotator = getAnnotator({ container: undefined });

            expect(getAnnotations).toHaveBeenCalledTimes(1);
            resolveFetch(getPage([highlight]));
            await flushPromises();

            annotator.setContent({ container: overlayEl, contentEl: lateContentEl });
            annotator.init();

            expect(annotator.annotatedEl).toBe(lateContentEl);
            expect(annotator.containerEl).toBe(overlayEl);
            expect(eventManager.emit).toHaveBeenCalledWith(Event.ANNOTATIONS_INITIALIZED, {
                annotations: [expect.objectContaining({ id: highlight.id })],
            });
            expect(getAnnotations).toHaveBeenCalledTimes(1);
            lateContentEl.remove();
            overlayEl.remove();
        });
    });

    describe('destroy()', () => {
        test('should stop listening and destroy the managers', async () => {
            await initAnnotator();
            const listener = annotator.highlightListener as HtmlHighlightListener;
            jest.spyOn(listener, 'destroy');
            replaceManagers([mockManager]);
            annotator.scheduleUpdate();

            annotator.destroy();

            expect(resizeObserver.disconnect).toHaveBeenCalled();
            expect(listener.destroy).toHaveBeenCalled();
            expect(mockManager.destroy).toHaveBeenCalled();
            expect(window.cancelAnimationFrame).toHaveBeenCalled();
        });
    });

    describe('promoteSelection()', () => {
        const request = { shape: { height: 2, width: 20, x: 10, y: 10 }, text: 'Hello world' };
        const shapes = [{ height: 2, type: 'rect' as const, width: 20, x: 10, y: 10 }];
        const permissions = { can_create_annotations: true, can_download: true, can_view_annotations: true };
        const setup = async (options = {}, permissionOverrides = {}): Promise<void> => {
            annotator = getAnnotator({
                file: { ...defaults.file, permissions: { ...permissions, ...permissionOverrides } },
                ...options,
            });
            await initAnnotator();
            annotator.render();
            jest.spyOn(annotator.store, 'dispatch');
        };

        beforeEach(() => {
            (getPromotionShapes as jest.Mock).mockReset().mockReturnValue(shapes);
        });

        const expectNotStaged = (): void => {
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
            expect(getCreatorStaged(annotator.store.getState())).toBeNull();
            expect(getIsPromoting(annotator.store.getState())).toBe(false);
        };

        test('should stage the fresh shapes and open the composer once', async () => {
            await setup();

            expect(annotator.promoteSelection(request)).toBe(true);

            const state = annotator.store.getState();
            expect(getPromotionShapes).toHaveBeenCalledWith(contentEl, request, annotator.popupPortalEl);
            expect(getCreatorStaged(state)).toEqual({ location: 1, shapes, text: 'Hello world' });
            expect(getCreatorStatus(state)).toBe(CreatorStatus.staged);
            expect(getIsPromoting(state)).toBe(true);
            expect(annotator.store.dispatch).toHaveBeenCalledTimes(3);
        });

        test('should stage once and keep the draft when promoted from the initialized event', async () => {
            annotator = getAnnotator({ file: { ...defaults.file, permissions } });
            const results: boolean[] = [];
            const handleInitialized = (): void => {
                results.push(annotator.promoteSelection(request));
            };
            annotator.addListener(Event.ANNOTATIONS_INITIALIZED, handleInitialized);
            jest.spyOn(annotator.store, 'dispatch');

            await initAnnotator();
            annotator.removeListener(Event.ANNOTATIONS_INITIALIZED, handleInitialized);

            const state = annotator.store.getState();
            const dispatched = (annotator.store.dispatch as jest.Mock).mock.calls.map(([action]) => action.type);
            expect(results).toEqual([true]);
            expect(getCreatorStaged(state)).toEqual({ location: 1, shapes, text: 'Hello world' });
            expect(getCreatorStatus(state)).toBe(CreatorStatus.staged);
            expect(getIsPromoting(state)).toBe(true);
            expect(dispatched.filter(type => type === setStagedAction.type)).toHaveLength(1);
            expect(dispatched.indexOf(setStagedAction.type)).toBeGreaterThan(dispatched.indexOf('SET_SCALE'));
        });

        test('should not save or scroll', async () => {
            await setup();
            jest.spyOn(annotator, 'scrollToAnnotation');

            annotator.promoteSelection(request);

            expect(annotator.scrollToAnnotation).not.toHaveBeenCalled();
            expect(scrollWindowToLocation).not.toHaveBeenCalled();
            expect(scrollToLocation).not.toHaveBeenCalled();
        });

        test('should not stage a second draft', async () => {
            await setup();
            annotator.promoteSelection(request);
            (annotator.store.dispatch as jest.Mock).mockClear();

            expect(annotator.promoteSelection(request)).toBe(false);
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
        });

        test('should promote again after a new selection cleared the promoted draft', async () => {
            await setup();
            annotator.promoteSelection(request);
            // A new selection drops the staged item and returns the creator to init, as HighlightAnnotations does
            annotator.store.dispatch(setStagedAction(null));
            annotator.store.dispatch(setStatusAction(CreatorStatus.init));

            expect(annotator.promoteSelection(request)).toBe(true);
            expect(getCreatorStaged(annotator.store.getState())).toEqual({ location: 1, shapes, text: 'Hello world' });
        });

        test('should not replace an existing draft', async () => {
            await setup();
            annotator.store.dispatch(setStagedAction({ location: 1, shapes }));
            (annotator.store.dispatch as jest.Mock).mockClear();

            expect(annotator.promoteSelection(request)).toBe(false);
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
        });

        test.each([
            ['can_create_annotations is missing', {}, { can_create_annotations: undefined }],
            ['can_create_annotations is false', {}, { can_create_annotations: false }],
            ['can_download is missing', {}, { can_download: undefined }],
            ['can_download is false', {}, { can_download: false }],
            ['the controls are disabled', { showAnnotationsControls: false }, {}],
        ])('should return false when %s', async (name, options, permissionOverrides) => {
            await setup(options, permissionOverrides);

            expect(annotator.promoteSelection(request)).toBe(false);
            expectNotStaged();
        });

        test('should return false when the target cannot be resolved', async () => {
            await setup();
            (getPromotionShapes as jest.Mock).mockReturnValue(null);

            expect(annotator.promoteSelection(request)).toBe(false);
            expectNotStaged();
        });

        test('should return false without a highlight manager', async () => {
            await setup();
            replaceManagers([mockManager]);

            expect(annotator.promoteSelection(request)).toBe(false);
            expectNotStaged();
        });

        test('should return false before init and after destroy', async () => {
            annotator = getAnnotator({ file: { ...defaults.file, permissions } });

            expect(annotator.promoteSelection(request)).toBe(false);

            await initAnnotator();
            annotator.render();
            annotator.destroy();
            jest.spyOn(annotator.store, 'dispatch');

            expect(annotator.promoteSelection(request)).toBe(false);
            expectNotStaged();
        });
    });

    describe('scrollToAnnotation()', () => {
        beforeEach(async () => {
            await initAnnotator();
            annotator.store.dispatch(
                fetchAnnotationsAction.fulfilled(
                    getPage([highlight, ...drawings, ...regions] as Annotation[]),
                    'test',
                    undefined,
                ),
            );
        });

        test('should scroll to the highlight where its text is found now', () => {
            (getHighlightShapes as jest.Mock).mockReturnValue([{ height: 10, type: 'rect', width: 20, x: 10, y: 40 }]);

            annotator.scrollToAnnotation(highlight.id);

            expect(getHighlightShapes).toHaveBeenCalledWith(contentEl, highlight.target, annotator.popupPortalEl);
            expect(scrollToLocation).toHaveBeenCalledWith(scrollEl, contentEl, { offsets: { x: 20, y: 45 } });
        });

        test('should not scroll to a highlight whose text is not found', () => {
            (getHighlightShapes as jest.Mock).mockReturnValue(null);

            annotator.scrollToAnnotation(highlight.id);

            expect(scrollToLocation).not.toHaveBeenCalled();
            expect(scrollWindowToLocation).not.toHaveBeenCalled();
        });

        test('should scroll to drawings', () => {
            annotator.scrollToAnnotation('drawing_anno_1');

            expect(scrollToLocation).toHaveBeenCalledWith(scrollEl, contentEl, { offsets: { x: 16, y: 16 } });
        });

        test('should scroll to regions', () => {
            annotator.scrollToAnnotation('anno_1');

            expect(scrollToLocation).toHaveBeenCalledWith(scrollEl, contentEl, { offsets: { x: 15, y: 15 } });
        });

        test('should scroll the content window when no ancestor scrolls', () => {
            scrollEl.style.overflowY = '';

            annotator.scrollToAnnotation('drawing_anno_1');

            expect(scrollToLocation).not.toHaveBeenCalled();
            expect(scrollWindowToLocation).toHaveBeenCalledWith(contentEl, { x: 16, y: 16 });
        });

        test('should do nothing for unknown ids', () => {
            annotator.scrollToAnnotation('nonsense');
            annotator.scrollToAnnotation(null);

            expect(scrollToLocation).not.toHaveBeenCalled();
            expect(scrollWindowToLocation).not.toHaveBeenCalled();
        });
    });

    describe('with an overlay over a frame (HTML files)', () => {
        let iframe: HTMLIFrameElement;
        let frameWindow: Window & typeof globalThis;
        let frameBody: HTMLElement;
        let frameResizeCallback: ResizeObserverCallback;
        const frameResizeObserver = { disconnect: jest.fn(), observe: jest.fn() };
        const overlayEl = document.createElement('div');
        const highlightManager = Object.assign(Object.create(HtmlHighlightManager.prototype), mockManager, {
            style: jest.fn(),
            updateShapes: jest.fn(),
        });
        const scrollFrame = (target: EventTarget = frameWindow.document): void => {
            target.dispatchEvent(new frameWindow.Event('scroll'));
        };

        beforeEach(() => {
            iframe = document.createElement('iframe');
            document.body.appendChild(iframe);
            document.body.appendChild(overlayEl);
            frameWindow = iframe.contentWindow as Window & typeof globalThis;
            frameWindow.ResizeObserver = jest.fn().mockImplementation((callback: ResizeObserverCallback) => {
                frameResizeCallback = callback;
                return frameResizeObserver;
            });
            frameBody = frameWindow.document.body;
            frameBody.innerHTML = '<p>Hello world</p>';
            setOffsets(frameBody, { offsetWidth: 600 });
            jest.spyOn(frameBody, 'getBoundingClientRect').mockReturnValue({
                height: 900,
                left: 8,
                top: -42,
                width: 600,
            } as DOMRect);

            annotator.destroy();
            annotator = getAnnotator({ container: overlayEl, contentEl: frameBody });
        });

        afterEach(() => {
            annotator.destroy();
            iframe.remove();
            overlayEl.remove();
        });

        test('should annotate the frame content and render layers and popups in the overlay', async () => {
            await initAnnotator();

            const { layersEl, popupPortalEl, referenceEl } = annotator;

            expect(annotator.annotatedEl).toBe(frameBody);
            expect(overlayEl.classList.contains('ba')).toBe(true);
            expect(layersEl?.parentElement).toBe(overlayEl);
            expect(popupPortalEl?.parentElement).toBe(overlayEl);
            expect(layersEl?.contains(popupPortalEl as HTMLElement)).toBe(false);
            expect(referenceEl?.parentElement).toBe(layersEl);
            expect(layersEl?.querySelector('[data-testid="ba-Layer--drawing"]')).not.toBeNull();
            expect(frameBody.ownerDocument.querySelector('.ba-Layer')).toBeNull();
            expect(DeselectManager).toHaveBeenCalledWith({ referenceEl });
        });

        test('should anchor highlights on the frame content and read input from the frame document', async () => {
            await initAnnotator();

            const creator = Array.from(annotator.managers).find(m => m instanceof HtmlHighlightCreatorManager);

            expect(HtmlHighlightManager).toHaveBeenCalledWith(
                expect.objectContaining({ contentEl: frameBody, referenceEl: annotator.referenceEl }),
            );
            expect((creator as HtmlHighlightCreatorManager).referenceEl).toBe(frameBody);
            expect(annotator.highlightListener?.ownerDocument).toBe(frameBody.ownerDocument);
        });

        test("should observe the content's size with the frame's own ResizeObserver", async () => {
            await initAnnotator();

            expect(frameWindow.ResizeObserver).toHaveBeenCalledTimes(1);
            expect(frameResizeObserver.observe).toHaveBeenCalledWith(frameBody);
            expect(window.ResizeObserver).not.toHaveBeenCalled();
        });

        test('should update positions and highlight shapes when the frame content changes height', async () => {
            await initAnnotator();
            replaceManagers([mockManager, highlightManager]);
            jest.clearAllMocks();
            setOffsets(frameBody, { offsetHeight: 1500 });

            frameResizeCallback([], frameResizeObserver as unknown as ResizeObserver);
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledTimes(1);
            expect(highlightManager.updateShapes).toHaveBeenCalledTimes(1);
        });

        test('should move the layers without finding shapes again when a scroller around the content scrolls', async () => {
            await initAnnotator();
            replaceManagers([mockManager, highlightManager]);
            jest.clearAllMocks();

            scrollFrame(frameWindow.document.documentElement);
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledTimes(1);
            expect(highlightManager.updateShapes).not.toHaveBeenCalled();
        });

        test('should find highlight shapes again when a scroller inside the content scrolls', async () => {
            frameBody.innerHTML = '<main><p>Hello world</p></main>';
            await initAnnotator();
            replaceManagers([mockManager, highlightManager]);
            jest.clearAllMocks();

            scrollFrame(frameBody.querySelector('main') as HTMLElement);
            runAnimationFrame();

            expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
            expect(mockManager.style).toHaveBeenCalledTimes(1);
            expect(highlightManager.updateShapes).toHaveBeenCalledTimes(1);
        });

        test('should place the layers at the content box in the frame viewport', async () => {
            jest.spyOn(annotator, 'getManagers').mockImplementation(el => {
                annotator.getReferenceEl(el);
                return new Set([mockManager]);
            });

            await initAnnotator();

            expect(mockManager.style).toHaveBeenCalledWith({
                height: '900px',
                left: '8px',
                top: '-42px',
                width: '600px',
            });
        });

        test('should shift the layers by the frame offset relative to the layers box', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            jest.spyOn(iframe, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50 } as DOMRect);
            setOffsets(iframe, { clientLeft: 2, clientTop: 2 });
            jest.spyOn(annotator.layersEl as HTMLElement, 'getBoundingClientRect').mockReturnValue({
                left: 90,
                top: 40,
            } as DOMRect);
            jest.clearAllMocks();

            scrollFrame();
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledWith({
                height: '900px',
                left: '20px',
                top: '-30px',
                width: '600px',
            });
        });

        test('should update positions only on frame scroll, once per animation frame', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            jest.spyOn(annotator, 'render');
            jest.spyOn(annotator.store, 'dispatch');
            jest.clearAllMocks();

            scrollFrame();
            scrollFrame();
            runAnimationFrame();

            expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
            expect(mockManager.style).toHaveBeenCalledTimes(1);
            expect(mockManager.render).not.toHaveBeenCalled();
            expect(annotator.render).not.toHaveBeenCalled();
            expect(annotator.store.dispatch).not.toHaveBeenCalled();
        });

        test('should signal a scroll on the layers box after moving the layers on frame scroll', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            const onLayersScroll = jest.fn(() => expect(mockManager.style).toHaveBeenCalled());
            annotator.layersEl?.addEventListener('scroll', onLayersScroll);
            jest.clearAllMocks();

            scrollFrame();
            runAnimationFrame();

            expect(onLayersScroll).toHaveBeenCalledTimes(1);
        });

        test('should signal a scroll on the layers box after finding highlight shapes again on a content height change', async () => {
            await initAnnotator();
            replaceManagers([mockManager, highlightManager]);
            const onLayersScroll = jest.fn(() => expect(highlightManager.updateShapes).toHaveBeenCalled());
            annotator.layersEl?.addEventListener('scroll', onLayersScroll);
            jest.clearAllMocks();
            setOffsets(frameBody, { offsetHeight: 1500 });

            frameResizeCallback([], frameResizeObserver as unknown as ResizeObserver);
            runAnimationFrame();

            expect(onLayersScroll).toHaveBeenCalledTimes(1);
        });

        test('should not signal a scroll on the layers box when nothing moved', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            const onLayersScroll = jest.fn();
            annotator.layersEl?.addEventListener('scroll', onLayersScroll);

            frameResizeCallback([], frameResizeObserver as unknown as ResizeObserver);
            runAnimationFrame();

            expect(mockManager.style).not.toHaveBeenCalled();
            expect(onLayersScroll).not.toHaveBeenCalled();
        });

        test('should schedule an update on frame resize', async () => {
            await initAnnotator();
            jest.clearAllMocks();

            frameWindow.dispatchEvent(new frameWindow.Event('resize'));

            expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
        });

        test('should realign the layers on host window resize and stop after destroy', async () => {
            await initAnnotator();
            replaceManagers([mockManager]);
            jest.spyOn(iframe, 'getBoundingClientRect').mockReturnValue({ left: 120, top: 60 } as DOMRect);
            jest.clearAllMocks();

            window.dispatchEvent(new window.Event('resize'));
            runAnimationFrame();

            expect(mockManager.style).toHaveBeenCalledWith({
                height: '900px',
                left: '128px',
                top: '18px',
                width: '600px',
            });

            jest.clearAllMocks();
            annotator.destroy();
            window.dispatchEvent(new window.Event('resize'));

            expect(window.requestAnimationFrame).not.toHaveBeenCalled();
        });

        test('should clear the active annotation on mousedown in the frame', async () => {
            await initAnnotator();
            jest.spyOn(annotator.store, 'dispatch');

            frameBody.dispatchEvent(new frameWindow.MouseEvent('mousedown', { bubbles: true }));

            expect(annotator.store.dispatch).toHaveBeenCalledWith(setActiveAnnotationIdAction(null));
        });

        test('should forward the wheel over the layers to the frame window', async () => {
            await initAnnotator();
            frameWindow.scrollBy = jest.fn();
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 3, deltaY: 40 });

            annotator.referenceEl?.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(true);
            expect(frameWindow.scrollBy).toHaveBeenCalledWith(3, 40);
        });

        test('should convert wheel deltas in lines to pixels', async () => {
            await initAnnotator();
            frameWindow.scrollBy = jest.fn();

            annotator.layersEl?.dispatchEvent(
                new WheelEvent('wheel', { cancelable: true, deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: 3 }),
            );

            expect(frameWindow.scrollBy).toHaveBeenCalledWith(0, 48);
        });

        describe('after the frame navigates cross-origin', () => {
            // The frame's WindowProxy stays the same object but throws on most accessors, while the original
            // Document stays reachable and reports no window once it is no longer the frame's active document
            const navigateFrameCrossOrigin = (): void => {
                const throwSecurityError = (): never => {
                    throw new DOMException('Permission denied to access property', 'SecurityError');
                };
                frameWindow.removeEventListener = jest.fn(throwSecurityError);
                frameWindow.scrollBy = jest.fn(throwSecurityError);
                Object.defineProperty(frameWindow.document, 'defaultView', { configurable: true, get: () => null });
            };

            test('should destroy without throwing and still clean up in this page', async () => {
                await initAnnotator();
                const { layersEl, popupPortalEl } = annotator;
                const managers = Array.from(annotator.managers);
                managers.forEach(manager => jest.spyOn(manager, 'destroy'));
                navigateFrameCrossOrigin();

                expect(() => annotator.destroy()).not.toThrow();
                expect(frameResizeObserver.disconnect).toHaveBeenCalled();
                expect(layersEl?.isConnected).toBe(false);
                expect(popupPortalEl?.isConnected).toBeFalsy();
                expect(overlayEl.classList.contains('ba')).toBe(false);
                managers.forEach(manager => expect(manager.destroy).toHaveBeenCalled());
            });

            test('should not forward the wheel to the navigated frame', async () => {
                await initAnnotator();
                navigateFrameCrossOrigin();
                const event = new WheelEvent('wheel', { cancelable: true, deltaY: 40 });

                expect(() => annotator.handleWheel(event)).not.toThrow();
                expect(frameWindow.scrollBy).not.toHaveBeenCalled();
            });
        });

        test('should remove its layers and frame listeners on destroy', async () => {
            await initAnnotator();
            const { layersEl } = annotator;
            jest.spyOn(annotator.store, 'dispatch');

            annotator.destroy();
            frameBody.dispatchEvent(new frameWindow.MouseEvent('mousedown', { bubbles: true }));
            scrollFrame();

            expect(layersEl?.isConnected).toBe(false);
            expect(annotator.store.dispatch).not.toHaveBeenCalledWith(setActiveAnnotationIdAction(null));
            expect(window.requestAnimationFrame).not.toHaveBeenCalled();
        });

        test('should not attach listeners when destroyed from the initialized event', async () => {
            annotator.addListener(Event.ANNOTATIONS_INITIALIZED, () => annotator.destroy());

            await initAnnotator();
            jest.clearAllMocks();
            jest.spyOn(annotator.store, 'dispatch');

            frameBody.dispatchEvent(new frameWindow.MouseEvent('mousedown', { bubbles: true }));
            scrollFrame();
            window.dispatchEvent(new window.Event('resize'));

            expect(annotator.isDestroyed).toBe(true);
            expect(annotator.contentDocument).toBeUndefined();
            expect(annotator.store.dispatch).not.toHaveBeenCalledWith(setActiveAnnotationIdAction(null));
            expect(window.requestAnimationFrame).not.toHaveBeenCalled();
        });
    });
});

import BaseAnnotator, { ANNOTATION_CLASSES, Options } from '../common/BaseAnnotator';
import DeselectManager from '../common/DeselectManager';
import HtmlDrawingManager from './HtmlDrawingManager';
import HtmlHighlightCreatorManager from './HtmlHighlightCreatorManager';
import HtmlHighlightListener from './HtmlHighlightListener';
import HtmlHighlightManager from './HtmlHighlightManager';
import PopupManager from '../popup/PopupManager';
import { centerDrawing, isDrawing } from '../drawing';
import { centerHighlight, isHighlight } from '../highlight';
import { centerRegion, isRegion, RegionCreationManager, RegionManager } from '../region';
import { Event } from '../@types';
import {
    fetchAnnotationsAction,
    getAnnotation,
    getAnnotationMode,
    getFileId,
    getIsCurrentFileVersion,
    Mode,
    setActiveAnnotationIdAction,
} from '../store';
import {
    getFrameOffset,
    getHighlightShapes,
    getScrollParent,
    getSelection,
    HTML_LOCATION,
    scrollWindowToLocation,
} from './htmlUtil';
import { Manager } from '../common/BaseManager';
import { scrollToLocation } from '../utils/scroll';
import './HtmlAnnotator.scss';

const CONTENT_CLASS = 'ba-HtmlAnnotator-content';

const WHEEL_LINE_HEIGHT = 16;

// Annotations fetches still in flight. Kept outside the instance because hydrate() runs in the base constructor,
// before this class's fields are initialized.
const pendingFetches = new WeakMap<HtmlAnnotator, Promise<void>>();

export type HtmlOptions = Options & {
    contentEl?: HTMLElement;
};

export default class HtmlAnnotator extends BaseAnnotator {
    annotatedEl?: HTMLElement;

    contentEl?: HTMLElement;

    contentHeight?: number;

    contentWidth?: number;

    // The content's document, captured at init. Its frame can navigate away, even cross-origin; the frame's window
    // object then throws on access, while this Document stays safe to touch and its defaultView becomes null. So the
    // window is always reached through it, never kept.
    contentDocument?: Document;

    highlightListener?: HtmlHighlightListener;

    isDestroyed = false;

    isContentScrollPending = false;

    isScrollPending = false;

    layersEl?: HTMLElement;

    managers: Set<Manager> = new Set();

    referenceEl?: HTMLElement;

    resizeObserver?: ResizeObserver;

    updateRequestId?: number;

    private readonly canCreate: boolean;

    constructor(options: HtmlOptions) {
        super(options);

        this.canCreate = options.showAnnotationsControls !== false;
        this.contentEl = options.contentEl;

        this.addListener(Event.ANNOTATIONS_MODE_CHANGE, this.handleChangeMode);
    }

    destroy(): void {
        this.isDestroyed = true;
        this.removeListener(Event.ANNOTATIONS_MODE_CHANGE, this.handleChangeMode);

        if (this.updateRequestId) {
            window.cancelAnimationFrame(this.updateRequestId);
        }

        this.resizeObserver?.disconnect();
        this.contentDocument?.defaultView?.removeEventListener('resize', this.handleResize);
        this.contentDocument?.removeEventListener('scroll', this.handleScroll, { capture: true });
        this.contentDocument?.fonts?.removeEventListener('loadingdone', this.handleFontsLoaded);
        this.contentDocument?.removeEventListener('mousedown', this.handleFrameMouseDown);
        if (this.contentDocument && this.contentDocument !== document) {
            document.removeEventListener('scroll', this.handleScroll, true);
            window.removeEventListener('resize', this.handleResize);
        }
        this.annotatedEl?.classList.remove(CONTENT_CLASS);
        this.highlightListener?.destroy();
        this.managers.forEach(manager => manager.destroy());
        this.managers.clear();
        this.layersEl?.removeEventListener('wheel', this.handleWheel);
        this.layersEl?.remove();

        super.destroy();
    }

    getAnnotatedElement(): HTMLElement | null | undefined {
        return this.contentEl ?? this.containerEl;
    }

    getContentSelection = (): ReturnType<typeof getSelection> => getSelection(this.annotatedEl);

    getContentBox(contentEl: HTMLElement): Partial<CSSStyleDeclaration> {
        const { height, left, top, width } = contentEl.getBoundingClientRect();
        const { x, y } = getFrameOffset(contentEl.ownerDocument);
        const layersRect = this.layersEl?.getBoundingClientRect() ?? { left: 0, top: 0 };

        return {
            height: `${height}px`,
            left: `${left + x - layersRect.left}px`,
            top: `${top + y - layersRect.top}px`,
            width: `${width}px`,
        };
    }

    getManagers(contentEl: HTMLElement): Set<Manager> {
        if (this.managers.size) {
            return this.managers;
        }

        const referenceEl = this.getReferenceEl(contentEl);
        const resinTags = {
            fileid: getFileId(this.store.getState()),
            iscurrent: getIsCurrentFileVersion(this.store.getState()),
        };
        const options = {
            location: HTML_LOCATION,
            popupPortalEl: this.popupPortalEl,
            referenceEl,
            resinTags,
        };

        this.managers.add(new PopupManager(options));
        this.managers.add(new HtmlDrawingManager(options));
        this.managers.add(new RegionManager(options));

        if (this.canCreate) {
            this.managers.add(new RegionCreationManager(options));
            this.managers.add(
                new HtmlHighlightCreatorManager({
                    getSelection: this.getContentSelection,
                    referenceEl: contentEl,
                    store: this.store,
                }),
            );
        }

        this.managers.add(new HtmlHighlightManager({ ...options, contentEl }));

        return this.managers;
    }

    getReferenceEl(contentEl: HTMLElement): HTMLElement {
        if (this.referenceEl) {
            return this.referenceEl;
        }

        const containerEl = this.containerEl ?? contentEl;
        const { ownerDocument } = containerEl;

        this.layersEl = ownerDocument.createElement('div');
        this.layersEl.classList.add('ba-HtmlAnnotator-layers');
        this.referenceEl = ownerDocument.createElement('div');
        this.referenceEl.classList.add('ba-HtmlAnnotator-reference');
        this.layersEl.appendChild(this.referenceEl);
        containerEl.prepend(this.layersEl);

        return this.referenceEl;
    }

    handleChangeMode = ({ mode }: { mode: Mode }): void => {
        if (!this.annotatedEl) {
            return;
        }

        this.removeAnnotationClasses();

        const className = ANNOTATION_CLASSES[mode];
        if (className) {
            this.annotatedEl.classList.add(className);
        }
    };

    handleFontsLoaded = (): void => {
        this.isContentScrollPending = true;
        this.scheduleUpdate();
    };

    handleResize = (): void => {
        this.isContentScrollPending = true;
        this.isScrollPending = true;
        this.scheduleUpdate();
    };

    // Mousedown in the frame does not reach this page's document, where DeselectListener listens
    handleFrameMouseDown = (): void => {
        this.store.dispatch(setActiveAnnotationIdAction(null));
    };

    handleScroll = ({ target }: { target: EventTarget | null }): void => {
        if (target === this.layersEl) {
            return;
        }

        if (this.annotatedEl?.contains(target as Node)) {
            this.isContentScrollPending = true;
        }

        this.isScrollPending = true;
        this.scheduleUpdate();
    };

    handleWheel = (event: WheelEvent): void => {
        if (event.ctrlKey || event.metaKey) {
            return;
        }

        const view = this.contentDocument?.defaultView;

        if (view && this.annotatedEl) {
            event.preventDefault();

            const scrollParent = getScrollParent(this.annotatedEl);
            const scroller = scrollParent ?? view;
            let scaleX = 1;
            let scaleY = 1;

            if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
                scaleX = WHEEL_LINE_HEIGHT;
                scaleY = WHEEL_LINE_HEIGHT;
            } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
                scaleX = scrollParent ? scrollParent.clientWidth : view.innerWidth;
                scaleY = scrollParent ? scrollParent.clientHeight : view.innerHeight;
            }

            scroller.scrollBy(event.deltaX * scaleX, event.deltaY * scaleY);
        }
    };

    protected hydrate(): void {
        const fetch = this.store.dispatch<any>(fetchAnnotationsAction()); // eslint-disable-line @typescript-eslint/no-explicit-any

        pendingFetches.set(
            this,
            Promise.resolve(fetch)
                .catch(() => undefined)
                .then(() => {
                    pendingFetches.delete(this);
                }),
        );
    }

    // The host calls init as soon as the content exists, often before the annotations arrive. Initializing marks the
    // store initialized, which emits annotations_initialized once with the annotations loaded so far, so it waits for
    // the fetch to settle.
    public init(scale = 1, rotation = 0): void {
        const pendingFetch = pendingFetches.get(this);

        if (pendingFetch) {
            pendingFetch.then(() => {
                if (!this.isDestroyed) {
                    this.init(scale, rotation);
                }
            });
            return;
        }

        super.init(scale, rotation);

        if (this.isDestroyed) {
            return;
        }

        const contentEl = this.annotatedEl;
        const view = contentEl?.ownerDocument.defaultView;

        if (!contentEl || !view || this.contentDocument) {
            return;
        }

        const { ownerDocument } = contentEl;
        this.contentDocument = ownerDocument;
        contentEl.classList.add(CONTENT_CLASS);
        this.handleChangeMode({ mode: getAnnotationMode(this.store.getState()) });
        ownerDocument.fonts?.addEventListener('loadingdone', this.handleFontsLoaded);

        if (this.canCreate) {
            this.highlightListener = new HtmlHighlightListener({
                getSelection: this.getContentSelection,
                ownerDocument,
                store: this.store,
            });
        }

        this.resizeObserver = new view.ResizeObserver(this.scheduleUpdate);
        this.resizeObserver.observe(contentEl);

        view.addEventListener('resize', this.handleResize);
        ownerDocument.addEventListener('scroll', this.handleScroll, { capture: true, passive: true });
        this.layersEl?.addEventListener('wheel', this.handleWheel, { passive: false });

        // In this document, DeselectListener already handles mousedown, and skips it inside popups
        if (ownerDocument !== document) {
            ownerDocument.addEventListener('mousedown', this.handleFrameMouseDown);
            document.addEventListener('scroll', this.handleScroll, { capture: true, passive: true });
            window.addEventListener('resize', this.handleResize);
        }
    }

    public setContent({ container, contentEl }: { container: HTMLElement; contentEl?: HTMLElement }): void {
        this.container = container;
        this.contentEl = contentEl;
    }

    public postRender(): void {
        if (!this.referenceEl) {
            return;
        }

        this.deselectManager?.destroy();
        this.deselectManager = new DeselectManager({ referenceEl: this.referenceEl });
        this.deselectManager.render({ store: this.store });
    }

    render(): void {
        const contentEl = this.annotatedEl;

        if (!contentEl) {
            return;
        }

        // Before getContentBox: the first call creates the layers box the content box is measured against
        const managers = this.getManagers(contentEl);
        const contentBox = this.getContentBox(contentEl);
        this.contentHeight = contentEl.offsetHeight;
        this.contentWidth = contentEl.offsetWidth;

        managers.forEach(manager => {
            manager.style(contentBox);
            manager.render({
                callbacks: { onCopyLink: this.onCopyLink },
                intl: this.intl,
                store: this.store,
            });
        });

        this.postRender();
    }

    scheduleUpdate = (): void => {
        if (!this.updateRequestId) {
            this.updateRequestId = window.requestAnimationFrame(this.updatePositions);
        }
    };

    scrollToAnnotation(annotationId: string | null): void {
        const contentEl = this.annotatedEl;
        const annotation = annotationId ? getAnnotation(this.store.getState(), annotationId) : undefined;

        if (!annotation || !contentEl) {
            return;
        }

        let offsets = null;
        if (isRegion(annotation)) {
            offsets = centerRegion(annotation.target.shape);
        } else if (isHighlight(annotation)) {
            const shapes = getHighlightShapes(contentEl, annotation.target, this.popupPortalEl);
            offsets = shapes && centerHighlight(shapes);
        } else if (isDrawing(annotation)) {
            offsets = centerDrawing(annotation.target.path_groups);
        }

        if (!offsets) {
            return;
        }

        const scrollEl = getScrollParent(contentEl);
        if (scrollEl) {
            scrollToLocation(scrollEl, contentEl, { offsets });
        } else {
            scrollWindowToLocation(contentEl, offsets);
        }
    }

    updatePositions = (): void => {
        const contentEl = this.annotatedEl;
        const isContentScrolled = this.isContentScrollPending;
        const isScrolled = this.isScrollPending;

        this.updateRequestId = undefined;
        this.isContentScrollPending = false;
        this.isScrollPending = false;

        if (!contentEl) {
            return;
        }

        const isResized = contentEl.offsetWidth !== this.contentWidth || contentEl.offsetHeight !== this.contentHeight;
        const isMoved = isResized || isContentScrolled;

        if (!isScrolled && !isMoved) {
            return;
        }

        const contentBox = this.getContentBox(contentEl);
        this.contentHeight = contentEl.offsetHeight;
        this.contentWidth = contentEl.offsetWidth;

        this.managers.forEach(manager => {
            manager.style(contentBox);

            if (isMoved && manager instanceof HtmlHighlightManager) {
                manager.updateShapes();
            }
        });

        // Popper re-places open popups on scroll of their reference's scroll parents in this page, which include the
        // layers box but not the frame. Signalled after a move too, since the highlight targets popups point at moved.
        this.layersEl?.dispatchEvent(new window.Event('scroll'));
    };
}

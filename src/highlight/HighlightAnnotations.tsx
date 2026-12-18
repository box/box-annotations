import * as React from 'react';
import ReactDOM from 'react-dom';
import HighlightCanvas from './HighlightCanvas';
import HighlightList from './HighlightList';
import HighlightSvg from './HighlightSvg';
import HighlightTarget from './HighlightTarget';
import PopupHighlightError from '../components/Popups/PopupHighlightError';
import PopupHighlightPromoter from '../components/Popups/PopupHighlightPromoter';
import { AnnotationHighlight } from '../@types';
import { CreateArg } from './actions';
import { CreatorItemHighlight, CreatorStatus, SelectionArg, SelectionItem } from '../store';
import { getBoundingRect, getShapeRelativeToContainer } from './highlightUtil';
import './HighlightAnnotations.scss';

type Props = {
    activeAnnotationId: string | null;
    annotations: AnnotationHighlight[];
    createHighlight?: (arg: CreateArg) => void;
    isBlueprintToolbarEnabled?: boolean;
    isCreating: boolean;
    isPending: boolean;
    isPromoting: boolean;
    isSelecting: boolean;
    location: number;
    popupPortalEl?: HTMLElement | null;
    rotation: number;
    selection: SelectionItem | null;
    setActiveAnnotationId: (annotationId: string | null) => void;
    setIsPromoting: (isPromoting: boolean) => void;
    setReferenceId: (uuid: string) => void;
    setSelection: (selection: SelectionArg | null) => void;
    setStaged: (staged: CreatorItemHighlight | null) => void;
    setStatus: (status: CreatorStatus) => void;
    staged?: CreatorItemHighlight | null;
};

const HighlightAnnotations = (props: Props): JSX.Element => {
    const {
        activeAnnotationId,
        annotations = [],
        isBlueprintToolbarEnabled = false,
        isCreating = false,
        isPending = false,
        isPromoting = false,
        isSelecting = false,
        popupPortalEl,
        rotation,
        selection,
        setActiveAnnotationId,
        setIsPromoting,
        setReferenceId,
        setSelection,
        setStaged,
        setStatus,
        staged,
    } = props;
    const canCreate = isCreating || isPromoting;

    const handleAnnotationActive = (annotationId: string | null): void => {
        setActiveAnnotationId(annotationId);
    };

    const stageSelection = React.useCallback((): void => {
        if (!selection) {
            return;
        }

        const { containerRect, location, rects, text } = selection;

        setStaged({
            location,
            shapes: rects.map(rect => ({
                ...getShapeRelativeToContainer(rect, containerRect),
                type: 'rect',
            })),
            ...(text !== undefined && { text }),
        });
        setStatus(CreatorStatus.staged);
    }, [selection, setStaged, setStatus]);

    const handleCancel = (): void => {
        setSelection(null);
    };

    const handlePromote = (): void => {
        stageSelection();
        setIsPromoting(true);
    };

    const handleStagedMount = (uuid: string): void => {
        setReferenceId(uuid);
    };

    React.useEffect(() => {
        if (!isSelecting || isPending) {
            return;
        }

        setStaged(null);
        setStatus(CreatorStatus.init);
    }, [isSelecting, isPending, setStaged, setStatus]);

    React.useEffect(() => {
        if (!isCreating || !selection || selection.hasError || isPending) {
            return;
        }

        stageSelection();
    }, [isCreating, isPending, selection, stageSelection]);

    return (
        <>
            {/* Layer 1: Saved annotations */}
            <HighlightList activeId={activeAnnotationId} annotations={annotations} onSelect={handleAnnotationActive} />

            {/* Layer 2: Staged (unsaved) highlight target, if any */}
            {canCreate && staged && (
                <div className="ba-HighlightAnnotations-target">
                    <HighlightCanvas shapes={staged.shapes} />
                    <HighlightSvg>
                        <HighlightTarget
                            annotationId="staged"
                            isActive
                            onMount={handleStagedMount}
                            shapes={staged.shapes}
                        />
                    </HighlightSvg>
                </div>
            )}

            {/* Layer 3a: Annotations promoter to promote selection to staged */}
            {!isCreating &&
                selection &&
                !selection.hasError &&
                (() => {
                    const popupShape = selection.popupRect || getBoundingRect(selection.rects);
                    const popup = (
                        <div className="ba-HighlightAnnotations-popup">
                            <PopupHighlightPromoter
                                isBlueprintToolbarEnabled={isBlueprintToolbarEnabled}
                                onCancel={handleCancel}
                                onSubmit={handlePromote}
                                shape={popupShape}
                            />
                        </div>
                    );
                    return rotation && popupPortalEl ? ReactDOM.createPortal(popup, popupPortalEl) : popup;
                })()}

            {/* Layer 3b: Highlight error popup */}
            {selection &&
                selection.hasError &&
                (() => {
                    const popupShape = selection.popupRect || getBoundingRect(selection.rects);
                    const popup = (
                        <div className="ba-HighlightAnnotations-popup">
                            <PopupHighlightError onCancel={handleCancel} shape={popupShape} />
                        </div>
                    );
                    return rotation && popupPortalEl ? ReactDOM.createPortal(popup, popupPortalEl) : popup;
                })()}
        </>
    );
};

export default HighlightAnnotations;

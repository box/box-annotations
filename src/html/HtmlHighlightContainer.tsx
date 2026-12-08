import { connect } from 'react-redux';
import HtmlHighlightAnnotations from './HtmlHighlightAnnotations';
import withProviders from '../common/withProviders';
import { AnnotationHighlight, Rect, TargetHighlight } from '../@types';
import { AppState } from '../store';
import {
    mapDispatchToProps,
    mapStateToProps as mapHighlightStateToProps,
    Props,
} from '../highlight/HighlightContainer';

export type GetShapes = (target: TargetHighlight) => Rect[] | null;

type OwnProps = {
    getShapes: GetShapes;
    location: number;
};

const cache = new WeakMap<GetShapes, { input: AnnotationHighlight[]; output: AnnotationHighlight[] }>();

const mapAnnotations = (input: AnnotationHighlight[], getShapes: GetShapes): AnnotationHighlight[] => {
    const cached = cache.get(getShapes);

    if (cached && cached.input.length === input.length && cached.input.every((item, index) => item === input[index])) {
        return cached.output;
    }

    const output: AnnotationHighlight[] = [];

    input.forEach(annotation => {
        const shapes = getShapes(annotation.target);
        if (shapes) {
            output.push({ ...annotation, target: { ...annotation.target, shapes } });
        }
    });

    cache.set(getShapes, { input, output });

    return output;
};

export const mapStateToProps = (state: AppState, { getShapes, location }: OwnProps): Props => {
    const props = mapHighlightStateToProps(state, { location });

    return { ...props, annotations: mapAnnotations(props.annotations, getShapes) };
};

export default connect(mapStateToProps, mapDispatchToProps)(withProviders(HtmlHighlightAnnotations));

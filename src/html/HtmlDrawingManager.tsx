import * as React from 'react';
import * as ReactDOM from 'react-dom/client';
import DrawingAnnotationsContainer from '../drawing/DrawingAnnotationsContainer';
import DrawingManager from '../drawing/DrawingManager';
import UniformBlurContext from '../drawing/UniformBlurContext';
import { Props } from '../common/BaseManager';

export default class HtmlDrawingManager extends DrawingManager {
    render(props: Props): void {
        if (!this.root) {
            this.root = ReactDOM.createRoot(this.reactEl);
        }

        this.root.render(
            <UniformBlurContext.Provider value>
                <DrawingAnnotationsContainer
                    referenceEl={this.referenceEl}
                    targetType={this.targetType}
                    location={this.location}
                    popupPortalEl={this.popupPortalEl}
                    {...props}
                />
            </UniformBlurContext.Provider>,
        );
    }
}

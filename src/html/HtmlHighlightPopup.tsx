import * as React from 'react';
import PopupHighlightV2, { Props } from '../components/Popups/PopupHighlightV2';
import withProviders from '../common/withProviders';

const HtmlHighlightPopup = (props: Props): JSX.Element => (
    <div className="ba">
        <PopupHighlightV2 {...props} />
    </div>
);

export default withProviders(HtmlHighlightPopup);

import * as React from 'react';
import { connect } from 'react-redux';
import PopupHighlightPromoter from '../components/Popups/PopupHighlightPromoter';
import withProviders from '../common/withProviders';
import { AppState, getIsBlueprintToolbarEnabled } from '../store';

const ConnectedPromoter = connect((state: AppState) => ({
    isBlueprintToolbarEnabled: getIsBlueprintToolbarEnabled(state),
}))(PopupHighlightPromoter);

const HtmlHighlightPopup = (props: React.ComponentProps<typeof ConnectedPromoter>): JSX.Element => (
    <div className="ba">
        <ConnectedPromoter {...props} />
    </div>
);

export default withProviders(HtmlHighlightPopup);

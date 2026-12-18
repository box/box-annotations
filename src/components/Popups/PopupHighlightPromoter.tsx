import React from 'react';
import PopupHighlight, { Props } from './PopupHighlight';
import PopupHighlightV2 from './PopupHighlightV2';

export type PromoterProps = Props & {
    isBlueprintToolbarEnabled?: boolean;
};

export default function PopupHighlightPromoter({
    isBlueprintToolbarEnabled = false,
    ...rest
}: PromoterProps): JSX.Element {
    const Promoter = isBlueprintToolbarEnabled ? PopupHighlightV2 : PopupHighlight;

    return <Promoter {...rest} />;
}

import React from 'react';
import { render, screen } from '@testing-library/react';
import PopupHighlightPromoter from '../PopupHighlightPromoter';

describe('PopupHighlightPromoter', () => {
    const shape = { height: 10, width: 100, x: 200, y: 200 };

    test('should render the PDF promoter button by default', () => {
        render(<PopupHighlightPromoter shape={shape} />);

        expect(screen.getByTestId('ba-PopupHighlight-button')).toBeInTheDocument();
        expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    });

    test('should render the toolbar promoter when the Blueprint toolbar is enabled', () => {
        render(<PopupHighlightPromoter isBlueprintToolbarEnabled shape={shape} />);

        expect(screen.getByRole('toolbar')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Highlight and Comment' })).toBeInTheDocument();
    });
});

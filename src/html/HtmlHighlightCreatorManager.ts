import HighlightCreatorManager from '../highlight/HighlightCreatorManager';

export default class HtmlHighlightCreatorManager extends HighlightCreatorManager {
    render(): void {
        super.render();

        document.removeEventListener('mouseup', this.handleMouseUp);
        this.referenceEl.ownerDocument.addEventListener('mouseup', this.handleMouseUp);
    }

    destroy(): void {
        super.destroy();

        this.referenceEl.ownerDocument.removeEventListener('mouseup', this.handleMouseUp);
    }
}

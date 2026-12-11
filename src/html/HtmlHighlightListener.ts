import HighlightListener, { Options as BaseOptions } from '../highlight/HighlightListener';

type Options = BaseOptions & {
    ownerDocument: Document;
};

export default class HtmlHighlightListener extends HighlightListener {
    ownerDocument: Document;

    constructor({ ownerDocument, ...options }: Options) {
        super(options);

        document.removeEventListener('selectionchange', this.debounceHandleSelectionChange);
        ownerDocument.addEventListener('selectionchange', this.debounceHandleSelectionChange);
        this.ownerDocument = ownerDocument;
    }

    destroy(): void {
        super.destroy();

        this.debounceHandleSelectionChange.cancel();
        this.ownerDocument.removeEventListener('selectionchange', this.debounceHandleSelectionChange);
    }
}

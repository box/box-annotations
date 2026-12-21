import { renderHook } from '@testing-library/react';

import useMentionCollaboratorSearch from '../useMentionCollaboratorSearch';
import { fetchCollaboratorsAction, MAXIMUM_COLLABORATOR_FILTER_LENGTH } from '../../../store/users/actions';

import type { Collaborator } from '../../../@types';
import type { APICollection } from '../../../api';
import type { UseMentionCollaboratorSearchOptions } from '../useMentionCollaboratorSearch';

jest.mock('@box/threaded-annotations', () => ({
    parseMessageMarkdown: jest.fn(),
}));

jest.mock('../../../store/users/actions', () => {
    const actualActions = jest.requireActual('../../../store/users/actions');
    return {
        ...actualActions,
        fetchCollaboratorsAction: Object.assign(jest.fn(), {
            fulfilled: actualActions.fetchCollaboratorsAction.fulfilled,
        }),
    };
});

type FulfilledCollaboratorsAction = { payload: APICollection<Collaborator>; type: string };
type RejectedCollaboratorsAction = { error: { message: string }; meta: { aborted: boolean }; type: string };
type CollaboratorsAction = FulfilledCollaboratorsAction | RejectedCollaboratorsAction;

type PendingRequest = {
    abort: jest.Mock;
    rejectRequest: (error: Error) => void;
    request: Promise<CollaboratorsAction> & { abort: jest.Mock };
    resolveRequest: (action: CollaboratorsAction) => void;
};

type RenderedSearchHook = {
    getSearchCallback: () => ReturnType<typeof useMentionCollaboratorSearch>;
    rerenderWith: (nextOptions: Partial<UseMentionCollaboratorSearchOptions>) => void;
    searchCollaborators: ReturnType<typeof useMentionCollaboratorSearch>;
    unmount: () => void;
};

describe('useMentionCollaboratorSearch', () => {
    const mockDispatch = jest.fn();

    const mockCollaborator: Collaborator = {
        id: '200',
        item: { id: '200', login: 'alice@box.com', name: 'Alice', type: 'user' },
        name: 'Alice',
    };

    const createFulfilledAction = (entries: Collaborator[]): FulfilledCollaboratorsAction => ({
        payload: { entries, limit: 25, next_marker: null, previous_marker: null },
        type: 'FETCH_COLLABORATORS/fulfilled',
    });

    const createRejectedAction = (isAborted: boolean): RejectedCollaboratorsAction => ({
        error: { message: isAborted ? 'Aborted' : 'Network error' },
        meta: { aborted: isAborted },
        type: 'FETCH_COLLABORATORS/rejected',
    });

    const createPendingRequest = (): PendingRequest => {
        let resolveRequest: (action: CollaboratorsAction) => void = () => undefined;
        let rejectRequest: (error: Error) => void = () => undefined;
        const abort = jest.fn();
        const request = Object.assign(
            new Promise<CollaboratorsAction>((resolve, reject) => {
                resolveRequest = resolve;
                rejectRequest = reject;
            }),
            { abort },
        );
        return { abort, rejectRequest, request, resolveRequest };
    };

    const renderSearchHook = (options: Partial<UseMentionCollaboratorSearchOptions> = {}): RenderedSearchHook => {
        const defaultOptions: UseMentionCollaboratorSearchOptions = {
            apiHost: 'https://api.box.com',
            dispatch: mockDispatch,
            fileId: '12345',
            token: 'test-token',
        };
        const { rerender, result, unmount } = renderHook(useMentionCollaboratorSearch, {
            initialProps: { ...defaultOptions, ...options },
        });
        return {
            getSearchCallback: () => result.current,
            rerenderWith: (nextOptions: Partial<UseMentionCollaboratorSearchOptions>) =>
                rerender({ ...defaultOptions, ...nextOptions }),
            searchCollaborators: (searchTerm: string) => result.current(searchTerm),
            unmount,
        };
    };

    describe('fetching', () => {
        test('should fetch for an empty search term and map collaborators to user contacts', async () => {
            mockDispatch.mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('')).resolves.toEqual([
                { email: 'alice@box.com', id: 200, name: 'Alice', value: '200' },
            ]);
            expect(fetchCollaboratorsAction).toHaveBeenCalledWith('');
        });

        test('should not dispatch when fileId is missing', async () => {
            const { searchCollaborators } = renderSearchHook({ fileId: null });

            await expect(searchCollaborators('alice')).resolves.toEqual([]);
            expect(mockDispatch).not.toHaveBeenCalled();
        });

        test.each(['a', '😀'])('should only dispatch up to the maximum number of code points for "%s"', async character => {
            mockDispatch.mockResolvedValue(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();
            const maximumLengthSearchTerm = character.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH);

            await expect(searchCollaborators(maximumLengthSearchTerm)).resolves.toHaveLength(1);
            await expect(searchCollaborators(`${maximumLengthSearchTerm}${character}`)).resolves.toEqual([]);

            expect(fetchCollaboratorsAction).toHaveBeenCalledTimes(1);
            expect(fetchCollaboratorsAction).toHaveBeenCalledWith(maximumLengthSearchTerm);
        });

        test('should keep the same callback when rerendered with the same options', () => {
            const { getSearchCallback, rerenderWith } = renderSearchHook();
            const initialSearchCallback = getSearchCallback();

            rerenderWith({});

            expect(getSearchCallback()).toBe(initialSearchCallback);
        });

        test('should reject when the current request throws', async () => {
            const requestError = new Error('dispatch failed');
            mockDispatch.mockRejectedValueOnce(requestError);
            const { searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('alice')).rejects.toBe(requestError);
        });
    });

    describe('empty mention queries', () => {
        test('should skip longer search terms case-insensitively after a search returns no matches', async () => {
            mockDispatch.mockResolvedValueOnce(createFulfilledAction([]));
            const { searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('NoMatch')).resolves.toEqual([]);
            await expect(searchCollaborators('nomatching user')).resolves.toEqual([]);
            await expect(searchCollaborators('NOMATCH!')).resolves.toEqual([]);

            expect(fetchCollaboratorsAction).toHaveBeenCalledTimes(1);
        });

        test('should keep fetching after an empty search term returns no matches', async () => {
            mockDispatch
                .mockResolvedValueOnce(createFulfilledAction([]))
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('')).resolves.toEqual([]);
            await expect(searchCollaborators('alice')).resolves.toHaveLength(1);
        });

        test('should fetch a shorter search term and forget the empty query once it matches', async () => {
            mockDispatch
                .mockResolvedValueOnce(createFulfilledAction([]))
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]))
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('alix')).resolves.toEqual([]);
            await expect(searchCollaborators('ali')).resolves.toHaveLength(1);
            await expect(searchCollaborators('alix')).resolves.toHaveLength(1);
        });

        test('should widen the empty query when a shorter search term also returns no matches', async () => {
            mockDispatch.mockResolvedValue(createFulfilledAction([]));
            const { searchCollaborators } = renderSearchHook();

            await searchCollaborators('nomatch');
            await searchCollaborators('no');
            await expect(searchCollaborators('nothing')).resolves.toEqual([]);

            expect(fetchCollaboratorsAction).toHaveBeenCalledTimes(2);
        });

        test.each([
            ['failed', createRejectedAction(false)],
            ['aborted', createRejectedAction(true)],
            ['malformed', { payload: { entries: null }, type: 'FETCH_COLLABORATORS/fulfilled' }],
        ])('should keep fetching longer search terms after a %s response', async (_description, collaboratorsAction) => {
            mockDispatch
                .mockResolvedValueOnce(collaboratorsAction)
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('alice')).resolves.toEqual([]);
            await expect(searchCollaborators('alice s')).resolves.toHaveLength(1);
        });

        test.each([
            ['apiHost', { apiHost: 'https://api.example.com' }],
            ['fileId', { fileId: '67890' }],
            ['token', { token: 'updated-token' }],
        ])('should forget the empty query when %s changes', async (_optionName, nextOptions) => {
            mockDispatch
                .mockResolvedValueOnce(createFulfilledAction([]))
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { rerenderWith, searchCollaborators } = renderSearchHook();

            await expect(searchCollaborators('alice')).resolves.toEqual([]);
            rerenderWith(nextOptions);
            await expect(searchCollaborators('alice s')).resolves.toHaveLength(1);
        });
    });

    describe('superseded searches', () => {
        test('should abort the earlier search and settle it with the newer matches', async () => {
            const earlierRequest = createPendingRequest();
            const newerRequest = createPendingRequest();
            earlierRequest.abort.mockImplementation(() => earlierRequest.resolveRequest(createRejectedAction(true)));
            mockDispatch.mockReturnValueOnce(earlierRequest.request).mockReturnValueOnce(newerRequest.request);
            const { searchCollaborators } = renderSearchHook();
            const handleEarlierSettled = jest.fn();

            const earlierSearch = searchCollaborators('a');
            earlierSearch.then(handleEarlierSettled);
            const newerSearch = searchCollaborators('al');
            await new Promise(resolve => {
                setTimeout(resolve, 0);
            });

            expect(earlierRequest.abort).toHaveBeenCalledTimes(1);
            expect(handleEarlierSettled).not.toHaveBeenCalled();

            newerRequest.resolveRequest(createFulfilledAction([mockCollaborator]));

            await expect(newerSearch).resolves.toHaveLength(1);
            await expect(earlierSearch).resolves.toEqual(await newerSearch);
        });

        test('should settle the earlier search with the newer matches when the earlier request throws', async () => {
            const earlierRequest = createPendingRequest();
            mockDispatch
                .mockReturnValueOnce(earlierRequest.request)
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();

            const earlierSearch = searchCollaborators('a');
            const newerSearch = searchCollaborators('al');
            earlierRequest.rejectRequest(new Error('stale failure'));

            await expect(earlierSearch).resolves.toEqual(await newerSearch);
        });

        test('should keep the newer empty query when an earlier search matches late', async () => {
            const earlierRequest = createPendingRequest();
            mockDispatch
                .mockReturnValueOnce(earlierRequest.request)
                .mockResolvedValueOnce(createFulfilledAction([]));
            const { searchCollaborators } = renderSearchHook();

            const earlierSearch = searchCollaborators('a');
            await searchCollaborators('az');
            earlierRequest.resolveRequest(createFulfilledAction([mockCollaborator]));

            await expect(earlierSearch).resolves.toEqual([]);
            await expect(searchCollaborators('azx')).resolves.toEqual([]);
            expect(fetchCollaboratorsAction).toHaveBeenCalledTimes(2);
        });

        test('should not record an earlier search that returns no matches late', async () => {
            const earlierRequest = createPendingRequest();
            mockDispatch
                .mockReturnValueOnce(earlierRequest.request)
                .mockResolvedValue(createFulfilledAction([mockCollaborator]));
            const { searchCollaborators } = renderSearchHook();

            const earlierSearch = searchCollaborators('alix');
            await searchCollaborators('ali');
            earlierRequest.resolveRequest(createFulfilledAction([]));
            await earlierSearch;

            await expect(searchCollaborators('alix')).resolves.toHaveLength(1);
            expect(fetchCollaboratorsAction).toHaveBeenCalledTimes(3);
        });
    });

    describe('file changes and unmount', () => {
        test('should ignore a response from an earlier visit to the same file', async () => {
            const initialVisitRequest = createPendingRequest();
            mockDispatch
                .mockReturnValueOnce(initialVisitRequest.request)
                .mockResolvedValueOnce(createFulfilledAction([mockCollaborator]));
            const { rerenderWith, searchCollaborators } = renderSearchHook();

            const initialVisitSearch = searchCollaborators('alice');
            rerenderWith({ fileId: '67890' });
            rerenderWith({ fileId: '12345' });
            initialVisitRequest.resolveRequest(createFulfilledAction([]));

            expect(initialVisitRequest.abort).toHaveBeenCalledTimes(1);
            await expect(initialVisitSearch).resolves.toEqual([]);
            await expect(searchCollaborators('alice s')).resolves.toHaveLength(1);
        });

        test('should discard matches from the previous file', async () => {
            const previousFileRequest = createPendingRequest();
            mockDispatch.mockReturnValueOnce(previousFileRequest.request);
            const { rerenderWith, searchCollaborators } = renderSearchHook();

            const previousFileSearch = searchCollaborators('alice');
            rerenderWith({ fileId: '67890' });
            previousFileRequest.resolveRequest(createFulfilledAction([mockCollaborator]));

            await expect(previousFileSearch).resolves.toEqual([]);
        });

        test('should abort the pending request and resolve empty on unmount', async () => {
            const pendingRequest = createPendingRequest();
            mockDispatch.mockReturnValueOnce(pendingRequest.request);
            const { searchCollaborators, unmount } = renderSearchHook();

            const pendingSearch = searchCollaborators('alice');
            unmount();
            pendingRequest.resolveRequest(createFulfilledAction([mockCollaborator]));

            expect(pendingRequest.abort).toHaveBeenCalledTimes(1);
            await expect(pendingSearch).resolves.toEqual([]);
        });
    });
});

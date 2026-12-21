import API from '../../../api';
import {
    fetchCollaboratorsAction,
    isCollaboratorFilterTooLong,
    MAXIMUM_COLLABORATOR_FILTER_LENGTH,
} from '../actions';

import type { Collaborator } from '../../../@types';
import type { APICollection, APIError, CollaboratorsAPI } from '../../../api';

describe('store/users/actions', () => {
    const dispatch = jest.fn();
    const baseState = {
        options: {
            fileId: '12345',
        },
    };
    const getState = jest.fn().mockReturnValue(baseState);

    const mockCollaboratorsCollection: APICollection<Collaborator> = {
        entries: [{ id: '1', item: { id: '1', login: 'alice@box.com', name: 'Alice', type: 'user' }, name: 'Alice' }],
        limit: 25,
        next_marker: null,
        previous_marker: null,
    };

    type GetFileCollaboratorsMock = jest.Mock<Promise<void>, Parameters<CollaboratorsAPI['getFileCollaborators']>>;

    const createMockApi = (
        getFileCollaborators: GetFileCollaboratorsMock = jest.fn<
            Promise<void>,
            Parameters<CollaboratorsAPI['getFileCollaborators']>
        >((_fileId, resolve) => {
            resolve(mockCollaboratorsCollection);
            return Promise.resolve();
        }),
    ): {
        api: API;
        destroy: jest.Mock;
        getCollaboratorsAPI: jest.Mock;
        getFileCollaborators: GetFileCollaboratorsMock;
    } => {
        const destroy = jest.fn();
        const getCollaboratorsAPI = jest.fn(() => ({
            destroy,
            getFileCollaborators,
        }));
        return {
            api: { getCollaboratorsAPI } as unknown as API,
            destroy,
            getCollaboratorsAPI,
            getFileCollaborators,
        };
    };

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('isCollaboratorFilterTooLong', () => {
        test('should return false for empty string and terms up to 100 code points', () => {
            expect(isCollaboratorFilterTooLong('')).toBe(false);
            expect(isCollaboratorFilterTooLong('a'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH))).toBe(false);
            expect(isCollaboratorFilterTooLong('😀'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH))).toBe(false);
        });

        test('should return true for terms longer than 100 code points', () => {
            expect(isCollaboratorFilterTooLong('a'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH + 1))).toBe(true);
            expect(isCollaboratorFilterTooLong('😀'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH + 1))).toBe(true);
        });
    });

    describe('fetchCollaboratorsAction', () => {
        test('should fetch collaborators for an empty search string', async () => {
            const { api, getFileCollaborators } = createMockApi();

            const collaboratorsAction = await fetchCollaboratorsAction('')(dispatch, getState, { api });

            expect(getFileCollaborators).toHaveBeenCalledWith(
                '12345',
                expect.any(Function),
                expect.any(Function),
                {
                    filter_term: '',
                    include_groups: false,
                    include_uploader_collabs: false,
                },
            );
            expect(fetchCollaboratorsAction.fulfilled.match(collaboratorsAction)).toBe(true);
            expect(collaboratorsAction.payload).toEqual(mockCollaboratorsCollection);
        });

        test('should fetch collaborators for a 100-code-point search term', async () => {
            const { api, getFileCollaborators } = createMockApi();
            const maximumLengthEmojiSearchTerm = '😀'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH);

            const collaboratorsAction = await fetchCollaboratorsAction(maximumLengthEmojiSearchTerm)(
                dispatch,
                getState,
                { api },
            );

            expect(getFileCollaborators).toHaveBeenCalledWith(
                '12345',
                expect.any(Function),
                expect.any(Function),
                {
                    filter_term: maximumLengthEmojiSearchTerm,
                    include_groups: false,
                    include_uploader_collabs: false,
                },
            );
            expect(fetchCollaboratorsAction.fulfilled.match(collaboratorsAction)).toBe(true);
        });

        test('should return empty entries without calling the API when search term exceeds 100 code points', async () => {
            const { api, getCollaboratorsAPI, getFileCollaborators } = createMockApi();
            const overLengthSearchTerm = 'a'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH + 1);

            const collaboratorsAction = await fetchCollaboratorsAction(overLengthSearchTerm)(dispatch, getState, {
                api,
            });

            expect(getCollaboratorsAPI).not.toHaveBeenCalled();
            expect(getFileCollaborators).not.toHaveBeenCalled();
            expect(fetchCollaboratorsAction.fulfilled.match(collaboratorsAction)).toBe(true);
            expect(collaboratorsAction.payload).toEqual({
                entries: [],
                limit: 0,
                next_marker: null,
                previous_marker: null,
            });
        });

        test('should return empty entries without calling the API for 101 multi-byte code points', async () => {
            const { api, getCollaboratorsAPI } = createMockApi();
            const overLengthEmojiSearchTerm = '😀'.repeat(MAXIMUM_COLLABORATOR_FILTER_LENGTH + 1);

            const collaboratorsAction = await fetchCollaboratorsAction(overLengthEmojiSearchTerm)(dispatch, getState, {
                api,
            });

            expect(getCollaboratorsAPI).not.toHaveBeenCalled();
            expect(fetchCollaboratorsAction.fulfilled.match(collaboratorsAction)).toBe(true);
            expect(collaboratorsAction.payload).toEqual({
                entries: [],
                limit: 0,
                next_marker: null,
                previous_marker: null,
            });
        });

        test('should reject when getFileCollaborators invokes the error callback', async () => {
            const apiError: APIError = {
                code: 'internal_server_error',
                context_info: null,
                help_url: '',
                message: 'Server error',
                request_id: 'request-1',
                status: 500,
                type: 'error',
            };
            const { api } = createMockApi(
                jest.fn<Promise<void>, Parameters<CollaboratorsAPI['getFileCollaborators']>>(
                    (_fileId, _resolve, reject) => {
                        reject(apiError);
                        return Promise.resolve();
                    },
                ),
            );

            const collaboratorsAction = await fetchCollaboratorsAction('alice')(dispatch, getState, { api });

            expect(fetchCollaboratorsAction.rejected.match(collaboratorsAction)).toBe(true);
            if (fetchCollaboratorsAction.rejected.match(collaboratorsAction)) {
                expect(collaboratorsAction.error.message).toBe('Server error');
            }
        });

        test('should destroy the API client when aborted', async () => {
            const { api, destroy } = createMockApi(jest.fn());

            const collaboratorsRequest = fetchCollaboratorsAction('alice')(dispatch, getState, { api });
            collaboratorsRequest.abort();
            const collaboratorsAction = await collaboratorsRequest;

            expect(destroy).toHaveBeenCalledTimes(1);
            expect(collaboratorsAction.meta).toMatchObject({ aborted: true });
        });
    });
});

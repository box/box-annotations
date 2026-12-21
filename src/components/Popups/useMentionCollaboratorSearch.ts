import React from 'react';

import type { UserContactType } from '@box/user-selector';

import { collaboratorToUserContact } from '../../adapters/threadedAnnotationsAdapters';
import { fetchCollaboratorsAction, isCollaboratorFilterTooLong } from '../../store/users/actions';

import type { Token } from '../../@types';
import type { AppThunkDispatch } from '../../store/types';

type MentionSearchScope = {
    apiHost: string;
    fileId: string;
    token: Token;
};

type EmptyMentionQueryTracker = {
    clearEmptyMentionQuery: () => void;
    hasNoMatches: (scope: MentionSearchScope, searchTerm: string) => boolean;
    recordEmptyMentionQuery: (scope: MentionSearchScope, searchTerm: string) => void;
};

type PendingMentionRequest = {
    abort?: (reason?: string) => void;
};

export type UseMentionCollaboratorSearchOptions = {
    apiHost: string;
    dispatch: AppThunkDispatch;
    fileId: string | null;
    token: Token;
};

const isSameSearchScope = (firstScope: MentionSearchScope, secondScope: MentionSearchScope): boolean =>
    firstScope.apiHost === secondScope.apiHost &&
    firstScope.fileId === secondScope.fileId &&
    firstScope.token === secondScope.token;

const createEmptyMentionQueryTracker = (): EmptyMentionQueryTracker => {
    let emptyMentionQuery: { normalizedSearchTerm: string; scope: MentionSearchScope } | null = null;

    return {
        clearEmptyMentionQuery: () => {
            emptyMentionQuery = null;
        },
        // Skips terms that extend one with no matches. filter_term matches prefixes and ignores case,
        // so a longer term cannot match either.
        hasNoMatches: (scope: MentionSearchScope, searchTerm: string) =>
            emptyMentionQuery !== null &&
            isSameSearchScope(emptyMentionQuery.scope, scope) &&
            searchTerm.toLowerCase().startsWith(emptyMentionQuery.normalizedSearchTerm),
        recordEmptyMentionQuery: (scope: MentionSearchScope, searchTerm: string) => {
            const normalizedSearchTerm = searchTerm.toLowerCase();
            if (scope.fileId.length === 0 || normalizedSearchTerm.length === 0) {
                return;
            }
            emptyMentionQuery = { normalizedSearchTerm, scope };
        },
    };
};

const useMentionCollaboratorSearch = ({
    apiHost,
    dispatch,
    fileId,
    token,
}: UseMentionCollaboratorSearchOptions): ((searchTerm: string) => Promise<UserContactType[]>) => {
    const [emptyMentionQueryTracker] = React.useState(createEmptyMentionQueryTracker);
    const scopeRef = React.useRef({ apiHost, fileId, token });
    scopeRef.current = { apiHost, fileId, token };
    const latestRequestPromiseRef = React.useRef<Promise<UserContactType[]> | null>(null);
    const mentionRequestIdRef = React.useRef(0);
    const pendingMentionRequestRef = React.useRef<PendingMentionRequest | null>(null);

    React.useEffect(() => {
        emptyMentionQueryTracker.clearEmptyMentionQuery();
        mentionRequestIdRef.current += 1;
        latestRequestPromiseRef.current = null;
        pendingMentionRequestRef.current?.abort?.();
        pendingMentionRequestRef.current = null;
        return () => {
            mentionRequestIdRef.current += 1;
            latestRequestPromiseRef.current = null;
            pendingMentionRequestRef.current?.abort?.();
            pendingMentionRequestRef.current = null;
        };
    }, [apiHost, emptyMentionQueryTracker, fileId, token]);

    return React.useCallback(
        (searchTerm: string): Promise<UserContactType[]> => {
            mentionRequestIdRef.current += 1;
            const mentionRequestId = mentionRequestIdRef.current;
            pendingMentionRequestRef.current?.abort?.();
            pendingMentionRequestRef.current = null;

            const searchPromise = (async (): Promise<UserContactType[]> => {
                if (!fileId || isCollaboratorFilterTooLong(searchTerm)) {
                    return [];
                }

                const searchScope: MentionSearchScope = {
                    apiHost,
                    fileId,
                    token,
                };

                if (emptyMentionQueryTracker.hasNoMatches(searchScope, searchTerm)) {
                    return [];
                }

                const collaboratorsRequest = dispatch(fetchCollaboratorsAction(searchTerm));
                pendingMentionRequestRef.current = collaboratorsRequest;
                let collaboratorsAction: Awaited<typeof collaboratorsRequest>;
                try {
                    collaboratorsAction = await collaboratorsRequest;
                } catch (error) {
                    if (mentionRequestId !== mentionRequestIdRef.current) {
                        return latestRequestPromiseRef.current ?? [];
                    }
                    throw error;
                } finally {
                    if (pendingMentionRequestRef.current === collaboratorsRequest) {
                        pendingMentionRequestRef.current = null;
                    }
                }

                const hasScopeChanged =
                    scopeRef.current.fileId !== searchScope.fileId ||
                    scopeRef.current.apiHost !== searchScope.apiHost ||
                    scopeRef.current.token !== searchScope.token;

                if (hasScopeChanged) {
                    return [];
                }

                // Superseded searches settle with the newest search's matches, because the selector shows
                // its no-results message for any empty array, even while a newer search is loading.
                if (mentionRequestId !== mentionRequestIdRef.current) {
                    return latestRequestPromiseRef.current ?? [];
                }

                if (fetchCollaboratorsAction.fulfilled.match(collaboratorsAction)) {
                    const collaboratorEntries = collaboratorsAction.payload?.entries;
                    if (!Array.isArray(collaboratorEntries)) {
                        return [];
                    }
                    if (collaboratorEntries.length === 0) {
                        emptyMentionQueryTracker.recordEmptyMentionQuery(searchScope, searchTerm);
                        return [];
                    }

                    emptyMentionQueryTracker.clearEmptyMentionQuery();
                    return collaboratorEntries.map(collaboratorToUserContact);
                }

                return [];
            })();

            latestRequestPromiseRef.current = searchPromise;
            return searchPromise;
        },
        [apiHost, dispatch, emptyMentionQueryTracker, fileId, token],
    );
};

export default useMentionCollaboratorSearch;

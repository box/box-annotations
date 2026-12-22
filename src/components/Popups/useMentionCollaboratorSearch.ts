import React from 'react';

import type { UserContactType } from '@box/user-selector';

import { collaboratorToUserContact } from '../../adapters/threadedAnnotationsAdapters';
import { fetchCollaboratorsAction, isCollaboratorFilterTooLong } from '../../store/users/actions';

import type { Token } from '../../@types';
import type { AppThunkDispatch } from '../../store/types';

export const UNMATCHED_MENTION_SEARCH_EXPIRY_MILLISECONDS = 60000;

type MentionSearchScope = {
    apiHost: string;
    fileId: string;
    token: Token;
};

type UnmatchedMentionSearch = {
    normalizedSearchTerm: string;
    recordedAtMilliseconds: number;
    scope: MentionSearchScope;
};

type UnmatchedMentionSearchTracker = {
    clearUnmatchedMentionSearch: () => void;
    hasNoMatches: (scope: MentionSearchScope, searchTerm: string) => boolean;
    recordUnmatchedMentionSearch: (scope: MentionSearchScope, searchTerm: string) => void;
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

const createUnmatchedMentionSearchTracker = (): UnmatchedMentionSearchTracker => {
    let unmatchedMentionSearch: UnmatchedMentionSearch | null = null;

    return {
        clearUnmatchedMentionSearch: () => {
            unmatchedMentionSearch = null;
        },
        // Skips terms that extend one with no matches, since filter_term matches prefixes and ignores case.
        // The skip expires because someone can be added to the file while the popup is open.
        hasNoMatches: (scope: MentionSearchScope, searchTerm: string) =>
            unmatchedMentionSearch !== null &&
            Date.now() - unmatchedMentionSearch.recordedAtMilliseconds < UNMATCHED_MENTION_SEARCH_EXPIRY_MILLISECONDS &&
            isSameSearchScope(unmatchedMentionSearch.scope, scope) &&
            searchTerm.toLowerCase().startsWith(unmatchedMentionSearch.normalizedSearchTerm),
        recordUnmatchedMentionSearch: (scope: MentionSearchScope, searchTerm: string) => {
            const normalizedSearchTerm = searchTerm.toLowerCase();
            if (scope.fileId.length === 0 || normalizedSearchTerm.length === 0) {
                return;
            }
            unmatchedMentionSearch = { normalizedSearchTerm, recordedAtMilliseconds: Date.now(), scope };
        },
    };
};

const useMentionCollaboratorSearch = ({
    apiHost,
    dispatch,
    fileId,
    token,
}: UseMentionCollaboratorSearchOptions): ((searchTerm: string) => Promise<UserContactType[]>) => {
    const [unmatchedMentionSearchTracker] = React.useState(createUnmatchedMentionSearchTracker);
    const scopeRef = React.useRef({ apiHost, fileId, token });
    scopeRef.current = { apiHost, fileId, token };
    const latestSearchPromiseRef = React.useRef<Promise<UserContactType[]> | null>(null);
    const latestMentionSearchIdRef = React.useRef(0);
    const pendingMentionRequestRef = React.useRef<PendingMentionRequest | null>(null);

    React.useEffect(() => {
        unmatchedMentionSearchTracker.clearUnmatchedMentionSearch();
        latestMentionSearchIdRef.current += 1;
        latestSearchPromiseRef.current = null;
        pendingMentionRequestRef.current?.abort?.();
        pendingMentionRequestRef.current = null;
        return () => {
            latestMentionSearchIdRef.current += 1;
            latestSearchPromiseRef.current = null;
            pendingMentionRequestRef.current?.abort?.();
            pendingMentionRequestRef.current = null;
        };
    }, [apiHost, fileId, token, unmatchedMentionSearchTracker]);

    return React.useCallback(
        (searchTerm: string): Promise<UserContactType[]> => {
            latestMentionSearchIdRef.current += 1;
            const mentionSearchId = latestMentionSearchIdRef.current;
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

                if (unmatchedMentionSearchTracker.hasNoMatches(searchScope, searchTerm)) {
                    return [];
                }

                const collaboratorsRequest = dispatch(fetchCollaboratorsAction(searchTerm));
                pendingMentionRequestRef.current = collaboratorsRequest;
                let collaboratorsAction: Awaited<typeof collaboratorsRequest>;
                try {
                    collaboratorsAction = await collaboratorsRequest;
                } catch (error) {
                    if (mentionSearchId !== latestMentionSearchIdRef.current) {
                        return latestSearchPromiseRef.current ?? [];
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
                if (mentionSearchId !== latestMentionSearchIdRef.current) {
                    return latestSearchPromiseRef.current ?? [];
                }

                if (fetchCollaboratorsAction.fulfilled.match(collaboratorsAction)) {
                    const collaboratorEntries = collaboratorsAction.payload?.entries;
                    if (!Array.isArray(collaboratorEntries)) {
                        return [];
                    }
                    if (collaboratorEntries.length === 0) {
                        unmatchedMentionSearchTracker.recordUnmatchedMentionSearch(searchScope, searchTerm);
                        return [];
                    }

                    unmatchedMentionSearchTracker.clearUnmatchedMentionSearch();
                    return collaboratorEntries.map(collaboratorToUserContact);
                }

                return [];
            })();

            latestSearchPromiseRef.current = searchPromise;
            return searchPromise;
        },
        [apiHost, dispatch, fileId, token, unmatchedMentionSearchTracker],
    );
};

export default useMentionCollaboratorSearch;

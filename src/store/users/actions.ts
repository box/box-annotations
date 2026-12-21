import { createAsyncThunk } from '@reduxjs/toolkit';
import { APICollection } from '../../api';
import { AppThunkAPI } from '../types';
import { Collaborator } from '../../@types';
import { getFileId } from '../options';

// Skips searches that cannot match: no user name or email has more Unicode code points than this.
// Group names can be longer, so the limit only holds while include_groups is false.
export const MAXIMUM_COLLABORATOR_FILTER_LENGTH = 100;

export const isCollaboratorFilterTooLong = (searchString: string): boolean => {
    if (searchString.length <= MAXIMUM_COLLABORATOR_FILTER_LENGTH) {
        return false;
    }
    if (searchString.length > MAXIMUM_COLLABORATOR_FILTER_LENGTH * 2) {
        return true;
    }
    return Array.from(searchString).length > MAXIMUM_COLLABORATOR_FILTER_LENGTH;
};

export const fetchCollaboratorsAction = createAsyncThunk<APICollection<Collaborator>, string, AppThunkAPI>(
    'FETCH_COLLABORATORS',
    async (searchString = '', { extra, getState, signal }) => {
        if (isCollaboratorFilterTooLong(searchString)) {
            return {
                entries: [],
                limit: 0,
                next_marker: null,
                previous_marker: null,
            };
        }

        // Create a new client for each request
        const client = extra.api.getCollaboratorsAPI();
        const state = getState();
        const fileId = getFileId(state);

        // Destroy the client if action's abort method is invoked
        signal.addEventListener('abort', () => {
            client.destroy();
        });

        // Wrap the client request in a promise to allow it to be returned and cancelled
        return new Promise<APICollection<Collaborator>>((resolve, reject) => {
            client.getFileCollaborators(fileId, resolve, reject, {
                filter_term: searchString,
                include_groups: false,
                include_uploader_collabs: false,
            });
        });
    },
);

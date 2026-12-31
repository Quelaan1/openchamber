import { z } from 'zod';

import type { JsonValue } from '@/lib/opencode/model';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { runtimeFetch } from './runtime-fetch';

const errorSchema = z.object({ error: z.string().min(1) }).catch({ error: '' });
async function postAboutPage(path: string, input: { sessionId: string; callId: string }, failure: string): Promise<void> {
    const response = await runtimeFetch(path, {
        directory: useSessionUIStore.getState().getDirectoryForSession(input.sessionId),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
    });
    if (response.ok) return;
    const payload = errorSchema.parse(await response.json().catch(() => null));
    throw new Error(payload.error || `${failure} (${response.status})`);
}

export const answerRenderedPage = (input: {
    sessionId: string;
    callId: string;
} & ({ summary: string; data: JsonValue } | { notDrawn: string[] } | { drawn: true } | { declined: true })): Promise<void> => (
    postAboutPage('/api/openchamber/render/answer', input, 'The answer was not delivered')
);

export const moveQuestion = (input: { sessionId: string; callId: string; later: boolean }): Promise<void> => (
    postAboutPage('/api/openchamber/render/later', input, 'The question was not moved')
);

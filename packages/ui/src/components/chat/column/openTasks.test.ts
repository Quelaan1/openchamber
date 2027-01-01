import { expect, test } from 'bun:test';
import { placeTask } from './openTasks';
import type { LeadChild, TrackState } from './leadTracks';
import type { DirectionPreview } from './useOverview';

const task = (extra: Partial<DirectionPreview> = {}, activeAgents = 0): DirectionPreview => ({
  id: 'app', title: 'App', goal: null, line: 'Built', state: 'active', results: [], closedAt: null, updatedAt: 20,
  sessions: [{ sessionId: 'ses_child', title: null }],
  stats: { agents: 1, activeAgents, activeMs: 0, tokens: null, cost: null,
    coverage: { agents: 'complete', activeAgents: 'complete', activeMs: 'complete', tokens: 'unknown', cost: 'unknown' } },
  ...extra,
});
const child = (state: TrackState): ReadonlyMap<string, LeadChild> => new Map([['ses_child', { state, session: {
  id: 'ses_child', projectID: 'p', directory: '/repo', title: 'Child', cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 },
} }]]);
const none: ReadonlyMap<string, LeadChild> = new Map();
const group = (item: DirectionPreview, children = none, leadWorking = false) => placeTask(item, children, leadWorking, 100).group;

test('a task stands where the facts put it: live agents first, then its time, then what it waits for', () => {
  expect(group(task({ startsAt: 200, waitsFor: 'Apple' }, 1))).toBe('working');
  expect(group(task({ startsAt: 200, waitsFor: 'Apple' }))).toBe('scheduled');
  expect(group(task({ startsAt: 50, waitsFor: 'Apple' }), none, true)).toBe('waiting');
  expect(group(task({ startsAt: 50 }))).toBe('stopped');
  expect(group(task(), none, true)).toBe('working');
  expect(placeTask(task(), child({ kind: 'waiting', waitingFor: 'CI run', at: 0, minutes: 20 }), false, 100)).toMatchObject({ group: 'waiting', waitsFor: 'CI run' });
});

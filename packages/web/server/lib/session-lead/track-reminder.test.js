import { expect, it, vi } from 'vitest';
import { createTrackReminder, staleTracks, TRACK_REMINDER_SOURCE } from './track-reminder.js';

const HOUR = 60 * 60_000;
const NOW = 100 * HOUR;
const SAVED = NOW - HOUR;
const track = (extra) => ({ id: 'a', title: 'App', line: 'Built', ...extra });
const member = (state, at, trackId = 'a') => ({ sessionId: 'ses_child', trackId, state, lastReport: at ? { state: 'done', at, summary: '' } : null });
const reasons = (item, members = [], squads = [], updatedAt = SAVED) => (
  staleTracks({ tracks: [item], updatedAt }, { complete: true, members, squads }, new Map([['a', updatedAt]]), NOW).map(({ reason }) => reason)
);

it('finds the open tasks whose place in the list is no longer true', () => {
  expect(reasons(track())).toEqual([expect.stringContaining('names no start time')]);
  expect(reasons(track({ startsAt: NOW - 1 }))).toEqual([expect.stringContaining('start time has passed')]);
  expect(reasons(track({ waitsFor: 'Apple' }), [member('done', NOW - 1)])).toEqual([expect.stringContaining('reported since')]);
  expect(reasons(track({ waitsFor: 'Apple' }), [member('working', NOW - 1)], [], NOW - 3 * HOUR)).toEqual([expect.stringContaining('over two hours')]);
});

it('leaves a task alone while it is worked on, scheduled, or waiting with nothing new', () => {
  expect(reasons(track(), [member('working')])).toEqual([]);
  expect(reasons(track({ sessionId: 'ses_child' }), [member('waiting', 0, null)])).toEqual([]);
  expect(reasons(track({ poolIds: ['pool_1'] }), [], [{ squadId: 'squad_1', running: 0, queued: 2 }])).toEqual([]);
  expect(reasons(track({ startsAt: NOW + 1 }))).toEqual([]);
  expect(reasons(track({ waitsFor: 'Apple' }), [member('done', SAVED - 1)], [], NOW - 50 * HOUR)).toEqual([expect.stringContaining('reported since')]);
  expect(reasons(track({ waitsFor: 'Apple' }), [], [], NOW - 50 * HOUR)).toEqual([]);
});

it('reminds a lead once for each state, never after an interrupted turn, and not in answer to its own reminder', async () => {
  const synthetic = vi.fn(async () => ({}));
  let outcome = 'interrupted';
  let saved = SAVED;
  let turn = 0;
  const list = vi.fn(async () => ({ data: [{ id: `end-${turn}`, type: 'idle', outcome }] }));
  const readTeam = vi.fn(async () => ({ complete: true, members: [], squads: [] }));
  const reminder = createTrackReminder({
    client: () => ({ message: { list }, session: { get: async () => ({ time: {} }), synthetic } }),
    directoryOf: async () => '/repo', readArchiveOverlay: async () => ({}), readTeam, eligible: (id) => id === 'ses_lead',
    savedAt: () => new Map([['a', saved]]),
    readSessionMetadata: async () => ({ openchamber: { lead: { at: 1, digest: { questions: [], tracks: [track()], news: [], suggestions: [], updatedAt: saved } } } }),
  });
  const idle = async () => {
    turn += 1;
    reminder.idle('ses_lead');
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  };
  reminder.idle('ses_other');
  await idle();
  expect(readTeam).toHaveBeenCalledTimes(1);
  expect(synthetic).not.toHaveBeenCalled();
  outcome = 'succeeded';
  await idle();
  expect(synthetic).toHaveBeenCalledTimes(1);
  expect(synthetic.mock.calls[0][0]).toMatchObject({ sessionID: 'ses_lead', resume: true, metadata: { source: TRACK_REMINDER_SOURCE }, text: expect.stringContaining('a (App)') });
  saved += 1;
  await idle();
  expect(synthetic).toHaveBeenCalledTimes(1);
  await idle();
  expect(synthetic).toHaveBeenCalledTimes(2);
  await idle();
  await idle();
  expect(synthetic).toHaveBeenCalledTimes(2);
  reminder.stop();
});

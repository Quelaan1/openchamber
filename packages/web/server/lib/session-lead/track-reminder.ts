import { z } from 'zod';
import type { SessionClient } from '../openchamber-sessions/opencode-client-contract.js';
import type { SessionMetadata } from '../openchamber-sessions/session-metadata-store.js';
import { storedId } from '../pools/names.js';
import type { ArchiveOverlay } from '../session-index/index.js';
import { openDigest, readLead, type LeadDigest, type LeadTrack } from './metadata.js';
import { sendReminder } from './publish-reminder.js';
import type { createTeamStatus } from './team-status.js';

export const TRACK_REMINDER_SOURCE = 'openchamber-track-reminder';
const REVIEW_AFTER_MS = 2 * 60 * 60_000;

type TeamStatus = Awaited<ReturnType<ReturnType<typeof createTeamStatus>>>;
type Team = {
  complete: boolean;
  members: Pick<TeamStatus['members'][number], 'sessionId' | 'trackId' | 'state' | 'lastReport'>[];
  squads: Pick<TeamStatus['squads'][number], 'squadId' | 'running' | 'queued'>[];
};
interface StaleTrack { track: LeadTrack; reason: string; key: string }

const ON_IT = new Set(['working', 'waiting', 'blocked', 'unknown']);
const turnEnds = z.array(z.object({
  id: z.string(), type: z.string(), outcome: z.string().optional(), time: z.object({ created: z.number().optional() }).optional(),
}));

export const staleTracks = ({ tracks, updatedAt }: Pick<LeadDigest, 'tracks' | 'updatedAt'>, { members, squads }: Team, savedAt: ReadonlyMap<string, number>, now: number): StaleTrack[] => {
  const unreviewed = now - updatedAt > REVIEW_AFTER_MS && members.some(({ lastReport }) => (lastReport?.at ?? 0) > updatedAt);
  return tracks.flatMap((track) => {
    const saved = savedAt.get(track.id) ?? updatedAt;
    const linked = new Set([track.sessionId, ...track.sessionIds ?? []]);
    const crew = members.filter(({ trackId, sessionId }) => (trackId === null ? linked.has(sessionId) : trackId === track.id));
    const pools = new Set(track.poolIds);
    const onIt = crew.some(({ state }) => ON_IT.has(state))
      || squads.some(({ squadId, running, queued }) => pools.has(storedId(squadId)) && running + queued > 0);
    const reported = Math.max(0, ...crew.map(({ lastReport }) => lastReport?.at ?? 0));
    const reason = (() => {
      if (!onIt && reported > saved) return 'its agent has reported since you last updated it, and nobody works on it now';
      if (!onIt && track.startsAt !== undefined && track.startsAt <= now) return 'its start time has passed, and nobody works on it';
      if (!onIt && track.startsAt === undefined && !track.waitsFor) return 'nobody works on it, and it names no start time and nothing it waits for';
      if (unreviewed) return 'you have not updated the list for over two hours, and agents have reported since';
      return null;
    })();
    return reason ? [{ track, reason, key: JSON.stringify([track.id, saved, reason]) }] : [];
  });
};

export const trackReminderText = (stale: readonly StaleTrack[]) => [
  `The user reads these open tasks in the Overview, and they may no longer be true:\n${stale.map(({ track, reason }) => `- ${track.id} (${track.title}): ${reason}.`).join('\n')}`,
  'Correct them in one lead.digest call. Goal met: { id, close: true, line, results }, also when only a later routine check remains. Goes on at a set time: startsAt. Goes on when something outside happens: waitsFor, naming it. Work you can go on with: start it now with directionId. Then end the turn with one line. This reminder comes once for each state of a task.',
].join('\n\n');

interface Options {
  client: (directory: string) => SessionClient;
  directoryOf: (id: string) => Promise<string | null>;
  readSessionMetadata: (sessionId: string, options: { directory: string }) => Promise<SessionMetadata | null | undefined>;
  readArchiveOverlay: () => Promise<ArchiveOverlay>;
  readTeam: (owner: string, digest?: LeadDigest) => Promise<Team>;
  savedAt: (owner: string) => ReadonlyMap<string, number>;
  eligible: (owner: string) => boolean;
}

export function createTrackReminder({ client, directoryOf, readSessionMetadata, readArchiveOverlay, readTeam, savedAt, eligible }: Options) {
  const stop = new AbortController();
  const running = new Set<string>();
  const reminded = new Map<string, Set<string>>();
  const correcting = new Set<string>();
  const check = async (owner: string) => {
    const directory = await directoryOf(owner);
    if (!directory) return;
    const lead = readLead(await readSessionMetadata(owner, { directory }));
    const digest = lead && openDigest(lead);
    if (!digest?.tracks.length) return;
    const team = await readTeam(owner, digest);
    if (!team.complete || stop.signal.aborted) return;
    const stale = staleTracks(digest, team, savedAt(owner), Date.now());
    const known = reminded.get(owner);
    const fresh = stale.filter(({ key }) => !known?.has(key));
    if (!fresh.length) return;
    const page = await client(directory).message.list({ sessionID: owner, limit: 5, order: 'desc' }, { signal: stop.signal });
    const end = turnEnds.parse(page.data).find(({ type }) => type === 'idle');
    if (end?.outcome !== 'succeeded') return;
    await sendReminder({ client, readArchiveOverlay }, TRACK_REMINDER_SOURCE, owner, directory, end, trackReminderText(fresh), stop.signal);
    reminded.set(owner, new Set(stale.map(({ key }) => key)));
    correcting.add(owner);
  };
  const idle = (owner: string) => {
    if (!eligible(owner) || running.has(owner) || correcting.delete(owner)) return;
    running.add(owner);
    void check(owner).catch(() => {
      if (!stop.signal.aborted) console.warn('[session-lead] Could not check the open tasks of a lead');
    }).finally(() => running.delete(owner));
  };
  return { idle, stop: () => stop.abort() };
}

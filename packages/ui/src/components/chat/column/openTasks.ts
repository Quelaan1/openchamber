import type { LeadChild } from './leadTracks';
import type { DirectionPreview } from './useOverview';

export const TASK_GROUPS = ['working', 'scheduled', 'waiting', 'stopped'] as const;
export type TaskGroup = typeof TASK_GROUPS[number];
export type OpenTask = { item: DirectionPreview; group: TaskGroup; waitsFor: string | undefined };

export function placeTask(item: DirectionPreview, children: ReadonlyMap<string, LeadChild>, leadWorking: boolean, now: number): OpenTask {
  const states = item.sessions.flatMap(({ sessionId }) => children.get(sessionId)?.state ?? []);
  const wait = states.find((state) => state.kind === 'waiting');
  const waitsFor = item.waitsFor?.trim() || wait?.waitingFor;
  const group = (): TaskGroup => {
    if (item.stats.activeAgents > 0 || states.some(({ kind }) => kind === 'working')) return 'working';
    if (item.startsAt && item.startsAt > now) return 'scheduled';
    if (waitsFor || wait) return 'waiting';
    return leadWorking ? 'working' : 'stopped';
  };
  return { item, group: group(), waitsFor };
}

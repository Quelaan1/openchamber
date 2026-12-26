import type { GlobalMessageStreamHub } from '../event-stream/global-hub.js';
import type { TranslatedEvent } from '../event-stream/translate-v2.js';
import { isRecord } from '../shared/guards.js';
import type { UpstreamSessionList } from '../upstreams/session-index.js';
import type { NodeSessions } from './sessions.js';
import { upstreamKeyOfNode } from './sessions.js';

export type MachineLeadNews = { remoteKey: string } & ({ records: UpstreamSessionList['records'] } | { events: TranslatedEvent[] });

interface ListRead {
  timer?: ReturnType<typeof setTimeout>;
}

const READ_AGAIN_MS = [10_000, 30_000, 60_000];

const listeners = new Set<(news: MachineLeadNews) => void>();
export const subscribeMachineLeads = (listener: (news: MachineLeadNews) => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const followMachineLeads = (hub: Pick<GlobalMessageStreamHub, 'subscribeEvent'>, sessions: Pick<NodeSessions, 'index' | 'invalidate' | 'readFully'>) => {
  const reads = new Map<string, ListRead>();
  const read = async (nodeId: string, attempt = 0) => {
    clearTimeout(reads.get(nodeId)?.timer);
    const current: ListRead = {};
    reads.set(nodeId, current);
    const isRead = await sessions.readFully(nodeId).catch(() => false);
    const delay = READ_AGAIN_MS[attempt];
    if (reads.get(nodeId) !== current) return;
    if (isRead || delay === undefined) reads.delete(nodeId);
    else current.timer = setTimeout(() => { void read(nodeId, attempt + 1); }, delay).unref();
  };
  const unsubscribe = hub.subscribeEvent(({ nodeId, payload, translated }) => {
    if (!nodeId) return;
    const remoteKey = upstreamKeyOfNode(nodeId);
    const tell = (news: MachineLeadNews) => { for (const listener of listeners) listener(news); };
    if (!isRecord(payload) || payload.type !== 'openchamber:node-stream' || !isRecord(payload.properties)) {
      tell({ remoteKey, events: translated() });
      return;
    }
    if (payload.properties.state === 'connected') {
      sessions.invalidate(nodeId);
      void read(nodeId);
    }
    if (payload.properties.state === 'list') tell({ remoteKey, records: sessions.index.snapshot().find(({ key }) => key === remoteKey)?.records ?? [] });
  }, { remotes: true });
  return () => {
    unsubscribe();
    for (const { timer } of reads.values()) clearTimeout(timer);
    reads.clear();
  };
};

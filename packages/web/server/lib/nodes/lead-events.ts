import type { GlobalMessageStreamHub } from '../event-stream/global-hub.js';
import type { TranslatedEvent } from '../event-stream/translate-v2.js';
import { isRecord } from '../shared/guards.js';
import type { UpstreamSessionList } from '../upstreams/session-index.js';
import type { NodeSessions } from './sessions.js';
import { upstreamKeyOfNode } from './sessions.js';

export type MachineLeadNews = { remoteKey: string } & ({ records: UpstreamSessionList['records'] } | { events: TranslatedEvent[] });

const listeners = new Set<(news: MachineLeadNews) => void>();
export const subscribeMachineLeads = (listener: (news: MachineLeadNews) => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const followMachineLeads = (hub: Pick<GlobalMessageStreamHub, 'subscribeEvent'>, sessions: Pick<NodeSessions, 'index' | 'invalidate' | 'mergeSessionList'>) => (
  hub.subscribeEvent(({ nodeId, payload, translated }) => {
    if (!nodeId) return;
    const remoteKey = upstreamKeyOfNode(nodeId);
    const tell = (news: MachineLeadNews) => { for (const listener of listeners) listener(news); };
    if (!isRecord(payload) || payload.type !== 'openchamber:node-stream' || !isRecord(payload.properties)) {
      tell({ remoteKey, events: translated() });
      return;
    }
    if (payload.properties.state === 'connected') {
      sessions.invalidate(nodeId);
      void sessions.mergeSessionList([], 0, nodeId).catch(() => undefined);
    }
    if (payload.properties.state === 'list') tell({ remoteKey, records: sessions.index.snapshot().find(({ key }) => key === remoteKey)?.records ?? [] });
  }, { remotes: true })
);

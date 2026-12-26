import type { MetadataDecider } from '../openchamber-sessions/session-metadata-store.js';
import type { SessionIndex } from '../session-index/index.js';
import { isOwnOriginClient } from '../upstreams/own-origin.js';
import type { LeadQuestionAccess } from './lead-question-notice.js';

interface LeadQuestionAccessSources {
  index: () => Pick<SessionIndex, 'isOpenLead'>;
  updateHere: (sessionId: string, decide: MetadataDecider) => Promise<{ changed: boolean }>;
  updateOnMachine: (remoteKey: string, sessionId: string, decide: MetadataDecider) => Promise<{ changed: boolean }>;
  subscribeMachineLeads: LeadQuestionAccess['subscribeMachineLeads'];
  desktopNotifies: boolean;
  streams: Iterable<object>[];
  sockets: { size: number };
  push: { hasPushSubscriptions: () => Promise<boolean> };
  apns: { hasPushDevices: () => Promise<boolean> };
  channels: { hasAccount: () => Promise<boolean> };
}

export const createLeadQuestionAccess = ({
  index, updateHere, updateOnMachine, subscribeMachineLeads, desktopNotifies, streams, sockets, push, apns, channels,
}: LeadQuestionAccessSources): LeadQuestionAccess => {
  const clients = () => streams.flatMap((stream) => [...stream]);
  const isWindowOpen = () => desktopNotifies || sockets.size > 0 || clients().some((client) => !isOwnOriginClient(client));
  return {
    subscribeMachineLeads,
    isOpenLeadHere: (sessionId) => index().isOpenLead(sessionId),
    updateMetadata: (sessionId, remoteKey, decide) => (remoteKey === null ? updateHere(sessionId, decide) : updateOnMachine(remoteKey, sessionId, decide)),
    isHubWatching: () => clients().some(isOwnOriginClient),
    canReachAnyone: async (nativeEnabled) => (nativeEnabled && isWindowOpen())
      || await push.hasPushSubscriptions() || await apns.hasPushDevices() || await channels.hasAccount(),
  };
};

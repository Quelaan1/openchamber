import { toast } from '@/components/ui';
import { isVSCodeRuntime } from '@/lib/desktop';
import { requestGuestPageLeave } from '@/lib/guests/page-dirty';
import { captureGuestPromptSelection } from '@/lib/guests/start-session';
import type { I18nKey, I18nParams } from '@/lib/i18n';
import { probeFolder } from '@/lib/locations/folderPresence';
import { upstreamKeyOf } from '@/lib/locations/location';
import { traitsOf } from '@/lib/locations/traits';
import { opencodeClient } from '@/lib/opencode/client';
import type { Session } from '@/lib/opencode/model';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { getLeadAvatar, withLeadAvatar, withSessionLead } from '@/lib/sessionLead';
import { isOperatorChildSession } from '@/lib/sessionOperatorChild';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionTabsStore } from '@/stores/useSessionTabsStore';
import { useUIStore } from '@/stores/useUIStore';
import { permissionModeForNewSession } from '@/stores/utils/permissionAutoAccept';
import { hasBackgroundWork, useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { useSelectionStore } from '@/sync/selection-store';
import { createSession } from '@/sync/session-actions';
import { hideSessionsUntilSettled } from '@/sync/session-optimistic-edits';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { resolveSessionSubtreeIds, runSessionSubtreeAction } from './sessionSubtreeActions';

type Translate = (key: I18nKey, params?: I18nParams) => string;

export const canStartNewLead = (session: Session): boolean => (
  !isVSCodeRuntime() && !session.time?.archived && !session.parentID && !isOperatorChildSession(session)
);

type TreeState =
  | { state: 'idle'; descendantIds: string[] }
  | { state: 'running' }
  | { state: 'unknown' };

const readTreeState = async (session: Session): Promise<TreeState> => {
  const descendantIds = await resolveSessionSubtreeIds(session.id, [], false);
  if (!descendantIds) return { state: 'unknown' };
  const ids = [session.id, ...descendantIds];

  const { entityById } = useGlobalSessionsStore.getState();
  const ownServer = upstreamKeyOf(session.directory);
  const directoryByServer = new Map([[ownServer, session.directory]]);
  for (const id of descendantIds) {
    const directory = entityById.get(id)?.directory;
    if (directory && !directoryByServer.has(upstreamKeyOf(directory))) directoryByServer.set(upstreamKeyOf(directory), directory);
  }
  const answers = await Promise.all([...directoryByServer].map(async ([server, directory]) => (
    { server, statuses: await opencodeClient.getActiveSessionStatuses(directory) }
  )));
  if (answers.some(({ server, statuses }) => server === ownServer && statuses === null)) return { state: 'unknown' };

  const active = new Set(useGlobalSessionStatusStore.getState().activeSessionIds);
  for (const { statuses } of answers) for (const id of Object.keys(statuses ?? {})) active.add(id);
  const running = ids.some((id) => active.has(id) || hasBackgroundWork(id, active));
  return running ? { state: 'running' } : { state: 'idle', descendantIds };
};

const selectionOf = (old: Session, directory: string) => {
  const isOpen = useSessionUIStore.getState().currentSessionId === old.id;
  if (!old.model && !isOpen && traitsOf(directory).ownServer) return null;
  return captureGuestPromptSelection(old.id, directory);
};

const createLeadLike = async (old: Session, directory: string): Promise<Session | null> => {
  const now = Date.now();
  const avatar = getLeadAvatar(old);
  const marked = withSessionLead({}, true, now);
  const selection = selectionOf(old, directory);
  const agent = selection?.agentName ?? old.agent;
  const lead = await createSession(
    avatar ? old.title.trim() || undefined : undefined,
    directory,
    avatar ? withLeadAvatar(marked, now, avatar) : marked,
    undefined,
    {
      model: selection ? { providerID: selection.providerID, id: selection.modelID, variant: selection.variant } : undefined,
      agent,
    },
    'preserve',
  );
  if (!lead) return null;

  if (selection) {
    const selections = useSelectionStore.getState();
    selections.saveSessionModelSelection(lead.id, selection.providerID, selection.modelID);
    if (agent) {
      selections.saveSessionAgentSelection(lead.id, agent);
      selections.saveAgentModelForSession(lead.id, agent, selection.providerID, selection.modelID);
      selections.saveAgentModelVariantForSession(lead.id, agent, selection.providerID, selection.modelID, selection.variant);
    }
  }
  const permissionMode = permissionModeForNewSession(undefined, traitsOf(directory).isolated, useUIStore.getState().permissionDefaultMode);
  if (permissionMode) {
    void import('@/stores/permissionStore')
      .then(({ usePermissionStore }) => usePermissionStore.getState().setSessionMode(lead.id, permissionMode))
      .catch((error) => console.warn('[new-lead] failed to apply the default permission mode:', error));
  }
  return lead;
};

const takePlace = (oldId: string, lead: Session, open: ((lead: Session) => void) | undefined): void => {
  const tabs = useSessionTabsStore.getState();
  const hadShownTab = !open && useUIStore.getState().sessionTabsEnabled && tabs.tabIds.includes(oldId);
  tabs.placeTabBefore(lead.id, oldId);
  if (hadShownTab && useSessionUIStore.getState().currentSessionId !== oldId) return;
  if (open) {
    open(lead);
    return;
  }
  if (!hadShownTab) tabs.pinTab(lead.id);
  useUIStore.getState().closeMainSurfaces();
  useSessionUIStore.getState().setCurrentSession(lead.id, resolveGlobalSessionDirectory(lead));
};

const replace = async (sessionId: string, t: Translate, open: ((lead: Session) => void) | undefined): Promise<void> => {
  const isCurrentRuntime = captureRuntimeInstance();
  const leave = await requestGuestPageLeave();
  const old = useGlobalSessionsStore.getState().entityById.get(sessionId);
  if (!leave.allowed || !isCurrentRuntime() || !old || !canStartNewLead(old)) return;
  const directory = resolveGlobalSessionDirectory(old);
  if (!directory) {
    toast.error(t('sessions.sidebar.session.newLead.createFailed'));
    return;
  }

  const [before, folder] = await Promise.all([readTreeState(old), probeFolder(directory)]);
  if (!isCurrentRuntime()) return;
  if (before.state !== 'idle') {
    toast.error(t(before.state === 'running' ? 'sessions.sidebar.session.newLead.running' : 'sessions.sidebar.session.newLead.unchecked'));
    return;
  }
  if (folder === 'missing') {
    toast.error(t('sessions.sidebar.session.newLead.createFailed'), { description: t('sessions.folderGone.mark') });
    return;
  }

  const lead = await createLeadLike(old, directory);
  if (!isCurrentRuntime()) return;
  if (!lead) {
    toast.error(t('sessions.sidebar.session.newLead.createFailed'));
    return;
  }

  const release = hideSessionsUntilSettled([old.id, ...before.descendantIds]);
  try {
    leave.run(() => takePlace(old.id, lead, open));
    const now = await readTreeState(old);
    if (!isCurrentRuntime()) return;
    if (now.state !== 'idle') {
      toast.error(t('sessions.sidebar.session.newLead.notArchived'));
      return;
    }
    await runSessionSubtreeAction('archive', old, now.descendantIds, useSessionUIStore.getState(), t);
  } finally {
    release();
  }
};

const replacing = new Set<string>();

export const startNewLeadInPlace = async (sessionId: string, t: Translate, open?: (lead: Session) => void): Promise<void> => {
  const key = `${getRuntimeKey()}\n${sessionId}`;
  if (replacing.has(key)) return;
  replacing.add(key);
  try {
    await replace(sessionId, t, open);
  } finally {
    replacing.delete(key);
  }
};

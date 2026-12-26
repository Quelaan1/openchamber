import { z } from 'zod';
import { openQuestions, toldPatch } from '../session-lead/metadata.js';
import { sessionOwnerId } from '../session-lineage.js';
import type { MachineLeadNews } from '../nodes/lead-events.js';
import type { MetadataDecider } from '../openchamber-sessions/session-metadata-store.js';
import type { JsonObject } from '../shared/json-values.js';
import type { JsonValue, NotificationPayload } from './contracts.js';
import { hasErrorMessage } from './inputs.js';
import { truncateNotificationText } from './message.js';
import { nodeKeyOf } from '../nodes/paths.js';
import { isMachinePath, nodeIdOfUpstreamKey } from '../nodes/sessions.js';
import type { createPushFanout } from './push-fanout.js';
import { LEAD_QUESTION_TAG_PREFIX, type PushClaim } from './push-tags.js';
import { buildSessionDeepLinkUrl } from './session-target.js';
import { notificationTexts } from './template-locales.js';

const ASK_DEBOUNCE_MS = 500;
const RETRY_MS = 60_000;
const ATTEMPTS = 3;
export const HUB_TELLS_FIRST_MS = 30_000;

const metadataSchema = z.looseObject({});
const recordSchema = z.object({
  title: z.string().catch(''),
  parentID: z.string().nullish(),
  time: z.object({ archived: z.number().nullish() }).nullish(),
  metadata: metadataSchema.nullish(),
  location: z.object({ directory: z.string().min(1) }).nullish().catch(null),
});
const listedSchema = z.object({ id: z.string().min(1), metadata: metadataSchema });
const eventSchema = z.object({
  type: z.literal('session.metadata.updated'),
  properties: z.object({ sessionID: z.string().min(1), metadata: metadataSchema }),
});

interface LeadQuestionSettings {
  locale?: JsonValue | undefined;
  notificationMode?: JsonValue | undefined;
  nativeNotificationsEnabled?: JsonValue | undefined;
  notifyOnQuestion?: JsonValue | undefined;
}

export interface LeadQuestionAccess {
  isOpenLeadHere: (sessionId: string) => Promise<boolean>;
  updateMetadata: (sessionId: string, remoteKey: string | null, decide: MetadataDecider) => Promise<{ changed: boolean }>;
  isHubWatching: () => boolean;
  subscribeMachineLeads: (listener: (news: MachineLeadNews) => void) => void;
  canReachAnyone: (nativeEnabled: boolean) => Promise<boolean>;
}

interface LeadQuestionDependencies<Settings extends LeadQuestionSettings> extends LeadQuestionAccess {
  readSettings: () => Promise<Settings>;
  readRecord: (sessionId: string, remoteKey: string | null) => Promise<JsonObject | null>;
  isWindowFocused: () => boolean;
  isAnyUiVisible: () => boolean;
  seenAt: (sessionId: string) => number;
  emitDesktopNotification: (payload: NotificationPayload) => boolean;
  broadcastUiNotification: (payload: NotificationPayload, options: { desktopNotificationDelivered: boolean }) => void;
  claimPushTag: (tag: string, input: { sessionId: string; spaceId: string | null }) => Promise<PushClaim>;
  releaseClaim: (tag: string, claim: PushClaim) => void;
  clearPushTag: (tag: string) => Promise<void>;
  fanoutPush: ReturnType<typeof createPushFanout>;
  sendToChannels: (notice: { kind: 'question'; title: string; body: string; tag: string; sessionId: string; directory: string | undefined; sessionName: string }, settings: Settings) => void;
}

interface Notice {
  sessionId: string;
  remoteKey: string | null;
  name: string;
  titles: string[];
  directory: string | undefined;
  newestAskedAt: number;
}

const keyOf = (sessionId: string, remoteKey: string | null) => `${remoteKey ?? ''}\0${sessionId}`;

export const createLeadQuestionNotifier = <Settings extends LeadQuestionSettings>({
  readSettings, readRecord, isOpenLeadHere, updateMetadata, isHubWatching, canReachAnyone, subscribeMachineLeads,
  isWindowFocused, isAnyUiVisible, seenAt, emitDesktopNotification, broadcastUiNotification, claimPushTag, releaseClaim, clearPushTag, fanoutPush, sendToChannels,
}: LeadQuestionDependencies<Settings>) => {
  const running = new Map<string, { again: boolean }>();
  const askedAt = new Map<string, Map<string, number>>();
  const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

  const directoryOf = (directory: string | undefined, remoteKey: string | null) => {
    const nodeId = remoteKey === null ? null : nodeIdOfUpstreamKey(remoteKey);
    return directory && nodeId && isMachinePath(directory) ? nodeKeyOf(nodeId, directory) : directory;
  };

  const noteAsked = (key: string, untold: string[]) => {
    const before = askedAt.get(key);
    if (untold.length === 0) askedAt.delete(key);
    else askedAt.set(key, new Map(untold.map((question) => [question, before?.get(question) ?? Date.now()])));
  };

  const send = async ({ sessionId, remoteKey, name, titles, directory, newestAskedAt }: Notice, settings: Settings) => {
    const awayOnly = settings.notificationMode !== 'always';
    const { questionTitle } = notificationTexts(String(settings.locale ?? ''));
    const title = name ? `${questionTitle} · ${name}` : questionTitle;
    const body = truncateNotificationText(titles.join('\n'), 240);
    const tag = `${LEAD_QUESTION_TAG_PREFIX}${sessionId}`;
    const claim = await claimPushTag(tag, { sessionId, spaceId: remoteKey });
    if (seenAt(sessionId) >= newestAskedAt) {
      releaseClaim(tag, claim);
      return;
    }
    const inApp = awayOnly && (isAnyUiVisible() || isWindowFocused());
    if (settings.nativeNotificationsEnabled) {
      const payload = { kind: 'question', title, body, tag, sessionId, directory, requireHidden: awayOnly, showWhenFocused: awayOnly, toastOnly: inApp };
      broadcastUiNotification(payload, { desktopNotificationDelivered: inApp ? false : emitDesktopNotification(payload) });
    }
    if (awayOnly && isWindowFocused()) {
      releaseClaim(tag, claim);
      return;
    }
    await fanoutPush(
      { title, body, phoneBody: body, claim, tag, data: { url: buildSessionDeepLinkUrl(sessionId), sessionId, sessionName: name, type: 'question' } },
      { requireNoSse: true },
    );
    sendToChannels({ kind: 'question', title, body, tag, sessionId, directory, sessionName: name }, settings);
  };

  const tell = async (sessionId: string, remoteKey: string | null) => {
    if (remoteKey === null && !await isOpenLeadHere(sessionId)) return;
    const record = recordSchema.safeParse(await readRecord(sessionId, remoteKey)).data;
    if (!record) throw new Error('the lead could not be read');
    if (record.parentID || sessionOwnerId({ metadata: record.metadata }) || record.time?.archived) return;
    const settings = await readSettings();
    if (settings.notifyOnQuestion === false || !await canReachAnyone(settings.nativeNotificationsEnabled === true)) return;
    let titles: string[] = [];
    let newestAskedAt = 0;
    const { changed } = await updateMetadata(sessionId, remoteKey, (metadata) => {
      const { questions, untold } = openQuestions(metadata);
      const asked = askedAt.get(keyOf(sessionId, remoteKey));
      newestAskedAt = Math.max(...untold.map((question) => asked?.get(question) ?? Infinity));
      titles = questions.map(({ title, question }) => title.trim() || question.trim()).filter(Boolean);
      return toldPatch(metadata);
    });
    if (changed) await send({ sessionId, remoteKey, name: record.title.trim(), titles, directory: directoryOf(record.location?.directory, remoteKey), newestAskedAt }, settings);
  };

  const tellWithRetry = async (sessionId: string, remoteKey: string | null) => {
    await wait(ASK_DEBOUNCE_MS);
    if (remoteKey === null && isHubWatching()) await wait(HUB_TELLS_FIRST_MS);
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await tell(sessionId, remoteKey);
      } catch (error) {
        if (attempt === ATTEMPTS) throw error;
        await wait(RETRY_MS);
      }
    }
  };

  const observe = (sessionId: string, remoteKey: string | null, metadata: z.infer<typeof metadataSchema>) => {
    const { questions, untold } = openQuestions(metadata);
    if (questions.length === 0) void clearPushTag(`${LEAD_QUESTION_TAG_PREFIX}${sessionId}`);
    const key = keyOf(sessionId, remoteKey);
    noteAsked(key, untold);
    if (untold.length === 0) return;
    const current = running.get(key);
    if (current) {
      current.again = true;
      return;
    }
    const run = { again: false };
    running.set(key, run);
    const drain = async () => {
      do {
        run.again = false;
        await tellWithRetry(sessionId, remoteKey);
      } while (run.again);
    };
    void drain().catch((error) => {
      console.warn('[Notification] lead question notification failed:', hasErrorMessage(error) ? error.message : error);
    }).finally(() => { running.delete(key); });
  };

  const observeRecord = <Listed,>(record: Listed, remoteKey: string | null) => {
    const listed = listedSchema.safeParse(record).data;
    if (listed) observe(listed.id, remoteKey, listed.metadata);
  };
  const observeEvent = <Event,>(event: Event, remoteKey: string | null) => {
    const updated = eventSchema.safeParse(event).data;
    if (updated) observe(updated.properties.sessionID, remoteKey, updated.properties.metadata);
  };
  subscribeMachineLeads((news) => {
    if ('records' in news) for (const record of news.records) observeRecord(record, news.remoteKey);
    else for (const event of news.events) observeEvent(event, news.remoteKey);
  });

  return {
    observeRecord,
    observeEvent,
    forget: (sessionId: string) => {
      askedAt.delete(keyOf(sessionId, null));
      void clearPushTag(`${LEAD_QUESTION_TAG_PREFIX}${sessionId}`);
    },
  };
};

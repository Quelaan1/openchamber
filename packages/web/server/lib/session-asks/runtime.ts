import { z } from 'zod';
import type { SessionClient } from '../openchamber-sessions/opencode-client-contract.js';
import type { IndexerSession } from '../message-search/indexer.js';
import type { MetadataDecider } from '../openchamber-sessions/session-metadata-store.js';
import { isFromUser } from '../session-lead/publish-reminder.js';
import { sessionParentId } from '../session-lineage.js';
import { replyAsksPatch, withoutAnswered, type BlockAnswer, type ReplyAsk } from './metadata.js';
import { askingBlocks } from './reply-blocks.js';

const PAGE_SIZE = 30;
const MAX_PAGES = 5;
const CATCH_UP_SESSIONS = 60;
const CATCH_UP_AGE_MS = 14 * 24 * 60 * 60_000;

const answerSchema = z.object({ openchamberUiBlockAnswer: z.object({ messageId: z.string(), block: z.string() }) });
const messageSchema = z.object({
  id: z.string(),
  type: z.string(),
  error: z.unknown().optional(),
  time: z.object({ created: z.number().optional(), completed: z.number().optional() }).optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional().catch(undefined),
  metadata: z.unknown().optional(),
});
type Message = z.infer<typeof messageSchema>;
const turnEndSchema = z.object({ type: z.enum(['session.idle', 'session.error']), properties: z.object({ sessionID: z.string().min(1) }) });
const inputSchema = z.object({
  type: z.literal('session.inbox.enqueued'),
  data: z.object({
    sessionID: z.string().min(1),
    item: z.object({ type: z.enum(['user', 'synthetic']), payload: z.object({ metadata: z.unknown().optional() }).optional() }),
  }),
});

interface HubEvent {
  payload: unknown;
  directory?: string | null | undefined;
  spaceId?: string | null;
  nodeId?: string | null;
  translated?: () => unknown[];
}
interface Hub {
  subscribeEvent: (listener: (event: HubEvent) => void) => () => void;
  subscribeStatus: (listener: (status: { type: string }) => void) => () => void;
}

export interface SessionAsksOptions {
  client: (directory?: string) => { message: Pick<SessionClient['message'], 'list'>; session: Pick<SessionClient['session'], 'get'> };
  updateMetadata: (sessionId: string, decide: MetadataDecider, options: { directory?: string | undefined }) => Promise<{ changed: boolean }>;
  listRootSessions: () => Promise<IndexerSession[] | null>;
  now?: () => number;
  warn?: (...args: unknown[]) => void;
}

const answerOf = ({ metadata }: { metadata?: unknown }): BlockAnswer | null => answerSchema.safeParse(metadata).data?.openchamberUiBlockAnswer ?? null;

const asksOf = (message: Message): ReplyAsk[] => {
  if (message.type !== 'assistant' || message.error || !message.time?.completed) return [];
  const at = message.time.completed;
  return (message.content ?? []).flatMap((part) => (part.type === 'text' ? askingBlocks(part.text ?? '') : []))
    .map(({ title, keys }) => ({ id: `${message.id}:${keys[0]}`, messageId: message.id, blocks: keys, title: title || 'Question', at }));
};

const newestOfEach = (asks: ReplyAsk[]) => asks.filter((ask, index) => (
  !asks.slice(index + 1).some((later) => later.title === ask.title || later.id === ask.id)
));

export const createSessionAsks = ({ client, updateMetadata, listRootSessions, now = Date.now, warn = console.warn }: SessionAsksOptions) => {
  const stop = new AbortController();
  const running = new Map<string, Promise<void>>();
  let hasCaughtUp = false;
  let unsubscribe = () => {};

  const readTurn = async (sessionId: string, directory: string | undefined) => {
    const messages: Message[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await client(directory).message.list({ sessionID: sessionId, limit: PAGE_SIZE, ...(cursor ? { cursor } : { order: 'desc' }) }, { signal: stop.signal });
      for (const message of messageSchema.array().parse(answer.data)) {
        if (message.type === 'idle') {
          if (messages.length > 0) return { messages, isUserTurn: false };
          continue;
        }
        if (message.type === 'user' && isFromUser(message)) return { messages, isUserTurn: true };
        messages.push(message);
      }
      cursor = answer.cursor?.next ?? undefined;
      if (!cursor) break;
    }
    return { messages, isUserTurn: false };
  };

  const settle = async (sessionId: string, directory: string | undefined) => {
    const { messages, isUserTurn } = await readTurn(sessionId, directory);
    let found = messages.toReversed().flatMap(asksOf);
    if (found.length > 0 && sessionParentId(await client(directory).session.get({ sessionID: sessionId }, { signal: stop.signal }))) found = [];
    const seen = new Set(messages.map(({ id }) => id));
    const answers = messages.map(answerOf).filter((answer) => answer !== null);
    return updateMetadata(sessionId, (metadata) => replyAsksPatch(metadata, (stored) => (
      withoutAnswered(newestOfEach([...isUserTurn ? [] : stored.filter(({ messageId }) => !seen.has(messageId)), ...found]), answers)
    )), { directory });
  };

  const queue = (sessionId: string, work: () => Promise<{ changed: boolean }>) => {
    const run = (running.get(sessionId) ?? Promise.resolve()).then(async () => {
      if (!stop.signal.aborted) await work();
    }).catch((error) => {
      if (!stop.signal.aborted) warn('[session-asks] the open questions of a session could not be read:', error instanceof Error ? error.message : error);
    });
    running.set(sessionId, run);
    void run.then(() => {
      if (running.get(sessionId) === run) running.delete(sessionId);
    });
    return run;
  };

  const observe = ({ payload, directory, spaceId, nodeId, translated }: HubEvent) => {
    if (spaceId || nodeId) return;
    const folder = directory && directory !== 'global' ? directory : undefined;
    for (const event of translated?.() ?? []) {
      const ended = turnEndSchema.safeParse(event).data;
      if (ended) void queue(ended.properties.sessionID, () => settle(ended.properties.sessionID, folder));
    }
    const input = inputSchema.safeParse(payload).data?.data;
    if (!input) return;
    const metadata = input.item.payload?.metadata;
    const answer = answerOf({ metadata });
    const isTyped = input.item.type === 'user' && isFromUser({ type: 'user', metadata });
    if (!answer && !isTyped) return;
    void queue(input.sessionID, () => updateMetadata(input.sessionID, (stored) => (
      replyAsksPatch(stored, (asks) => (answer ? withoutAnswered(asks, [answer]) : []))
    ), { directory: folder }));
  };

  const catchUp = async () => {
    if (hasCaughtUp) return;
    hasCaughtUp = true;
    const recent = (await listRootSessions() ?? [])
      .filter(({ time }) => !time?.archived && (time?.updated ?? 0) > now() - CATCH_UP_AGE_MS)
      .sort((left, right) => (right.time?.updated ?? 0) - (left.time?.updated ?? 0))
      .slice(0, CATCH_UP_SESSIONS);
    for (const { id, location } of recent) {
      if (stop.signal.aborted) return;
      await queue(id, () => settle(id, location?.directory));
    }
  };

  const start = (hub: Hub) => {
    const catchUpSafely = () => void catchUp().catch((error) => warn('[session-asks] recent sessions could not be listed:', error));
    const unsubscribeEvent = hub.subscribeEvent(observe);
    const unsubscribeStatus = hub.subscribeStatus(({ type }) => {
      if (type === 'connect') catchUpSafely();
    });
    unsubscribe = () => {
      unsubscribeEvent();
      unsubscribeStatus();
    };
  };

  return {
    start,
    observe,
    catchUp,
    flush: async () => { await Promise.all(running.values()); },
    stop: () => {
      stop.abort();
      unsubscribe();
    },
  };
};

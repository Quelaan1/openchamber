import { z } from 'zod';
import type { SessionMetadata } from '../openchamber-sessions/session-metadata-store.js';
import type { SessionMetadata as KnowledgeSessionMetadata } from '../session-knowledge/contracts.js';

const pageAskSchema = z.object({ id: z.string(), title: z.string(), at: z.number().finite() });
const replyAskSchema = pageAskSchema.extend({ messageId: z.string(), blocks: z.array(z.string()) });
export type PageAsk = z.infer<typeof pageAskSchema>;
export type ReplyAsk = z.infer<typeof replyAskSchema>;
export interface BlockAnswer { messageId: string; block: string }

const metadataSchema = z.object({
  openchamber: z.object({
    asks: z.object({
      pages: z.array(pageAskSchema).optional().catch(undefined),
      replies: z.array(replyAskSchema).optional().catch(undefined),
    }),
  }),
});

type Metadata = SessionMetadata | KnowledgeSessionMetadata | null | undefined;

export const readAsks = (metadata: Metadata) => {
  const asks = metadataSchema.safeParse(metadata).data?.openchamber.asks;
  return { pages: asks?.pages ?? [], replies: asks?.replies ?? [] };
};

const sameAsks = (left: readonly PageAsk[], right: readonly PageAsk[]) => (
  left.length === right.length && left.every(({ id, at }, index) => id === right[index]?.id && at === right[index]?.at)
);

export const pageAsksPatch = (metadata: Metadata, pages: PageAsk[]) => (
  sameAsks(readAsks(metadata).pages, pages) ? null : { openchamber: { asks: { pages: pages.length > 0 ? pages : null } } }
);

export const withdrawLaterRefusal = (titles: readonly string[]) => (
  `The user moved this to Later: ${titles.map((title) => `"${title}"`).join(', ')}. Only they can take a question out of Later, so leave it there and don't ask it again. Nothing was saved.`
);

export const replyAsksPatch = (metadata: Metadata, change: (stored: ReplyAsk[]) => ReplyAsk[]) => {
  const stored = readAsks(metadata).replies;
  const replies = change(stored);
  return sameAsks(stored, replies) ? null : { openchamber: { asks: { replies: replies.length > 0 ? replies : null } } };
};

export const withoutAnswered = (asks: readonly ReplyAsk[], answers: readonly BlockAnswer[]) => asks.filter((ask) => (
  !answers.some(({ messageId, block }) => messageId === ask.messageId && ask.blocks.includes(block))
));

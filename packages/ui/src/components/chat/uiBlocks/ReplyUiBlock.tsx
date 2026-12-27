import React from 'react';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { uiBlockKey } from './answer';
import { uiBlockDraftStorage } from './draftStorage';
import { sendUiBlockReplyAnswer, useUiBlockReplyAnswer } from './replyAnswer';
import { UiBlock, type UiBlockHost } from './UiBlock';

export function ReplyUiBlock({ code, originalSource, complete, reply, directory }: {
  code: string;
  originalSource: string;
  complete: boolean;
  reply: { sessionId: string; messageId: string } | null;
  directory: string;
}) {
  const target = React.useMemo(() => (reply && directory
    ? { sessionId: reply.sessionId, messageId: reply.messageId, directory, block: uiBlockKey(originalSource) }
    : null), [reply, directory, originalSource]);
  const answered = useUiBlockReplyAnswer(target);
  const runtimeKey = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey, getRuntimeKey);
  const draftKey = target && complete
    ? `oc.ui-block.reply-draft.v1:${JSON.stringify([runtimeKey, target.directory, target.sessionId, target.messageId, target.block])}`
    : undefined;
  const draft = React.useMemo(() => draftKey ? uiBlockDraftStorage(draftKey) : undefined, [draftKey]);
  const host = React.useMemo<UiBlockHost>(() => ({
    kind: 'reply',
    answered,
    submit: target && !answered ? (answer, text) => sendUiBlockReplyAnswer(target, answer, text) : null,
  }), [target, answered]);
  return <UiBlock key={draftKey} source={code} complete={complete} host={host} draft={draft} />;
}

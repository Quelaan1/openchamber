import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSessionLifecycle } from './useComposerSessionLifecycle';
import type { useComposerSendAvailability } from './useComposerSendAvailability';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerQueueActions } from './useComposerQueueActions';
import type { useComposerInlineContext } from './useComposerInlineContext';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { ComposerSendHandlers } from './composerSendHandlers';
import React from 'react';
import { isChatActionUnavailable } from '@/components/connection/connectionRecovery';
import { getChatDraftIdentityKey } from '@/lib/chatDraftPersistence';
import type { ResolvedStarter } from '../../useDraftStarters';
import type { useComposerLanguage } from './useComposerLanguage';
import { useComposerTextValue } from '../state/composerText';
import { planLocalSlashCommand } from '../submit/slashCommands';
import { routeGuestSlashCommand } from '../submit/guestCommands';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useMessageQueueStore } from '@/stores/messageQueueStore';
import { beginReplySend, endReplySend } from '../../replySends';

type Dependencies = {
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'isMobileCommentOpen' | 'hasDrafts'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'guestCommands' | 'linkedReferences'>;
    sendAvailability: Pick<ReturnType<typeof useComposerSendAvailability>, 'pendingFirstSend' | 'getCurrentInputSnapshot' | 'isPageWaiting'>;
    sendHandlers: Pick<ComposerSendHandlers, 'handleSubmitRef'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'isBtwActive' | 'inputMode' | 'currentSessionId' | 'attachedFiles'>;
    sessionLifecycle: Pick<ReturnType<typeof useComposerSessionLifecycle>, 'currentSessionPhase' | 'autoReviewRunning'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'followUpBehavior' | 'messageQueueTarget'>;
    queueActions: Pick<ReturnType<typeof useComposerQueueActions>, 'handleQueueMessage' | 'handleQueuedMessageSend'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'composerText' | 'setMessage' | 'currentChatDraftIdentityRef'>;
};

export function useComposerSendActions({
    inlineContext, sendAvailability, sendHandlers, sessionScope, sessionLifecycle, queueState,
    queueActions, editorState, draftText, language,
}: Dependencies) {
    const { t } = useI18n();
    const { isMobileCommentOpen } = inlineContext;
    const { pendingFirstSend, getCurrentInputSnapshot, isPageWaiting } = sendAvailability;
    const { handleSubmitRef } = sendHandlers;
    const { isBtwActive, inputMode, currentSessionId, attachedFiles } = sessionScope;
    const { guestCommands, linkedReferences } = language;
    const { currentSessionPhase, autoReviewRunning } = sessionLifecycle;
    const { followUpBehavior, messageQueueTarget } = queueState;
    const { handleQueueMessage, handleQueuedMessageSend } = queueActions;
    const { composerRef } = editorState;
    const { composerText, setMessage, currentChatDraftIdentityRef } = draftText;
    const localCommandPlan = useComposerTextValue(composerText, (text): 'compact' | 'local' | 'none' => {
        const command = planLocalSlashCommand(text, inputMode, inlineContext.hasDrafts, Boolean(currentSessionId));
        if (command?.command.name === 'compact') return 'compact';
        return command || routeGuestSlashCommand(text, inputMode, language.guestCommands) ? 'local' : 'none';
    });

    const handlePrimaryAction = React.useCallback(() => {
        if (isChatActionUnavailable() || isMobileCommentOpen()) return;
        if (pendingFirstSend) return;
        const inputSnapshot = getCurrentInputSnapshot();
        const canQueue = !isBtwActive && !isPageWaiting && inputMode === 'normal' && inputSnapshot.hasContent && currentSessionId && (currentSessionPhase !== 'idle' || autoReviewRunning);
        if (followUpBehavior === 'queue' && canQueue) {
            void handleQueueMessage();
        } else if (followUpBehavior === 'steer' && canQueue) {
            void handleSubmitRef.current({ delivery: 'steer' });
        } else {
            void handleSubmitRef.current();
        }
    }, [inputMode, getCurrentInputSnapshot, currentSessionId, currentSessionPhase, autoReviewRunning, followUpBehavior, handleQueueMessage, isBtwActive, isPageWaiting, isMobileCommentOpen, pendingFirstSend, handleSubmitRef]);

    const submitPresetPrompt = React.useCallback(async (text: string, type: 'command' | 'skill') => {
        const shownDraftKey = () => (currentChatDraftIdentityRef.current ? getChatDraftIdentityKey(currentChatDraftIdentityRef.current) : null);
        const startedInDraft = shownDraftKey();
        const input = await composerRef.current?.waitForPendingInput();
        if (input === 'gone' || (input === 'read' && shownDraftKey() !== startedInDraft)) return;
        const draft = composerRef.current?.getSettledValue() ?? composerText.get();
        if (isChatActionUnavailable()) {
            setMessage(draft ? `${text}${type === 'command' ? ' ' : '\n'}${draft}` : text);
            return;
        }
        const presetText = draft.trim() ? `${text}${type === 'command' ? ' ' : '\n'}${draft.trim()}` : text;
        void handleSubmitRef.current({ presetText });
    }, [composerText, composerRef, currentChatDraftIdentityRef, handleSubmitRef, setMessage]);

    const handlePresetChipSubmit = React.useCallback((starter: ResolvedStarter) => {
        void submitPresetPrompt(starter.submitText, starter.ref.type);
    }, [submitPresetPrompt]);

    const sendQuickMessage = React.useCallback(async (text: string) => {
        if (isChatActionUnavailable() || pendingFirstSend || isBtwActive) return;
        if (!currentSessionId || !messageQueueTarget) {
            await submitPresetPrompt(text, text.startsWith('/') ? 'command' : 'skill');
            return;
        }
        if (!beginReplySend(currentSessionId)) return;
        try {
            const busy = currentSessionPhase !== 'idle' || autoReviewRunning;
            const composerInUse = getCurrentInputSnapshot().hasContent || attachedFiles.length > 0 || linkedReferences.length > 0 || inputMode !== 'normal';
            const command = planLocalSlashCommand(text, 'normal', false, true)?.command.name;
            if (composerInUse && ((command && command !== 'compact') || routeGuestSlashCommand(text, 'normal', guestCommands))) {
                toast.info(t('chat.quickMessages.draftFirst'));
                return;
            }
            if (!composerInUse && !autoReviewRunning && (!busy || isPageWaiting || followUpBehavior === 'steer')) {
                const dispatched: Promise<void>[] = [];
                await handleSubmitRef.current({ presetText: text, onDispatched: (settled) => dispatched.push(settled), ...(busy && { delivery: 'steer' }) });
                await Promise.all(dispatched);
                return;
            }
            const before = new Set(useMessageQueueStore.getState().getQueueForTarget(messageQueueTarget).map(({ id }) => id));
            await handleQueueMessage(undefined, text);
            if (!busy || followUpBehavior !== 'steer') return;
            const added = useMessageQueueStore.getState().getQueueForTarget(messageQueueTarget).find(({ id }) => !before.has(id));
            if (added) handleQueuedMessageSend(added.id);
        } finally {
            endReplySend(currentSessionId);
        }
    }, [attachedFiles, autoReviewRunning, currentSessionId, currentSessionPhase, followUpBehavior, getCurrentInputSnapshot, guestCommands, handleQueueMessage, handleQueuedMessageSend, handleSubmitRef, inputMode, isBtwActive, isPageWaiting, linkedReferences, messageQueueTarget, pendingFirstSend, submitPresetPrompt, t]);

    return {
        sendQuickMessage, submitPresetPrompt, handlePrimaryAction, handlePresetChipSubmit,
        localCommand: localCommandPlan !== 'none',
        queueableLocalCommand: localCommandPlan === 'compact',
    };
}

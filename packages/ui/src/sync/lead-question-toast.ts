import { toast } from "@/components/ui"
import { formatMessage, useI18nStore } from "@/lib/i18n"
import type { NotificationPayload } from "@/lib/notifications/notificationShapes"

import { resolveCachedSessionDirectory } from "./event-routing-index"
import { openSessionFromToast } from "./session-navigation"
import { isUiFocused } from "./surface-notifications"
import { isViewedInCurrentSession } from "./viewed-sessions"

type ShowToast = (title: string, options: {
  id: string | undefined
  description: string | undefined
  action: { label: string; onClick: () => void } | undefined
}) => void

export const showLeadQuestionToast = (
  { kind, title, body, tag, sessionId, directory, showWhenFocused }: NotificationPayload,
  show: ShowToast = toast.info,
): void => {
  if (kind !== "question" || showWhenFocused !== true || !title || !sessionId || !isUiFocused()) return
  const target = directory || resolveCachedSessionDirectory(sessionId)
  if (target && isViewedInCurrentSession(target, sessionId)) return
  show(title, {
    id: tag,
    description: body,
    action: target ? {
      label: formatMessage(useI18nStore.getState().dictionary, "chat.toast.shareAnswer.openSession"),
      onClick: () => openSessionFromToast(sessionId, target),
    } : undefined,
  })
}

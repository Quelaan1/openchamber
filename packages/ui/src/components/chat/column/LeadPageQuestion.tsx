import React from 'react';

import { ensureKitStyles } from '@/components/chat/lib/visualKit';
import { ShownPage } from '@/components/chat/message/parts/HtmlRenderFrame';
import { PageAskStatus } from '@/components/chat/message/parts/PageAskStatus';
import { laterPageAsk } from '@/components/chat/message/parts/usePageAsk';
import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/lib/i18n';
import { loadLaterPagePart } from '@/lib/laterPageSource';
import type { ToolPart } from '@/lib/opencode/model';
import { moveQuestion } from '@/lib/renderPageAnswer';
import { cn } from '@/lib/utils';
import { useLaterPage, type LaterPage } from '@/sync/later-pages';

const LOAD_TIMEOUT_MS = 30_000;

export function LeadPageQuestion({ page, directory, age }: { page: LaterPage; directory: string; age: string | null }) {
  const { t } = useI18n();
  React.useInsertionEffect(ensureKitStyles, []);
  const { sessionID, callID } = page;
  const live = useLaterPage(sessionID, callID);
  const [part, setPart] = React.useState<ToolPart | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  const later = live?.later === true;
  const [expanded, setExpanded] = React.useState(!later);
  const [moving, setMoving] = React.useState(false);
  const contentId = React.useId();
  const waiting = live?.status === 'open';

  React.useEffect(() => {
    if (part || !waiting || !expanded) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(LOAD_TIMEOUT_MS)]);
    loadLaterPagePart(sessionID, callID, directory, signal).then(
      (loaded) => { if (!controller.signal.aborted) setPart(loaded); },
      () => { if (!controller.signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [attempt, callID, directory, expanded, part, sessionID, waiting]);

  if (!live) return null;
  const title = page.title?.trim() || t('chat.htmlRender.untitled');
  if (!waiting) {
    const ask = laterPageAsk(live);
    return (
      <li className="oc-box flex flex-col py-2" data-lead-page-question={callID} data-lead-page-question-state={live.status}>
        <span dir="auto" className="min-w-0 typography-meta font-medium text-foreground oc-ui-start-align">{title}</span>
        <PageAskStatus ask={ask} answeredSummary={live.status === 'answered' ? live.summary ?? '' : undefined} />
      </li>
    );
  }
  const move = () => {
    setMoving(true);
    moveQuestion({ sessionId: sessionID, callId: callID, later: !later })
      .catch(() => toast.error(t('chat.leadDigest.moveFailed')))
      .finally(() => setMoving(false));
  };
  return (
    <li className="oc-box flex min-w-0 flex-col" data-lead-page-question={callID} data-lead-page-question-state="open">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        className="group/title flex min-w-0 items-start gap-1 text-start pointer-coarse:min-h-9"
        onClick={() => setExpanded((shown) => !shown)}
      >
        <span dir="auto" className="min-w-0 flex-1 typography-meta font-medium text-foreground">{title}</span>
        <Icon
          name="arrow-down-s"
          className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover/title:text-foreground', expanded && 'rotate-180')}
        />
      </button>
      <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2">
        <span className="typography-micro text-muted-foreground">{age}</span>
        <Button type="button" size="xs" variant="outline" className="shrink-0 pointer-coarse:min-h-9" data-lead-question-move={later ? 'back' : 'later'} disabled={moving} onClick={move}>
          {t(later ? 'chat.leadDigest.moveBack' : 'chat.leadDigest.moveToLater')}
        </Button>
      </div>
      <div id={contentId} hidden={!expanded} className="min-w-0">
        {part ? <ShownPage part={part} /> : failed ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 typography-meta text-[var(--status-error-text)]">
            {t('chat.htmlRender.pageNotDrawn')}
            <Button size="xs" variant="outline" onClick={() => { setFailed(false); setAttempt((count) => count + 1); }}>{t('chat.mcpApp.retry')}</Button>
          </div>
        ) : <Spinner className="mt-2 size-4 text-muted-foreground" />}
      </div>
    </li>
  );
}

import React from 'react';

import { requestOverview } from '@/components/chat/column/overviewRequest';
import { Icon } from '@/components/icon/Icon';
import { isVSCodeRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import type { ToolPart } from '@/lib/opencode/model';
import { renderedPage } from '@/lib/opencode/tools';
import { isLeadSession } from '@/lib/sessionLead';
import { cn } from '@/lib/utils';
import { isOpenInOverview, useLaterPage } from '@/sync/later-pages';
import { useLeadSessionSelector } from '@/sync/live-session-hooks';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionDirectory } from '@/sync/sync-context';
import type { ShowToolPopup } from '../types';
import { ShownPage } from './HtmlRenderFrame';
import { PageAskStatus } from './PageAskStatus';
import { laterPageAsk } from './usePageAsk';

type ChatPageProps = { part: ToolPart; onShowPopup?: ShowToolPopup };

export function ChatPage(props: ChatPageProps) {
    const { part } = props;
    const page = React.useMemo(() => renderedPage(part.tool, part.state), [part.tool, part.state]);
    return page?.ask.kind === 'later' && !isVSCodeRuntime()
        ? <LaterPage {...props} title={page.title} />
        : <ShownPage {...props} />;
}

function LaterPage({ title, ...props }: ChatPageProps & { title: string }) {
    const { sessionID } = props.part;
    const directory = useSessionDirectory(sessionID);
    const isLead = useLeadSessionSelector(sessionID, directory, isLeadSession);
    const page = useLaterPage(sessionID, props.part.callID);
    return isLead && (page?.status !== 'open' || isOpenInOverview(page)) ? <OverviewQuestionLine {...props} title={title} directory={directory} /> : <ShownPage {...props} />;
}

function OverviewQuestionLine({ part, title, directory, onShowPopup }: ChatPageProps & { title: string; directory: string | undefined }) {
    const { t } = useI18n();
    const page = useLaterPage(part.sessionID, part.callID);
    const [expanded, setExpanded] = React.useState(false);
    const ask = laterPageAsk(page);
    const waiting = ask.kind === 'waiting';
    const later = waiting && page?.later === true;
    const openInOverview = () => {
        const { currentSessionId, setCurrentSession } = useSessionUIStore.getState();
        if (currentSessionId !== part.sessionID) void setCurrentSession(part.sessionID, directory ?? null);
        requestOverview(part.sessionID);
    };
    const openLabel = t('sessions.sidebar.run.menu.openOverview');
    return (
        <div className="my-2" data-overview-question={part.callID}>
            <button
                type="button"
                className="group/question flex max-w-full min-w-0 items-center gap-1.5 text-start typography-meta pointer-coarse:min-h-9"
                aria-expanded={waiting ? undefined : expanded}
                title={waiting ? openLabel : undefined}
                onClick={() => (waiting ? openInOverview() : setExpanded((shown) => !shown))}
            >
                <Icon name="question" className={cn('size-3.5 shrink-0', waiting && !later ? 'text-status-warning' : 'text-muted-foreground')} />
                <span dir="auto" className="min-w-0 truncate text-foreground">{title || t('chat.htmlRender.untitled')}</span>
                {waiting
                    ? <span className="shrink-0 text-muted-foreground group-hover/question:text-foreground">· {later ? t('chat.leadDigest.later') : openLabel}</span>
                    : <Icon name="arrow-down-s" className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-150', expanded && 'rotate-180')} />}
            </button>
            {waiting ? null : expanded
                ? <ShownPage part={part} onShowPopup={onShowPopup} />
                : <PageAskStatus ask={ask} answeredSummary={ask.kind === 'answered' ? ask.summary : undefined} />}
        </div>
    );
}

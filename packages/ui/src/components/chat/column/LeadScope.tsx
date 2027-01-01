import React from 'react';
import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ResizableSidebarColumn } from '@/components/ui/ResizableSidebarColumn';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Spinner } from '@/components/ui/spinner';
import { useMinuteTickerNow } from '@/hooks/useDurationTicker';
import { useWidthAtLeast } from '@/hooks/useWidthAtLeast';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { LeadFooter } from './LeadFooter';
import { LeadBrief } from './LeadBrief';
import { LeadResults } from './LeadResults';
import { LeadPageValues, useLeadPages } from '@/hooks/useLeadPages';
import type { SquadPage } from './LeadPool';
import { LeadSection } from './LeadSection';
import { useLeadDate } from './useLeadDate';
import { useLeadChildren } from './leadTracks';
import { placeTask, TASK_GROUPS } from './openTasks';
import { takeOverviewRequest, useOverviewRequest } from './overviewRequest';
import { directionLabel, leadPresentation } from './leadPresentation';
import { useDirection, type DirectionPreview, type OverviewState } from './useOverview';

type Selection = 'overview' | 'questions' | 'brief' | { id: string } | SquadPage;
const clampWidth = (value: number) => Math.max(200, Math.min(360, value));
const row = 'flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-start typography-meta text-foreground/80 transition-colors hover:bg-interactive-hover/50 hover:text-foreground aria-[current=page]:bg-interactive-selection aria-[current=page]:text-interactive-selection-foreground pointer-coarse:min-h-11';

type DirectionsProps = {
  directions: DirectionPreview[]; selected?: string; select: (next: Selection) => void; list?: boolean; intro?: string;
};

function DirectionRow({ item, selected, select, list, intro, note }: Omit<DirectionsProps, 'directions'> & { item: DirectionPreview; note?: string }) {
  const closed = item.state === 'closed';
  const label = directionLabel(item);
  const line = item.line.trim();
  return (
    <button type="button" aria-current={selected === item.id ? 'page' : undefined}
      data-lead-direction={item.id} onClick={() => select({ id: item.id })} className={cn(row, !list && 'items-start py-1.5')}>
      <Icon name={closed ? 'checkbox-circle' : 'record-circle'} aria-hidden="true"
        className={cn('size-3 shrink-0', !list && 'mt-1', closed ? 'text-[var(--status-success)]' : 'text-[var(--status-info)]')} />
      <span className="min-w-0 flex-1">
        <bdi className="line-clamp-2 oc-ui-start-align" title={label}>{label}</bdi>
        {!list && note ? <bdi data-lead-task-note="" className="line-clamp-2 oc-ui-start-align">{note}</bdi> : null}
        {!list && line && line !== label && line !== intro ? <bdi className="line-clamp-2 oc-ui-start-align text-muted-foreground">{line}</bdi> : null}
      </span>
      {!list ? <Icon name="arrow-right-s" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /> : null}
    </button>
  );
}

const GROUP_TITLE = {
  working: 'lead.tasks.working', scheduled: 'lead.tasks.scheduled', waiting: 'lead.tasks.waiting', stopped: 'lead.tasks.stopped',
} as const;

function OpenTasks({ directions, leadId, ...props }: DirectionsProps & { leadId: string }) {
  const { t } = useI18n();
  const date = useLeadDate();
  const now = useMinuteTickerNow(directions.length > 0);
  const leadWorking = useGlobalSessionStatusStore((state) => state.activeSessionIds.has(leadId));
  const children = useLeadChildren(directions.flatMap((item) => (item.stats.activeAgents > 0 ? [] : item.sessions.map(({ sessionId }) => sessionId))));
  const tasks = directions.map((item) => placeTask(item, children, leadWorking, now));
  return TASK_GROUPS.map((group) => {
    const rows = tasks.filter((task) => task.group === group);
    if (group === 'scheduled') rows.sort((a, b) => (a.item.startsAt ?? 0) - (b.item.startsAt ?? 0));
    if (!rows.length && group !== 'working') return null;
    return (
      <section key={group} data-lead-tasks={group}>
        <h3 className="flex items-center gap-1.5 px-2 pb-1 typography-meta text-muted-foreground">
          {t(GROUP_TITLE[group])}
          {props.list ? <span className="ms-auto typography-micro tabular-nums">{rows.length}</span> : null}
        </h3>
        {rows.map(({ item, waitsFor }) => (
          <DirectionRow key={item.id} {...props} item={item}
            note={group === 'scheduled' && item.startsAt ? date(item.startsAt) : group === 'waiting' ? waitsFor : undefined} />
        ))}
        {rows.length || props.list ? null : <p className="px-2 py-1 typography-meta text-muted-foreground">{t('lead.tasks.workingEmpty')}</p>}
      </section>
    );
  });
}

function Directions({ directions, leadId, ...props }: DirectionsProps & { leadId: string }) {
  const { t } = useI18n();
  const open = directions.filter((item) => item.state === 'active');
  const closed = directions.filter((item) => item.state === 'closed');
  const buttons = () => closed.map((item) => <DirectionRow key={item.id} {...props} item={item} />);
  return <>
    {open.length ? <OpenTasks {...props} directions={open} leadId={leadId} /> : null}
    {closed.length && !props.list ? <LeadSection kind="completed" count={closed.length}>{buttons}</LeadSection> : null}
    {closed.length && props.list ? (
      <section>
        <h3 className="flex items-center gap-1.5 px-2 pb-1 typography-meta text-muted-foreground">
          {t('lead.completedDirections')}
          <span className="ms-auto typography-micro tabular-nums">{closed.length}</span>
        </h3>
        {buttons()}
      </section>
    ) : null}
  </>;
}

export function LeadScope(props: React.ComponentProps<typeof LeadPages>) {
  return <LeadPages key={JSON.stringify([props.directory, props.sessionId])} {...props} />;
}

function LeadPages({ overview, sessionId, directory, onNavigate, count, laterCount, questions, send, children, news, summaryTab }: {
  directory: string;
  summaryTab: boolean;
  overview: OverviewState; sessionId: string; onNavigate?: () => void; count: number; laterCount: number; news: { text: string; at: number }[];
  questions: React.ReactNode; send: React.ReactNode; children: React.ReactNode;
}) {
  const { t } = useI18n();
  const date = useLeadDate();
  const [measure, wideEnough] = useWidthAtLeast<HTMLDivElement>(680, 640);
  const mobile = useUIStore((state) => state.isMobile);
  const [width, setWidth] = React.useState(244);
  const overviewTitle = t(summaryTab ? 'chat.questionCard.summaryTab' : 'overview.title');
  const { current, visit, select, back, scroll } = useLeadPages<Selection>('overview', overviewTitle);
  const { selection } = current;
  const requested = useOverviewRequest((state) => state.showFor === sessionId);
  const showRequested = React.useEffectEvent(() => {
    if (takeOverviewRequest('showFor', sessionId) && selection !== 'overview' && selection !== 'questions') select('overview');
  });
  React.useEffect(() => {
    if (requested) showRequested();
  }, [requested]);
  const directions = overview.data?.directions ?? [];
  const wide = !mobile && wideEnough;
  const section = selection === 'overview' || selection === 'brief' || selection === 'questions' ? undefined : selection;
  const squads = section && 'squads' in section ? section : undefined;
  const pools = overview.data?.pools ?? [];
  const direction = section && 'id' in section ? directions.find((item) => item.id === section.id) : undefined;
  const { detail, failed } = useDirection(sessionId, directory, direction?.id, overview.data);
  const needs = selection === 'questions' && count + laterCount > 0;
  const stats = direction?.stats ?? overview.data?.stats;
  const brief = selection === 'brief';
  const scopeKey = squads ? 'squads' : direction ? `direction:${direction.id}` : needs ? 'questions' : brief ? 'brief' : 'overview';
  const overall = !needs && !direction && !brief && !squads;
  const presentation = leadPresentation(overview.data, news);
  const intro = presentation.summary || presentation.fallback;
  const refreshing = overview.busy === 'refresh' || (overview.data?.refresh.running && !overview.failed);
  return (
    <div ref={measure} className="flex min-h-0 min-w-0 flex-1">
      {wide ? <ResizableSidebarColumn width={width} onWidthChange={setWidth} clamp={clampWidth} defaultWidth={244}
        minWidth={200} minContentWidth={400} label={t('walkthrough.toc.resize')}
        className="shadow-[inset_-0.5px_0_0_0_var(--oc-edge-strong)] rtl:shadow-[inset_0.5px_0_0_0_var(--oc-edge-strong)]">
        <ScrollableOverlay outerClassName="min-h-0 flex-1" className="px-1.5 py-2" disableHorizontal>
          <nav className="space-y-4" aria-label={t('lead.directions')}>
            <div>
              <button type="button" onClick={() => select('overview')} aria-current={overall ? 'page' : undefined} className={row}>
                <Icon name="stack" className="size-3.5 shrink-0" />{overviewTitle}
              </button>
              <button type="button" data-lead-brief="" onClick={() => select('brief')} aria-current={brief ? 'page' : undefined} className={row}>
                <Icon name="file-text" className="size-3.5 shrink-0" />{t('lead.brief')}
              </button>
              {pools.length ? <button type="button" data-lead-squads="" onClick={() => select({ squads: true })} aria-current={squads ? 'page' : undefined} className={row}>
                <Icon name="group" className="size-3.5 shrink-0" />{t('lead.squad.title')}
                <span className="ms-auto tabular-nums">{pools.length}</span>
              </button> : null}
              {count + laterCount > 0 ? <button type="button" onClick={() => select('questions')} aria-current={needs ? 'page' : undefined} className={row}>
                <Icon name="question" className={cn('size-3.5 shrink-0', count > 0 && 'text-status-warning')} />
                {t(count > 0 ? 'chat.leadDigest.needsYou' : 'chat.leadDigest.later')}
                <span className={cn('ms-auto tabular-nums', count > 0 && 'text-status-warning')}>{count || laterCount}</span>
              </button> : null}
            </div>
            <Directions leadId={sessionId} directions={directions} select={select} selected={direction?.id} list />
          </nav>
        </ScrollableOverlay>
      </ResizableSidebarColumn> : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {!overall && (!wide || squads) ? <div className="shrink-0 px-2 pt-1">
          <Button size="sm" variant="ghost" data-squad-back={squads ? '' : undefined} className="max-w-full pointer-coarse:min-h-9" onClick={back}>
            <Icon name="arrow-left" className="size-4 shrink-0" /><bdi className="truncate">{current.back}</bdi>
          </Button>
        </div> : null}
        <ScrollableOverlay ref={scroll} key={squads?.entry ? `pool:${squads.entry.poolId}` : `${scopeKey}:${current.key}`} outerClassName="min-h-0 flex-1" className="px-3 py-3 [overflow-wrap:anywhere]" disableHorizontal>
          <LeadPageValues.Provider value={current.values}>
          <div className="space-y-4">
          {overall && intro ? <section data-lead-intro="" className="oc-tile space-y-2 rounded-[0.65rem] px-4 py-[0.9rem]">
            <h3 className="flex items-center gap-2 typography-meta">
              <span className={summaryTab && presentation.summary ? 'sr-only' : 'font-medium'}>{t(presentation.summary ? 'chat.questionCard.summaryTab' : presentation.at ? 'gitView.stashes.latestLabel' : 'lead.results')}</span>
              {refreshing ? <Spinner className="size-3.5 text-muted-foreground" /> : null}
              {presentation.at ? <time className="ms-auto shrink-0 typography-micro tabular-nums text-muted-foreground" dateTime={new Date(presentation.at).toISOString()}>
                {date(presentation.at)}
              </time> : null}
            </h3>
            <SimpleMarkdownRenderer content={intro} className="typography-ui text-foreground [&_p]:my-0 [&_p]:leading-relaxed" enableFileReferences={false} />
          </section> : null}
          {brief ? <LeadBrief key={sessionId} sessionId={sessionId} directory={directory} /> : null}
          {!direction && !brief && !squads ? questions : null}
          {overall ? children : null}
          {direction && !detail && !failed ? <Spinner className="size-4" /> : null}
          {!needs && !brief && (!direction || detail || failed) ? <LeadResults sessionId={sessionId} directory={directory}
            overview={direction && failed ? { ...overview, failed: true, data: detail ? overview.data : undefined } : overview}
            direction={detail} presentation={presentation} onNavigate={onNavigate} squads={squads}
            showSquads={(page, from) => visit(page, from || (direction ? directionLabel(direction) : overviewTitle))}>
            {overall && directions.length ? <Directions leadId={sessionId} directions={directions} select={select} intro={intro} /> : null}
          </LeadResults> : null}
          </div>
          </LeadPageValues.Provider>
        </ScrollableOverlay>
        {!direction && !brief && !squads ? send : null}
        {stats && !squads ? <LeadFooter key={`footer:${scopeKey}`} stats={stats} /> : null}
      </div>
    </div>
  );
}

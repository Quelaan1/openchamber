import React from 'react';

import { isOpenInOverview, useSessionLaterPages, type LaterPage } from '@/sync/later-pages';

const NO_PAGES: readonly LaterPage[] = [];

type PageQuestions = Record<'open' | 'shown' | 'later' | 'shownLater', readonly LaterPage[]>;

export function usePageQuestions(sessionId: string): PageQuestions {
  const pages = useSessionLaterPages(sessionId) ?? NO_PAGES;
  const open = pages.filter(isOpenInOverview);
  const [seen, setSeen] = React.useState<readonly LaterPage[]>(open);
  const added = open.filter((page) => !seen.some(({ callID }) => callID === page.callID));
  const all = added.length > 0 ? [...seen, ...added] : seen;
  if (added.length > 0) setSeen(all);
  const shownIn = (later: boolean) => all.filter(({ callID }) => pages.some((page) => page.callID === callID && Boolean(page.later) === later));
  return { open: open.filter((page) => !page.later), shown: shownIn(false), later: open.filter((page) => page.later), shownLater: shownIn(true) };
}

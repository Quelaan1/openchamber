import React from 'react';

import { isOpenInOverview, useSessionLaterPages, type LaterPage } from '@/sync/later-pages';

const NO_PAGES: readonly LaterPage[] = [];

export function usePageQuestions(sessionId: string): { open: readonly LaterPage[]; shown: readonly LaterPage[] } {
  const pages = useSessionLaterPages(sessionId) ?? NO_PAGES;
  const open = pages.filter(isOpenInOverview);
  const [seen, setSeen] = React.useState<readonly LaterPage[]>(open);
  const added = open.filter((page) => !seen.some(({ callID }) => callID === page.callID));
  const all = added.length > 0 ? [...seen, ...added] : seen;
  if (added.length > 0) setSeen(all);
  return { open, shown: all.filter(({ callID }) => pages.some((page) => page.callID === callID)) };
}

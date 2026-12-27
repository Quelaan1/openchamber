import React from 'react';

import { useOpenLaterPages, type LaterPage } from '@/sync/later-pages';

export function usePageQuestions(sessionId: string): { open: readonly LaterPage[]; shown: readonly LaterPage[] } {
  const open = useOpenLaterPages(sessionId);
  const [seen, setSeen] = React.useState<readonly LaterPage[]>(open);
  const added = open.filter((page) => !seen.some(({ callID }) => callID === page.callID));
  const shown = added.length > 0 ? [...seen, ...added] : seen;
  if (added.length > 0) setSeen(shown);
  return { open, shown };
}

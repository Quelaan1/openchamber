const MAX_PAGES = 100;

const keyOf = (sessionId: string, callId: string) => `${sessionId}\u0000${callId}`;

export const createShownPages = (maxPages = MAX_PAGES) => {
  const pages = new Map<string, string>();
  return {
    remember: (sessionId: string, callId: string, html: string) => {
      const key = keyOf(sessionId, callId);
      pages.delete(key);
      pages.set(key, html);
      for (const oldest of pages.keys()) {
        if (pages.size <= maxPages) break;
        pages.delete(oldest);
      }
    },
    read: (sessionId: string, callId: string): string | null => pages.get(keyOf(sessionId, callId)) ?? null,
  };
};

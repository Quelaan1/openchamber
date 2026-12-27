import { uiBlockReplyDraft, type UiBlockReplyDraft } from './answer';

const read = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const write = (key: string, value: string | null): void => {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    return;
  }
};

const parseDraft = (raw: string): UiBlockReplyDraft | undefined => {
  try {
    return uiBlockReplyDraft.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
};

export const uiBlockDraftStorage = (key: string) => ({
  load: (): UiBlockReplyDraft | undefined => {
    const raw = read(key);
    return raw === null ? undefined : parseDraft(raw);
  },
  save: (draft: UiBlockReplyDraft | null): void => write(key, draft && JSON.stringify(draft)),
});

const pageKey = (kind: string, runtimeKey: string, sessionID: string, callID: string) => `oc.later-page.${kind}.v1:${JSON.stringify([runtimeKey, sessionID, callID])}`;

export const laterPageDraft = (...page: [runtimeKey: string, sessionID: string, callID: string]) => uiBlockDraftStorage(pageKey('draft', ...page));

export const laterPageNote = (...page: [runtimeKey: string, sessionID: string, callID: string]) => {
  const key = pageKey('note', ...page);
  return { load: (): string => read(key) ?? '', save: (note: string): void => write(key, note) };
};

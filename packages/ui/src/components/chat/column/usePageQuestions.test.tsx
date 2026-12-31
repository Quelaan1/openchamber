import { act } from 'react';
import { afterAll, expect, test } from 'bun:test';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';
import { applyLaterPages, type LaterPage } from '@/sync/later-pages';
import { usePageQuestions } from './usePageQuestions';

const dom = installDom(() => new Promise<Response>(() => {}));
afterAll(() => dom.restore());

const page = (callID: string, more: Partial<LaterPage> = {}): LaterPage => ({ sessionID: 'ses_1', callID, status: 'open', title: callID, at: 1, ...more });

function Questions({ sessionId = 'ses_1', withLater = false }) {
  const { open, shown, later, shownLater } = usePageQuestions(sessionId);
  return [open, shown, ...withLater ? [later, shownLater] : []].map((pages) => pages.map(({ callID }) => callID).join(' ')).join(' | ');
}

test('keeps an answered question in place, drops a withdrawn one, and leaves a page an older server cannot serve to the chat', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  applyLaterPages(1, 'ses_1', [page('a'), page('b'), page('old', { at: undefined })]);
  await act(async () => root.render(<Questions />));
  expect(host.textContent).toBe('a b | a b');
  await act(async () => applyLaterPages(2, 'ses_1', [page('a', { status: 'answered', at: undefined }), page('b')]));
  expect(host.textContent).toBe('b | a b');
  await act(async () => applyLaterPages(3, 'ses_1', [page('a', { status: 'answered', at: undefined })]));
  expect(host.textContent).toBe(' | a');
  await act(async () => root.unmount());
});

test('moves a question to Later and back, and keeps one answered there in its section', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const mine = (callID: string, more: Partial<LaterPage> = {}) => page(callID, { sessionID: 'ses_2', ...more });
  applyLaterPages(1, 'ses_2', [mine('a'), mine('b')]);
  await act(async () => root.render(<Questions sessionId="ses_2" withLater />));
  expect(host.textContent).toBe('a b | a b |  | ');
  await act(async () => applyLaterPages(2, 'ses_2', [mine('a', { later: true }), mine('b')]));
  expect(host.textContent).toBe('b | b | a | a');
  await act(async () => applyLaterPages(3, 'ses_2', [mine('a'), mine('b', { later: true })]));
  expect(host.textContent).toBe('a | a | b | b');
  await act(async () => applyLaterPages(4, 'ses_2', [mine('a'), mine('b', { later: true, status: 'answered', at: undefined })]));
  expect(host.textContent).toBe('a | a |  | b');
  await act(async () => root.unmount());
});

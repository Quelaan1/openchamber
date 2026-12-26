import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { showLeadQuestionToast } from './lead-question-toast';
import { setSessionOpener } from './session-navigation';
import { setActiveSession } from './viewed-sessions';

const notice = { kind: 'question', title: 'Input needed · Harbour Map', body: 'Ship on Friday?', tag: 'lead-question-ses_1', sessionId: 'ses_1', directory: '/nodes/f0f00f5875a1/repo', showWhenFocused: true };
const originals = new Map<string, PropertyDescriptor | undefined>();
let focused = true;
type Shown = Parameters<NonNullable<Parameters<typeof showLeadQuestionToast>[1]>>;
let shown: Shown[] = [];
const show = (...toast: Shown) => { shown.push(toast); };

beforeEach(() => {
  const dom = new Window({ url: 'http://toast.test' });
  Object.defineProperty(dom.document, 'visibilityState', { configurable: true, value: 'visible' });
  dom.document.hasFocus = () => focused;
  for (const [name, value] of Object.entries({ window: dom, document: dom.document })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  focused = true;
  shown = [];
});

afterEach(() => {
  setActiveSession('', '');
  setSessionOpener(null);
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('shows the questions in the window in use, and opens the lead on click', () => {
  const opened: string[] = [];
  setSessionOpener((sessionId, directory) => { opened.push(`${sessionId} ${directory}`); });
  setActiveSession('/repo', 'ses_other');
  showLeadQuestionToast(notice, show);
  expect(shown).toMatchObject([[notice.title, { id: notice.tag, description: notice.body }]]);
  shown[0]?.[1].action?.onClick();
  expect(opened).toEqual(['ses_1 /nodes/f0f00f5875a1/repo']);
});

test('stays quiet in a window out of focus, on the lead itself, and for other notices', () => {
  focused = false;
  showLeadQuestionToast(notice, show);
  focused = true;
  setActiveSession(notice.directory, notice.sessionId);
  showLeadQuestionToast(notice, show);
  setActiveSession('/repo', 'ses_other');
  showLeadQuestionToast({ ...notice, showWhenFocused: undefined }, show);
  showLeadQuestionToast({ ...notice, kind: 'plugin' }, show);
  expect(shown).toEqual([]);
});

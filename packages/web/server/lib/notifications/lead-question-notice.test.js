import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mergeMetadataPatch } from '../openchamber-sessions/session-metadata-store.js';
import { createSessionIndex } from '../session-index/index.js';
import { createSessionIndexRuntime } from '../session-index/runtime.js';
import { createNotificationTriggerRuntime } from './runtime.js';

const REMOTE = 'node:f0f00f5875a1';
const question = (id, at, title = `Question ${id}`) => ({ id, title, about: 'Release', question: `${title}?`, options: [], at });
const leadMetadata = (questions, lead = {}) => ({ openchamber: { lead: { at: 1, digest: { questions, tracks: [], news: [], suggestions: [], updatedAt: 1 }, ...lead } } });

/** One session store shared by every server that sees the lead, as OpenCode's metadata is. */
const makeStore = (metadata, extra = {}) => {
  const session = { id: 'ses_lead', title: 'Harbour Map', metadata, ...extra };
  return {
    session,
    ask: (questions, lead) => { session.metadata = mergeMetadataPatch(session.metadata, leadMetadata(questions, lead)); },
    update: async (decide) => {
      const patch = decide(session.metadata);
      if (patch) session.metadata = mergeMetadataPatch(session.metadata, patch);
      return { changed: patch !== null };
    },
  };
};

const stores = new Map();
const makeServer = (store, { settings = {}, focused = false, visible = focused, hubWatching = false, isOpenLeadHere = async () => !store.session.archivedHere, reachable = true, remoteKey = null } = {}) => {
  const url = `http://server-${stores.size}.test`;
  stores.set(url, store);
  const emitDesktopNotification = vi.fn(() => true);
  const sendPushToAllUiSessions = vi.fn(async () => true);
  const sendApnsToAllUiSessions = vi.fn(async () => true);
  const deliverToExtensionChannels = vi.fn();
  const clearApnsNotifications = vi.fn(async () => undefined);
  const broadcastUiNotification = vi.fn();
  const access = { hubWatching, reachable };
  const runtime = createNotificationTriggerRuntime({
    readSettingsFromDisk: async () => ({ nativeNotificationsEnabled: true, notificationMode: 'hidden-only', ...settings }),
    emitDesktopNotification,
    broadcastUiNotification,
    sendPushToAllUiSessions,
    sendApnsToAllUiSessions,
    clearApnsNotifications,
    deliverToExtensionChannels,
    isAnyInteractiveClientVisible: () => false,
    isAnyUiVisible: () => visible,
    getIsWindowFocused: () => focused,
    buildOpenCodeUrl: (path) => `${url}${path}`,
    getOpenCodeAuthHeaders: () => ({}),
    openRemoteFetch: () => async () => (store.deleted ? new Response(null, { status: 404 }) : Response.json({ data: store.session })),
    leadQuestions: {
      isOpenLeadHere,
      updateMetadata: (_sessionId, _remoteKey, decide) => store.update(decide),
      isHubWatching: () => access.hubWatching,
      subscribeMachineLeads: (listener) => { access.machineNews = listener; },
      canReachAnyone: async () => access.reachable,
    },
  });
  return {
    runtime, access, emitDesktopNotification, broadcastUiNotification, sendPushToAllUiSessions, sendApnsToAllUiSessions, deliverToExtensionChannels, clearApnsNotifications,
    list: () => (remoteKey ? access.machineNews({ remoteKey, records: [store.session] }) : runtime.leadQuestionNotifier.observeRecord(store.session, null)),
    event: () => {
      const updated = { type: 'session.metadata.updated', properties: { sessionID: 'ses_lead', metadata: store.session.metadata } };
      if (remoteKey) access.machineNews({ remoteKey, events: [updated] });
      else runtime.leadQuestionNotifier.observeEvent(updated, null);
    },
  };
};

/** Moves the clock in small steps and lets real I/O (reading a response body) finish between them. */
const settle = async (ms = 1_000) => {
  for (let passed = 0; passed < ms; passed += 500) {
    await vi.advanceTimersByTimeAsync(500);
    for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => { setImmediate(resolve); });
  }
};
const bodies = ({ emitDesktopNotification }) => emitDesktopNotification.mock.calls.map(([notice]) => notice.body);

describe('a lead asks something new', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    stores.clear();
    vi.stubGlobal('fetch', vi.fn(async (url) => Response.json({ data: stores.get(new URL(url).origin).session })));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([null, REMOTE])('names the lead and its questions on every channel (lead at %s)', async (remoteKey) => {
    const store = makeStore(leadMetadata([question('q1', 1, 'Ship on Friday?'), question('q2', 1, 'Which icon?')]));
    const server = makeServer(store, { remoteKey });
    server.event();
    await settle();
    expect(server.emitDesktopNotification).toHaveBeenCalledTimes(1);
    expect(server.emitDesktopNotification).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'question', title: 'Input needed · Harbour Map', body: 'Ship on Friday?\nWhich icon?', sessionId: 'ses_lead', requireHidden: true,
    }));
    expect(server.sendPushToAllUiSessions).toHaveBeenCalledTimes(1);
    expect(server.sendApnsToAllUiSessions).toHaveBeenCalledTimes(1);
    expect(server.deliverToExtensionChannels).toHaveBeenCalledTimes(1);
  });

  it('tells a question once, also across a restart', async () => {
    const store = makeStore(leadMetadata([question('q1', 1), question('q2', 1)]));
    const before = makeServer(store);
    before.list();
    await settle();
    before.event();
    await settle();
    expect(before.emitDesktopNotification).toHaveBeenCalledTimes(1);
    const after = makeServer(store);
    after.list();
    await settle();
    expect(after.emitDesktopNotification).not.toHaveBeenCalled();
  });

  it('tells a rewritten question and one asked while a notice is on its way', async () => {
    const store = makeStore(leadMetadata([question('q1', 1, 'Old')]));
    const server = makeServer(store);
    server.event();
    await settle();
    store.ask([question('q1', 2, 'New')]);
    server.event();
    await settle();
    store.ask([question('q1', 2, 'New'), question('q2', 3, 'Third')]);
    server.event();
    store.ask([question('q1', 2, 'New'), question('q2', 3, 'Third'), question('q3', 3, 'Fourth')]);
    server.event();
    await settle(3_000);
    expect(bodies(server)).toEqual(['Old', 'New', 'New\nThird\nFourth']);
  });

  it('stays quiet for answered questions, archived leads, children and sessions that are no lead', async () => {
    const asking = leadMetadata([question('q1', 1)]);
    const quiet = [
      makeStore(leadMetadata([question('q1', 1)], { answered: ['q1@1'] })),
      makeStore(asking, { time: { archived: 5 } }),
      makeStore(asking, { archivedHere: true }),
      makeStore(asking, { parentID: 'ses_parent' }),
      makeStore({ openchamber: {} }),
    ];
    for (const store of quiet) {
      const server = makeServer(store);
      server.list();
      await settle();
      expect(server.emitDesktopNotification).not.toHaveBeenCalled();
    }
  });

  it('follows the setting for questions and keeps the question untold while it is off', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const off = makeServer(store, { settings: { notifyOnQuestion: false } });
    off.event();
    await settle();
    expect(off.emitDesktopNotification).not.toHaveBeenCalled();
    expect(off.sendPushToAllUiSessions).not.toHaveBeenCalled();
    const on = makeServer(store);
    on.list();
    await settle();
    expect(on.emitDesktopNotification).toHaveBeenCalledTimes(1);
  });

  it('counts a question as told when the user is looking at the app', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const looking = makeServer(store, { focused: true });
    looking.event();
    await settle();
    expect(looking.sendPushToAllUiSessions).not.toHaveBeenCalled();
    const later = makeServer(store);
    later.list();
    await settle();
    expect(later.emitDesktopNotification).not.toHaveBeenCalled();
  });

  it('is told by the hub and not again by the machine the lead runs on', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const machine = makeServer(store, { hubWatching: true });
    const hub = makeServer(store, { remoteKey: REMOTE });
    machine.event();
    hub.event();
    await settle(60_000);
    expect(hub.emitDesktopNotification).toHaveBeenCalledTimes(1);
    expect(machine.emitDesktopNotification).not.toHaveBeenCalled();
    expect(machine.sendPushToAllUiSessions).not.toHaveBeenCalled();
  });

  it('is told by the machine when its hub stays silent', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const machine = makeServer(store, { hubWatching: true });
    machine.event();
    await settle(20_000);
    expect(machine.emitDesktopNotification).not.toHaveBeenCalled();
    await settle(20_000);
    expect(machine.emitDesktopNotification).toHaveBeenCalledTimes(1);
  });

  it('leaves the question to a hub that comes later when the machine can reach nobody', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const machine = makeServer(store, { reachable: false });
    machine.event();
    await settle();
    expect(machine.emitDesktopNotification).not.toHaveBeenCalled();
    const hub = makeServer(store, { remoteKey: REMOTE });
    hub.list();
    await settle();
    expect(hub.emitDesktopNotification).toHaveBeenCalledTimes(1);
  });

  it('tries again when the lead could not be read', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const server = makeServer(store);
    fetch.mockImplementationOnce(async () => { throw new Error('offline'); });
    server.event();
    await settle();
    expect(server.emitDesktopNotification).not.toHaveBeenCalled();
    await settle(60_000);
    expect(server.emitDesktopNotification).toHaveBeenCalledTimes(1);
  });

  it('keeps the phone notice through the lead\'s next turn and clears it once answered', async () => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const server = makeServer(store);
    server.event();
    await settle();
    await server.runtime.clearSessionPushNotifications('ses_lead', { turnStart: true });
    expect(server.clearApnsNotifications).not.toHaveBeenCalled();
    store.ask([question('q1', 1)], { answered: ['q1@1'] });
    server.event();
    await settle();
    expect(server.clearApnsNotifications).toHaveBeenCalledWith(expect.objectContaining({ tags: [expect.stringContaining('lead-question-ses_lead@')] }));
  });

  it.each([false, true])('waits for the session index while the list is still being read (first read fails: %s)', async (firstFails) => {
    const store = makeStore(leadMetadata([question('q1', 1)]), { location: { directory: '/repo' } });
    let finishSecondPage;
    const secondPage = new Promise((resolve) => { finishSecondPage = resolve; });
    let failing = firstFails;
    const index = createSessionIndex({
      listPage: async (cursor) => {
        if (cursor === null) return { data: [store.session], next: '2' };
        await secondPage;
        if (failing) throw new Error('OpenCode went away');
        return { data: [], next: null };
      },
      getSession: async () => store.session,
      readArchiveOverlay: async () => null,
      onEntry: (entry, record) => { if (entry.leadDirectory !== null) server.runtime.leadQuestionNotifier.observeRecord(record, null); },
    });
    const server = makeServer(store, { isOpenLeadHere: index.isOpenLead });
    const rebuilt = index.rebuild();
    await settle(5_000);
    expect(server.emitDesktopNotification).not.toHaveBeenCalled();
    finishSecondPage();
    expect(await rebuilt).toBe(!firstFails);
    await settle();
    if (firstFails) {
      expect(server.emitDesktopNotification).not.toHaveBeenCalled();
      failing = false;
      await index.rebuild();
      await settle();
    }
    expect(server.emitDesktopNotification).toHaveBeenCalledTimes(1);
  });

  it('counts a question as told without a notice when the user opened or answered the lead meanwhile', async () => {
    for (const seen of [{ viewed: true }, {}]) {
      const store = makeStore(leadMetadata([question('q1', 1)]));
      const machine = makeServer(store, { hubWatching: true });
      machine.event();
      await settle(10_000);
      await machine.runtime.clearSessionPushNotifications('ses_lead', seen);
      machine.event();
      await settle(40_000);
      expect(machine.broadcastUiNotification).not.toHaveBeenCalled();
      expect(machine.sendPushToAllUiSessions).not.toHaveBeenCalled();
      expect(store.session.metadata.openchamber.lead.told).toEqual(['q1@1']);
    }
  });

  it('still tells after the lead merely started its next turn, or asked again after the user looked', async () => {
    const turn = makeStore(leadMetadata([question('q1', 1)]));
    const machine = makeServer(turn, { hubWatching: true });
    machine.event();
    await settle(10_000);
    await machine.runtime.clearSessionPushNotifications('ses_lead', { turnStart: true });
    await settle(40_000);
    expect(machine.emitDesktopNotification).toHaveBeenCalledTimes(1);

    const later = makeStore(leadMetadata([question('q1', 1, 'First')]));
    const second = makeServer(later, { hubWatching: true });
    second.event();
    await settle(5_000);
    await second.runtime.clearSessionPushNotifications('ses_lead', { viewed: true });
    await new Promise((resolve) => { setImmediate(resolve); });
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10);
    later.ask([question('q1', 1, 'First'), question('q2', 2, 'Second')]);
    second.event();
    await settle(40_000);
    vi.mocked(Date.now).mockRestore();
    expect(bodies(second)).toEqual(['First\nSecond']);
  });

  it('clears the notice when a local lead is archived or is a lead no more', async () => {
    for (const change of [(session) => { session.time = { archived: 9 }; }, (session) => { session.metadata = {}; }]) {
      const store = makeStore(leadMetadata([question('q1', 1)]), { location: { directory: '/repo' } });
      const server = makeServer(store, { isOpenLeadHere: async () => true });
      vi.stubGlobal('fetch', vi.fn(async (input) => {
        const { pathname } = new URL(input);
        return Response.json(pathname === '/api/session' ? { data: [store.session], cursor: { next: null } } : { data: store.session });
      }));
      let dispatch;
      const { leadQuestionNotifier } = server.runtime;
      const runtime = createSessionIndexRuntime({
        buildOpenCodeUrl: (route) => `http://opencode.test${route}`,
        getOpenCodeAuthHeaders: () => ({}),
        globalEventHub: { subscribeStatus: (listener) => { dispatch = listener; } },
        readArchiveOverlay: async () => null,
        hiddenSessions: { add: () => {}, has: () => false },
        observeLead: (record) => leadQuestionNotifier.observeRecord(record, null),
        observeNoLead: (sessionId) => leadQuestionNotifier.forget(sessionId),
      });
      dispatch({ type: 'connect' });
      await settle(2_000);
      expect(server.sendApnsToAllUiSessions).toHaveBeenCalledTimes(1);
      expect(server.clearApnsNotifications).not.toHaveBeenCalled();
      change(store.session);
      runtime.noteArchiveChange('ses_lead');
      await settle(2_000);
      expect(server.clearApnsNotifications).toHaveBeenCalledWith(expect.objectContaining({ tags: [expect.stringContaining('lead-question-ses_lead@')] }));
      dispatch({ type: 'disconnect' });
    }
  });

  it('tells once when the claim was stored but its reply got lost, and leaves a question another server claimed', async () => {
    for (const claimedByOther of [false, true]) {
      const store = makeStore(leadMetadata([question('q1', 1)]));
      const { update } = store;
      let lost = true;
      store.update = async (decide) => {
        if (!lost) return update(decide);
        lost = false;
        if (claimedByOther) store.ask([question('q1', 1)], { told: ['q1@1'], toldBy: 'another-server' });
        else await update(decide);
        throw new Error('timed out');
      };
      const hub = makeServer(store, { remoteKey: REMOTE });
      hub.event();
      await settle(2_000);
      hub.event();
      await settle(130_000);
      expect(hub.emitDesktopNotification).toHaveBeenCalledTimes(claimedByOther ? 0 : 1);
    }
  });

  it('tells a question asked while the last attempt for an earlier one was failing', async () => {
    const store = makeStore(leadMetadata([question('q1', 1, 'First')]));
    const { update } = store;
    const server = makeServer(store);
    let attempts = 0;
    store.update = async (decide) => {
      attempts += 1;
      if (attempts > 3) return update(decide);
      if (attempts === 3) {
        store.ask([question('q1', 1, 'First'), question('q2', 2, 'Second')]);
        server.event();
      }
      throw new Error('unreachable');
    };
    server.event();
    await settle(130_000);
    expect(bodies(server)).toEqual(['First\nSecond']);
  });

  it('does not tell a question again when its answer did not arrive and it opens again', async () => {
    const store = makeStore(leadMetadata([question('q1', 1, 'First')]));
    const server = makeServer(store);
    server.event();
    await settle();
    store.ask([question('q1', 1, 'First'), question('q2', 2, 'Second')], { answered: ['q1@1'] });
    server.event();
    await settle();
    store.ask([question('q1', 1, 'First'), question('q2', 2, 'Second')], { answered: [] });
    server.event();
    await settle();
    expect(bodies(server)).toEqual(['First', 'Second']);
  });

  it("clears the notice of a machine's lead that was archived or deleted while the hub was away", async () => {
    for (const change of [
      (store) => { store.session.time = { archived: 9 }; return [store.session]; },
      (store) => { store.session.time = { archived: 9 }; return []; },
      (store) => { store.deleted = true; return []; },
    ]) {
      const store = makeStore(leadMetadata([question('q1', 1)]));
      const hub = makeServer(store, { remoteKey: REMOTE });
      hub.event();
      await settle();
      hub.access.machineNews({ remoteKey: REMOTE, records: [] });
      hub.access.machineNews({ remoteKey: 'node:0123456789ab', records: [] });
      await settle();
      expect(hub.clearApnsNotifications).not.toHaveBeenCalled();
      hub.access.machineNews({ remoteKey: REMOTE, records: change(store) });
      await settle();
      expect(hub.clearApnsNotifications).toHaveBeenCalledTimes(1);
    }
  });

  it.each(['session.archived', 'session.deleted'])("clears the notice of a machine's lead on %s", async (type) => {
    const store = makeStore(leadMetadata([question('q1', 1)]));
    const hub = makeServer(store, { remoteKey: REMOTE });
    const gone = { remoteKey: REMOTE, events: [{ type, properties: { sessionID: 'ses_lead' } }] };
    hub.event();
    await settle();
    expect(hub.sendApnsToAllUiSessions).toHaveBeenCalledTimes(1);
    hub.access.machineNews({ ...gone, events: [{ type, properties: { sessionID: 'ses_other' } }] });
    await settle();
    expect(hub.clearApnsNotifications).not.toHaveBeenCalled();
    hub.access.machineNews(gone);
    await settle();
    expect(hub.clearApnsNotifications).toHaveBeenCalledWith(expect.objectContaining({ tags: [expect.stringContaining('lead-question-ses_lead@')] }));
  });

  it.each([[null, '/repo'], [REMOTE, '/nodes/f0f00f5875a1/repo']])('shows an in-app toast only, once, while the user is in the app (lead at %s)', async (remoteKey, directory) => {
    for (const place of [{ focused: true }, { focused: false, visible: true }]) {
      const store = makeStore(leadMetadata([question('q1', 1, 'Ship it?')]), { location: { directory: '/repo' } });
      const server = makeServer(store, { ...place, remoteKey });
      server.event();
      await settle();
      server.list();
      await settle();
      expect(server.broadcastUiNotification).toHaveBeenCalledTimes(1);
      expect(server.broadcastUiNotification).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'question', body: 'Ship it?', sessionId: 'ses_lead', directory, requireHidden: true, showWhenFocused: true, toastOnly: true,
      }), { desktopNotificationDelivered: false });
      expect(server.emitDesktopNotification).not.toHaveBeenCalled();
      if (place.focused) expect(server.sendPushToAllUiSessions).not.toHaveBeenCalled();
      if (place.focused) expect(server.sendApnsToAllUiSessions).not.toHaveBeenCalled();
      expect(store.session.metadata.openchamber.lead.told).toEqual(['q1@1']);
    }
  });
});

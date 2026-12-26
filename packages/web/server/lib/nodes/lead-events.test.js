import { expect, it, vi } from 'vitest';

import { followMachineLeads, subscribeMachineLeads } from './lead-events.js';

it("reads a machine's list when it connects and passes on its list and events, never this server's", () => {
  let dispatch;
  const sessions = {
    index: { snapshot: () => [{ key: 'node:other', records: ['no'] }, { key: 'node:f0f00f5875a1', records: ['lead'] }] },
    invalidate: vi.fn(),
    mergeSessionList: vi.fn(async () => []),
  };
  followMachineLeads({ subscribeEvent: (listener, options) => { expect(options).toEqual({ remotes: true }); dispatch = listener; return () => {}; } }, sessions);
  const news = [];
  const stop = subscribeMachineLeads((item) => news.push(item));
  const stream = (state) => dispatch({ nodeId: 'f0f00f5875a1', payload: { type: 'openchamber:node-stream', properties: { state } }, translated: () => [] });
  stream('connected');
  expect(sessions.invalidate).toHaveBeenCalledWith('f0f00f5875a1');
  expect(sessions.mergeSessionList).toHaveBeenCalledWith([], 0, 'f0f00f5875a1');
  stream('list');
  dispatch({ nodeId: 'f0f00f5875a1', payload: { type: 'x' }, translated: () => ['event'] });
  dispatch({ nodeId: null, payload: { type: 'x' }, translated: () => ['mine'] });
  stop();
  stream('list');
  expect(news).toEqual([{ remoteKey: 'node:f0f00f5875a1', records: ['lead'] }, { remoteKey: 'node:f0f00f5875a1', events: ['event'] }]);
});

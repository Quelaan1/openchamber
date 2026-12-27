import { describe, expect, it, vi } from 'vitest';

import { mergeMetadataPatch } from '../openchamber-sessions/session-metadata-store.js';
import { askingBlocks, uiBlockKey } from './reply-blocks.js';
import { createSessionAsks } from './runtime.js';

const program = (title) => `root = Stack([a])\na = Card("${title}", [Button("Yes", "primary", "x")])`;
const fence = (body) => `Text\n\n\`\`\`openui-lang\n${body}\n\`\`\``;
const reply = (id, body) => ({ id, type: 'assistant', time: { created: 1, completed: 5 }, content: [{ type: 'text', text: fence(body) }] });
const answered = (messageId, body) => ({ openchamberUiBlockAnswer: { messageId, block: uiBlockKey(body), answer: {} } });
const idle = (id) => ({ id, type: 'idle' });
const background = (id) => ({ id, type: 'synthetic', metadata: { source: 'subagent' } });
const typed = (id) => ({ id, type: 'user' });

const setup = (session = {}) => {
  const state = { messages: [], metadata: {} };
  const updateMetadata = vi.fn(async (_id, decide) => {
    const patch = decide(state.metadata);
    if (patch) state.metadata = mergeMetadataPatch(state.metadata, patch);
    return { changed: Boolean(patch) };
  });
  const asks = createSessionAsks({
    client: () => ({
      message: { list: async () => ({ data: state.messages.toReversed(), cursor: {} }) },
      session: { get: async () => ({ id: 'ses_1', ...session }) },
    }),
    updateMetadata,
    listRootSessions: async () => [{ id: 'ses_1', location: { directory: '/repo' }, time: { updated: Date.now() } }],
  });
  const endTurn = async (...messages) => {
    state.messages.push(...messages);
    asks.observe({ payload: {}, translated: () => [{ type: 'session.idle', properties: { sessionID: 'ses_1' } }] });
    await asks.flush();
    state.messages.push(idle(`idle_${state.messages.length}`));
  };
  const enqueue = async (type, metadata) => {
    asks.observe({ payload: { type: 'session.inbox.enqueued', data: { sessionID: 'ses_1', inboxID: 'in', item: { type, payload: { metadata } } } } });
    await asks.flush();
  };
  const titles = () => (state.metadata.openchamber?.asks?.replies ?? []).map(({ title }) => title);
  return { asks, state, endTurn, enqueue, titles };
};

describe('questions in replies', () => {
  it('finds only closed top-level blocks that take an answer', () => {
    expect(askingBlocks(fence(program('Which color?')))).toEqual([{ title: 'Which color?', keys: expect.arrayContaining([uiBlockKey(program('Which color?'))]) }]);
    expect(askingBlocks(fence('root = Stack([a])\na = Text("Press Button(x)")'))).toEqual([]);
    expect(askingBlocks(`\`\`\`openui-lang\n${program('Open')}`)).toEqual([]);
    expect(askingBlocks(`\`\`\`\`markdown\n${fence(program('Quoted'))}\n\`\`\`\``)).toEqual([]);
  });

  it('stays marked through background turns and clears at once when answered', async () => {
    const { endTurn, enqueue, titles } = setup();
    await endTurn(typed('u1'), reply('a1', program('Which color?')));
    expect(titles()).toEqual(['Which color?']);
    await endTurn(background('s1'), reply('a2', program('Which size?')));
    expect(titles()).toEqual(['Which color?', 'Which size?']);
    await enqueue('synthetic', answered('a1', program('Which color?')));
    expect(titles()).toEqual(['Which size?']);
  });

  it('counts a question asked again once', async () => {
    const { endTurn, enqueue, titles } = setup();
    await endTurn(typed('u1'), reply('a1', program('Which color?')));
    await endTurn(background('s1'), reply('a2', program('Which color?')));
    expect(titles()).toEqual(['Which color?']);
    await enqueue('synthetic', answered('a2', program('Which color?')));
    expect(titles()).toEqual([]);
  });

  it('clears when the user writes instead', async () => {
    const { endTurn, enqueue, titles } = setup();
    await endTurn(typed('u1'), reply('a1', program('Which color?')));
    await enqueue('user', { schedule: { id: 'daily' } });
    expect(titles()).toEqual(['Which color?']);
    await enqueue('user');
    expect(titles()).toEqual([]);
  });

  it('leaves a session that answers to a parent alone', async () => {
    const { endTurn, titles } = setup({ parentID: 'ses_parent' });
    await endTurn(typed('u1'), reply('a1', program('Which color?')));
    expect(titles()).toEqual([]);
  });

  it('marks a question that was open before the start', async () => {
    const { asks, state, titles } = setup();
    state.messages.push(typed('u1'), reply('a1', program('Which color?')), idle('i1'));
    await asks.catchUp();
    expect(titles()).toEqual(['Which color?']);
  });
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { composeNotes, newestOwn, nextOwn, officialPart, pendingWork } from './version.mjs';

test('the newest build is found by number, not by text, and foreign tags are ignored', () => {
  assert.equal(newestOwn(['v2.12.0', '2.12.0-own.9', '2.12.0-own.10', 'canary']), '2.12.0-own.10');
  assert.equal(newestOwn(['2.12.0-own.10', '2.12.1-own.1']), '2.12.1-own.1');
  assert.equal(newestOwn(['v2.12.0']), null);
});

test('numbering goes on within an official version and restarts on the next', () => {
  assert.equal(nextOwn('2.12.0', []), '2.12.0-own.1');
  assert.equal(nextOwn('2.12.0', ['2.12.0-own.2', '2.12.0-own.10', '2.11.0-own.40']), '2.12.0-own.11');
  assert.equal(nextOwn('2.12.1', ['2.12.0-own.10']), '2.12.1-own.1');
  assert.equal(officialPart('2.12.0-own.11'), '2.12.0');
});

test('notes list what is new since the build before, then the merged official notes', () => {
  const base = { version: '2.12.1-own.1', date: '2026-12-26' };
  assert.equal(
    composeNotes({ ...base, changes: '# Changes\n\n- Old\n- Fresh\n', previousChanges: '- Old\n', official: '## [2.12.1] - 2026-12-30' }),
    '## [2.12.1-own.1] - 2026-12-26\n\n### New\n\n- Fresh\n\n## [2.12.1] - 2026-12-30',
  );
  assert.equal(composeNotes({ ...base, changes: '- Old', previousChanges: '- Old', official: 'official' }), 'official');
  assert.match(composeNotes({ ...base, changes: '- Old', previousChanges: '- Old' }), /### Fixes\n\n- Small repairs/);
});

test('work is pending for a missing official release or an unbuilt change, and otherwise not', () => {
  const settled = { official: 'v2.12.0', hasOfficial: true, branchHead: 'a', publishedCommit: 'a' };
  assert.equal(pendingWork(settled), null);
  assert.match(pendingWork({ ...settled, hasOfficial: false }), /v2\.12\.0/);
  assert.match(pendingWork({ ...settled, branchHead: 'b' }), /changes/);
  assert.match(pendingWork({ ...settled, publishedCommit: null }), /changes/);
});

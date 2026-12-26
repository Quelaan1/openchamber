import assert from 'node:assert/strict';
import test from 'node:test';

import { commandFor, exceptKnown, testEnv, testsOf } from './tests.mjs';

test('a change brings its own tests and those next to a changed file', () => {
  const there = new Set(['packages/ui/src/a.test.tsx', 'packages/web/server/lib/b.test.js']);
  const changed = ['packages/ui/src/a.tsx', 'packages/ui/src/a.test.tsx', 'packages/web/server/lib/b.ts', 'packages/web/server/gone.test.js', 'packages/vscode/src/c.test.ts', 'README.md'];
  assert.deepEqual(testsOf(changed, (file) => there.has(file)), [...there]);
});

test('each file runs with the runner of its package', () => {
  assert.equal(commandFor('packages/web/server/lib/b.test.js', '').args[1], 'vitest');
  assert.equal(commandFor('packages/electron/a.test.mjs', "import test from 'node:test';").command, 'node');
  assert.deepEqual(commandFor('packages/ui/src/a.test.tsx', ''), { cwd: 'packages/ui', command: 'bun', args: ['test', '--conditions=openchamber-source', 'src/a.test.tsx'] });
});

test('only the known failing tests are left out', () => {
  assert.deepEqual(exceptKnown([]), []);
  const pattern = new RegExp(exceptKnown(['reads (all) files'])[1]);
  assert.equal(pattern.test('suite reads (all) files'), false);
  assert.equal(pattern.test('suite reads some files'), true);
});

test('the tests see a PATH set after loading, and no commit address', () => {
  const before = { ...process.env };
  try {
    process.env.PATH = '/pinned';
    process.env.GIT_AUTHOR_EMAIL = 'someone@example.com';
    assert.equal(testEnv().PATH, '/pinned');
    assert.equal(testEnv().GIT_AUTHOR_EMAIL, undefined);
  } finally {
    process.env = before;
  }
});

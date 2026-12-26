import assert from 'node:assert/strict';
import test from 'node:test';

import { exceptKnown, failedFiles, failedSuites } from './tests.mjs';

test('failed and hung files are read from the isolated runner with their runner', () => {
  const output = 'NOISY (bun) src/c.test.ts: 5 characters\nFAIL (bun) src/a.test.tsx\nTIMEOUT (node) shell.test.mjs\n\n===== src/a.test.tsx (bun) =====\n';
  assert.deepEqual(failedFiles(output), [{ runner: 'bun', file: 'src/a.test.tsx' }, { runner: 'node', file: 'shell.test.mjs' }]);
});

test('failed suites are named relative to the package', () => {
  const testResults = [{ status: 'failed', name: '/r/server/a.test.js' }, { status: 'passed', name: '/r/server/b.test.js' }];
  assert.deepEqual(failedSuites({ testResults }, '/r'), ['server/a.test.js']);
});

test('only the known failing tests are left out', () => {
  assert.deepEqual(exceptKnown([]), []);
  const pattern = new RegExp(exceptKnown(['reads (all) files'])[1]);
  assert.equal(pattern.test('suite reads (all) files'), false);
  assert.equal(pattern.test('suite reads some files'), true);
});

test('the tests see a PATH set after loading, and no commit address', async () => {
  const { testEnv } = await import('./tests.mjs');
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

import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewFiles } from '../public/mobile-thread-tools.js';

test('review references use the old side for deletions and the new side for context and additions', () => {
  const diff = [
    'diff --git a/old.txt b/new.txt', '--- a/old.txt', '+++ b/new.txt',
    '@@ -5,2 +9,2 @@', ' kept', '-removed', '+added',
    '@@ -30,0 +40 @@', '+another',
  ].join('\n');
  const [file] = reviewFiles(diff);
  assert.equal(file.title, 'new.txt');
  assert.deepEqual(file.lines.map(line => line.ref).filter(Boolean), [
    'new.txt:9', 'old.txt:6（修改前）', 'new.txt:10', 'new.txt:40',
  ]);
});

test('plain unified patches keep deleted files and plus-prefixed source lines separate', () => {
  const files = reviewFiles([
    '--- a/gone.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-old',
    '--- /dev/null', '+++ b/added.txt', '@@ -0,0 +1 @@', '+++ value',
  ].join('\n'));
  assert.deepEqual(files.map(file => file.title), ['gone.txt', 'added.txt']);
  assert.equal(files[0].lines.at(-1).ref, 'gone.txt:1（修改前）');
  assert.equal(files[1].lines.at(-1).ref, 'added.txt:1');
});

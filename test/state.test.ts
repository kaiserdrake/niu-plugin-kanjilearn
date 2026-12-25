import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createBackup, discardQuiz, emptyProgress, finishQuiz, markLearnt, mergeBackup, parseBackup, rateQuiz,
  replaceWithBackup, startQuiz, undoLearnt,
} from '../src/state.js';
import type { Progress } from '../src/types.js';

const learnt = (entries: Record<string, number>): Progress => ({ v: 1, learned: entries });

test('a quiz draws up to ten different unretired kanji', () => {
  const many = learnt(Object.fromEntries([...'一二三四五六七八九十百千'].map(k => [k, 0])));
  many.learned['千'] = 30;
  const start = startQuiz(many, 'a');
  assert.ok(start.ok);
  assert.equal(new Set(start.quiz.items).size, 10);
  assert.ok(!start.quiz.items.includes('千'));
  const small = startQuiz(learnt({ 一: 0, 二: 0 }), 'b');
  assert.ok(small.ok && small.quiz.items.length === 2);
  assert.deepEqual(startQuiz(emptyProgress(), 'c'), { ok: false, reason: 'none-learnt', total: 0 });
  assert.deepEqual(startQuiz(learnt({ 一: 30 }), 'd'), { ok: false, reason: 'all-retired', total: 1 });
});

test('only revealed correct answers count, once, and 29 retires', () => {
  const start = startQuiz(learnt({ 一: 29, 二: 4, 三: 4 }), 'q');
  assert.ok(start.ok);
  const revealed = new Set(['一', '二']);
  let progress = rateQuiz(start.progress, 'q', '三', true, revealed);
  assert.equal(progress, start.progress);
  progress = rateQuiz(progress, 'q', '一', false, revealed);
  progress = rateQuiz(progress, 'q', '一', true, revealed);
  progress = rateQuiz(progress, 'q', '二', false, revealed);
  const done = finishQuiz(progress, 'q')!;
  assert.deepEqual(done.progress, { ...learnt({ 一: 30, 二: 4, 三: 4 }), lastQuiz: 'q' });
  assert.deepEqual(done.summary, { total: 3, correct: 1, incorrect: 1, unrated: 1, retired: ['一'] });
  assert.equal(finishQuiz(done.progress, 'q'), null);
  assert.deepEqual(discardQuiz(progress).learned, start.progress.learned);
});

test('undo takes back one step, also from the open quiz', () => {
  const start = startQuiz(markLearnt(emptyProgress(), '一'), 'q');
  assert.ok(start.ok);
  assert.deepEqual(undoLearnt(start.progress), { ...emptyProgress(), lastQuiz: 'q' });
});

test('backup: merge keeps higher count, replace drops rest, legacy notes ignored', () => {
  const known = new Set(['一', '二', '三']);
  const file = JSON.stringify(createBackup('WORK', learnt({ 一: 5, 二: 1 })));
  const backup = parseBackup(file, known);
  const current = startQuiz(learnt({ 一: 2, 三: 7 }), 'open');
  assert.ok(current.ok);
  const merged = mergeBackup(current.progress, backup);
  assert.deepEqual(merged.learned, { 一: 5, 二: 1, 三: 7 });
  assert.equal(merged.quiz?.id, 'open');
  assert.deepEqual(replaceWithBackup(backup), learnt({ 一: 5, 二: 1 }));

  // Older backups with a notes field still parse and ignore notes.
  const legacy = JSON.stringify({ app: 'kanjilearn', v: 1, domain: 'PERSONAL', learned: { 一: 4 }, notes: { 一: 'old note' } });
  assert.deepEqual(parseBackup(legacy, known), { app: 'kanjilearn', v: 1, domain: 'PERSONAL', learned: { 一: 4 } });

  for (const bad of ['{', '[]', file.replace('kanjilearn', 'other'), file.replace('"一":5', '"一":-1'),
    file.replace('"一":5', '"x":5')]) {
    assert.throws(() => parseBackup(bad, known));
  }
});

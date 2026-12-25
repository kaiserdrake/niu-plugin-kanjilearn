// Progress, ordering, quiz and backup rules. Pure functions: nothing here reads or saves.
// The learning order is the order of data/index.json, so no position is stored.

import type { Backup, Progress, Quiz } from './types.js';

export const RETIRE_AT = 30;
export const QUIZ_SIZE = 10;
const MAX_COUNT = 1_000_000;

export const emptyProgress = (): Progress => ({ v: 1, learned: {} });

export const isLearnt = (progress: Progress, k: string): boolean => Object.hasOwn(progress.learned, k);

/** Index of the first kanji not learnt yet, or -1 when all are. */
export const currentIndex = (order: readonly string[], progress: Progress): number =>
  order.findIndex(k => !isLearnt(progress, k));

export function markLearnt(progress: Progress, k: string): Progress {
  if (isLearnt(progress, k)) return progress;
  return { ...progress, learned: { ...progress.learned, [k]: 0 }, undo: k };
}

/** One step only: takes back the last kanji marked learnt, also from an unfinished quiz. */
export function undoLearnt(progress: Progress): Progress {
  const { undo, quiz, ...rest } = progress;
  if (undo === undefined) return progress;
  const learned = { ...progress.learned };
  delete learned[undo];
  const next: Progress = { ...rest, learned };
  if (quiz) {
    const items = quiz.items.filter(k => k !== undo);
    const ratings = { ...quiz.ratings };
    delete ratings[undo];
    if (items.length) next.quiz = { ...quiz, items, ratings };
  }
  return next;
}

export const quizPool = (progress: Progress): string[] =>
  Object.keys(progress.learned).filter(k => progress.learned[k] < RETIRE_AT);

export const retired = (progress: Progress): string[] =>
  Object.keys(progress.learned).filter(k => progress.learned[k] >= RETIRE_AT);

export type QuizStart =
  | { ok: true; progress: Progress; quiz: Quiz }
  | { ok: false; reason: 'none-learnt' | 'all-retired'; total: number };

/** Reopens the unfinished quiz, or draws up to ten different kanji from the pool. */
export function startQuiz(progress: Progress, id: string, random: () => number = Math.random): QuizStart {
  if (progress.quiz) return { ok: true, progress, quiz: progress.quiz };
  const pool = quizPool(progress);
  if (!pool.length) {
    const total = Object.keys(progress.learned).length;
    return { ok: false, reason: total ? 'all-retired' : 'none-learnt', total };
  }
  const size = Math.min(QUIZ_SIZE, pool.length);
  for (let i = 0; i < size; i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const quiz: Quiz = { id, items: pool.slice(0, size), ratings: {} };
  return { ok: true, progress: { ...progress, quiz, lastQuiz: id }, quiz };
}

/** Rating needs the answer to have been revealed, and may change until the quiz is finished. */
export function rateQuiz(
  progress: Progress, quizId: string, k: string, correct: boolean, revealed: ReadonlySet<string>,
): Progress {
  const { quiz } = progress;
  if (!quiz || quiz.id !== quizId || !quiz.items.includes(k) || !revealed.has(k)) return progress;
  return { ...progress, quiz: { ...quiz, ratings: { ...quiz.ratings, [k]: correct } } };
}

export type QuizSummary = { total: number; correct: number; incorrect: number; unrated: number; retired: string[] };

/**
 * Counts the results and removes the quiz in one value, so that one write saves both.
 * `null` if that quiz is no longer open: it cannot count twice.
 */
export function finishQuiz(progress: Progress, quizId: string): { progress: Progress; summary: QuizSummary } | null {
  const { quiz, ...rest } = progress;
  if (!quiz || quiz.id !== quizId) return null;
  const learned = { ...progress.learned };
  const summary: QuizSummary = { total: quiz.items.length, correct: 0, incorrect: 0, unrated: 0, retired: [] };
  for (const k of quiz.items) {
    const rating = Object.hasOwn(quiz.ratings, k) ? quiz.ratings[k] : undefined;
    if (rating === undefined) summary.unrated++;
    else if (!rating) summary.incorrect++;
    else {
      summary.correct++;
      if (Object.hasOwn(learned, k) && ++learned[k] === RETIRE_AT) summary.retired.push(k);
    }
  }
  return { progress: { ...rest, learned }, summary };
}

/** Ends the quiz without counting. */
export function discardQuiz(progress: Progress): Progress {
  const { quiz: _quiz, ...rest } = progress;
  return rest;
}

// Saved and imported values are checked before use. A bad one throws, so it is never overwritten.

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`Invalid ${what}`);
  return value as Record<string, unknown>;
}

function counts(value: unknown): Record<string, number> {
  for (const count of Object.values(record(value, 'learnt list'))) {
    if (!Number.isInteger(count) || (count as number) < 0 || (count as number) > MAX_COUNT) {
      throw new Error('Invalid correct count');
    }
  }
  return value as Record<string, number>;
}

export function parseProgress(value: unknown): Progress {
  if (value === undefined) return emptyProgress();
  const saved = record(value, 'saved progress');
  if (saved.v !== 1) throw new Error('Unknown version of saved progress');
  counts(saved.learned);
  if (saved.undo !== undefined && typeof saved.undo !== 'string') throw new Error('Invalid saved progress');
  if (saved.quiz !== undefined) {
    const quiz = record(saved.quiz, 'saved quiz');
    const ratings = Object.values(record(quiz.ratings, 'saved quiz'));
    if (typeof quiz.id !== 'string' || !Array.isArray(quiz.items) || !quiz.items.every(k => typeof k === 'string')
      || !ratings.every(rating => typeof rating === 'boolean')) throw new Error('Invalid saved quiz');
  }
  return value as Progress;
}

/** The unfinished quiz and the undo step are not part of a backup. */
export const createBackup = (domain: string, progress: Progress): Backup =>
  ({ app: 'kanjilearn', v: 1, domain, learned: { ...progress.learned } });

/** `known` holds every character of the index. Older backups with `notes` are accepted and ignored. */
export function parseBackup(text: string, known: ReadonlySet<string>): Backup {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Not a JSON file');
  }
  const file = record(value, 'backup');
  if (file.app !== 'kanjilearn' || file.v !== 1) throw new Error('Not a Kanji Learn backup');
  const learned = counts(file.learned);
  if (!Object.keys(learned).every(k => known.has(k))) {
    throw new Error('The backup has an unknown kanji');
  }
  return { app: 'kanjilearn', v: 1, domain: typeof file.domain === 'string' ? file.domain : '', learned };
}

/** Combines learnt kanji with the higher count. The open quiz stays. */
export function mergeBackup(current: Progress, backup: Backup): Progress {
  const learned = { ...current.learned };
  for (const [k, count] of Object.entries(backup.learned)) {
    learned[k] = Object.hasOwn(learned, k) ? Math.max(learned[k], count) : count;
  }
  const { undo: _undo, ...progress } = current;
  return { ...progress, learned };
}

export const replaceWithBackup = (backup: Backup): Progress =>
  ({ v: 1, learned: { ...backup.learned } });

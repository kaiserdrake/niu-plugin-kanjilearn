// What is kept in hub.storage, separately in each domain. A failed write rejects.

import { type CardPatch, type Hub, HubError } from '@9hub/plugin-sdk/client';
import {
  createBackup, emptyProgress, mergeBackup, parseProgress, replaceWithBackup,
} from './state.js';
import type { Backup, Progress } from './types.js';

export const PROGRESS_KEY = 'progress';
export const STORAGE_TIMEOUT_MS = 10_000;

// Writes of this frame run one at a time, each on a fresh read.
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      reason => { clearTimeout(timer); reject(reason); },
    );
  });
}

/**
 * Waits out 9hub's storage rate limit (burst 60, then 20 a second, shared by all frames), so that
 * a long reset is slowed down instead of stopping half way.
 */
async function patiently<T>(request: () => Promise<T>, timeoutMs = STORAGE_TIMEOUT_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await withTimeout(request(), timeoutMs, 'Timed out waiting for 9hub storage');
    } catch (reason) {
      if (attempt >= 40 || !(reason instanceof HubError && reason.code === 'rate_limited')) throw reason;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

const get = <T = unknown>(hub: Hub, key: string, timeoutMs?: number) =>
  patiently(() => hub.storage.get<T>(key), timeoutMs);
const set = (hub: Hub, key: string, value: unknown) => patiently(() => hub.storage.set(key, value));
const remove = (hub: Hub, key: string) => patiently(() => hub.storage.delete(key));

export const loadProgress = async (hub: Hub, timeoutMs?: number): Promise<Progress> =>
  parseProgress(await get(hub, PROGRESS_KEY, timeoutMs));

/** Resolves once saved. `change` returns its argument to leave things as they are. */
export function updateProgress(hub: Hub, change: (progress: Progress) => Progress): Promise<Progress> {
  return inTurn(async () => {
    const before = await loadProgress(hub);
    const after = change(before);
    if (after !== before) await set(hub, PROGRESS_KEY, after);
    return after;
  });
}

/** Legacy `notes:*` keys are kept untouched unless the user explicitly resets the domain. */
const legacyNoteKeys = async (hub: Hub): Promise<string[]> =>
  (await patiently(() => hub.storage.keys())).filter(key => key.startsWith('notes:'));

/** Everything a backup holds, for this hub's domain. */
export function exportBackup(hub: Hub, domain: string): Promise<Backup> {
  return inTurn(async () => createBackup(domain, await loadProgress(hub)));
}

/**
 * Merge reads what is saved first; Replace does not, so that it also repairs bad saved data.
 * Existing `notes:*` keys are left untouched.
 */
export function importBackup(hub: Hub, backup: Backup, mode: 'merge' | 'replace'): Promise<void> {
  return inTurn(async () => {
    const progress = mode === 'merge'
      ? mergeBackup(await loadProgress(hub), backup)
      : replaceWithBackup(backup);
    await set(hub, PROGRESS_KEY, progress);
  });
}

/** Removes learnt kanji, the open quiz and any legacy notes of this domain only. Does not read them. */
export function resetData(hub: Hub): Promise<void> {
  return inTurn(async () => {
    for (const key of await legacyNoteKeys(hub)) await remove(hub, key);
    await set(hub, PROGRESS_KEY, emptyProgress());
  });
}

export type CardKind = 'kanji' | 'quiz';
type CardIds = Record<string, Partial<Record<CardKind, string>>>;

/**
 * Publishes under a new id, because a collapsed card stays collapsed when updated, and removes
 * only the older card of the same kind. The ids are stored: the background frame may restart.
 */
export function replaceCard(hub: Hub, kind: CardKind, publish: (id: string) => Promise<void>): Promise<void> {
  return inTurn(async () => {
    const session = hub.session?.id ?? '';
    const all = (await get<CardIds>(hub, 'cards')) ?? {};
    const old = all[session]?.[kind];
    const id = `${kind}-${Date.now()}`;
    if (old) await hub.cards.remove(old);
    await publish(id);
    const { [session]: mine, ...others } = all;
    // Cards do not outlive a reload, so only recent sessions are worth remembering.
    await set(hub, 'cards', Object.fromEntries([...Object.entries(others).slice(-19), [session, { ...mine, [kind]: id }]]));
  });
}

/** Updates this session's card of `kind`, if one was published. */
export function updateCard(hub: Hub, kind: CardKind, patch: () => Promise<CardPatch>): Promise<void> {
  return inTurn(async () => {
    const id = (await get<CardIds>(hub, 'cards'))?.[hub.session?.id ?? '']?.[kind];
    // A dismissed card, or one from before a reload, is gone: there is nothing to bring up to date.
    if (id) await hub.cards.update(id, await patch()).catch(() => {});
  });
}

// What the kanji card's frame shows. No DOM code, so that it can be tested.

import type { Hub } from '@9hub/plugin-sdk/client';
import { type CardData, loadCardData, loadIndex } from './data.js';
import { currentIndex } from './state.js';
import { loadProgress } from './storage.js';

export type KanjiView =
  | { complete: true; total: number }
  | { complete: false; data: CardData };

export async function loadKanjiView(hub: Hub): Promise<KanjiView> {
  const [{ order, audioBase }, progress] = await Promise.all([loadIndex(), loadProgress(hub)]);
  const index = currentIndex(order, progress);
  if (index < 0) return { complete: true, total: order.length };
  const data = await loadCardData(order[index], audioBase);
  return { complete: false, data };
}

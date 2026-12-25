// Command and card button handlers. No DOM code, so that they run under the SDK's test host.

import { type CardInput, type Hub, HubError, type PluginOptions } from '@9hub/plugin-sdk/client';
import { parseAction, USAGE } from './command.js';
import { loadIndex } from './data.js';
import { currentIndex, markLearnt, startQuiz, undoLearnt } from './state.js';
import { loadProgress, PROGRESS_KEY, replaceCard, updateCard, updateProgress } from './storage.js';
import type { Progress } from './types.js';

/**
 * Publishes a card that 9hub closes on the next prompt, unless it is pinned. A 9hub without
 * `dismissOnPrompt` refuses the unknown field, so the card is then published without it.
 */
async function publishTransient(hub: Hub, card: CardInput) {
  try {
    await hub.cards.publish({ ...card, dismissOnPrompt: true } as CardInput);
  } catch (reason) {
    if (!(reason instanceof HubError && reason.code === 'bad_request')) throw reason;
    await hub.cards.publish(card);
  }
}

/** Marks the current kanji learnt. `marked` stays undefined when all are. */
async function next(hub: Hub, order: string[]) {
  let marked: string | undefined;
  const progress = await updateProgress(hub, before => {
    marked = order[currentIndex(order, before)];
    return marked === undefined ? before : markLearnt(before, marked);
  });
  return { progress, marked };
}

/** The parts of the kanji card that 9hub draws. */
function header(order: string[], progress: Progress, message?: string) {
  const complete = currentIndex(order, progress) < 0;
  const total = order.length.toLocaleString('en-US');
  const actions = [
    ...(complete ? [] : [{ id: 'next', label: 'Next', variant: 'primary' as const }]),
    ...(progress.undo === undefined ? [] : [{ id: 'undo', label: 'Undo' }]),
    { id: 'quiz', label: 'Quiz' },
  ];
  return {
    badge: `${Object.keys(progress.learned).length} / ${total}`,
    // 9hub refuses an empty subtitle; `undefined` clears an older one.
    subtitle: [message, complete ? `All ${total} learnt` : ''].filter(Boolean).join('. ') || undefined,
    actions,
  };
}

const marking = (k: string | undefined) => k === undefined ? undefined : `Marked ${k} learnt`;

async function showKanji(hub: Hub, order: string[], progress: Progress, message?: string) {
  return replaceCard(hub, 'kanji', id => publishTransient(hub, {
    id,
    title: 'Kanji Learn',
    ...header(order, progress, message),
    placement: 'bottom',
    defaultExpanded: true,
    dismissible: true,
    surface: { id: 'kanji', height: 160 },
  }));
}

/** Brings the buttons and counts of the card up to date after a change made elsewhere. */
function refresh(hub: Hub) {
  updateCard(hub, 'kanji', async () => {
    const { order } = await loadIndex();
    return header(order, await loadProgress(hub));
  }).catch(error => console.error(error));
}

/** Sent by a frame that changed progress, to start the background frame if it is not running. */
export const REFRESH = 'refresh';

async function openQuiz(hub: Hub) {
  let result: ReturnType<typeof startQuiz> | undefined;
  await updateProgress(hub, before => {
    result = startQuiz(before, `q${Date.now()}`);
    return result.ok ? result.progress : before;
  });
  if (!result!.ok) {
    return hub.notify(result!.reason === 'none-learnt'
      ? 'Learn a kanji first with /kanji next'
      : `All learnt kanji are retired (${result!.total})`, 'info');
  }
  const { quiz } = result!;
  await replaceCard(hub, 'quiz', id => publishTransient(hub, {
    id,
    title: 'Kanji quiz',
    badge: `${quiz.items.length} kanji`,
    placement: 'bottom',
    defaultExpanded: true,
    dismissible: true,
    surface: { id: 'quiz', height: 176 },
  }));
}

// Errors are thrown: 9hub then reports them and restores the typed command.
export const background: PluginOptions = {
  setup(client) {
    // Surface frames connect with these options too; only the background draws card headers.
    if (client.frame.role !== 'background') return;
    // Read early: every command needs it.
    void loadIndex().catch(() => {});
    client.on('storage.changed', ({ keys }, hub) => { if (keys.includes(PROGRESS_KEY)) refresh(hub); });
    client.on('message', ({ data }, hub) => { if (data === REFRESH) refresh(hub); });
    // A card of another session of this domain may have missed changes while it was not shown.
    let shown = client.context.session?.id;
    client.on('context', ({ context }, hub) => {
      if (context.session && context.session.id !== shown) refresh(hub);
      shown = context.session?.id;
    });
  },
  commands: {
    async kanji({ args }, hub) {
      const action = parseAction(args);
      if (!action) return hub.notify(USAGE, 'warning');
      if (action === 'quiz') return openQuiz(hub);
      const { order } = await loadIndex();
      if (action === 'show') return showKanji(hub, order, await loadProgress(hub));
      const { progress, marked } = await next(hub, order);
      await showKanji(hub, order, progress, marking(marked));
    },
  },
  cardActions: {
    async next({ cardId }, hub) {
      const { order } = await loadIndex();
      const { progress, marked } = await next(hub, order);
      await hub.cards.update(cardId, header(order, progress, marking(marked)));
    },
    async undo({ cardId }, hub) {
      const { order } = await loadIndex();
      let undone: string | undefined;
      const progress = await updateProgress(hub, before => {
        undone = before.undo;
        return undoLearnt(before);
      });
      await hub.cards.update(cardId, header(order, progress, undone && `Undid ${undone}`));
    },
    async quiz(_event, hub) {
      await openQuiz(hub);
    },
  },
};

export type KanjiAction = 'show' | 'next' | 'quiz';

export const USAGE = 'Use /kanji show, next or quiz';

/** `null` for anything else: `next` changes progress, so extra words are not ignored. */
export function parseAction(args: readonly string[]): KanjiAction | null {
  if (args.length === 0) return 'show';
  const word = args[0].toLowerCase();
  return args.length === 1 && (word === 'show' || word === 'next' || word === 'quiz') ? word : null;
}

// Shapes of public/data (see tools/SCHEMA.md) and the card's props.
export type Path = { d: string; t?: string };
export type Glyph = { viewBox: string; paths: Path[]; evenOdd?: true };

export type Kanji = {
  k: string; id: string; name: string; meaning: string;
  grade: number | null; strokes: number; kun: string; on: string;
  radical: string | null; position: string | null;
  examples: [japanese: string, english: string][];
};
/** data/index.json: every kanji in learning order, as one string. */
export type IndexFile = { v: 1; audioBase: string; kanji: string };
export type KanjiRecord = Kanji & { v: 1; stroke: StrokeData };

export type Radical = { nameJa: string; meaning: string; strokes: number; glyph: Glyph; derivation: Glyph | null };
/** data/radicals/<stem>.json, with the position icons of the kanji that use it. */
export type RadicalRecord = Radical & { v: 1; positions: Record<string, Glyph> };

export type StrokeData = { viewBox: string; paths: Path[]; frames: number[][]; times: number[] | null };

export type KanjiCardProps = {
  kanji: Kanji;
  audioBase: string;
  radical: Radical | null;
  position: Glyph | null;
  stroke: StrokeData;
  audioAllowed: boolean;
};

// Saved per domain (see state.ts).
export type Quiz = { id: string; items: string[]; ratings: Record<string, boolean> };
export type Progress = {
  v: 1;
  learned: Record<string, number>; // kanji -> times marked correct
  quiz?: Quiz;
  lastQuiz?: string; // id of the latest quiz started, so that an older summary stays hidden
  undo?: string; // last kanji marked learnt
};
export type Backup = { app: 'kanjilearn'; v: 1; domain: string; learned: Record<string, number> };

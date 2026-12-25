# kanjilearn

A 9hub plugin (SDK 2.0) for learning and quizzing 1,235 kanji, using data from
[Kanji alive](https://github.com/kanjialive/kanji-data-media). See [Credits](#credits).

## Commands

| Command | Action |
|---|---|
| `/kanji` or `/kanji show` | Show the current kanji |
| `/kanji next` | Mark the current kanji learnt and show the next one |
| `/kanji quiz` | Quiz up to 10 learnt kanji; 30 correct answers retires a kanji |

Progress is kept separately in each domain and browser. Use the plugin's settings page to
export, import or reset it. Example audio is streamed from `media.kanjialive.com` and is
off in WORK.

## Build

`public/data/` is generated and not in git, so create it first on a fresh clone (needs network).

```sh
python3 -I tools/build-data.py
npm install
npm run typecheck && npm test && npm run check
npm run pack   # release/kanjilearn-1.0.0.tgz
```

## Install

1. Run `npm run build`.
2. In 9hub, open **Plugins → Add plugin** and enter the absolute path of a copy of `dist`
   (or an HTTPS link to the `.tgz`).
3. Review the capabilities, network host and domains, then **Enable**. WORK has its own switch.
4. Type `/kanji`.

While developing, **Link for development** serves new builds straight from `dist`.

## Regenerating the data

The output goes to `public/data/`, from a pinned upstream commit.

`python3 -I tools/build-data.py`; see `tools/SCHEMA.md`.

## Credits

Kanji data, stroke drawings, handwriting videos, radicals and example audio are by
**Kanji alive** (https://kanjialive.com, credits: https://kanjialive.com/credits/).

- Source: https://github.com/kanjialive/kanji-data-media, commit
  `e1e24d39fc43e839948a8c7e99743b0994dedad5`
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0),
  https://creativecommons.org/licenses/by/4.0/
- Changes: reformatted. The data is converted to JSON, reordered and split into one file per
  kanji and per radical; drawings are reduced to path data; videos are renamed. `NOTICE`, which
  is included in the package, lists every change.

Kanji alive does not endorse this plugin.

## Licence

The plugin's own code and documentation are © kaiserdrake, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (see `LICENSE`), the same licence as
the Kanji alive data. Third-party parts keep their own licences: Kanji alive data and media
(above), Preact (MIT, see `NOTICE`) and the 9hub plugin SDK archive in `vendor/`.

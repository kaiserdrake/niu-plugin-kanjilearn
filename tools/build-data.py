#!/usr/bin/env python3
"""Generate public/data/ from pinned upstream sources. Standard library only.

    python3 -I tools/build-data.py [--source DIR]

--source DIR keeps the download (repo.tar.gz) for reruns; files already there are
not downloaded again. Without it a fresh temp directory is used. Keep DIR outside
this repo. Downloaded data is untrusted: it is only parsed, never extracted or
executed. See tools/SCHEMA.md for the output format.

tools/hashes.json pins the source hashes and records the output hashes.
"""

import argparse
import collections
import csv
import hashlib
import io
import json
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data"
HASHES = ROOT / "tools" / "hashes.json"

COMMIT = "e1e24d39fc43e839948a8c7e99743b0994dedad5"
REPO_URL = f"https://codeload.github.com/kanjialive/kanji-data-media/tar.gz/{COMMIT}"
AUDIO_BASE = "https://media.kanjialive.com/examples_audio/audio-mp3/"

KANJI_COUNT = 1235
FRAME_COUNT = 11929
EXAMPLE_COUNT = 10156
# A stroke set in the upstream zip that no CSV entry refers to.
ORPHAN_FRAMES = {f"kanji_strokes/chou_asa_{n}.svg" for n in range(1, 13)}
MAX_MEMBER = 64 * 1024 * 1024

CSV_PATH = "language-data/ka_data.csv"
STROKES_ZIP = "kanji-strokes/kanji_strokes.zip"
VIDEO_ZIP = "kanji-animations/animations-mp4.zip"
RADICAL_ZIP = "radical-animations/radical-animations.zip"
TIMINGS_DIR = "kanji-animations/stroke_timings/"
GLYPH_DIR = "radical-characters/"
POSITION_DIR = "radical-positions/"

# Radicals that share a romanised name: (rad_name, radical code point) -> asset stem.
RADICAL_STEMS = {
    ("hi", 0x2F55): "hi-fire",
    ("hihen", 0xE709): "hihen-fire",
    ("gen", 0x2F94): "gen-word",
    ("ki", 0x2EE9): "ki-yellow",
    ("otsu", 0x2F04): "otsu-nine",
}

PATH_D = re.compile(r"[MmZzLlHhVvCcSsQqTtAa0-9eE+\-.,\s]+")
TRANSFORM = re.compile(r"(?:\s*(?:translate|scale|matrix|rotate)\([0-9eE+\-.,\s]*\))+\s*")
NUMBER = r"-?\d+(?:\.\d+)?"


class BuildError(Exception):
    pass


def check(condition, message):
    if not condition:
        raise BuildError(message)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def fetch(url, path):
    if path.exists():
        return
    print(f"downloading {url}")
    request = urllib.request.Request(url, headers={"User-Agent": "data-build/1.0"})
    partial = path.with_suffix(".partial")
    with urllib.request.urlopen(request, timeout=300) as response, open(partial, "wb") as out:
        shutil.copyfileobj(response, out)
    partial.rename(path)


class Repo:
    """Reads members of the repo tarball in memory and hashes what is used."""

    def __init__(self, path):
        self.tar = tarfile.open(path, "r:gz")
        self.members = {}
        for member in self.tar.getmembers():
            if member.isfile() and "/" in member.name:
                self.members[member.name.split("/", 1)[1]] = member
        self.used = {}

    def read(self, name):
        check(name in self.members, f"missing in repo: {name}")
        member = self.members[name]
        check(member.size <= MAX_MEMBER, f"member too large: {name}")
        data = self.tar.extractfile(member).read()
        self.used[name] = sha256(data)
        return data

    def zip(self, name):
        return zipfile.ZipFile(io.BytesIO(self.read(name)))


def zip_read(archive, name):
    info = archive.getinfo(name)
    check(info.file_size <= MAX_MEMBER, f"zip member too large: {name}")
    return archive.read(info)


def check_xml(data, name):
    """UTF-8 only: the byte search for entity declarations would miss them in another encoding."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = None
    check(text is not None and "\0" not in text, f"{name}: not UTF-8")
    declared = re.match(r"""<\?xml[^>]*?encoding\s*=\s*["']([^"']*)""", text)
    check(not declared or declared[1].lower() == "utf-8", f"{name}: not UTF-8")
    check(b"<!ENTITY" not in data, f"{name}: entity declaration")


def svg_glyph(data, name):
    """Extract viewBox, path data and transforms. Returns None for a text placeholder."""
    check_xml(data, name)
    root = ET.fromstring(data)
    local = lambda element: element.tag.rsplit("}", 1)[-1]
    check(local(root) == "svg", f"{name}: not an SVG")
    box = root.get("viewBox", "").split()
    check(len(box) == 4 and all(re.fullmatch(NUMBER, v) for v in box), f"{name}: viewBox")
    view_box = " ".join(f"{float(v):g}" for v in box)
    paths = []
    flags = {"even_odd": False, "text": False}

    def walk(element, transforms):
        tag = local(element)
        if tag in ("metadata", "title", "desc", "description"):
            return
        if tag == "text":
            flags["text"] = True
            return
        if tag == "defs":
            check(len(element) == 0, f"{name}: non-empty defs")
            return
        if tag == "rect":  # OmniGraffle page background
            size = (element.get("x"), element.get("y"), element.get("width"), element.get("height"))
            check(element.get("fill") == "white" and size == ("0", "0", box[2], box[3]),
                  f"{name}: unexpected rect")
            return
        check(tag in ("svg", "g", "path"), f"{name}: unexpected element <{tag}>")
        for attribute in ("style", "display", "visibility", "opacity", "mask", "clip-path"):
            check(element.get(attribute) is None, f"{name}: unexpected {attribute}")
        if element.get("fill-rule") == "evenodd":
            flags["even_odd"] = True
        transform = element.get("transform")
        if transform is not None:
            check(TRANSFORM.fullmatch(transform), f"{name}: transform")
            transforms = transforms + [" ".join(transform.split())]
        if tag == "path":
            check(element.get("fill") in (None, "black", "#000000"), f"{name}: path fill")
            check(element.get("stroke") in (None, "none"), f"{name}: path stroke")
            d = element.get("d", "")
            check(PATH_D.fullmatch(d), f"{name}: path data")
            path = {"d": " ".join(d.split())}
            if transforms:
                path["t"] = " ".join(transforms)
            paths.append(path)
        for child in element:
            walk(child, transforms)

    walk(root, [])
    if flags["text"]:
        check(not paths, f"{name}: mixed text and paths")
        return None
    check(paths, f"{name}: no paths")
    glyph = {"viewBox": view_box, "paths": paths}
    if flags["even_odd"]:
        glyph["evenOdd"] = True
    return glyph


def read_entries(repo):
    rows = list(csv.DictReader(io.StringIO(repo.read(CSV_PATH).decode("utf-8-sig"))))
    check(len(rows) == KANJI_COUNT, f"CSV rows: {len(rows)}")
    check(len({r["kanji"] for r in rows}) == KANJI_COUNT, "duplicate kanji")
    check(len({r["kname"] for r in rows}) == KANJI_COUNT, "duplicate kname")
    for index, row in enumerate(rows):
        kanji = row["kanji"]
        check(len(kanji) == 1, f"row {index}: kanji")
        check(re.fullmatch(r"[A-Za-z()\-]+|\d+", row["kname"]), f"{kanji}: kname {row['kname']!r}")
        row["index"] = index
        row["strokes"] = int(row["kstroke"])
        row["grade"] = None if row["kgrade"] == "n/a" else int(row["kgrade"])
        check(row["grade"] is None or 1 <= row["grade"] <= 6, f"{kanji}: grade")
        examples = json.loads(row["examples"])
        check(1 <= len(examples) <= 12, f"{kanji}: example count")
        check(all(len(e) == 2 and all(isinstance(s, str) and s.strip() for s in e) for e in examples),
              f"{kanji}: example shape")
        row["examples"] = examples
    check(sum(len(r["examples"]) for r in rows) == EXAMPLE_COUNT, "example total")
    # Learning order: grade 1-6 then ungraded, by stroke count, then CSV order; 々 last.
    rows.sort(key=lambda r: (r["kanji"] == "々", r["grade"] or 7, r["strokes"], r["index"]))
    return rows


def radical_stem(row):
    if not row["rad_name"]:
        return None
    check(len(row["radical"]) == 1, f"{row['kanji']}: radical")
    stem = RADICAL_STEMS.get((row["rad_name"], ord(row["radical"])), row["rad_name"])
    check(re.fullmatch(r"[a-z\-]+", stem), f"{row['kanji']}: radical name {stem!r}")
    return stem


def position_name(row):
    return row["rad_position"].split(",")[-1].strip() or None


def build_radicals(repo, rows):
    """One record per radical, with the position icons of the kanji that use it."""
    info, used = {}, collections.defaultdict(set)
    for row in rows:
        stem = radical_stem(row)
        position = position_name(row)
        check(stem or not position, f"{row['kanji']}: position without radical")
        if stem is None:
            continue
        value = {"nameJa": row["rad_name_ja"], "meaning": row["rad_meaning"],
                 "strokes": int(row["rad_stroke"])}
        check(info.setdefault(stem, value) == value, f"radical {stem}: conflicting details")
        if position:
            used[stem].add(position)
    positions = {}
    for name in sorted({position_name(r) for r in rows} - {None}):
        check(re.fullmatch(r"[a-z]+", name), f"position {name!r}")
        positions[name] = svg_glyph(repo.read(f"{POSITION_DIR}{name}.svg"), f"position {name}")
        check(positions[name], f"position {name}: no paths")
    animations = repo.zip(RADICAL_ZIP)
    radicals = {}
    for stem in sorted(info):
        glyph = svg_glyph(repo.read(f"{GLYPH_DIR}{stem}.svg"), f"glyph {stem}")
        check(glyph, f"radical {stem}: no glyph")
        frame = f"radical-animations/{stem}0.svg"
        derivation = svg_glyph(zip_read(animations, frame), frame)
        radicals[stem] = dict(info[stem], glyph=glyph, derivation=derivation,
                              positions={n: positions[n] for n in sorted(used[stem])})
    return radicals


def build_strokes(repo, rows):
    archive = repo.zip(STROKES_ZIP)
    names = {n for n in archive.namelist() if n.endswith(".svg")}
    check(len(names) == FRAME_COUNT, f"stroke frames: {len(names)}")
    check(sum(r["strokes"] for r in rows) == FRAME_COUNT - len(ORPHAN_FRAMES), "stroke total")
    used = set()
    strokes = {}
    for row in rows:
        paths, seen, frames, view_box = [], {}, [], None
        for number in range(1, row["strokes"] + 1):
            name = f"kanji_strokes/{row['kname']}_{number}.svg"
            check(name in names, f"{row['kanji']}: missing {name}")
            used.add(name)
            glyph = svg_glyph(zip_read(archive, name), name)
            check(glyph and "evenOdd" not in glyph, f"{name}: unusable frame")
            check(view_box in (None, glyph["viewBox"]), f"{name}: viewBox changes")
            view_box = glyph["viewBox"]
            frame = []
            for path in glyph["paths"]:
                key = (path["d"], path.get("t"))
                if key not in seen:
                    seen[key] = len(paths)
                    paths.append(path)
                frame.append(seen[key])
            frames.append(frame)
        timing = f"{TIMINGS_DIR}{row['kname']}_00.txt"
        times = None
        if timing in repo.members:
            times = [round(float(v), 6) for v in repo.read(timing).decode("ascii").split()]
            check(all(a <= b for a, b in zip(times, times[1:])) and all(v >= 0 for v in times),
                  f"{row['kanji']}: timings not ascending")
            times = times or None
        strokes[row["kanji"]] = {"viewBox": view_box, "paths": paths, "frames": frames,
                              "times": times}
    check(names - used == ORPHAN_FRAMES, "unexpected unused stroke frames")
    return strokes


def build_videos(repo, rows, staging):
    archive = repo.zip(VIDEO_ZIP)
    names = {n for n in archive.namelist() if n.endswith(".mp4")}
    check(len(names) == KANJI_COUNT, f"videos: {len(names)}")
    (staging / "video").mkdir()
    for row in rows:
        data = zip_read(archive, f"kanji-animations/{row['kname']}_00.mp4")
        check(data[4:8] == b"ftyp", f"{row['kanji']}: not an MP4")
        (staging / "video" / f"{code_id(row['kanji'])}.mp4").write_bytes(data)


def code_id(kanji):
    return f"{ord(kanji):05x}"


def kanji_record(row, stroke):
    return {
        "v": 1,
        "k": row["kanji"],
        "id": code_id(row["kanji"]),
        "name": row["kname"],
        "meaning": row["kmeaning"],
        "grade": row["grade"],
        "strokes": row["strokes"],
        "kun": row["kunyomi_ja"],
        "on": row["onyomi_ja"],
        "radical": radical_stem(row),
        "position": position_name(row),
        "examples": row["examples"],
        "stroke": stroke,
    }


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    path.write_bytes((text + "\n").encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", type=Path, help="download cache outside the repo")
    args = parser.parse_args()

    source = (args.source or Path(tempfile.mkdtemp(prefix="kanjilearn-src."))).resolve()
    check(not source.is_relative_to(ROOT), "--source must be outside the repo")
    source.mkdir(parents=True, exist_ok=True)
    print(f"sources: {source}")
    repo_path = source / "repo.tar.gz"
    fetch(REPO_URL, repo_path)

    pinned = json.loads(HASHES.read_text())["sources"] if HASHES.exists() else None

    repo = Repo(repo_path)
    rows = read_entries(repo)
    staging = Path(tempfile.mkdtemp(prefix=".data-", dir=ROOT / "tools"))
    try:
        # The index is all that is needed to find the current kanji: the order, as one string.
        write_json(staging / "index.json",
                   {"v": 1, "audioBase": AUDIO_BASE, "kanji": "".join(r["kanji"] for r in rows)})
        for stem, radical in build_radicals(repo, rows).items():
            write_json(staging / "radicals" / f"{stem}.json", {"v": 1, **radical})
        strokes = build_strokes(repo, rows)
        for row in rows:
            write_json(staging / "kanji" / f"{code_id(row['kanji'])}.json",
                       kanji_record(row, strokes[row["kanji"]]))
        build_videos(repo, rows, staging)
        repo.read("LICENSE.md")

        files = sorted(p for p in staging.rglob("*") if p.is_file())
        outputs = {p.relative_to(staging).as_posix(): sha256(p.read_bytes()) for p in files}
        # The tarball's own bytes are not pinned (GitHub may re-compress it); its contents are.
        sources = {
            "kanjiDataMedia": {"url": REPO_URL, "commit": COMMIT,
                               "files": dict(sorted(repo.used.items()))},
        }
        if pinned:
            check(pinned["kanjiDataMedia"] == sources["kanjiDataMedia"],
                  "upstream repo contents differ from tools/hashes.json")

        staging.chmod(0o755)
        if OUT.exists():
            shutil.rmtree(OUT)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        staging.rename(OUT)
    finally:
        if staging.exists():
            shutil.rmtree(staging)

    HASHES.write_text(json.dumps({"sources": sources, "outputs": outputs}, indent=1,
                                 ensure_ascii=False) + "\n", encoding="utf-8")

    sizes, counts = collections.Counter(), collections.Counter()
    for name in outputs:
        group = name.split("/")[0]
        sizes[group] += (OUT / name).stat().st_size
        counts[group] += 1
    for group in sorted(sizes):
        print(f"{group}: {counts[group]} file(s), {sizes[group]:,} bytes")
    print(f"total: {sum(counts.values())} files, {sum(sizes.values()):,} bytes")


if __name__ == "__main__":
    try:
        main()
    except BuildError as error:
        sys.exit(f"build-data: {error}")

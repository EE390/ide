#!/usr/bin/env python3
"""Copy the assembler and processor model from the course website into the IDE.

The two projects deliberately share one implementation, so that the tests in
course_website (assembler vs ASEM-51, processor vs the Python emulator) cover the
desktop app as well.

    python scripts/sync_engines.py            # copy, assuming ../course_website
    python scripts/sync_engines.py --check    # fail if the copies have drifted
    python scripts/sync_engines.py --from PATH

CI runs --check against the published website files.
"""
import argparse
import pathlib
import sys
import urllib.request

FILES = ["asm8051.js", "emu8051.js"]
RAW = "https://raw.githubusercontent.com/EE390/course_website/main/assets/js/lab/"

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEST = ROOT / "ui" / "engines"


def source_bytes(source: str, name: str) -> bytes:
    if source == "github":
        with urllib.request.urlopen(RAW + name, timeout=30) as r:
            return r.read()
    path = pathlib.Path(source) / "assets" / "js" / "lab" / name
    if not path.exists():
        sys.exit(f"not found: {path}\nPass --from with the path to your course_website checkout.")
    return path.read_bytes()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="source", default=str(ROOT.parent / "course_website"),
                    help="course_website checkout, or 'github' to fetch the published files")
    ap.add_argument("--check", action="store_true", help="only report drift, change nothing")
    args = ap.parse_args()

    drift = []
    for name in FILES:
        want = source_bytes(args.source, name)
        dest = DEST / name
        have = dest.read_bytes() if dest.exists() else b""
        if want == have:
            print(f"ok      {name}")
            continue
        if args.check:
            drift.append(name)
            print(f"DRIFT   {name}  ({len(have)} bytes here, {len(want)} bytes upstream)")
        else:
            DEST.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(want)
            print(f"copied  {name}  ({len(want)} bytes)")

    if drift:
        print("\nThe IDE's copies differ from the website's."
              "\nRun: python scripts/sync_engines.py --from ../course_website")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Stage a minimal mcs51-only SDCC into src-tauri/resources/sdcc for bundling.

A full SDCC install is about 236 MB, most of it targets this course never uses
(the non-free PIC support alone is 153 MB). The app only needs the C compiler,
the preprocessor and its cc1 backend, the 8051 assembler and the linker, plus the
mcs51 headers and the small-model libraries: about 15 MB.

    python scripts/stage_sdcc.py                    # from ../../instructor/tools/sdcc
    python scripts/stage_sdcc.py --from PATH        # from another SDCC install
    python scripts/stage_sdcc.py --check            # report what is staged, change nothing

The staged tree is gitignored: it is 15 MB of GPL binaries that do not belong in
this repository's history, and it differs per platform. Build machines run this
before `cargo tauri build`; see .github/workflows/build.yml.

SDCC is GPL and the IDE is MIT. Invoking sdcc as a separate program is mere
aggregation, so the two can ship together, but the bundle has to carry SDCC's
licence and a source offer -- this script copies the licence files it finds.
"""
import argparse
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEST = ROOT / "src-tauri" / "resources" / "sdcc"
DEFAULT_SRC = ROOT.parent / "instructor" / "tools" / "sdcc"

# The four programs sdcc drives, by their stem. Windows adds .exe; everything
# else has no extension.
PROGRAMS = ["sdcc", "sdcpp", "sdas8051", "sdld"]

# Header and library directories, relative to the SDCC root. sdcc finds these
# as bin/../include and bin/../lib/small, so the layout has to be preserved.
TREES = ["include/mcs51", "lib/small"]

LICENCES = ["COPYING", "COPYING3", "LICENSE", "COPYING.txt", "LICENSE.txt"]

NOTICE = """\
The EE 390 IDE bundles SDCC, the Small Device C Compiler, to build C programs for
the 8051. SDCC is a separate program: the IDE runs it as a subprocess and does not
link against it.

    SDCC is free software published under the GNU General Public License.
    Copyright (C) the SDCC contributors.
    Home page and source: https://sdcc.sourceforge.net/

The IDE itself is MIT-licensed; see LICENSE in the repository. Shipping the two
together is aggregation, not a combined work, so the licences do not conflict.

The bundled files are unmodified, trimmed to the mcs51 target: the compiler
driver, preprocessor and its cc1 backend, the 8051 assembler and linker, the
mcs51 headers and the small-model libraries.

Corresponding source for this build is available from the SDCC project at the
address above. Version bundled: {version}
"""


def sdcc_version(src: pathlib.Path) -> str:
    """Ask the compiler itself, so the notice cannot drift from what ships."""
    exe = "sdcc.exe" if (src / "bin" / "sdcc.exe").exists() else "sdcc"
    try:
        out = subprocess.run([str(src / "bin" / exe), "--version"],
                             capture_output=True, text=True, timeout=30).stdout
    except (OSError, subprocess.SubprocessError):
        return "unknown"
    match = re.search(r"\b(\d+\.\d+\.\d+)\b", out)
    return match.group(1) if match else "unknown"


def find_programs(src: pathlib.Path) -> list[pathlib.Path]:
    """The compiler binaries, however this platform spells them."""
    found = []
    for stem in PROGRAMS:
        for name in (stem, stem + ".exe"):
            path = src / "bin" / name
            if path.exists():
                found.append(path)
                break
        else:
            sys.exit(f"missing from {src / 'bin'}: {stem}\n"
                     f"Is --from pointing at an SDCC installation?")
    return found


def find_cc1(src: pathlib.Path) -> pathlib.Path:
    """sdcpp shells out to cc1, which sits under a host/version path in libexec.

    The triplet and gcc version vary by build, so glob rather than hardcode.
    Prefer the deepest match: the versioned copy is the one sdcpp looks up, and
    some builds also leave an identical copy one level up.
    """
    matches = sorted(src.glob("libexec/sdcc/**/cc1*"), key=lambda p: len(p.parts), reverse=True)
    matches = [m for m in matches if m.is_file()]
    if not matches:
        sys.exit(f"no cc1 under {src / 'libexec'}\n"
                 "Without it sdcpp fails with \"cannot execute 'cc1'\".")
    return matches[0]


def copy(src_path: pathlib.Path, rel: pathlib.PurePath) -> int:
    dest = DEST / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src_path.is_dir():
        shutil.copytree(src_path, dest, dirs_exist_ok=True)
        return sum(f.stat().st_size for f in dest.rglob("*") if f.is_file())
    shutil.copy2(src_path, dest)
    return dest.stat().st_size


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="source", default=str(DEFAULT_SRC),
                    help="an SDCC installation to trim (default: ../instructor/tools/sdcc)")
    ap.add_argument("--check", action="store_true", help="report what is staged, change nothing")
    args = ap.parse_args()

    if args.check:
        if not DEST.exists():
            print(f"MISSING  {DEST}\nRun: python scripts/stage_sdcc.py")
            return 1
        files = [f for f in DEST.rglob("*") if f.is_file()]
        total = sum(f.stat().st_size for f in files)
        print(f"ok      {len(files)} files, {total / 1e6:.1f} MB in {DEST}")
        return 0

    src = pathlib.Path(args.source)
    if not src.exists():
        sys.exit(f"not found: {src}\nPass --from with the path to an SDCC installation.")

    if DEST.exists():
        shutil.rmtree(DEST)

    total = 0
    for prog in find_programs(src):
        total += copy(prog, pathlib.PurePath("bin") / prog.name)
        print(f"copied  bin/{prog.name}")

    cc1 = find_cc1(src)
    rel = cc1.relative_to(src)
    total += copy(cc1, rel)
    print(f"copied  {rel.as_posix()}")

    # Top-level headers (stdint.h and friends) without the other targets' subdirectories.
    for header in sorted((src / "include").glob("*.h")):
        total += copy(header, pathlib.PurePath("include") / header.name)
    print(f"copied  include/*.h")

    for tree in TREES:
        if not (src / tree).exists():
            sys.exit(f"missing from {src}: {tree}")
        total += copy(src / tree, pathlib.PurePath(tree))
        print(f"copied  {tree}/")

    (DEST / "NOTICE.txt").write_text(NOTICE.format(version=sdcc_version(src)), encoding="utf-8")
    print("wrote   NOTICE.txt")

    found = [n for n in LICENCES if (src / n).exists()]
    for name in found:
        total += copy(src / name, pathlib.PurePath(name))
        print(f"copied  {name}")

    print(f"\n{total / 1e6:.1f} MB staged in {DEST}")

    if not found:
        print("\nWARNING: this SDCC build ships no licence text, so none was copied.")
        print("The GPL requires the full licence to travel with the binaries.")
        print("Before distributing installers, put a copy of the GPL next to the compiler:")
        print(f"    curl -o {DEST / 'COPYING'} https://www.gnu.org/licenses/gpl-2.0.txt")
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

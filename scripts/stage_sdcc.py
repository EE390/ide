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

# Header and library directories, relative to the data root (see data_root).
# sdcc finds these relative to its own binary, so the layout has to be preserved.
# include/asm/mcs51 holds features.h, which sdcc-lib.h pulls in for every standard
# header: without it, #include <stdio.h> (or string.h, stdlib.h) fails to compile.
TREES = ["include/mcs51", "include/asm/mcs51", "include/asm/default", "lib/small"]

# Where the data root can sit. Windows installs put include/ and lib/ beside bin/;
# the Linux and macOS release tarballs use the Unix layout, share/sdcc/include.
DATA_ROOTS = [pathlib.PurePath("."), pathlib.PurePath("share/sdcc")]

LICENCES = ["COPYING", "COPYING3", "LICENSE", "COPYING.txt", "COPYING3.txt", "LICENSE.txt"]

NOTICE = """\
The 8051 IDE bundles SDCC, the Small Device C Compiler, to build C programs for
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


def data_root(src: pathlib.Path) -> pathlib.PurePath:
    """The directory holding include/ and lib/, relative to the SDCC root.

    sdcc was built knowing which layout it lives in, so the staged tree keeps
    whichever one the source has rather than normalising it.
    """
    for rel in DATA_ROOTS:
        if (src / rel / "include" / "mcs51").is_dir():
            return rel
    tried = ", ".join((rel / "include/mcs51").as_posix() for rel in DATA_ROOTS)
    sys.exit(f"no mcs51 headers in {src} (tried {tried})\n"
             "Is --from pointing at an SDCC installation?")


def find_cc1(src: pathlib.Path) -> pathlib.Path:
    """sdcpp shells out to cc1, which usually sits under a host/version path in libexec.

    The triplet and gcc version vary by build, so glob rather than hardcode.
    Prefer the deepest match: the versioned copy is the one sdcpp looks up, and
    some builds also leave an identical copy one level up. A build without a
    libexec is searched whole, and cc1 is staged wherever that build put it.
    """
    def files(pattern: str) -> list[pathlib.Path]:
        found = [m for m in src.glob(pattern)
                 if m.is_file() and m.name in ("cc1", "cc1.exe") and "non-free" not in m.parts]
        return sorted(found, key=lambda p: len(p.parts), reverse=True)

    matches = files("libexec/sdcc/**/cc1*") or files("**/cc1*")
    if not matches:
        sys.exit(f"no cc1 anywhere under {src}\n"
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
    programs = find_programs(src)
    for prog in programs:
        total += copy(prog, pathlib.PurePath("bin") / prog.name)
        print(f"copied  bin/{prog.name}")

    cc1 = find_cc1(src)
    rel = cc1.relative_to(src)
    if rel.parts[0] != "libexec":
        # The SDCC 4.6.0 Windows installer ships cc1.exe as bin/cc1: no libexec and
        # no extension. sdcpp only looks under libexec/sdcc/<machine>/<version>/,
        # so it fails with "cannot execute 'cc1'". Stage it where sdcpp looks.
        sdcpp = next(p for p in programs if p.stem == "sdcpp")
        ask = lambda flag: subprocess.run([str(sdcpp), flag], capture_output=True,
                                          text=True, timeout=30).stdout.strip()
        machine, version = ask("-dumpmachine"), ask("-dumpversion")
        if not machine or not version:
            sys.exit(f"cc1 is at {rel.as_posix()}, outside libexec, and {sdcpp.name} "
                     "would not say where it looks for it")
        name = "cc1.exe" if sdcpp.suffix == ".exe" else "cc1"
        if name == "cc1.exe" and cc1.read_bytes()[:2] != b"MZ":
            sys.exit(f"{rel.as_posix()} is not a Windows program")
        rel = pathlib.PurePath("libexec", "sdcc", machine, version, name)
    total += copy(cc1, rel)
    print(f"copied  {cc1.relative_to(src).as_posix()} as {rel.as_posix()}")

    data = data_root(src)

    # Top-level headers (stdint.h and friends) without the other targets' subdirectories.
    headers = sorted((src / data / "include").glob("*.h"))
    for header in headers:
        total += copy(header, data / "include" / header.name)
    print(f"copied  {(data / 'include').as_posix()}/*.h ({len(headers)} files)")

    for tree in TREES:
        if not (src / data / tree).exists():
            sys.exit(f"missing from {src}: {(data / tree).as_posix()}")
        total += copy(src / data / tree, data / tree)
        print(f"copied  {(data / tree).as_posix()}/")

    (DEST / "NOTICE.txt").write_text(NOTICE.format(version=sdcc_version(src)), encoding="utf-8")
    print("wrote   NOTICE.txt")

    # Windows installs put the licence at the root; the Unix tarballs under share/.
    found = []
    for where in (pathlib.PurePath("."), data, data / "doc", pathlib.PurePath("share/doc/sdcc")):
        for name in LICENCES:
            if (src / where / name).is_file() and name not in found:
                total += copy(src / where / name, pathlib.PurePath(name))
                found.append(name)
                print(f"copied  {name} (from {(where / name).as_posix()})")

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

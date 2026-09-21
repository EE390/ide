# EE 390 IDE

A small desktop IDE for the 8051 microcontrollers used in **EE 390**: write assembly, assemble it,
run it on a simulated Puzhong 51 A2 board, and (from the next version) program a real board over USB.

Windows, macOS and Linux. Roughly a 10 MB download, with no toolchain to install.

> **Status: phase 1.** Editing, assembling and simulating work. Programming a real board is phase 2;
> for now use **Save .hex** and program it with STC-ISP as usual.

## Why it exists

Students currently need MIDE-51 (a 2007 editor, Windows only), STC-ISP for programming, and SDCC for C.
This replaces the first two with one tool that also runs their code without a board.

## What it does today

- **Assembler** — Intel/ASEM-51 syntax, exactly what MIDE-51 accepts
- **Simulator** — full instruction set, Timer 0/1, interrupts, 12T timing at 11.0592 MHz
- **Virtual board** — D1–D8, K1–K4 (mouse or keys 1–4), 8-digit 7-segment display, buzzer with sound
- **Registers** — PC, A, B, SP, PSW, ports, timers, IE and R0–R7, live while it runs
- **Files** — open and save `.asm`, export `.hex`
- Keyboard: `Ctrl+O` open, `Ctrl+S` save, `F5` run/pause, `F10` step

## Install

Download the file for your system from [Releases](https://github.com/EE390/ide/releases):

| System | File |
| --- | --- |
| Windows | `.msi` installer, or the portable `.exe` |
| macOS | `.dmg` (Apple silicon or Intel) |
| Linux | `.AppImage` or `.deb` |

The builds are not code-signed, so Windows SmartScreen shows a warning on first run
(**More info → Run anyway**), and macOS needs **right-click → Open** the first time.

## How it is built

The assembler and processor model are **the same files the course website uses**
(`assets/js/lab/asm8051.js` and `emu8051.js` in [EE390/course_website](https://github.com/EE390/course_website)),
copied into `ui/engines/`. That is deliberate: those files are tested there against the real tools, and
every build here checks that our copies have not drifted.

- **Assembler tests:** every course example must assemble to the same bytes as ASEM-51 v1.3
- **Processor tests:** every example must run identically to the Python emulator used to verify the course solutions

```
ui/            the app: index.html, app.js, app.css
ui/engines/    assembler + processor, synced from the website (do not edit here)
src-tauri/     Rust shell: window, file access, serial ports
scripts/       sync_engines.py
tests/         ui-test.html, a browser check of the real UI
```

### Building it yourself

Needs [Rust](https://rustup.rs) and, on Windows, the **MSVC toolchain** with Visual Studio Build Tools
(the GNU toolchain is not supported by Tauri). Linux needs `libwebkit2gtk-4.1-dev` and friends;
see `.github/workflows/build.yml` for the exact list.

```sh
cargo install tauri-cli --version "^2" --locked
python scripts/sync_engines.py --from ../course_website   # refresh the shared engines
cargo tauri icon ui/app-icon.png                          # generate app icons
cargo tauri dev                                           # run it
cargo tauri build                                         # installers in src-tauri/target/release/bundle
```

GitHub Actions builds all four targets on every push, and attaches installers to a release when a
`v*` tag is pushed.

### Testing the UI without building

`ui/` runs in a plain browser, with the file and serial buttons inert:

```sh
python -m http.server 8000      # from the repository root
```

then open `http://localhost:8000/tests/ui-test.html`, which drives the real interface and prints
pass/fail for each check.

## Roadmap

- **Phase 2 — program the board.** Port the STC ISP protocol (as implemented by
  [stcgal](https://github.com/grigorig/stcgal)) to Rust, with a cold-start prompt and a baud-rate choice.
  Known quirk on our boards: erasing failed at 115200 but worked at 19200.
- **Phase 3 — C.** Bundle SDCC, build C projects and show the listing and map files.
- **Phase 4 — debugging.** Breakpoints, watches, a memory editor, and a serial monitor.

## License

MIT. See the course website repository for the teaching material licences.

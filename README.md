# 8051 IDE

By **Ibrahim Muhammed**.

A small desktop IDE for the STC89 family of 8051 microcontrollers, written for the boards used in **EE 390**: write assembly **or C**,
build it, run it on a simulated Puzhong 51 A2 board, and program a real board over USB.

Windows, macOS and Linux. About a 25 MB download, with no toolchain to install — the C compiler
is included.

> **Status: phase 2.** Editing, building and simulating work for both languages, and **Flash board**
> programs a real board through the bundled [stcgal](https://github.com/grigorig/stcgal). Flashing is
> the newest part: if it gives trouble, **Save .hex** and STC-ISP still work as before.

## Why it exists

Students currently need MIDE-51 (a 2007 editor, Windows only), STC-ISP for programming, and a
separate SDCC install with a `build.bat` for C. This replaces the editor and the C toolchain with
one tool that also runs their code without a board.

## What it does today

- **Assembler** — Intel/ASEM-51 syntax, exactly what MIDE-51 accepts
- **C compiler** — SDCC for the mcs51, bundled; no install, no `build.bat`, no PATH to set up.
  Compile errors, warnings and linker errors all link back to the line that caused them, and the
  `.map`, `.rst` and `.mem` listings are tabs rather than files to go hunting for.
- **Simulator** — full instruction set, Timer 0/1, interrupts, 12T timing at 11.0592 MHz.
  Assembly and C run on the same simulated board.
- **Virtual board** — D1–D8, K1–K4 (mouse or keys 1–4), 8-digit 7-segment display, buzzer with sound
- **LCD 16×2** — the kit's LCD1602, wired as its examples are (data P0, RS P2.6, R/W P2.5, E P2.7).
  It behaves like the HD44780 controller: blank until the program turns the display on, one line
  until it sends 38H, 4-bit mode, custom characters, and the busy flag read back. Writes sent
  faster than the controller takes them are lost, as on a real board, and the panel says so.
- **ADC** — the kit's XPT2046 on P3.4–P3.7 (DIN, CS, DCLK, DOUT), driven bit by bit over SPI as
  on the board, in 12-bit or 8-bit mode. Sliders set the potentiometer (94H), light sensor
  (A4H), NTC (D4H) and external input IN3 (E4H), and the input the program last read is marked.
- **Modules tab** — the rest of the kit, each driven bit by bit with the chip's own timing:
  - **DS1302 clock** (I/O P3.4, CE P3.5, SCLK P3.6): BCD time and date, 12/24-hour, write protect,
    clock halt, burst mode and the 31 bytes of RAM. It starts at the PC's time and, like the board's
    backed-up chip, keeps its time and RAM when a new program is loaded. **Set to PC time** resets it.
  - **AT24C02 EEPROM** (SDA P2.0, SCL P2.1): I²C at address A0H, byte and 8-byte page writes,
    random and sequential reads, and the 5 ms write cycle during which the chip does not answer.
    All 256 bytes are shown, and kept between programs and sessions.
  - **DS18B20 thermometer** (DQ P3.7): 1-Wire reset, read and write slots timed in microseconds,
    every ROM and function command, 9–12-bit conversions with their real durations, and the
    85 °C a sensor reads before its first conversion. A slider sets the temperature.
  - **IR remote** (P3.2, INT0): the kit's 21-key remote sends NEC frames, with repeat codes
    while a key is held, so a decoder on INT0 sees what it would on the board.
- **Timer 2** — the 8052's third timer: auto-reload, capture, up/down counting, the T2 and T2EX
  pins and its interrupt at 2BH, and as the UART's baud clock (RCLK/TCLK).
- **Registers** — PC, A, B, SP, PSW, ports, timers, IE and R0–R7, live while it runs
- **Files** — open and save `.asm` and `.c`, export `.hex`
- **Flash board** — pick the port, press Flash, switch the board off and on when asked. Nothing
  else to install; a log of every attempt is kept in `%TEMP%\ee390-ide-flashlash.log`.
- **Chip** — STC89C51RC, C52RC (the course board, default), C53RC, C54RD+, C55RD+, C58RD+ or
  C516RD+. The choice sets how much flash a program may use (and, for C, how much xdata), and
  after flashing the IDE warns if the board reports a different chip.
- **Editor** — syntax colours for assembly and C, and indentation that follows MIDE-51's columns
  in assembly and `{ }` levels in C. Keil C (`sbit LED = P2^0;`, `reg52.h`, `interrupt 1`) gets a
  hint with the SDCC equivalent, and **Convert Keil code to SDCC** rewrites it in one go.
- **Serial monitor** — the UART is simulated at the real chip's timing (modes 0–3, Timer 1 or
  Timer 2 baud rates, SMOD, TI/RI and the serial interrupt). The monitor shows what the program sends as text or
  hex and sends text or hex back, and names the usual mistakes: a stopped Timer 1, a baud rate that
  does not match, REN left off, bytes lost because RI was not cleared. **Connect to → Board** points
  the same monitor at a real board's COM port; it steps aside while the board is flashed.
- **Debugger** — for both languages. Click a line number (or press `F9`) to set a breakpoint; Run
  stops there. **Step over**, **Step into** and **Step out** go by source line, and **Instruction**
  by single instruction. Interrupt handlers that fire during a step run to completion instead of
  taking the step with them. The current line is marked in the editor and, for C, in the `.rst`
  listing. The **Watch** tab lists the program's variables: DATA, IDATA, XDATA and BIT symbols in
  assembly; globals, statics and the current function's locals in C. It also lists, without being
  asked, every register the code names: `A`, `B`, `R0`–`R7`, `DPTR`, SFRs such as `P1` or `TMOD`,
  and bits such as `TR0` or `P1.0` (a name given with `K1 EQU P3.1` is shown as `K1`). Add your own (`R3`, `@R0`,
  `30H`, `X:0100H,4`). Values the last step changed are marked. A C local the compiler keeps in a
  register is labelled as such, because the register holds other things once the variable is no
  longer in use.
- Keyboard: `Ctrl+O` open, `Ctrl+S` save, `F5` run/pause, `F9` breakpoint (`Ctrl+Shift+F9` clears
  them all), `F10` step over, `F11` step into, `Shift+F11` step out, `Ctrl+F11` one instruction.
  The IDE opens maximized.

Opening a `.c` file switches the IDE to C; the **Language** selector does the same for a new file.

### Not yet

There is no multi-file project support. The debugger reads C from SDCC's listing rather than from debug records, so it knows each
variable's size but not its type: the Watch tab guesses a format from the size, and the format menu
next to each value corrects it. Locals of `__reentrant` functions live on the stack and are not shown.

## Install

Download the file for your system from the latest release on the
[Releases page](https://github.com/EE390/ide/releases/latest). Everything the IDE needs (the C compiler and
the tool that programs the board) is inside it: there is nothing else to install.

| System | The file ending in | |
| --- | --- | --- |
| Windows 10/11 | `_x64-setup.exe` | Recommended. Installs for your account, no administrator needed. |
| | `_x64_en-US.msi` | The same app, for installing through IT tools. |
| macOS, Apple silicon (M1 and later) | `_aarch64.dmg` | Open it and drag the app into Applications. |
| macOS, Intel | `_x64.dmg` | |
| Linux | `_amd64.AppImage` | Runs anywhere: `chmod +x` it, then run it. |
| Debian, Ubuntu | `_amd64.deb` | `sudo apt install ./8051*.deb` |

The builds are not code-signed, so the first launch needs one extra step:

- **Windows:** SmartScreen says "Windows protected your PC". Choose **More info → Run anyway**.
- **macOS:** the first open is refused. Open **System Settings → Privacy & Security**, scroll down to the
  message about 8051 IDE and click **Open Anyway**. (On macOS 14 and earlier, right-click the app and
  choose **Open**.) If macOS says the app is damaged, run `xattr -cr "/Applications/8051 IDE.app"` in
  Terminal once.
- **Linux:** to flash a board, your account needs access to serial ports:
  `sudo usermod -aG dialout $USER`, then log out and back in.

To program a real board on Windows you may also need the driver for the board's CH340 USB chip, if
Windows did not install it by itself.

## How it is built

The assembler and processor model are **the same files the course website uses**
(`assets/js/lab/asm8051.js` and `emu8051.js` in [EE390/course_website](https://github.com/EE390/course_website)),
copied into `ui/engines/`. That is deliberate: those files are tested there against the real tools, and
every build here checks that our copies have not drifted.

- **Assembler tests:** every course example must assemble to the same bytes as ASEM-51 v1.3
- **Processor tests:** every example must run identically to the Python emulator used to verify the course solutions

The C compiler is [SDCC](https://sdcc.sourceforge.net/), trimmed to the mcs51 target and bundled.
The IDE runs it as `sdcc -mmcs51 yourfile.c`, which is exactly the command the course documents, so
the HEX is the same whether it is built here or by hand. SDCC is GPL and a separate program; the
IDE only invokes it. Its licence and source are linked from `NOTICE.txt` beside the compiler.

```
ui/            the app: index.html, app.js, app.css; editor.js (colours, indentation),
               uart.js (the simulated UART), monitor.js (the serial monitor),
               debug.js (source maps, breakpoints, stepping, the watch list),
               lcd.js (the LCD1602), adc.js (the XPT2046 ADC), timer2.js, rtc.js (the
               DS1302), eeprom.js (the AT24C02), thermo.js (the DS18B20), ir.js (the remote)
ui/engines/    assembler + processor, synced from the website (do not edit here)
src-tauri/     Rust shell: window, file access, serial ports, the C build
scripts/       sync_engines.py, stage_sdcc.py, stage_stcgal.py
tests/         ui-test.html, a browser check of the real UI; fixtures/, real SDCC builds and
               kit examples it runs, so C is checked without a compiler
```

### Building it yourself

Needs [Rust](https://rustup.rs) and, on Windows, the **MSVC toolchain** with Visual Studio Build Tools
(the GNU toolchain is not supported by Tauri). Linux needs `libwebkit2gtk-4.1-dev` and friends;
see `.github/workflows/build.yml` for the exact list.

```sh
cargo install tauri-cli --version "^2" --locked
python scripts/sync_engines.py --from ../course_website   # refresh the shared engines
python scripts/stage_sdcc.py --from /path/to/sdcc         # trim SDCC into the bundle
cargo tauri icon ui/app-icon.png                          # generate app icons
cargo tauri dev                                           # run it
cargo tauri build                                         # installers in src-tauri/target/release/bundle
```

Skip `stage_sdcc.py` and everything still builds, but C reports that the compiler is missing.
`cargo test` in `src-tauri/` exercises the C path against whatever is staged.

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

- **Phase 2 — program the board.** Done by bundling [stcgal](https://github.com/grigorig/stcgal),
  with a cold-start prompt and a baud-rate choice. Known quirk on our boards: erasing failed at 115200
  but worked at 19200.
- **Phase 3 — debugging.** Done: breakpoints, stepping by source line and a watch window, for
  both languages. C is mapped from SDCC's `.rst`, so the compiler's command line is unchanged.
- **Phase 4 — serial.** Done: the simulated UART, on Timer 1 or Timer 2, and a serial monitor for
  the simulator and real boards.
- **Phase 5 — more peripherals.** Done: the LCD1602, the ADC, the DS1302 clock, the AT24C02 EEPROM,
  the DS18B20 thermometer and the IR remote.

## Author

Ibrahim Muhammed — <Ibrahim.muhammed@ejust.edu.eg>

## License

MIT © 2026 Ibrahim Muhammed; see [LICENSE](LICENSE). See the course website repository for the
teaching material licences.

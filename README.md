# 8051 IDE

**Write, run, debug and flash 8051 programs, all in one app.** Made for the EE 390 lab and its
Puzhong 51 A2 board (STC89C52RC).

Write your program in **assembly or C**, run it on a **simulated copy of the lab board** with its
LEDs, displays, buttons and chips, find bugs with **breakpoints and a watch list**, then **program
the real board** over USB. The C compiler and the board programmer are built in, so there is
nothing else to install.

[**⬇ Download the latest version**](https://github.com/EE390/ide/releases/latest) · Windows, macOS and Linux

![The 8051 IDE: the kit's ADC example in the editor on the left, the simulated board on the right with the reading shown on the LCD](docs/images/overview.png)

<sub>The kit's `ADC_Read_to_LCD.asm`, unchanged, running on the simulated board: the
potentiometer slider is at 2730, and the program prints it on the LCD.</sub>

**Contents:** [Install](#install) · [Your first program](#your-first-program) ·
[The simulated board](#the-simulated-board) · [Debugging](#debugging) · [Writing in C](#writing-in-c) ·
[The Modules tab](#the-modules-tab) · [Serial monitor](#serial-monitor) ·
[Programming a real board](#programming-a-real-board) · [Keyboard shortcuts](#keyboard-shortcuts) ·
[Troubleshooting](#troubleshooting) · [For developers](#for-developers)

---

## Install

1. Open the [latest release](https://github.com/EE390/ide/releases/latest).
2. Under **Assets**, download the file for your computer:

   | Your computer | Download the file ending in | Then |
   | --- | --- | --- |
   | Windows 10 or 11 | `_x64-setup.exe` | Run it. It installs for your account; no administrator needed. |
   | Mac with Apple silicon (M1 or later) | `_aarch64.dmg` | Open it and drag **8051 IDE** into Applications. |
   | Mac with an Intel processor | `_x64.dmg` | The same. |
   | Linux | `_amd64.AppImage` | `chmod +x` the file, then run it. |
   | Debian or Ubuntu | `_amd64.deb` | `sudo apt install ./8051*.deb` |

   (Windows also has an `.msi`, the same app for installing through IT tools.)

3. **The first launch needs one extra step**, because the app is not code-signed yet:
   - **Windows:** on "Windows protected your PC", click **More info**, then **Run anyway**.
   - **macOS:** if the app will not open, go to **System Settings → Privacy & Security**, scroll down
     and click **Open Anyway**. (On macOS 14 and earlier, right-click the app and choose **Open**.)
     If macOS says the app "is damaged", run `xattr -cr "/Applications/8051 IDE.app"` in Terminal once.
   - **Linux:** to program a board, your account needs the serial ports:
     `sudo usermod -aG dialout $USER`, then log out and back in.

---

## Your first program

1. Start the IDE. It opens with a short example: while you hold **K1**, LED **D1** lights.
2. Click **Assemble**. The bar at the bottom says `Assembled: … bytes, no errors.`
   If there is a mistake, the message names the line; click it to jump there.
3. Click **▶ Run**. The program runs on the simulated board at the real chip's speed.
4. Hold **K1** on the board (or the **1** key on your keyboard). D1 lights up while you hold it.
5. Change the program, and press **Run** again. It rebuilds by itself.

To work on your own file, use **Open…** and **Save** (`Ctrl+O`, `Ctrl+S`). Opening a `.c` file
switches the IDE to C; for a new file, choose **Language → C**. **Save .hex** writes the HEX file,
if you want to program the board with STC-ISP instead.

> **Tip:** **Speed → Slow** or **Very slow** runs the program at a quarter or a twentieth of real
> time, so you can watch a fast pattern change step by step.

---

## The simulated board

<img src="docs/images/board.png" alt="The simulated board: displays at the top, outputs and inputs in the middle, live registers at the bottom" width="460" align="right">

The right half of the window is the lab board, wired like the real one, so the kit's example
programs run on it unchanged.

- **Displays:** the 8-digit 7-segment display, the 16×2 LCD and the 8×8 LED matrix.
- **Outputs:** LEDs D1–D8, the six driver outputs O1–O6 (where the motor connects) and the buzzer,
  which you can hear.
- **Inputs:** buttons K1–K4, the 4×4 keypad, and sliders for the ADC's inputs. Click them, or use the
  keys **1–4** for K1–K4. The input the program read last is highlighted.
- **Registers:** PC, A, B, SP, PSW, the ports, timers, IE and R0–R7, updated as the program runs.
  The ports show what the pins read, so a held button shows here too.

The LCD behaves like the real controller: it stays blank until your program switches the display on,
and characters sent too fast are lost, with a note under the LCD saying so.

<br clear="right">

**Which pin is what** (the same as the course website's Lab Kit & Pin Map page):

| Part | Pins | Notes |
| --- | --- | --- |
| LEDs D1–D8 | P2.0–P2.7 | On when the pin is **0** |
| Driver outputs O1–O6 | P1.0–P1.5 | On when the pin is **1** |
| Buttons K1–K4 | K1 P3.1 · K2 P3.0 · K3 P3.2 · K4 P3.3 | Read **0** while pressed |
| 4×4 keypad | rows P1.7–P1.4 · columns P1.3–P1.0 | Drive one row low, read the columns |
| 7-segment display | segments P0 · digit select P2.2–P2.4 | 1 = segment on |
| LCD 16×2 | data P0 · RS P2.6 · R/W P2.5 · E P2.7 | |
| 8×8 LED matrix | columns P0 · rows through a 74HC595 on P3.4–P3.6 | |
| Buzzer | P2.5 | Toggle it at an audio frequency |
| ADC (XPT2046) | DIN P3.4 · CS P3.5 · DCLK P3.6 · DOUT P3.7 | Pot 94H · light A4H · NTC D4H · IN3 E4H |
| Clock (DS1302) | I/O P3.4 · CE P3.5 · SCLK P3.6 | In the [Modules tab](#the-modules-tab) |
| EEPROM (AT24C02) | SDA P2.0 · SCL P2.1 | In the Modules tab |
| Thermometer (DS18B20) | DQ P3.7 | In the Modules tab |
| IR receiver | P3.2 (INT0) | In the Modules tab |
| Serial port | RXD P3.0 · TXD P3.1 | In the [serial monitor](#serial-monitor) |

As on the real board, several parts **share pins**. Writing to the LCD also changes the 7-segment
display, and EEPROM traffic makes D1 and D2 flicker. That is the board, not a bug in your program.

---

## Debugging

<img src="docs/images/debugger.png" alt="The editor stopped at a breakpoint, with the Watch tab below showing registers; R0 is red because the last step changed it" width="520" align="right">

When a program does not do what you expect, stop it and look inside.

1. **Set a breakpoint:** click a line number (or put the cursor on the line and press `F9`). A red
   dot appears.
2. **Run.** The program stops just before that line runs. The line is highlighted, and the
   **Watch** tab opens below the editor.
3. **Step** through the program with the toolbar buttons:
   - **Step over** (`F10`) runs the current line. A call (`LCALL`, or a C function) runs to its end.
   - **Step into** (`F11`) goes into the subroutine or function being called.
   - **Step out** (`Shift+F11`) runs until the current subroutine returns.
   - **Instruction** (`Ctrl+F11`) runs one machine instruction.
4. **Watch the values.** The Watch tab lists your variables and every register your code uses
   (A, B, R0–R7, DPTR, ports, timer registers, bits like TR0), plus names you gave them with
   `EQU`. A value the last step changed is shown in **red**. To watch anything else, type it in the
   box at the bottom: `R3`, `@R0`, `30H`, `X:0100H` (xdata), or `30H,4` for 4 bytes.
5. Press **Run** again to continue to the next breakpoint.

Interrupts that fire while you step run to the end, so a step never jumps into an interrupt routine
by surprise. Each value has a format menu (unsigned, signed, hex, char, …) if the guess is wrong.

<br clear="right">

---

## Writing in C

<img src="docs/images/c-debugger.png" alt="A C program stopped inside a function, with the Watch tab showing globals, registers and the function's local variables" width="520" align="right">

Choose **Language → C** (or open a `.c` file) and the **Assemble** button becomes **Compile**. The
IDE uses SDCC, the compiler the course uses, with exactly the course's command
(`sdcc -mmcs51 yourfile.c`), so you get the same HEX as building it by hand.

- Errors and warnings link to their line. Click one to jump there.
- Code written for **Keil** (`sbit LED = P2^0;`, `#include <reg52.h>`, `interrupt 1`) gets a hint
  with the SDCC way to write it, and **Convert Keil code to SDCC** rewrites it all in one go.
- In C, pin names have an underscore: `P2.0` in assembly is `P2_0` in C.
- The debugger works the same as in assembly. The Watch tab shows **globals**, the registers your
  code uses, and the **local variables of the function you are in**. A local that SDCC keeps in a
  register is labelled `register`: the value is only the variable's while the function still needs it.
- The tabs **Listing (.rst)**, **Map (.map)** and **Memory (.mem)** show the files SDCC writes, which
  some labs ask you to read. While stopped, the listing marks the instruction about to run.

<br clear="right">

---

## The Modules tab

![The Modules tab: the IR remote, the thermometer's temperature slider, the clock's date and time, and the EEPROM's 256 bytes with the last write highlighted](docs/images/modules.png)

The board's other chips are in the **Modules** tab below the editor. Each one talks to your program
bit by bit, with the timing of the real chip, so code that works here should work on the board.

- **IR remote (P3.2, INT0):** press a key to send its code, the way the kit's remote does (NEC
  protocol, address 00H). Hold a key to send repeat codes.
- **Thermometer DS18B20 (P3.7):** set the temperature with the slider. Like the real sensor, it
  reads 85 °C until your program has asked it for a conversion, and a 12-bit conversion takes 750 ms.
- **Clock DS1302 (P3.4–P3.6):** shows the date and time the chip holds. It starts at your computer's
  time and, like the board's battery-backed clock, keeps going when you load another program.
  **Set to PC time** resets it.
- **EEPROM AT24C02 (P2.0, P2.1):** all 256 bytes, with the last bytes written in red. The contents
  are kept when you close the IDE. After a write, the chip is busy for 5 ms and ignores your program,
  as the real one does; the panel tells you if your program did not wait. **Erase** sets every byte
  to FFH.

---

## Serial monitor

![The serial monitor below the editor: the program's greeting, the text typed back to it, and the UART settings it detected](docs/images/serial.png)

Click **Serial monitor** to see what your program sends over the UART, and to type back to it.

- It shows text or hex, and sends text or hex, with the line ending you choose.
- The line above the input says how your program set up the UART, for example
  `UART mode 1, 9600 baud — Timer 1, TH1 = FDH`.
- It warns about the usual mistakes: Timer 1 not running, a baud rate that does not match the
  monitor's, the receiver left off (REN), or bytes lost because RI was not cleared.
- **Connect to → Board** uses the same monitor with a real board's serial port. It steps aside by
  itself while the board is being programmed.

The usual setup is `TMOD = 20H`, `TH1 = FDH`, `SCON = 50H`, `SETB TR1` for 9600 baud. Timer 2
(`RCLK`/`TCLK` in T2CON) works as the baud clock too.

---

## Programming a real board

1. Connect the board with its USB cable.
2. Choose the board under **Port**. The right port has a ✓. If none shows, click **Rescan**.
3. Click **Flash board**.
4. When the IDE asks, **switch the board off and on**. The chip only accepts a new program just
   after power-on ("cold start").
5. Wait until the IDE says it has finished. The program then runs on the board.

**Chip** at the top right must match the chip on your board (the course board is the
**STC89C52RC**, the default). It sets how much flash your program may use, and the IDE warns you
after flashing if the board reports a different chip.

---

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+O` / `Ctrl+S` | Open / Save (`⌘` on a Mac) |
| `F5` | Run or pause |
| `F9` | Set or clear a breakpoint on the cursor's line |
| `Ctrl+Shift+F9` | Clear all breakpoints |
| `F10` | Step over |
| `F11` | Step into |
| `Shift+F11` | Step out |
| `Ctrl+F11` | One instruction |
| `1` `2` `3` `4` | Hold buttons K1–K4 (while not typing in the editor) |

---

## Troubleshooting

**No port with a ✓ under Port.** Plug the board in and click **Rescan**. On Windows, if it still
does not appear, install the driver for the board's **CH340** USB chip. On Linux, see the `dialout`
step in [Install](#install).

**Flashing fails while erasing.** Lower **Baud** (next to Flash board) to **19200** and try again.
Some of our boards do not erase reliably at 115200.

**Flashing never starts.** Switch the board off and on when the IDE asks, not before: the chip
listens for a new program only just after power-on.

**The C program does not compile, but it did in Keil.** Click **Convert Keil code to SDCC** in the
error message, or follow the hint under each error.

**The program works here but not on the board** (or the other way round). Check what shares the pins
you use in the [pin table](#the-simulated-board): on the real board, the other parts on those pins
are connected too.

**Something is wrong in the IDE itself.** Please [open an issue](https://github.com/EE390/ide/issues)
with your program and what you expected to happen.

### What it does not do yet

- One file per program: there are no multi-file projects.
- In C, the Watch tab knows each variable's size but not its type, so it guesses how to show it;
  use the format menu next to the value if the guess is wrong. Local variables of `__reentrant`
  functions are on the stack and are not shown.

---

## For developers

The UI is plain HTML and JavaScript in `ui/`, inside a [Tauri](https://tauri.app) desktop shell in
`src-tauri/` (Rust: the window, files, serial ports, the C build, flashing).

**The assembler and the processor model are shared with the course website.** `ui/engines/asm8051.js`
and `emu8051.js` are copies of the files in
[EE390/course_website](https://github.com/EE390/course_website), where every course example is tested
to assemble to the same bytes as ASEM-51 v1.3 and to run like the Python emulator that checks the
course solutions. CI fails if the copies here drift, so **do not edit them here**. Everything the
website does not have (the UART, Timer 2, the LCD and the other chips) wraps an emulator instance
from outside, in its own file.

The C compiler is [SDCC](https://sdcc.sourceforge.net/) 4.6.0, trimmed to the mcs51 target (15 MB)
and bundled; the board programmer is [stcgal](https://github.com/grigorig/stcgal), frozen into a
standalone binary. SDCC is GPL and a separate program that the IDE only runs; its licence and source
are linked from `NOTICE.txt` beside the compiler.

```
ui/            index.html, app.js, app.css; editor.js (colours, indentation),
               debug.js (source maps, breakpoints, stepping, the watch list),
               uart.js, monitor.js (UART and serial monitor), timer2.js,
               lcd.js (LCD1602), adc.js (XPT2046), rtc.js (DS1302), eeprom.js (AT24C02),
               thermo.js (DS18B20), ir.js (the IR remote)
ui/engines/    assembler and processor, synced from the course website (do not edit here)
src-tauri/     the Rust shell
scripts/       sync_engines.py, stage_sdcc.py, stage_stcgal.py
tests/         ui-test.html, which drives the real UI; fixtures/, real SDCC builds and kit examples
docs/images/   the screenshots in this README, taken from tests/readme-shots.html
```

### Building it

You need [Rust](https://rustup.rs). On Windows you also need the **MSVC toolchain** (Visual Studio
Build Tools; Tauri does not support the GNU toolchain). Linux needs `libwebkit2gtk-4.1-dev` and a
few more packages; see `.github/workflows/build.yml` for the list.

```sh
cargo install tauri-cli --version "^2" --locked
python scripts/sync_engines.py --from ../course_website   # refresh the shared engines
python scripts/stage_sdcc.py --from /path/to/sdcc         # trim SDCC into the bundle
python scripts/stage_stcgal.py                            # freeze stcgal into the bundle
cargo tauri icon ui/app-icon.png                          # generate the app icons
cargo tauri dev                                           # run it
cargo tauri build                                         # installers in src-tauri/target/release/bundle
```

Without `stage_sdcc.py` everything still builds, but C reports that the compiler is missing.
`cargo test` in `src-tauri/` exercises the C build against whatever is staged.

### Testing

`ui/` also runs in a plain browser, with the file and serial buttons inert:

```sh
python -m http.server 8000      # from the repository root
```

Then open `http://localhost:8000/tests/ui-test.html`. It drives the real interface (the debugger,
the board, the kit's examples, each chip's protocol) and prints pass or fail for each check.

### Releases

GitHub Actions builds Windows, macOS (Apple silicon and Intel) and Linux on every push. Pushing a
tag such as `v0.2.0` also publishes a release with the installers attached. Bump the version in
`src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` first.

---

## Author

Ibrahim Muhammed — <Ibrahim.muhammed@ejust.edu.eg>

## License

MIT © 2026 Ibrahim Muhammed; see [LICENSE](LICENSE). The teaching material on the course website has
its own licences.

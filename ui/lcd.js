/* 8051 IDE: the board's 16x2 character LCD (an LCD1602, HD44780 controller).
 *
 * engines/emu8051.js is shared with the course website and must not drift, so, like
 * uart.js, the LCD is added from outside: attach() wraps one Emu instance's wr and
 * watches the pins the kit wires it to (see the kit's LCD_Welcom.asm):
 *   D7-D0  P0
 *   RS     P2.6   0 = command, 1 = character
 *   R/W    P2.5   0 = write, 1 = read
 *   E      P2.7   a write is taken when E falls from 1 to 0
 *
 * It behaves like the controller, not like a friendlier idea of one, so what works here
 * works on the board and what fails on the board fails here:
 *   - it powers up in 8-bit mode, one line, display off: nothing shows until the program
 *     sends a function set (38H) and display on (0CH-0FH);
 *   - each command takes time (37 us; 1.52 ms for clear and home) and anything sent
 *     while it is still busy is lost, which is what garbles text on a real board when
 *     the delays are too short;
 *   - 4-bit mode, cursor and display shifts, custom characters (CGRAM), and reading the
 *     busy flag and the address counter back over P0 all work as documented.
 * RS, R/W and the data are sampled as E falls. The kit's code leaves E high from reset
 * and sets RS while it is high, which the real module accepts, so sampling at the
 * rising edge would reject the kit's own example.
 */
(function (global) {
  "use strict";

  var P0 = 0x80, P2 = 0xA0;
  var E = 0x80, RS = 0x40, RW = 0x20;
  var CYCLE_US = 12 / 11.0592;                 // one machine cycle, in microseconds
  var EXEC_US = 37, SLOW_US = 1520;            // HD44780 at 270 kHz

  function attach(emu) {
    var wr = emu.wr;
    var s = {
      ddram: new Uint8Array(80).fill(0x20),
      cgram: new Uint8Array(64),
      ac: 0,                 // address counter
      cg: false,             // AC points into CGRAM (after a 40H-7FH command)
      inc: true, shiftOnWrite: false,
      on: false, cursor: false, blink: false,
      twoLines: false, eightBit: true,
      shift: 0,              // display shift, in columns
      half: null,            // 4-bit mode: the high nibble, waiting for the low one
      busyUntil: 0,          // in machine cycles
      lost: 0,               // writes that arrived while busy
      used: false,           // anything has reached the LCD at all
      version: 0,            // bumped on every change, so the view redraws only then
      cgVersion: 0
    };

    function busy() { return emu.cycles < s.busyUntil; }
    function takes(us) { s.busyUntil = emu.cycles + Math.ceil(us / CYCLE_US); }

    /* DDRAM addresses run 00H-27H on line 1 and 40H-67H on line 2; one line uses 00H-4FH. */
    function step(dir) {
      if (s.cg) { s.ac = (s.ac + dir) & 0x3F; return; }
      var a = s.ac + dir;
      if (s.twoLines) {
        if (dir > 0) a = a === 0x28 ? 0x40 : a === 0x68 ? 0x00 : a;
        else a = a === 0x3F ? 0x27 : a === -1 ? 0x67 : a;
      } else {
        a = (a + 80) % 80;
      }
      s.ac = a;
    }

    function ddIndex(addr) {
      return s.twoLines ? (addr >= 0x40 ? 40 + (addr - 0x40) % 40 : addr % 40) : addr % 80;
    }

    function command(v) {
      if (v & 0x80) {                                 // set DDRAM address
        s.cg = false;
        s.ac = v & 0x7F;
        takes(EXEC_US);
      } else if (v & 0x40) {                          // set CGRAM address
        s.cg = true;
        s.ac = v & 0x3F;
        takes(EXEC_US);
      } else if (v & 0x20) {                          // function set
        s.eightBit = !!(v & 0x10);
        s.twoLines = !!(v & 0x08);
        s.half = null;
        takes(EXEC_US);
      } else if (v & 0x10) {                          // cursor or display shift
        var right = !!(v & 0x04);
        if (v & 0x08) s.shift = (s.shift + (right ? -1 : 1) + 40) % 40;
        else step(right ? 1 : -1);
        takes(EXEC_US);
      } else if (v & 0x08) {                          // display on/off control
        s.on = !!(v & 0x04);
        s.cursor = !!(v & 0x02);
        s.blink = !!(v & 0x01);
        takes(EXEC_US);
      } else if (v & 0x04) {                          // entry mode set
        s.inc = !!(v & 0x02);
        s.shiftOnWrite = !!(v & 0x01);
        takes(EXEC_US);
      } else if (v & 0x02) {                          // return home
        s.cg = false;
        s.ac = 0;
        s.shift = 0;
        takes(SLOW_US);
      } else if (v & 0x01) {                          // clear display
        s.ddram.fill(0x20);
        s.cg = false;
        s.ac = 0;
        s.shift = 0;
        s.inc = true;
        takes(SLOW_US);
      }
    }

    function data(v) {
      if (s.cg) { s.cgram[s.ac] = v & 0x1F; s.cgVersion++; }
      else s.ddram[ddIndex(s.ac)] = v;
      step(s.inc ? 1 : -1);
      if (s.shiftOnWrite && !s.cg) s.shift = (s.shift + (s.inc ? 1 : -1) + 40) % 40;
      takes(EXEC_US + 4);
    }

    function readValue(rs) {
      if (!rs) return (busy() ? 0x80 : 0) | (s.ac & 0x7F);
      return s.cg ? s.cgram[s.ac] : s.ddram[ddIndex(s.ac)];
    }

    /* E has fallen: take what is on the bus. */
    function strobe(p2) {
      var rs = !!(p2 & RS), read = !!(p2 & RW);
      s.used = true;
      if (read) {                                     // the read already happened while E was high
        if (rs) step(s.inc ? 1 : -1);
        return;
      }
      var bus = emu.sfr[P0];
      var byte;
      if (s.eightBit) byte = bus;
      else if (s.half === null) { s.half = bus & 0xF0; return; }
      else { byte = s.half | (bus >> 4); s.half = null; }
      if (busy()) { s.lost++; s.version++; return; }
      if (rs) data(byte); else command(byte);
      s.version++;
    }

    emu.wr = function (a, v) {
      var before = this.sfr[P2];
      wr.call(this, a, v);
      if (a === P2 && (before & E) && !(this.sfr[P2] & E)) strobe(this.sfr[P2]);
    };

    return {
      /* What the LCD drives onto P0 while the program reads it (R/W high, E high):
         the busy flag and address counter, or a character. 0FFH (no pull) otherwise. */
      busPins: function () {
        var p2 = emu.sfr[P2];
        return (p2 & E) && (p2 & RW) ? readValue(!!(p2 & RS)) : 0xFF;
      },
      /* Everything the board needs to draw the screen. */
      view: function () {
        var rows = [], r, c;
        for (r = 0; r < 2; r++) {
          var row = [];
          for (c = 0; c < 16; c++) {
            if (!s.twoLines && r === 1) { row.push(0x20); continue; }
            var col = (c + s.shift) % 40;
            row.push(s.twoLines ? s.ddram[r * 40 + col] : s.ddram[(c + s.shift) % 80]);
          }
          rows.push(row);
        }
        var cur = null;
        if (!s.cg && (s.cursor || s.blink)) {
          var line = s.twoLines && s.ac >= 0x40 ? 1 : 0;
          var at = s.twoLines ? (line ? s.ac - 0x40 : s.ac) : s.ac;
          var span = s.twoLines ? 40 : 80;
          var shown = ((at - s.shift) % span + span) % span;
          if (shown < 16) cur = { row: line, col: shown };
        }
        return {
          on: s.on, twoLines: s.twoLines, eightBit: s.eightBit, rows: rows, cursor: cur,
          underline: s.cursor, blink: s.blink, cgram: s.cgram, cgVersion: s.cgVersion,
          lost: s.lost, used: s.used, version: s.version
        };
      },
      /* For the tests: the raw state. */
      state: s
    };
  }

  /* How a character code looks. The LCD's own font (ROM A00) is ASCII from 20H to 7DH,
     except 5CH (yen) and 7EH/7FH (arrows); 0A1H-0DFH are the half-width katakana, which
     Unicode keeps in the same order; a few symbols above 0DFH are common in kit code.
     0-7 (and 8-15) are the custom CGRAM characters, which the board draws as pixels. */
  var HIGH = { 0xDF: "°", 0xE0: "α", 0xE2: "β", 0xE3: "ε", 0xE4: "μ", 0xE5: "σ", 0xE6: "ρ",
               0xE8: "√", 0xF2: "θ", 0xF3: "∞", 0xF4: "Ω", 0xF6: "Σ", 0xF7: "π", 0xFD: "÷", 0xFF: "█" };
  function glyph(code) {
    if (code < 16) return null;
    if (code === 0x5C) return "¥";
    if (code === 0x7E) return "→";
    if (code === 0x7F) return "←";
    if (code >= 0x20 && code < 0x7E) return String.fromCharCode(code);
    if (HIGH[code]) return HIGH[code];
    if (code >= 0xA1 && code <= 0xDF) return String.fromCharCode(0xFF61 + code - 0xA1);
    return " ";
  }

  global.EE390Lcd = { attach: attach, glyph: glyph };
})(window);

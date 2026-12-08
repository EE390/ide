/* 8051 IDE: the board's DS1302 real-time clock.
 *
 * engines/emu8051.js is shared with the course website and must not drift, so, like the
 * LCD and the ADC, the clock is added from outside: attach() wraps one Emu instance's
 * wr to watch the three-wire bus, and the board feeds I/O back through the pins.
 * Wiring, from the kit's DS1302_Date_Time_to_LCD.asm:
 *   I/O   P3.4   data both ways, LSB first
 *   CE    P3.5   high for the length of a transfer
 *   SCLK  P3.6   the chip takes a bit on each rising edge and, when reading, puts the
 *                next bit out on each falling edge, starting on the 8th fall of the
 *                command byte
 * These are the ADC's DIN, CS and DCLK pins. The ADC is selected by CS low and the
 * clock by CE high, so only one of them listens at a time, as on the board.
 *
 * The command byte is 1 R/C A4 A3 A2 A1 A0 RD/W: registers 0-8 are seconds, minutes,
 * hours, date, month, day of the week, year, control (bit 7 is write protect) and the
 * trickle charger; address 31 is a burst of the first eight. With R/C = 1 the same
 * addresses reach 31 bytes of RAM, and 31 is a burst of all of them. Values are BCD.
 *
 * A chip outlives the program: the board has a backup cell, so the time keeps going
 * and the RAM keeps its bytes when a new program is loaded. create() makes one set to
 * the PC's clock; attach() connects it to each new Emu. Time moves with the simulator.
 */
(function (global) {
  "use strict";

  var P3 = 0xB0;
  var IO = 0x10, CE = 0x20, SCLK = 0x40;
  var CYCLE_S = 12 / 11059200;

  function bcd(n) { return ((n / 10) | 0) * 16 + n % 10; }
  function unbcd(b) { return (b >> 4) * 10 + (b & 15); }

  /* A chip, its registers set to the date d (a Date). */
  function create(d) {
    var c = { regs: new Uint8Array(9), ram: new Uint8Array(31), frac: 0 };
    setTime(c, d || new Date());
    c.regs[7] = 0x00;          // write protect off
    c.regs[8] = 0x5C;          // trickle charger off (the power-on value)
    return c;
  }

  function setTime(c, d) {
    c.regs[0] = bcd(d.getSeconds());
    c.regs[1] = bcd(d.getMinutes());
    c.regs[2] = bcd(d.getHours());
    c.regs[3] = bcd(d.getDate());
    c.regs[4] = bcd(d.getMonth() + 1);
    c.regs[5] = d.getDay() + 1;                      // 1-7, Sunday first, as the kit's example counts
    c.regs[6] = bcd(d.getFullYear() % 100);
    c.frac = 0;
  }

  function daysIn(month, year) {
    return month === 2 ? (year % 4 === 0 ? 29 : 28) : [4, 6, 9, 11].indexOf(month) >= 0 ? 30 : 31;
  }

  /* One second on the chip's counters, with the carries it makes. A field holding
     something that is not a valid count is left as it is, as the chip does. */
  function second(c) {
    var r = c.regs, s = unbcd(r[0] & 0x7F);
    if (s < 59) { r[0] = (r[0] & 0x80) | bcd(s + 1); return; }
    r[0] &= 0x80;
    var m = unbcd(r[1] & 0x7F);
    if (m < 59) { r[1] = bcd(m + 1); return; }
    r[1] = 0;
    var h = r[2], newDay = false;
    if (h & 0x80) {                                   // 12-hour mode, bit 5 is PM
      var h12 = unbcd(h & 0x1F), pm = h & 0x20;
      if (h12 === 11) { r[2] = 0x80 | (pm ? 0 : 0x20) | bcd(12); newDay = !!pm; }
      else if (h12 === 12) r[2] = 0x80 | pm | bcd(1);
      else r[2] = 0x80 | pm | bcd(h12 + 1);
    } else {
      var h24 = unbcd(h & 0x3F);
      if (h24 < 23) r[2] = bcd(h24 + 1);
      else { r[2] = 0; newDay = true; }
    }
    if (!newDay) return;
    r[5] = r[5] >= 7 ? 1 : r[5] + 1;
    var y = unbcd(r[6]), mo = unbcd(r[4] & 0x1F), dt = unbcd(r[3] & 0x3F);
    if (dt < daysIn(mo, y)) { r[3] = bcd(dt + 1); return; }
    r[3] = 1;
    if (mo < 12) { r[4] = bcd(mo + 1); return; }
    r[4] = 1;
    r[6] = bcd((y + 1) % 100);
  }

  /* Move the chip on by t seconds, unless CH (seconds bit 7) has halted it. */
  function run(c, t) {
    if (c.regs[0] & 0x80) return;
    c.frac += t;
    var n = Math.floor(c.frac);
    if (n <= 0) return;
    c.frac -= n;
    for (var i = 0; i < n && i < 400 * 86400; i++) second(c);
  }

  /* What a register reads as: the control register shows only its WP bit. */
  function readReg(c, i) {
    return i === 7 ? c.regs[7] & 0x80 : c.regs[i];
  }

  function writeReg(c, i, v) {
    if (i === 7) { c.regs[7] = v & 0x80; return true; }
    if (c.regs[7] & 0x80) return false;               // write protected
    if (i === 0) c.frac = 0;                          // a new seconds value starts a fresh second
    c.regs[i] = v;
    return true;
  }

  function attach(emu, chip) {
    var c = chip || create();
    var wr = emu.wr;
    var last = emu.cycles;
    var s = {
      cmd: -1,            // the command byte, once all 8 bits are in
      shift: 0, bits: 0,  // bits coming in
      out: 0, outBit: -1, // the byte going out, and which of its bits is on I/O (-1: not driving)
      idx: 0,             // register or RAM index within a burst
      done: false,        // a single-byte read has gone out
      snap: null,         // the clock registers as a burst read began
      io: 1,              // what the chip drives on I/O: 0 pulls it low
      reads: 0, writes: 0, ignored: 0
    };

    function sync() {
      run(c, (emu.cycles - last) * CYCLE_S);
      last = emu.cycles;
    }

    function reset() {
      s.cmd = -1; s.shift = 0; s.bits = 0; s.outBit = -1; s.io = 1; s.idx = 0; s.done = false; s.snap = null;
    }

    function isRam() { return (s.cmd & 0x40) !== 0; }
    function addr() { return (s.cmd >> 1) & 0x1F; }
    function burst() { return addr() === 31; }

    /* The next byte of a read: a single register, or the next in a burst. A burst of
       the clock reads a copy taken as it starts, so a second ticking over in the middle
       cannot tear the time, as on the chip. */
    function loadOut() {
      var ram = isRam(), i = burst() ? s.idx : addr();
      if (i > (ram ? 30 : burst() ? 7 : 8)) { s.outBit = -1; s.io = 1; s.done = true; return; }
      if (ram) s.out = c.ram[i];
      else {
        sync();
        if (burst() && !s.snap) s.snap = Array.prototype.map.call(c.regs, function (v, k) { return readReg(c, k); });
        s.out = s.snap ? s.snap[i] : readReg(c, i);
      }
      s.outBit = 0;
      s.io = s.out & 1;
      s.idx++;
      s.reads++;
    }

    function received(b) {
      if (s.cmd < 0) {
        s.cmd = b;
        s.idx = 0;
        if (!(b & 0x80)) { s.cmd = 0; return; }       // bit 7 must be 1, or the chip ignores the transfer
        return;
      }
      if (!(s.cmd & 0x80) || (s.cmd & 1)) return;     // ignored, or a read
      var i = burst() ? s.idx++ : addr();
      var ok;
      if (isRam()) {
        if (i > 30) return;
        ok = !(c.regs[7] & 0x80);
        if (ok) c.ram[i] = b;
      } else {
        if (burst() ? i > 7 : i > 8) return;
        sync();
        ok = writeReg(c, i, b);
      }
      if (ok) s.writes++; else s.ignored++;
    }

    function rising(p3) {
      if (s.cmd > 0 && (s.cmd & 1)) return;           // a read: the chip is the one talking
      s.shift |= (p3 & IO ? 1 : 0) << s.bits;
      if (++s.bits === 8) {
        var b = s.shift;
        s.shift = 0; s.bits = 0;
        received(b);
      }
    }

    /* A read starts on the 8th falling edge of the command byte, one bit per fall. */
    function falling() {
      if (s.cmd <= 0 || !(s.cmd & 1)) return;
      if (s.outBit < 0) { if (!s.done) loadOut(); return; }
      if (++s.outBit < 8) { s.io = (s.out >> s.outBit) & 1; return; }
      if (burst()) loadOut();
      else { s.outBit = -1; s.io = 1; s.done = true; }
    }

    emu.wr = function (a, v) {
      var before = this.sfr[P3];
      wr.call(this, a, v);
      if (a !== P3) return;
      var now = this.sfr[P3];
      if ((before ^ now) & CE) { reset(); return; }
      if (!(now & CE)) return;
      if (!(before & SCLK) && (now & SCLK)) rising(now);
      else if ((before & SCLK) && !(now & SCLK)) falling();
    };

    /* Bit 4 of P3 carries I/O while the chip is reading out; open drain, so it can
       only pull the pin low. */
    function pins() { return s.io ? 0xFF : (0xFF & ~IO); }

    return { pins: pins, state: s, chip: c, sync: sync };
  }

  /* The time a chip holds, for the board: { text, halted, protected, twelve }. */
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function view(c) {
    var r = c.regs;
    function two(b) { return ((b >> 4) & 15).toString(16) + (b & 15).toString(16); }
    var hour = r[2] & 0x80 ? two(r[2] & 0x1F) : two(r[2] & 0x3F);
    return {
      date: "20" + two(r[6]) + "-" + two(r[4] & 0x1F) + "-" + two(r[3] & 0x3F),
      time: hour + ":" + two(r[1] & 0x7F) + ":" + two(r[0] & 0x7F) + (r[2] & 0x80 ? (r[2] & 0x20 ? " PM" : " AM") : ""),
      day: r[5],
      dayName: r[5] >= 1 && r[5] <= 7 ? DAYS[r[5] - 1] : "?",
      halted: !!(r[0] & 0x80),
      protected: !!(r[7] & 0x80),
      twelve: !!(r[2] & 0x80)
    };
  }

  global.EE390Rtc = { create: create, setTime: setTime, attach: attach, view: view, bcd: bcd };
})(typeof window !== "undefined" ? window : this);

/* 8051 IDE: the board's DS18B20 temperature sensor, on a 1-Wire bus.
 *
 * engines/emu8051.js is shared with the course website and must not drift, so, like the
 * other parts, the sensor is added from outside: attach() wraps one Emu instance's wr to
 * watch DQ, and the board feeds the sensor's replies back through the pins.
 * Wiring, from the lab kit's pin map:  DQ  P3.7  (also the ADC's DOUT)
 *
 * 1-Wire is all timing, so this works in microseconds of simulated time, from the
 * datasheet:
 *   reset     the 8051 holds DQ low for 480 us or more; 30 us after it lets go the
 *             sensor answers with a 120 us presence pulse
 *   write     each slot starts with DQ pulled low: let go within 15 us for a 1, hold it
 *             for 60 us for a 0. The sensor looks at the low time.
 *   read      the 8051 pulls DQ low briefly and lets go; for a 0 the sensor keeps it low
 *             for 30 us after the fall, so the 8051 must sample within 15 us
 * Bytes go least significant bit first, both ways.
 *
 * Commands: ROM 33H (read), 55H (match), CCH (skip), F0H (search), ECH (alarm search);
 * then 44H (convert, 94-750 ms by resolution, read slots give 0 until it is done),
 * BEH (read the 9-byte scratchpad, CRC last), 4EH (write TH, TL, config), 48H (copy to
 * EEPROM), B8H (recall), B4H (power supply: 1, external). The temperature register
 * reads +85 C until the first conversion, as on the chip.
 */
(function (global) {
  "use strict";

  var P3 = 0xB0, DQ = 0x80;
  var CYCLE_S = 12 / 11059200;
  function us(n) { return Math.round(n * 1e-6 / CYCLE_S); }

  var ROM = [0x28, 0x6B, 0x3D, 0x95, 0x0F, 0x00, 0x00];
  ROM.push(crc8(ROM));

  /* Dallas/Maxim CRC-8, x^8 + x^5 + x^4 + 1, as the sensor computes it. */
  function crc8(bytes) {
    var crc = 0;
    bytes.forEach(function (b) {
      for (var i = 0; i < 8; i++) {
        var mix = (crc ^ b) & 1;
        crc >>= 1;
        if (mix) crc ^= 0x8C;
        b >>= 1;
      }
    });
    return crc;
  }

  function bitsOf(bytes) {
    var out = [];
    bytes.forEach(function (b) { for (var i = 0; i < 8; i++) out.push((b >> i) & 1); });
    return out;
  }

  /* opts.temperature() gives degrees C. */
  function attach(emu, opts) {
    opts = opts || {};
    var wr = emu.wr;
    var s = {
      mode: "idle",        // idle | recv | send | status | search
      expect: null,        // what the bytes being received are: rom | match | func | scratch
      shift: 0, nbits: 0, got: [],
      sendBits: [], after: null,
      search: null,        // { i, step } through the ROM during a search
      readSlot: false,     // the slot under way is one the sensor answered
      lowSince: 0,         // when DQ was last pulled low, in machine cycles
      holdUntil: 0,        // the sensor holds DQ low until then (a 0 being read)
      presence: [0, 0],    // the presence pulse
      busyUntil: 0, pending: false,
      temp: 0x0550,        // +85 C, the power-on value
      th: 0x4B, tl: 0x46, config: 0x7F,
      saved: { th: 0x4B, tl: 0x46, config: 0x7F },
      resets: 0, conversions: 0, lastCommand: null, readings: 0
    };

    function now() { return emu.cycles; }

    function resolution() { return 9 + ((s.config >> 5) & 3); }

    function finishConversion() {
      if (!s.pending || now() < s.busyUntil) return;
      s.pending = false;
      var t = Math.max(-55, Math.min(125, +(opts.temperature ? opts.temperature() : 25)));
      var raw = Math.round(t * 16);
      raw &= ~((1 << (12 - resolution())) - 1);         // the bits a lower resolution leaves out
      s.temp = raw & 0xFFFF;
      s.conversions++;
    }

    function scratchpad() {
      finishConversion();
      var b = [s.temp & 0xFF, s.temp >> 8, s.th, s.tl, s.config, 0xFF, 0x0C, 0x10];
      b.push(crc8(b));
      return b;
    }

    function alarm() {
      finishConversion();
      var t = (s.temp << 16 >> 16) >> 4, th = s.th << 24 >> 24, tl = s.tl << 24 >> 24;
      return t >= th || t <= tl;
    }

    function receive(expect) { s.mode = "recv"; s.expect = expect; s.shift = 0; s.nbits = 0; s.got = []; }
    function send(bytes, after) { s.mode = "send"; s.sendBits = bitsOf(bytes); s.after = after; }

    function command(b) {
      s.lastCommand = b;
      switch (b) {
        case 0x44:
          s.busyUntil = now() + us([93750, 187500, 375000, 750000][resolution() - 9]);
          s.pending = true;
          s.mode = "status";
          return;
        case 0xBE: s.readings++; send(scratchpad(), null); return;
        case 0x4E: receive("scratch"); return;
        case 0x48: s.saved = { th: s.th, tl: s.tl, config: s.config }; s.mode = "status"; return;
        case 0xB8: s.th = s.saved.th; s.tl = s.saved.tl; s.config = s.saved.config; s.mode = "status"; return;
        case 0xB4: send([0xFF], null); return;
      }
      s.mode = "idle";                                   // not a command the sensor knows
    }

    function byteIn(b) {
      s.got.push(b);
      if (s.expect === "rom") {
        if (b === 0xCC) return receive("func");
        if (b === 0x33) return send(ROM, function () { receive("func"); });
        if (b === 0x55) { s.got = []; s.expect = "match"; return; }
        if (b === 0xF0 || (b === 0xEC && alarm())) { s.mode = "search"; s.search = { i: 0, step: 0 }; return; }
        s.mode = "idle";
        return;
      }
      if (s.expect === "match") {
        if (s.got.length < 8) return;
        var ok = s.got.every(function (v, i) { return v === ROM[i]; });
        return ok ? receive("func") : (s.mode = "idle");
      }
      if (s.expect === "func") return command(b);
      if (s.expect === "scratch") {
        if (s.got.length === 1) s.th = b;
        else if (s.got.length === 2) s.tl = b;
        else { s.config = (b & 0x60) | 0x1F; s.mode = "idle"; }
      }
    }

    function romBit(i) { return (ROM[i >> 3] >> (i & 7)) & 1; }

    /* DQ fell: the start of a slot. In a read slot the sensor answers now. */
    function fell() {
      s.lowSince = now();
      var bit = 1;
      s.readSlot = true;
      if (s.mode === "send") {
        bit = s.sendBits.length ? s.sendBits.shift() : 1;
      } else if (s.mode === "status") {
        bit = now() < s.busyUntil ? 0 : 1;
      } else if (s.mode === "search" && s.search.step < 2) {
        var b = romBit(s.search.i);
        bit = s.search.step === 0 ? b : 1 - b;
        s.search.step++;
      } else s.readSlot = false;
      if (!bit) s.holdUntil = now() + us(30);
    }

    /* DQ rose: a reset, or the end of a write slot. */
    function rose() {
      var low = now() - s.lowSince;
      if (low >= us(480)) {
        s.resets++;
        s.presence = [now() + us(30), now() + us(150)];
        s.holdUntil = 0;
        receive("rom");
        return;
      }
      /* The end of a read slot: nothing to take in. After the last bit of a reply the
         sensor listens again. */
      if (s.readSlot) {
        s.readSlot = false;
        if (s.mode === "send" && !s.sendBits.length && s.after) { var f = s.after; s.after = null; f(); }
        return;
      }
      var bit = low < us(15) ? 1 : 0;
      if (s.mode === "recv") {
        s.shift |= bit << s.nbits;
        if (++s.nbits === 8) {
          var b = s.shift;
          s.shift = 0; s.nbits = 0;
          byteIn(b);
        }
      } else if (s.mode === "search" && s.search.step === 2) {
        if (bit !== romBit(s.search.i)) { s.mode = "idle"; return; }   // the master chose another branch
        s.search.step = 0;
        if (++s.search.i === 64) receive("func");
      }
    }

    emu.wr = function (a, v) {
      var before = this.sfr[P3];
      wr.call(this, a, v);
      if (a !== P3) return;
      var after = this.sfr[P3];
      if ((before & DQ) && !(after & DQ)) fell();
      else if (!(before & DQ) && (after & DQ)) rose();
    };

    /* Bit 7 of P3 is DQ; the sensor can only pull it low. */
    function pins() {
      var t = now();
      if (t < s.holdUntil || (t >= s.presence[0] && t < s.presence[1])) return 0xFF & ~DQ;
      return 0xFF;
    }

    function celsius() { return (s.temp << 16 >> 16) / 16; }

    return { pins: pins, state: s, celsius: celsius };
  }

  global.EE390Thermo = { attach: attach, crc8: crc8, ROM: ROM };
})(typeof window !== "undefined" ? window : this);

/* 8051 IDE: the board's AT24C02 EEPROM, 256 bytes on I2C.
 *
 * engines/emu8051.js is shared with the course website and must not drift, so, like the
 * other parts, the EEPROM is added from outside: attach() wraps one Emu instance's wr to
 * watch the bus, and the board feeds SDA back through the pins.
 * Wiring, from the kit's EEPROM_to_LCD.asm and the lab kit's pin map:
 *   SDA   P2.0   open drain both ways (it is also LED D1, which flickers with the data)
 *   SCL   P2.1   driven by the 8051 (also LED D2)
 * A0-A2 are tied low on the board, so the chip answers to A0H (write) and A1H (read).
 *
 * What is modelled, from the datasheet:
 *   START (SDA falls while SCL is high), STOP (SDA rises while SCL is high)
 *   bits taken while SCL rises, MSB first; the chip pulls SDA low through the 9th clock
 *   to acknowledge, and when reading puts each bit out after SCL falls
 *   byte write and page write (8-byte pages; the address wraps inside the page)
 *   random, current-address and sequential reads (the address wraps at 256)
 *   the write cycle: bytes reach the memory at STOP and the chip then ignores its
 *   address for 5 ms (tWR), so a program that does not wait sees no acknowledge
 *
 * The memory belongs to the caller and outlives the program, as the chip's does.
 */
(function (global) {
  "use strict";

  var P2 = 0xA0;
  var SDA = 0x01, SCL = 0x02;
  var ADDRESS = 0xA0;
  var CYCLE_S = 12 / 11059200;
  var T_WR = 0.005;

  function attach(emu, mem, opts) {
    opts = opts || {};
    mem = mem || new Uint8Array(256).fill(0xFF);
    var wr = emu.wr;
    var s = {
      phase: "idle",      // idle | addr | word | write | readAck | read | ignore
      n: 0,               // clocks into the current 9-clock frame (8 bits, then the acknowledge)
      shift: 0,           // the byte coming in
      out: 0,             // the byte going out
      sda: 1,             // what the chip drives: 0 pulls SDA low
      masterAck: false,   // the master acknowledged the byte just read
      ptr: 0,             // the address counter
      page: [],           // [address, byte] waiting for STOP
      busyUntil: 0,       // in machine cycles
      nacks: 0,           // addresses ignored during a write cycle
      lastWrite: null, lastRead: null,
      writes: 0, reads: 0
    };

    function busy() { return emu.cycles < s.busyUntil; }

    function start() {
      s.phase = "addr"; s.n = 0; s.shift = 0; s.sda = 1;
      s.page = [];      // a repeated START abandons a write that has had no STOP
    }

    function stop() {
      if (s.phase === "write" && s.page.length) {
        s.page.forEach(function (p) { mem[p[0]] = p[1]; });
        s.lastWrite = { addr: s.page[0][0], count: s.page.length };
        s.writes += s.page.length;
        s.busyUntil = emu.cycles + Math.round(T_WR / CYCLE_S);
        if (opts.onWrite) opts.onWrite(s.lastWrite);
      }
      s.page = [];
      s.phase = "idle"; s.sda = 1; s.n = 0;
    }

    /* A whole byte has come in; returns whether to acknowledge it. */
    function received(b) {
      if (s.phase === "addr") {
        if ((b & 0xFE) !== ADDRESS) return false;
        if (busy()) { s.nacks++; return false; }
        s.phase = b & 1 ? "readAck" : "word";          // reading starts after this acknowledge
        return true;
      }
      if (s.phase === "word") { s.ptr = b; s.phase = "write"; return true; }
      /* Page write: the low three bits count, the page stays put. Writing one address
         twice before STOP keeps the later byte. */
      var a = s.ptr;
      s.page = s.page.filter(function (p) { return p[0] !== a; });
      s.page.push([a, b]);
      s.ptr = (s.ptr & 0xF8) | ((s.ptr + 1) & 7);
      return true;
    }

    function loadByte() {
      s.out = mem[s.ptr];
      s.lastRead = { addr: s.ptr, value: s.out };
      s.reads++;
      s.ptr = (s.ptr + 1) & 0xFF;
      s.sda = (s.out >> 7) & 1;
    }

    /* n counts the clocks of the frame as SCL rises: 1-8 are the bits, 9 the
       acknowledge. The fall that follows a START is not a clock. */
    function rising(p2) {
      if (s.phase === "idle" || s.phase === "ignore") return;
      if (s.phase === "read") {
        if (s.n === 8) s.masterAck = !(p2 & SDA);       // the master's acknowledge
      } else if (s.n < 8) {
        s.shift = ((s.shift << 1) | (p2 & SDA ? 1 : 0)) & 0xFF;
      }
      s.n++;
    }

    function falling() {
      if (s.phase === "idle" || s.phase === "ignore" || s.n === 0) return;
      if (s.phase === "read") {
        if (s.n < 8) { s.sda = (s.out >> (7 - s.n)) & 1; return; }
        if (s.n === 8) { s.sda = 1; return; }            // let go for the acknowledge
        s.n = 0;
        if (s.masterAck) loadByte();                    // acknowledged: the next byte
        else { s.phase = "ignore"; s.sda = 1; }         // not: wait for STOP
        s.masterAck = false;
        return;
      }
      if (s.n === 8) {                                  // the 8th fall: acknowledge, or not
        var ack = received(s.shift);
        s.sda = ack ? 0 : 1;
        if (!ack) s.phase = "ignore";
        return;
      }
      if (s.n === 9) {                                  // the 9th fall: let go
        s.n = 0; s.shift = 0; s.sda = 1;
        if (s.phase === "readAck") { s.phase = "read"; loadByte(); }   // A1H acknowledged: send
      }
    }

    emu.wr = function (a, v) {
      var before = this.sfr[P2];
      wr.call(this, a, v);
      if (a !== P2) return;
      var now = this.sfr[P2];
      var sclHigh = (before & SCL) && (now & SCL);
      if (sclHigh && (before & SDA) && !(now & SDA)) { start(); return; }
      if (sclHigh && !(before & SDA) && (now & SDA)) { stop(); return; }
      if (!(before & SCL) && (now & SCL)) rising(now);
      else if ((before & SCL) && !(now & SCL)) falling();
    };

    /* Bit 0 of P2 is SDA; the chip can only pull it low. */
    function pins() { return s.sda ? 0xFF : (0xFF & ~SDA); }

    return { pins: pins, state: s, mem: mem, busy: busy };
  }

  global.EE390Eeprom = { attach: attach, ADDRESS: ADDRESS };
})(typeof window !== "undefined" ? window : this);

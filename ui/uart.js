/* 8051 IDE: the on-chip UART (SBUF, SCON) for the simulator.
 *
 * engines/emu8051.js is shared with the course website and must not drift, so the
 * serial port is added from outside: attach() wraps one Emu instance's wr, rd and tick.
 * The emulator already raises the serial interrupt from SCON's TI and RI; this module
 * is what sets them.
 *
 * Timing is the real chip's, not an approximation of it:
 *   mode 0  shift register, one bit per machine cycle, 8 bits
 *   mode 1  8-bit UART, 10-bit frames, clocked by Timer 1 overflows / 32 (/16 with SMOD)
 *   mode 2  9-bit UART, 11-bit frames, fosc / 64 (/32 with SMOD)
 *   mode 3  9-bit UART, 11-bit frames, Timer 1 like mode 1
 * In modes 1 and 3, T2CON's TCLK and RCLK hand the transmitter and the receiver
 * (separately) to Timer 2 overflows / 16, counted by timer2.js.
 * Overflows are counted as they happen, so a stopped timer means nothing is ever sent
 * and a program waiting on TI hangs, exactly as it would on the board.
 */
(function (global) {
  "use strict";

  var SCON = 0x98, SBUF = 0x99, PCON = 0x87, TMOD = 0x89, TL1 = 0x8B, TH1 = 0x8D, T2CON = 0xC8;
  var CYCLES_PER_S = 11059200 / 12;
  var TI = 0x02, RI = 0x01, REN = 0x10, RB8 = 0x04, SM2 = 0x20;
  var RCLK = 0x20, TCLK = 0x10;

  function frameBits(mode) { return mode === 0 ? 8 : mode === 1 ? 10 : 11; }

  function attach(emu, opts) {
    opts = opts || {};
    var rd = emu.rd, wr = emu.wr, tick = emu.tick;
    var u = {
      rxQueue: [],        // bytes typed into the monitor, waiting for the receiver
      rxBuf: 0,           // the receive half of SBUF
      tx: null,           // { byte, left } while a frame goes out; left counts bits
      rx: null,           // the same for a frame coming in
      sent: 0, received: 0,
      overruns: 0,        // bytes that arrived while RI was still set, and were lost
      collisions: 0,      // writes to SBUF while a frame was still going out
      t1Overflows: 0      // since attach, for measuring a baud rate we cannot compute
    };

    function scon() { return emu.sfr[SCON]; }
    function mode() { return scon() >> 6; }
    function smod() { return (emu.sfr[PCON] >> 7) & 1; }
    function timer2Clocks() { return (emu.sfr[T2CON] & (RCLK | TCLK)) !== 0; }
    var t2 = opts.timer2 || null;

    /* Timer 1 overflows in the next n machine cycles, worked out before the emulator
       moves the timer, with the same rules it uses (emu8051.js tick and countUp). */
    function t1Overflows(n) {
      var tmod = emu.sfr[TMOD], m1 = (tmod >> 4) & 3, m0 = tmod & 3;
      if (m1 === 3) return 0;
      if (m0 !== 3 && !emu.timerRuns(1)) return 0;   // in T0 mode 3, Timer 1 runs freely
      if ((tmod >> 6) & 1) return 0;                 // counting the T1 pin: no baud clock
      var th = emu.sfr[TH1], tl = emu.sfr[TL1], v, k = 0;
      if (m1 === 2) {
        v = tl + n;
        while (v > 0xFF) { k++; v = th + (v - 0x100); }
        return k;
      }
      if (m1 === 1) return ((th << 8) | tl) + n > 0xFFFF ? 1 : 0;
      return ((th << 5) | (tl & 0x1F)) + n > 0x1FFF ? 1 : 0;
    }

    function startRx() {
      if (u.rx || !u.rxQueue.length || !(scon() & REN)) return;
      if (mode() === 0 && (scon() & RI)) return;     // mode 0 receives only with RI clear
      u.rx = { byte: u.rxQueue.shift(), left: frameBits(mode()) };
    }

    function finishRx() {
      var s = scon(), m = s >> 6, byte = u.rx.byte;
      u.rx = null;
      u.received++;
      if (s & RI) { u.overruns++; return; }          // RI still set: the byte is lost
      /* The stop bit (modes 1) or 9th bit (modes 2, 3) is always 1 from the monitor,
         so a receiver with SM2 set still accepts it. */
      if (m !== 0) s |= RB8;
      if (m === 1 && (s & SM2) && !(s & RB8)) return;
      u.rxBuf = byte;
      emu.sfr[SCON] = s | RI;
    }

    function advance(bits, rxBits) {
      if (u.tx && bits > 0) {
        u.tx.left -= bits;
        if (u.tx.left <= 0) {
          var b = u.tx.byte;
          u.tx = null;
          u.sent++;
          emu.sfr[SCON] |= TI;
          if (opts.onTx) opts.onTx(b, emu.time());
        }
      }
      startRx();
      if (u.rx && rxBits > 0) {
        u.rx.left -= rxBits;
        if (u.rx.left <= 0) finishRx();
      }
    }

    emu.wr = function (a, v) {
      if (a === SBUF) {
        if (u.tx) u.collisions++;
        u.tx = { byte: v & 0xFF, left: frameBits(mode()) };
        this.sfr[SBUF] = v & 0xFF;
        return;
      }
      wr.call(this, a, v);
    };

    emu.rd = function (a) {
      return a === SBUF ? u.rxBuf : rd.call(this, a);
    };

    emu.tick = function (n) {
      var m = mode(), tx = 0, rx = 0;
      var ovf = t1Overflows(n);
      u.t1Overflows += ovf;
      var t2Before = t2 ? t2.state.baudOverflows : 0;
      tick.call(this, n);
      if (m === 0) tx = rx = n;
      else if (m === 2) tx = rx = n * 12 * (smod() ? 2 : 1) / 64;
      else {
        var t1Bits = ovf / (smod() ? 16 : 32);
        var t2Bits = t2 ? (t2.state.baudOverflows - t2Before) / 16 : 0;
        var con = emu.sfr[T2CON];
        tx = con & TCLK ? t2Bits : t1Bits;
        rx = con & RCLK ? t2Bits : t1Bits;
      }
      if (tx > 0 || rx > 0) advance(tx, rx);
      else startRx();
    };

    /* What the program has set the UART up as, for the monitor's status line. */
    function status() {
      var s = scon(), m = s >> 6, tmod = emu.sfr[TMOD], m1 = (tmod >> 4) & 3;
      var st = {
        mode: m, ren: !!(s & REN), ti: !!(s & TI), ri: !!(s & RI), smod: smod(),
        baud: null, clock: "", busy: !!u.tx, waiting: u.rxQueue.length + (u.rx ? 1 : 0),
        sent: u.sent, received: u.received, overruns: u.overruns, collisions: u.collisions
      };
      if (m === 0) { st.baud = CYCLES_PER_S; st.clock = "shift register"; return st; }
      if (m === 2) { st.baud = 11059200 * (st.smod ? 2 : 1) / 64; st.clock = "fixed"; return st; }
      if (timer2Clocks()) {
        var con = emu.sfr[T2CON], b2 = t2 ? t2.baud() : null;
        var both = (con & (RCLK | TCLK)) === (RCLK | TCLK);
        st.clock = !b2 ? "timer2 stopped" : "Timer 2" + (both ? "" : con & TCLK ? " sends" : " receives") +
          ", RCAP2 = " + ("000" + ((emu.sfr[0xCB] << 8) | emu.sfr[0xCA]).toString(16).toUpperCase()).slice(-4) + "H";
        st.baud = b2;
        st.split = !both;
        return st;
      }
      var runs = (tmod & 3) === 3 ? m1 !== 3 : emu.timerRuns(1);
      if (!runs || m1 === 3) { st.clock = "stopped"; return st; }
      if ((tmod >> 6) & 1) { st.clock = "counter"; return st; }
      if (m1 === 2) {
        st.baud = CYCLES_PER_S / ((st.smod ? 16 : 32) * (256 - emu.sfr[TH1]));
        st.clock = "Timer 1, TH1 = " + ("0" + emu.sfr[TH1].toString(16).toUpperCase()).slice(-2) + "H";
      } else {
        st.clock = "Timer 1 mode " + m1;    // reloaded by software: no fixed rate to report
      }
      return st;
    }

    return {
      /* Bytes from the monitor, to arrive at the 8051's RXD pin. */
      send: function (bytes) { for (var i = 0; i < bytes.length; i++) u.rxQueue.push(bytes[i] & 0xFF); },
      status: status
    };
  }

  global.EE390Uart = { attach: attach, CYCLES_PER_S: CYCLES_PER_S };
})(typeof window !== "undefined" ? window : this);

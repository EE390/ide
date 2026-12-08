/* 8051 IDE: the 8052's Timer 2 (T2CON, T2MOD, TL2/TH2, RCAP2L/RCAP2H).
 *
 * engines/emu8051.js is shared with the course website and must not drift, and it has
 * no Timer 2, so, like uart.js, the timer is added from outside: attach() wraps one Emu
 * instance's tick to count, and its checkInterrupts to raise the Timer 2 interrupt
 * (vector 2BH, ET2 = IE.5, PT2 = IP.5).
 *
 * T2CON: TF2 EXF2 RCLK TCLK EXEN2 TR2 C/T2 CP/RL2. T2MOD bit 0 is DCEN.
 *   capture       CP/RL2 = 1: counts up, TF2 on overflow; with EXEN2 a falling edge on
 *                 T2EX (P1.1) copies TH2:TL2 into RCAP2 and sets EXF2.
 *   auto-reload   CP/RL2 = 0: TF2 on overflow and TH2:TL2 reload from RCAP2; with EXEN2
 *                 a falling edge on T2EX also reloads and sets EXF2. With DCEN the T2EX
 *                 level picks up (1) or down (0) counting instead.
 *   baud clock    RCLK or TCLK: counts at fosc/2 (six per machine cycle), reloads from
 *                 RCAP2 on overflow and never sets TF2; the UART counts the overflows.
 * C/T2 = 1 counts falling edges on T2 (P1.0) instead. TF2 and EXF2 are never cleared by
 * the hardware: the interrupt routine has to clear them, as on the chip.
 */
(function (global) {
  "use strict";

  var T2CON = 0xC8, T2MOD = 0xC9, RCAP2L = 0xCA, RCAP2H = 0xCB, TL2 = 0xCC, TH2 = 0xCD;
  var IE = 0xA8, IP = 0xB8, P1 = 0x90;
  var TF2 = 0x80, EXF2 = 0x40, RCLK = 0x20, TCLK = 0x10, EXEN2 = 0x08, TR2 = 0x04, CT2 = 0x02, CPRL2 = 0x01;
  var ET2 = 0x20, PT2 = 0x20;

  function attach(emu) {
    var tick = emu.tick, check = emu.checkInterrupts;
    var s = {
      baudOverflows: 0,     // counted for the UART (uart.js)
      prevT2: 1, prevT2EX: 1,
      interrupts: 0
    };

    function count() { return (emu.sfr[TH2] << 8) | emu.sfr[TL2]; }
    function setCount(v) { emu.sfr[TH2] = (v >> 8) & 0xFF; emu.sfr[TL2] = v & 0xFF; }
    function reload() { return (emu.sfr[RCAP2H] << 8) | emu.sfr[RCAP2L]; }

    /* Up n counts; returns the overflows. Reloads from RCAP2 unless capturing. */
    function up(n, reloads) {
      var v = count() + n, k = 0;
      while (v > 0xFFFF) {
        k++;
        v = reloads ? reload() + (v - 0x10000) : v - 0x10000;
      }
      setCount(v);
      return k;
    }

    /* Down n counts (DCEN with T2EX low): passing RCAP2 sets TF2 and wraps to FFFFH. */
    function down(n) {
      var v = count(), k = 0, floor = reload();
      for (var i = 0; i < n; i++) {
        if (v === floor) { v = 0xFFFF; k++; } else v = (v - 1) & 0xFFFF;
      }
      setCount(v);
      return k;
    }

    emu.tick = function (n) {
      var con = this.sfr[T2CON];
      if (con & (TR2 | EXEN2)) {
        var p1 = this.rd(P1);
        var t2 = p1 & 1, t2ex = (p1 >> 1) & 1;
        var t2Edge = s.prevT2 === 1 && t2 === 0, exEdge = s.prevT2EX === 1 && t2ex === 0;
        s.prevT2 = t2; s.prevT2EX = t2ex;
        var baud = con & (RCLK | TCLK);
        if (con & TR2) {
          var pulses = con & CT2 ? (t2Edge ? 1 : 0) : baud ? n * 6 : n;
          if (pulses) {
            if (baud) s.baudOverflows += up(pulses, true);
            else if (con & CPRL2) { if (up(pulses, false)) con |= TF2; }
            else if (this.sfr[T2MOD] & 1) {
              if (t2ex ? up(pulses, true) : down(pulses)) con = (con | TF2) ^ EXF2;
            } else if (up(pulses, true)) con |= TF2;
          }
        }
        if (exEdge && (con & EXEN2)) {
          if (baud) con |= EXF2;
          else if (con & CPRL2) { this.sfr[RCAP2L] = this.sfr[TL2]; this.sfr[RCAP2H] = this.sfr[TH2]; con |= EXF2; }
          else if (!(this.sfr[T2MOD] & 1)) { setCount(reload()); con |= EXF2; }
        }
        this.sfr[T2CON] = con;
      }
      tick.call(this, n);
    };

    /* The engine polls INT0, T0, INT1, T1 and the serial port; Timer 2 comes last in the
       chip's polling order, so it is taken only when none of those is due at its level. */
    emu.checkInterrupts = function () {
      var ie = this.sfr[IE];
      /* EXF2 only toggles in up/down mode (DCEN), and does not interrupt there. */
      var flags = TF2 | (this.sfr[T2MOD] & 1 && !(this.sfr[T2CON] & (RCLK | TCLK | CPRL2)) ? 0 : EXF2);
      var due = !this.holdoff && (ie & 0x80) && (ie & ET2) && (this.sfr[T2CON] & flags);
      if (!due) return check.call(this);
      var level = this.sfr[IP] & PT2 ? 1 : 0;
      var current = this.levels.length ? this.levels[this.levels.length - 1] : -1;
      if (level <= current) return check.call(this);
      /* A high-priority Timer 2 must beat pending low-priority sources: let the engine
         see only the high-priority ones for this look. */
      if (level === 1) {
        this.sfr[IE] = ie & (this.sfr[IP] | 0x80);
        var took = check.call(this);
        this.sfr[IE] = ie;
        if (took) return true;
      } else if (check.call(this)) return true;
      this.push(this.pc & 0xFF);
      this.push(this.pc >> 8);
      this.pc = 0x002B;
      this.levels.push(level);
      this.cycles += 2;
      this.tick(2);
      s.interrupts++;
      return true;
    };

    /* For the UART: Timer 2 is running as a baud clock, and the rate it gives. */
    function baud() {
      var con = emu.sfr[T2CON];
      if (!(con & TR2) || (con & CT2)) return null;
      var r = reload();
      return 11059200 / (32 * (0x10000 - r));
    }

    return { state: s, baud: baud };
  }

  global.EE390Timer2 = { attach: attach };
})(typeof window !== "undefined" ? window : this);

/* 8051 IDE: the board's XPT2046 analog-to-digital converter.
 *
 * engines/emu8051.js is shared with the course website and must not drift, so, like
 * uart.js and lcd.js, the converter is added from outside: attach() wraps one Emu
 * instance's wr to watch the SPI lines, and the board feeds DOUT back through the pins.
 * Wiring, from the kit's ADC_Read_to_LCD.asm:
 *   DIN   P3.4   control bits in, taken on DCLK rising edges
 *   CS    P3.5   low selects the chip; high resets it
 *   DCLK  P3.6
 *   DOUT  P3.7   result bits out, MSB first, changing on DCLK falling edges
 *
 * The protocol is the XPT2046's (and ADS7846's), and the kit's code is the reference
 * for it: the control byte starts at the first 1 on DIN (the start bit), the eighth
 * falling edge after it is the busy clock, and the result's MSB is on DOUT after the
 * ninth. 12-bit and 8-bit modes are both modelled. A new start bit can arrive while a
 * result is still going out, as in the chip's 16-clock mode.
 *
 * Inputs, by the channel bits A2-A0 of the control byte (the kit's commands):
 *   1  94H  potentiometer      2  A4H  light sensor
 *   5  D4H  NTC thermistor     6  E4H  external input IN3 (J52)
 * Other channels are not wired on the board and read 0.
 */
(function (global) {
  "use strict";

  var P3 = 0xB0;
  var DIN = 0x10, CS = 0x20, CLK = 0x40, DOUT = 0x80;

  var CHANNELS = {
    1: { key: "pot", label: "Potentiometer", short: "Pot", cmd: "94H" },
    2: { key: "light", label: "Light sensor", short: "Light", cmd: "A4H" },
    5: { key: "ntc", label: "NTC thermistor", short: "NTC", cmd: "D4H" },
    6: { key: "ext", label: "External input IN3 (J52)", short: "IN3", cmd: "E4H" }
  };

  /* level(key) gives an input's value, 0-4095. onRead(channel, value) is told of each
     conversion, so the board can show which input the program is reading. */
  function attach(emu, opts) {
    opts = opts || {};
    var wr = emu.wr;
    var s = {
      shift: 0, got: 0,        // control bits received so far; got = 0 while waiting for a start bit
      out: 0, outLen: 0,       // the result being sent
      outIdx: -1,              // falling edges since the control byte; -1 when nothing to send
      dout: 1,                 // the DOUT line (1: not driven, the pull-up wins)
      reads: 0, last: null     // for the board and the tests
    };

    function reset(selected) {
      s.shift = 0; s.got = 0; s.outIdx = -1;
      s.dout = selected ? 0 : 1;
    }

    function convert(control) {
      var ch = (control >> 4) & 7, eight = !!(control & 0x08);
      var info = CHANNELS[ch];
      var v = info && opts.level ? Math.max(0, Math.min(4095, Math.round(opts.level(info.key)))) : 0;
      s.outLen = eight ? 8 : 12;
      s.out = eight ? v >> 4 : v;
      s.outIdx = 0;
      s.reads++;
      s.last = { channel: ch, key: info ? info.key : null, value: s.out, bits: s.outLen, control: control };
      if (opts.onRead) opts.onRead(s.last);
    }

    function rising(p3) {
      var din = p3 & DIN ? 1 : 0;
      if (!s.got) {
        if (din) { s.shift = 1; s.got = 1; }              // the start bit
        return;
      }
      s.shift = (s.shift << 1) | din;
      if (++s.got === 8) {
        var control = s.shift & 0xFF;
        s.shift = 0; s.got = 0;
        convert(control);
      }
    }

    function falling() {
      if (s.outIdx < 0) return;
      s.outIdx++;
      if (s.outIdx === 1) { s.dout = 0; return; }        // the busy clock
      var bit = s.outIdx - 2;                             // 0 = MSB
      if (bit < s.outLen) s.dout = (s.out >> (s.outLen - 1 - bit)) & 1;
      else { s.dout = 0; s.outIdx = -1; }
    }

    emu.wr = function (a, v) {
      var before = this.sfr[P3];
      wr.call(this, a, v);
      if (a !== P3) return;
      var now = this.sfr[P3];
      if ((before ^ now) & CS) { reset(!(now & CS)); return; }
      if (now & CS) return;
      if (!(before & CLK) && (now & CLK)) rising(now);
      else if ((before & CLK) && !(now & CLK)) falling();
    };

    /* Bit 7 of P3 carries DOUT; the other pins are not this chip's. */
    function pins() { return s.dout ? 0xFF : (0xFF & ~DOUT); }

    return { pins: pins, state: s };
  }

  global.EE390Adc = { attach: attach, CHANNELS: CHANNELS };
})(window);

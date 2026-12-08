/* 8051 IDE: the board's IR receiver and the kit's remote control, NEC protocol.
 *
 * engines/emu8051.js is shared with the course website and must not drift, so the
 * receiver is added from outside, as a signal on a pin: the board ANDs pins() into P3,
 * and the emulator's INT0 logic sees the falling edges as it would on the board.
 * Wiring, from the lab kit's pin map:  OUT  P3.2 (INT0, shared with K3)
 *
 * The receiver's output idles high and is low while a burst of 38 kHz light arrives.
 * A key press sends one NEC frame (times in microseconds):
 *   9000 low, 4500 high                         the leader
 *   32 bits, each 560 low then 560 high (0) or 1690 high (1), least significant first:
 *   address, inverted address, command, inverted command
 *   560 low                                     the end
 * Holding the key repeats 9000 low, 2250 high, 560 low every 108 ms from the frame's
 * start. The kit's remote sends address 00H.
 */
(function (global) {
  "use strict";

  var INT0 = 0x04;
  var CYCLE_S = 12 / 11059200;
  function us(n) { return Math.round(n * 1e-6 / CYCLE_S); }

  /* The 21-key remote, row by row, with the command byte each key sends. */
  var KEYS = [
    [["CH-", 0x45], ["CH", 0x46], ["CH+", 0x47]],
    [["◀◀", 0x44, "Previous"], ["▶▶", 0x40, "Next"], ["▶‖", 0x43, "Play/pause"]],
    [["−", 0x07, "Volume down"], ["+", 0x15, "Volume up"], ["EQ", 0x09]],
    [["0", 0x16], ["100+", 0x19], ["200+", 0x0D]],
    [["1", 0x0C], ["2", 0x18], ["3", 0x5E]],
    [["4", 0x08], ["5", 0x1C], ["6", 0x5A]],
    [["7", 0x42], ["8", 0x52], ["9", 0x4A]]
  ];
  var ADDRESS = 0x00;
  var PERIOD = us(108000);

  function attach(emu) {
    var s = {
      lows: [],            // [start, end) in machine cycles when OUT is low, in order
      at: 0,               // the first entry not yet over
      held: false, nextRepeat: 0,
      frames: 0, repeats: 0, last: null
    };

    /* Append a train of [low, high] durations (us), starting at the cycle t. */
    function burst(t, pattern) {
      for (var i = 0; i < pattern.length; i += 2) {
        var end = t + us(pattern[i]);
        s.lows.push([t, end]);
        t = end + us(pattern[i + 1] || 0);
      }
      return t;
    }

    function frame(t, code) {
      var p = [9000, 4500];
      [ADDRESS, ~ADDRESS & 0xFF, code, ~code & 0xFF].forEach(function (b) {
        for (var i = 0; i < 8; i++) p.push(560, (b >> i) & 1 ? 1690 : 560);
      });
      p.push(560, 0);
      burst(t, p);
    }

    /* Press a key: the frame starts now, or once the one in the air is over. */
    function press(code) {
      var t = Math.max(emu.cycles + us(100), s.lows.length ? s.lows[s.lows.length - 1][1] + us(40000) : 0);
      frame(t, code);
      s.held = true;
      s.nextRepeat = t + PERIOD;
      s.frames++;
      s.last = code;
    }

    function release() { s.held = false; }

    function pins() {
      var t = emu.cycles;
      if (s.held && t >= s.nextRepeat - us(1000)) {
        burst(s.nextRepeat, [9000, 2250, 560, 0]);
        s.nextRepeat += PERIOD;
        s.repeats++;
      }
      while (s.at < s.lows.length && s.lows[s.at][1] <= t) s.at++;
      if (s.at > 256) { s.lows.splice(0, s.at); s.at = 0; }
      var w = s.lows[s.at];
      return w && t >= w[0] ? 0xFF & ~INT0 : 0xFF;
    }

    function sending() { return s.at < s.lows.length || s.held; }

    return { press: press, release: release, pins: pins, state: s, sending: sending };
  }

  global.EE390Ir = { attach: attach, KEYS: KEYS, ADDRESS: ADDRESS };
})(typeof window !== "undefined" ? window : this);

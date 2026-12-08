/* 8051 IDE front end.
 *
 * The assembler (engines/asm8051.js) and processor (engines/emu8051.js) are the same
 * files the course website uses, kept in step by scripts/sync-engines.py and checked
 * in CI. Everything here is the desktop wrapper: files, board view, run loop.
 *
 * Runs in a plain browser too (with the file buttons disabled), which is how it is
 * tested without building the desktop app.
 */
(function () {
  "use strict";

  var Asm = window.EE390Asm, EmuLib = window.EE390Emu;
  var A = EmuLib.ADDR;
  var TAURI = window.__TAURI__ || null;

  function invoke(cmd, args) {
    if (!TAURI) return Promise.reject(new Error("only available in the desktop app"));
    return TAURI.core.invoke(cmd, args || {});
  }

  var STARTER = [
    "; New program",
    ";",
    "; K1 lights D1. Press Run, then hold K1 (or the 1 key).",
    "",
    "K1      EQU P3.1",
    "LED1    EQU P2.0",
    "",
    "        ORG 0000H",
    "",
    "MAIN:   JB   K1, OFF",
    "        CLR  LED1",
    "        SJMP MAIN",
    "OFF:    SETB LED1",
    "        SJMP MAIN",
    "",
    "        END"
  ].join("\n");

  /* The C equivalent, compiled by the bundled SDCC. Same wiring, same behaviour,
     so the two starters can be read side by side. */
  var STARTER_C = [
    "/* New program",
    " *",
    " * K1 lights D1. Press Run, then hold K1 (or the 1 key).",
    " */",
    "#include <8052.h>",
    "",
    "#define K1   P3_1",
    "#define LED1 P2_0",
    "",
    "void main(void)",
    "{",
    "    while (1) {",
    "        LED1 = K1;      /* both are active low, so this passes it straight through */",
    "    }",
    "}"
  ].join("\n");

  /* The STC89 parts that fit the same 40-pin socket and program the same way. They run
     the same code; what differs is how much of it fits. Flash sizes are stcgal's own
     (models.py), so they match what the programmer will accept. On-chip XRAM is 256 bytes
     on the RC parts and 1 KB on the RD+ parts, on top of the usual 256 bytes of data RAM. */
  var CHIPS = [
    { name: "STC89C51RC",   flash: 4096,  xram: 256 },
    { name: "STC89C52RC",   flash: 8192,  xram: 256 },
    { name: "STC89C53RC",   flash: 14336, xram: 256 },
    { name: "STC89C54RD+",  flash: 16384, xram: 1024 },
    { name: "STC89C55RD+",  flash: 20480, xram: 1024 },
    { name: "STC89C58RD+",  flash: 32768, xram: 1024 },
    { name: "STC89C516RD+", flash: 63488, xram: 1024 }
  ];
  var DEFAULT_CHIP = "STC89C52RC";       // the one on the course board
  var CHIP_KEY = "ide.chip";

  function chipNamed(name) {
    for (var i = 0; i < CHIPS.length; i++) if (CHIPS[i].name === name) return CHIPS[i];
    return null;
  }

  function kb(bytes) { return (bytes / 1024).toFixed(bytes % 1024 ? 1 : 0) + " KB"; }

  var el = {};
  ["open", "save", "saveas", "assemble", "savehex", "run", "step", "step-over", "step-into", "step-out",
   "reset", "speed", "port", "rescan", "flash", "baud", "filename", "build-status", "debug-status",
   "source", "gutter", "output", "clock", "leds", "loads", "segments", "matrix", "keypad", "regs",
   "buzzer", "buzz-text", "lang", "tabs", "listing", "chip", "chip-name", "byline",
   "watch-panel", "watch-rows", "watch-form", "watch-input", "lcd", "lcd-note", "analog",
   "modules-panel", "remote", "ir-note", "temp", "temp-val", "temp-note", "rtc-time", "rtc-note", "rtc-set",
   "eeprom-grid", "eeprom-note", "eeprom-erase"]
    .forEach(function (id) { el[id] = document.getElementById(id); });

  var emu = null, built = null, running = false, rafId = null, lastFrame = 0;
  var dirty = true, filePath = null, fileDirty = false;
  /* "asm" or "c". Follows the open file's extension; the selector overrides it
     so a new, unsaved program can be C. */
  var lang = "asm";
  /* The last C build's .rst / .map / .mem, for the listing tabs. */
  var listings = {};
  /* Bumped by every build, so a C build that finishes after a newer one started is ignored. */
  var buildGen = 0;
  var pressed = {};
  var keyDown = {};                 // "row,col" -> true while a keypad key is held
  var audio = null, osc = null, gain = null, audioFailed = false;
  var chip = chipNamed(DEFAULT_CHIP);
  /* Colours and indentation (editor.js); it reads the language as it changes. */
  var editor = window.EE390Editor
    ? window.EE390Editor.attach(el.source, { lang: function () { return lang; } })
    : null;
  /* The simulated UART of the program on the board now, and the serial monitor. */
  var uart = null;
  var monitor = window.EE390Monitor ? window.EE390Monitor.attach({
    invoke: invoke,
    listen: TAURI && TAURI.event ? TAURI.event.listen : null,
    uart: function () { return uart; },
    running: function () { return running; },
    simTime: function () { return emu ? emu.time() : 0; },
    port: function () { return el.port.value; }
  }) : null;

  /* The debugger (debug.js). The source map belongs to the program on the board, so it
     is replaced only when a build puts a new program there. */
  var Debug = window.EE390Debug;
  var debugMap = null;
  var breakpoints = {};                     // line -> true
  var bpAddr = new Uint8Array(0x10000);     // the same, as code addresses
  var stepUntil = null;                     // a stepping command's stop rule while it runs
  var skipBp = false;                       // the next slice starts on the instruction it stopped at
  var stoppedAt = -1;                       // the PC where the program last stopped
  var stopLine = 0;                         // the line shown as current; 0 for none
  var lineCount = 1;                        // so edits can carry breakpoints with their lines
  var watch = Debug ? Debug.attachWatch({
    rows: el["watch-rows"],
    lang: function () { return lang; },
    changed: function () { if (emu) watch.update(emu); }
  }) : null;

  /* ---------------------------------------------------------------- board
   *
   * The display and the LEDs are multiplexed far faster than the screen
   * refreshes, so reading the ports once a frame shows aliasing noise rather
   * than a picture. Everything visual is integrated over time instead, the way
   * the eye integrates a multiplexed display. Mirrors the website's lab.js.
   */

  var segEls = [], ledEls = [], loadEls = [], pixEls = [], lcdCells = [];
  /* The LCD of the program on the board now (lcd.js), and the state last drawn. */
  var lcd = null, lcdDrawn = -1;
  /* The ADC (adc.js) and the levels its sliders set, 0-4095. The levels belong to the
     board, so they stay as they are when a new program is built. */
  var adc = null, analogEls = {};
  var analogLevels = { pot: 2048, light: 1500, ntc: 2600, ext: 0 };
  /* The modules with a life beyond one program (see the Modules tab). The DS1302 has a
     backup cell and the AT24C02 is non-volatile, so both carry over to the next program;
     the EEPROM's bytes are also kept between sessions. Timer 2, the DS18B20 and the IR
     receiver start afresh with each program, as on a board that has been power-cycled. */
  var timer2 = null, rtc = null, eeprom = null, thermo = null, ir = null;
  var rtcChip = window.EE390Rtc ? window.EE390Rtc.create(new Date()) : null;
  var eepromMem = loadEeprom();
  var temperature = 25;
  var modulesDrawn = { ee: "", irKey: null };

  function loadEeprom() {
    var mem = new Uint8Array(256).fill(0xFF);
    try {
      var saved = localStorage.getItem("ee390.eeprom");
      if (saved && /^[0-9a-f]{512}$/i.test(saved)) {
        for (var i = 0; i < 256; i++) mem[i] = parseInt(saved.substr(i * 2, 2), 16);
      }
    } catch (e) { /* storage unavailable: a fresh chip each session */ }
    return mem;
  }
  function saveEeprom() {
    try {
      localStorage.setItem("ee390.eeprom", Array.prototype.map.call(eepromMem, function (b) {
        return (b < 16 ? "0" : "") + b.toString(16);
      }).join(""));
    } catch (e) { /* not kept, as above */ }
  }
  /* The polygons sit in the DOM as a,f,b,g,e,c,d,dp; P0 carries them as
   * bit 0 = a through bit 6 = g, with bit 7 the decimal point. */
  var SEG_BIT = [0, 5, 1, 6, 4, 2, 3, 7];
  var KEYPAD = [["1", "2", "3", "A"], ["4", "5", "6", "B"],
                ["7", "8", "9", "C"], ["*", "0", "#", "D"]];

  function buildBoard() {
    var i, r, c;
    for (i = 0; i < 8; i++) {
      var d = document.createElement("div");
      d.className = "seg-digit";
      d.innerHTML =
        '<svg viewBox="0 0 40 68">' +
        '<polygon class="s s-a" points="8,4 32,4 28,8 12,8"/>' +
        '<polygon class="s s-f" points="6,6 10,10 10,28 6,32"/>' +
        '<polygon class="s s-b" points="34,6 34,32 30,28 30,10"/>' +
        '<polygon class="s s-g" points="8,34 32,34 28,38 12,38"/>' +
        '<polygon class="s s-e" points="6,36 10,40 10,58 6,62"/>' +
        '<polygon class="s s-c" points="34,36 34,62 30,58 30,40"/>' +
        '<polygon class="s s-d" points="8,64 32,64 28,60 12,60"/>' +
        '<circle class="s s-dp" cx="37" cy="63" r="2.5"/></svg>';
      el.segments.appendChild(d);
      segEls.push(d.querySelectorAll(".s"));

      var w = document.createElement("div");
      w.className = "led-cell";
      w.innerHTML = '<span class="led"><span class="led-glow"></span></span>' +
        '<span class="led-name">D' + (i + 1) + "</span>";
      el.leds.appendChild(w);
      ledEls.push(w.querySelector(".led-glow"));
    }
    for (i = 0; i < 6; i++) {
      var o = document.createElement("div");
      o.className = "led-cell";
      o.innerHTML = '<span class="led led-load"><span class="led-glow"></span></span>' +
        '<span class="led-name">O' + (i + 1) + "</span>";
      el.loads.appendChild(o);
      loadEls.push(o.querySelector(".led-glow"));
    }
    if (window.EE390Adc) {
      var CH = window.EE390Adc.CHANNELS;
      Object.keys(CH).forEach(function (n) {
        var info = CH[n], row = document.createElement("label");
        row.className = "ana";
        row.title = info.label + ": what a conversion with control byte " + info.cmd + " returns (0–4095)";
        row.innerHTML = "<span class='ana-name'>" + info.short + "</span>" +
          "<input type='range' min='0' max='4095' step='1' aria-label='" + info.label + "'>" +
          "<span class='ana-val'></span>";
        var range = row.querySelector("input"), val = row.querySelector(".ana-val");
        /* The row is display: contents, so its title would not show; its parts carry it. */
        row.querySelector(".ana-name").title = range.title = row.title;
        range.value = analogLevels[info.key];
        val.textContent = analogLevels[info.key];
        range.addEventListener("input", function () {
          analogLevels[info.key] = +range.value;
          val.textContent = range.value;
        });
        el.analog.appendChild(row);
        analogEls[info.key] = { row: row, range: range, val: val };
      });
    }
    for (i = 0; i < 32; i++) {
      var cell = document.createElement("span");
      cell.className = "lcd-cell";
      el.lcd.appendChild(cell);
      lcdCells.push(cell);
    }
    for (i = 0; i < 64; i++) {
      var p = document.createElement("span");
      p.className = "pix";
      el.matrix.appendChild(p);
      pixEls.push(p);
    }
    for (r = 0; r < 4; r++) {
      for (c = 0; c < 4; c++) {
        var k = document.createElement("button");
        k.type = "button";
        k.className = "padbtn";
        k.setAttribute("data-row", r);
        k.setAttribute("data-col", c);
        k.textContent = KEYPAD[r][c];
        el.keypad.appendChild(k);
        wirePad(k, r, c);      // these keys only exist now, so bind them here
      }
    }
  }

  function wirePad(node, row, col) {
    holdable(node,
      function () { padPress(row, col, true); },
      function () { padPress(row, col, false); });
  }

  /* A 74HC595 shifting on SRCLK and latching on RCLK, driving the matrix rows. */
  var shift595 = 0, latch595 = 0, prevP3 = 0xFF;

  function clock595(p3) {
    var wasSr = (prevP3 >> 6) & 1, isSr = (p3 >> 6) & 1;
    var wasRc = (prevP3 >> 5) & 1, isRc = (p3 >> 5) & 1;
    if (!wasSr && isSr) shift595 = ((shift595 << 1) | ((p3 >> 4) & 1)) & 0xFF;
    if (!wasRc && isRc) latch595 = shift595;
    prevP3 = p3;
  }

  /* Two different problems, so two ways of measuring how long a lamp was lit.
   *
   * The scanned display sweeps more slowly than the screen refreshes: about
   * 8 ms for the 7-segment example and 19 ms for the 8x8 matrix, against a 17 ms
   * frame. One frame therefore only ever catches part of the picture, so those
   * totals are carried forward with an exponential decay over 50 ms of simulated
   * time, roughly what the eye does.
   *
   * Lamps a program drives directly need no such help. Their duty over the frame
   * just ran is already a good brightness, and measuring only that frame means a
   * lamp switched off goes dark at once, the way the real ones do. */
  var PERSIST_S = 0.05;
  var VISIBLE = 0.08;               // below this a lamp emitted too little to see
  var acc = null;                   // display, decayed across frames
  var now = null;                   // directly driven lamps, this frame only

  function newAcc() {
    var a = { span: 0, sel: [], seg: [], col: [], pix: [] }, i;
    for (i = 0; i < 8; i++) { a.sel.push(0); a.col.push(0); a.seg.push([0,0,0,0,0,0,0,0]); }
    for (i = 0; i < 64; i++) a.pix.push(0);
    return a;
  }

  function newNow() {
    var n = { span: 0, led: [], load: [] }, i;
    for (i = 0; i < 8; i++) n.led.push(0);
    for (i = 0; i < 6; i++) n.load.push(0);
    return n;
  }

  function fade(a, seconds) {
    var k = Math.exp(-seconds / PERSIST_S), i, s;
    a.span *= k;
    for (i = 0; i < 8; i++) {
      a.sel[i] *= k; a.col[i] *= k;
      for (s = 0; s < 8; s++) a.seg[i][s] *= k;
    }
    for (i = 0; i < 64; i++) a.pix[i] *= k;
  }

  function accumulate(p0, p1, p2, dt) {
    var digit = (p2 >> 2) & 7, s, i, r, c;
    acc.span += dt;
    now.span += dt;
    acc.sel[digit] += dt;
    if (p0) for (s = 0; s < 8; s++) if ((p0 >> s) & 1) acc.seg[digit][s] += dt;
    for (i = 0; i < 8; i++) if (!((p2 >> i) & 1)) now.led[i] += dt;      // active low
    for (i = 0; i < 6; i++) if ((p1 >> i) & 1) now.load[i] += dt;        // active high
    /* A matrix pixel is lit when its 595 row bit is high and its P0 column is
     * low. Row 0 is the top, which is bit 7 of the shift register. */
    if (latch595) {
      for (c = 0; c < 8; c++) {
        if ((p0 >> c) & 1) continue;
        acc.col[c] += dt;
        for (r = 0; r < 8; r++) if ((latch595 >> (7 - r)) & 1) acc.pix[r * 8 + c] += dt;
      }
    }
  }

  function integrate() {
    if (!emu) return view();
    if (!acc) acc = newAcc();
    now = newNow();                        // the directly driven lamps start fresh
    var span = emu.cycles - emu.winCycles;
    if (span <= 0) {                       // stopped: show this instant instead
      acc = newAcc();
      accumulate(emu.sfr[A.P0], emu.sfr[A.P1], emu.sfr[A.P2], 1);
      return view();
    }
    fade(acc, span * EmuLib.CYCLE_S);
    var log = emu.portLog;
    var p0 = emu.winPorts[0], p1 = emu.winPorts[1], p2 = emu.winPorts[2];
    var at = emu.winCycles;
    for (var k = 0; k < log.length; k++) {
      var when = log[k][0], addr = log[k][1], val = log[k][2];
      if (when > at) { accumulate(p0, p1, p2, when - at); at = when; }
      if (addr === A.P0) p0 = val;
      else if (addr === A.P1) p1 = val;
      else if (addr === A.P2) p2 = val;
      else clock595(val);
    }
    if (emu.cycles > at) accumulate(p0, p1, p2, emu.cycles - at);
    return view();
  }

  /* A lamp lit one-eighth of the time, as every digit of an eight-way multiplex
   * is, looks as bright as a steady one, so full brightness is reached at 1/8. */
  function pov(f) { return f <= 0 ? 0 : Math.min(1, Math.sqrt(f * 8)); }
  /* Under about one percent duty a lamp is emitting too little light to see,
   * which also keeps the running average from leaving a glow behind a lamp
   * that has just been switched off. */
  function ledGlow(f) { return f < 0.01 ? 0 : Math.pow(Math.min(1, f), 1 / 2.2); }

  function view() {
    var out = { seg: [], led: [], load: [], pix: [] };
    var span = acc && acc.span > 0 ? acc.span : 1;
    var frameSpan = now && now.span > 0 ? now.span : 1;
    var d, s, r, c, sel, col;
    for (d = 0; d < 8; d++) {
      var row = [];
      sel = acc ? acc.sel[d] : 0;
      for (s = 0; s < 8; s++) row.push(sel > 0 ? (acc.seg[d][s] / sel) * pov(sel / span) : 0);
      out.seg.push(row);
    }
    for (c = 0; c < 8; c++) {
      col = acc ? acc.col[c] : 0;
      for (r = 0; r < 8; r++) {
        out.pix[r * 8 + c] = col > 0 ? (acc.pix[r * 8 + c] / col) * pov(col / span) : 0;
      }
    }
    for (d = 0; d < 8; d++) out.led.push(now ? ledGlow(now.led[d] / frameSpan) : 0);
    for (d = 0; d < 6; d++) out.load.push(now ? ledGlow(now.load[d] / frameSpan) : 0);
    return out;
  }

  function setGlow(node, g) {
    if (g > VISIBLE) {
      node.classList.add("on");
      node.style.opacity = g.toFixed(3);
    } else {
      node.classList.remove("on");
      node.style.opacity = "";
    }
  }

  /* A held keypad key ties its column pin to whatever its row pin is driving. */
  function keypadPins(latch) {
    var mask = 0xFF;
    Object.keys(keyDown).forEach(function (k) {
      if (!keyDown[k]) return;
      var rc = k.split(",");
      var rowBit = 7 - (+rc[0]), colBit = 3 - (+rc[1]);
      if (!((latch >> rowBit) & 1)) mask &= ~(1 << colBit);
    });
    return mask;
  }

  function hex2(v) { return ("0" + (v & 0xFF).toString(16).toUpperCase()).slice(-2) + "H"; }

  function refreshBoard(lamps) {
    if (!emu) return;
    var v = lamps || integrate();
    var i, s;
    for (i = 0; i < 8; i++) {
      for (s = 0; s < 8; s++) setGlow(segEls[i][s], v.seg[i][SEG_BIT[s]]);
    }
    for (i = 0; i < 8; i++) setGlow(ledEls[i], v.led[i]);
    for (i = 0; i < 6; i++) setGlow(loadEls[i], v.load[i]);
    for (i = 0; i < 64; i++) setGlow(pixEls[i], v.pix[i]);
    var pc = emu.pc.toString(16).toUpperCase();
    var rows = [["PC", "0000".slice(pc.length) + pc + "H"], ["A", hex2(emu.sfr[A.ACC])],
      ["B", hex2(emu.sfr[A.B])], ["SP", hex2(emu.sfr[A.SP])], ["PSW", hex2(emu.pswWithParity())],
      /* Pin values, not latch values: what MOV A,Pn would read, so a held
       * button or keypad key shows here the same way it does in the program. */
      ["P0", hex2(emu.rd(A.P0))], ["P1", hex2(emu.rd(A.P1))], ["P2", hex2(emu.rd(A.P2))],
      ["P3", hex2(emu.rd(A.P3))], ["TMOD", hex2(emu.sfr[A.TMOD])], ["TCON", hex2(emu.sfr[A.TCON])],
      ["TH0", hex2(emu.sfr[A.TH0])], ["TL0", hex2(emu.sfr[A.TL0])], ["TH1", hex2(emu.sfr[A.TH1])],
      ["TL1", hex2(emu.sfr[A.TL1])], ["IE", hex2(emu.sfr[A.IE])],
      /* SBUF here is the byte last received, which is what MOV A,SBUF reads. */
      ["SCON", hex2(emu.sfr[A.SCON])], ["SBUF", hex2(emu.rd(0x99))], ["PCON", hex2(emu.sfr[0x87])]];
    for (i = 0; i < 8; i++) rows.push(["R" + i, hex2(emu.rget(i))]);
    // One line per group on a shared grid, so the cells line up down the panel;
    // .reg-group is pinned to column 1, which starts each group on a new line.
    var groups = [["Core", 0, 5], ["Ports", 5, 9], ["Timers", 9, 16], ["Serial", 16, 19], ["Bank", 19, 27]];
    el.regs.innerHTML = groups.map(function (g) {
      return "<span class='reg-group'>" + g[0] + "</span>" + rows.slice(g[1], g[2]).map(function (r) {
        return "<div class='reg'><span>" + r[0] + "</span><span>" + r[1] + "</span></div>";
      }).join("");
    }).join("");
    drawLcd();
    var lastRead = adc && adc.state.last ? adc.state.last.key : null;
    Object.keys(analogEls).forEach(function (k) { analogEls[k].row.classList.toggle("reading", k === lastRead); });
    el.clock.textContent = emu.time().toFixed(3) + " s · " + emu.cycles.toLocaleString() + " cycles";
    if (monitor) monitor.update();
    if (watch) watch.update(emu);
    if (activeTab === "modules") drawModules();
  }

  /* ---------------------------------------------------------------- modules tab */

  function setTemperature(c) {
    temperature = Math.max(-55, Math.min(125, Math.round(+c * 2) / 2));
    el.temp.value = temperature;
    el["temp-val"].textContent = temperature.toFixed(1) + " °C";
  }

  function buildModules() {
    if (window.EE390Ir) {
      window.EE390Ir.KEYS.forEach(function (row) {
        row.forEach(function (k) {
          var b = document.createElement("button");
          b.type = "button";
          b.textContent = k[0];
          b.className = /^CH/.test(k[0]) ? "r-ch" : "";
          b.title = (k[2] || k[0]) + ": NEC address 00H, command " + hex2(k[1]);
          b.setAttribute("data-code", k[1]);
          el.remote.appendChild(b);
        });
      });
      /* Down sends a frame and starts the repeats; up, or leaving the key, ends them. */
      var downKey = null;
      function up() {
        if (!downKey) return;
        downKey.classList.remove("down");
        downKey = null;
        if (ir) ir.release();
      }
      el.remote.addEventListener("pointerdown", function (e) {
        var b = e.target.closest("button[data-code]");
        if (!b) return;
        e.preventDefault();
        up();
        downKey = b;
        b.classList.add("down");
        if (ir) ir.press(+b.getAttribute("data-code"));
        modulesDrawn.irKey = +b.getAttribute("data-code");
        drawModules();
      });
      ["pointerup", "pointerleave", "pointercancel"].forEach(function (t) { el.remote.addEventListener(t, up); });
    }
    setTemperature(temperature);
    el.temp.addEventListener("input", function () { setTemperature(el.temp.value); drawModules(); });
    el["rtc-set"].addEventListener("click", function () {
      if (!rtcChip) return;
      if (rtc) rtc.sync();
      window.EE390Rtc.setTime(rtcChip, new Date());
      rtcChip.regs[0] &= 0x7F;      // and running
      drawModules();
    });
    el["eeprom-erase"].addEventListener("click", function () {
      eepromMem.fill(0xFF);
      saveEeprom();
      modulesDrawn.ee = "";
      drawModules();
    });
  }

  /* The Modules tab, redrawn with the board while it is the tab on show. */
  function drawModules() {
    if (el["modules-panel"].hidden) return;
    var note;
    /* IR */
    if (ir && ir.sending()) note = "Sending " + hex2(ir.state.last) + (ir.state.held ? ", repeats while held" : "") + "…";
    else if (modulesDrawn.irKey !== null) note = "Last key: command " + hex2(modulesDrawn.irKey) + ".";
    else note = "Hold a key to send repeats.";
    if (el["ir-note"].textContent !== note) el["ir-note"].textContent = note;
    /* DS18B20 */
    if (thermo) {
      var t = thermo.state;
      note = !t.resets ? "Not used by this program."
        : t.pending && emu && emu.cycles < t.busyUntil ? "Converting…"
        : t.conversions ? "Last conversion: " + thermo.celsius().toFixed(4).replace(/\.?0+$/, "") + " °C (" +
            (9 + ((t.config >> 5) & 3)) + "-bit)."
        : "Reset seen; no conversion yet (reads 85 °C).";
    } else note = "";
    if (el["temp-note"].textContent !== note) el["temp-note"].textContent = note;
    /* DS1302 */
    if (rtcChip) {
      if (rtc) rtc.sync();
      var v = window.EE390Rtc.view(rtcChip);
      var text = v.date + " " + v.dayName + " (" + v.day + ")  " + v.time;
      if (el["rtc-time"].textContent !== text) el["rtc-time"].textContent = text;
      var flags = [];
      if (v.halted) flags.push("halted (CH, seconds bit 7, is set)");
      if (v.protected) flags.push("write-protected (control register bit 7)");
      note = flags.length ? flags.join(" · ") : "Running. Time moves with the simulator.";
      if (el["rtc-note"].textContent !== note) el["rtc-note"].textContent = note;
      el["rtc-note"].classList.toggle("warn", v.halted);
    }
    /* AT24C02 */
    var st = eeprom ? eeprom.state : null;
    var key = Array.prototype.join.call(eepromMem, ",") + "|" + (st && st.lastWrite ? st.lastWrite.addr + ":" + st.lastWrite.count : "") +
      "|" + (st && st.lastRead ? st.lastRead.addr : "");
    if (key !== modulesDrawn.ee) {
      modulesDrawn.ee = key;
      var w0 = st && st.lastWrite ? st.lastWrite.addr : -1, wn = st && st.lastWrite ? st.lastWrite.count : 0;
      var page = w0 & 0xF8, written = {};
      for (var k = 0; k < wn; k++) written[page | ((w0 + k) & 7)] = true;
      var rd = st && st.lastRead ? st.lastRead.addr : -1;
      var html = ["<span class='ee-addr'></span>"];
      for (var c = 0; c < 16; c++) html.push("<span class='ee-head'>" + c.toString(16).toUpperCase() + "</span>");
      for (var r = 0; r < 16; r++) {
        html.push("<span class='ee-addr'>" + hex2(r * 16) + "</span>");
        for (c = 0; c < 16; c++) {
          var a = r * 16 + c, b = eepromMem[a];
          var cls = (written[a] ? " ee-w" : b === 0xFF ? " ee-blank" : "") + (a === rd ? " ee-r" : "");
          html.push("<span class='ee" + cls + "' title='" + hex2(a) + ": " + hex2(b) + " (" + b + ")'>" +
            hex2(b).slice(0, 2) + "</span>");
        }
      }
      el["eeprom-grid"].innerHTML = html.join("");
    }
    note = !st ? "" : eeprom.busy() ? "Writing (5 ms): the chip does not answer until it is done."
      : st.nacks ? st.nacks + " address" + (st.nacks === 1 ? " was" : "es were") + " not acknowledged during a write cycle. Wait 5 ms after STOP."
      : st.lastWrite ? "Wrote " + st.lastWrite.count + " byte" + (st.lastWrite.count === 1 ? "" : "s") + " at " + hex2(st.lastWrite.addr) + "."
      : st.lastRead ? "Read " + hex2(st.lastRead.value) + " from " + hex2(st.lastRead.addr) + "."
      : "Kept between programs and sessions.";
    if (el["eeprom-note"].textContent !== note) el["eeprom-note"].textContent = note;
    el["eeprom-note"].classList.toggle("warn", !!(st && st.nacks));
  }

  /* A custom character: five columns by eight rows from CGRAM, drawn as pixels. */
  function customGlyph(cgram, n) {
    var rects = [];
    for (var r = 0; r < 8; r++) {
      var bits = cgram[n * 8 + r];
      for (var c = 0; c < 5; c++) {
        if (bits & (0x10 >> c)) rects.push("<rect x='" + c + "' y='" + r + "' width='0.86' height='0.86'/>");
      }
    }
    return "<svg viewBox='0 0 5 8' aria-hidden='true'>" + rects.join("") + "</svg>";
  }

  /* What the LCD shows, redrawn only when the program has sent it something. The note
     under it names the usual reasons a real LCD shows nothing, or garbage. */
  function drawLcd() {
    if (!lcd) return;
    var v = lcd.view();
    if (v.version === lcdDrawn) return;
    lcdDrawn = v.version;
    el.lcd.classList.toggle("off", !v.on);
    for (var r = 0; r < 2; r++) {
      for (var c = 0; c < 16; c++) {
        var cell = lcdCells[r * 16 + c], code = v.rows[r][c];
        var g = window.EE390Lcd.glyph(code);
        var html = g === null ? customGlyph(v.cgram, code & 7) : escapeHtml(g);
        if (cell.__html !== html) { cell.innerHTML = html; cell.__html = html; }
        var here = !!v.cursor && v.cursor.row === r && v.cursor.col === c;
        cell.classList.toggle("cur", here && v.underline);
        cell.classList.toggle("blk", here && v.blink);
      }
    }
    var notes = [];
    if (v.lost) {
      notes.push(v.lost + " write" + (v.lost === 1 ? "" : "s") + " lost: sent while the LCD was still busy. " +
        "Wait at least 40 µs after each write, and 1.6 ms after clear (01H) or home (02H).");
    }
    if (v.used && !v.on) notes.push("Display off: send 0CH to turn it on (0EH adds a cursor, 0FH makes it blink).");
    if (v.used && v.on && !v.twoLines) notes.push("One-line mode: send 38H (or 28H in 4-bit mode) to use both lines.");
    el["lcd-note"].textContent = notes.join(" ");
    el["lcd-note"].classList.toggle("warn", notes.length > 0);
  }

  /* ---------------------------------------------------------------- sound */

  function ensureAudio() {
    if (audio || audioFailed) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { audioFailed = true; return; }
    try {
      audio = new Ctx();
      osc = audio.createOscillator();
      osc.type = "square";
      gain = audio.createGain();
      gain.gain.value = 0;
      osc.connect(gain).connect(audio.destination);
      osc.start();
    } catch (e) { audio = osc = gain = null; audioFailed = true; }
  }

  function buzzerEdges() {
    var out = [];
    for (var i = 0; i < emu.p2Log.length; i++) {
      if (emu.p2Log[i][1] === 5) out.push(emu.p2Log[i]);
    }
    return out;
  }

  function updateSound(edges) {
    var freq = 0;
    if (edges.length >= 2) {
      var span = edges[edges.length - 1][0] - edges[0][0];
      if (span > 0) freq = (edges.length - 1) / (2 * span);
    }
    el["buzz-text"].textContent = freq ? Math.round(freq) + " Hz" : "silent";
    el.buzzer.classList.toggle("on", !!freq);
    if (!audio) return;
    if (freq > 30 && freq < 20000) {
      osc.frequency.setTargetAtTime(freq, audio.currentTime, 0.01);
      gain.gain.setTargetAtTime(0.05, audio.currentTime, 0.01);
    } else {
      gain.gain.setTargetAtTime(0, audio.currentTime, 0.02);
    }
  }

  /* ---------------------------------------------------------------- editor */

  function gutter() {
    drawGutter();
    /* Every change of the text, typed or loaded, comes through here. */
    if (editor) editor.refresh();
  }

  /* The map describes the text that was built; once that text is edited, its lines no
     longer match the program on the board until the next build. */
  function mapFresh() { return !!debugMap && !dirty; }

  /* Line numbers, with a dot for each breakpoint (hollow when no code follows it, so it
     can never stop) and the current line marked. */
  function drawGutter() {
    var n = el.source.value.split("\n").length, out = [];
    lineCount = n;
    for (var i = 1; i <= n; i++) {
      var cls = breakpoints[i] ? (mapFresh() && !debugMap.starts[i] ? "bp off" : "bp") : "";
      if (i === stopLine) cls += " cur";
      out.push("<div data-line='" + i + "'" + (cls ? " class='" + cls.trim() + "'" : "") + ">" + i + "</div>");
    }
    el.gutter.innerHTML = out.join("");
    el.gutter.scrollTop = el.source.scrollTop;
  }

  /* A breakpoint on a line with no code (blank, a comment, a label alone, "while (1) {")
     moves to the next line that has some, which is where it would stop anyway. */
  function placeBreakpoints() {
    if (mapFresh()) {
      var next = {};
      Object.keys(breakpoints).forEach(function (l) { next[Debug.codeLine(debugMap, +l) || +l] = true; });
      breakpoints = next;
    }
    bpAddr.fill(0);
    if (debugMap) {
      Object.keys(breakpoints).forEach(function (l) {
        (debugMap.starts[l] || []).forEach(function (a) { bpAddr[a] = 1; });
      });
    }
    drawGutter();
  }

  function toggleBreakpoint(line) {
    if (line < 1 || line > lineCount) return;
    if (breakpoints[line]) delete breakpoints[line];
    else breakpoints[mapFresh() ? Debug.codeLine(debugMap, line) || line : line] = true;
    placeBreakpoints();
  }

  function clearBreakpoints() {
    breakpoints = {};
    placeBreakpoints();
  }

  /* Keep breakpoints on their lines as lines are added or removed above them. An edit
     changes the line count only around the caret, so the caret says where it happened. */
  function shiftBreakpoints() {
    var text = el.source.value, n = text.split("\n").length, delta = n - lineCount;
    if (!delta || !Object.keys(breakpoints).length) return;
    var caret = text.slice(0, el.source.selectionStart).split("\n").length;
    var lines = text.split("\n"), next = {};
    var from = delta > 0 ? caret - delta : caret;       // the line the edit started on
    /* Enter at the start of a line pushes that line down: its breakpoint goes with it. */
    if (delta > 0 && !(lines[from - 1] || "").trim()) from--;
    Object.keys(breakpoints).forEach(function (k) {
      var l = +k;
      if (l <= from) next[l] = true;
      else if (delta < 0 && l <= from - delta) next[from] = true;   // a joined line keeps one
      else next[l + delta] = true;
    });
    breakpoints = next;
  }

  function caretLine() {
    return el.source.value.slice(0, el.source.selectionStart).split("\n").length;
  }

  function hex4(v) { return ("000" + v.toString(16).toUpperCase()).slice(-4) + "H"; }

  /* The program has stopped (a breakpoint, a finished step, Pause) or been reset: show
     where it is. reason is null for a reset, which marks the line without a message. */
  function showStopped(reason) {
    if (!emu) return;
    stoppedAt = emu.pc;
    var line = mapFresh() ? debugMap.lineOf[emu.pc] : 0;
    stopLine = line;
    drawGutter();
    if (editor) {
      editor.setMarks(line ? [{ line: line, cls: "cur" }] : []);
      if (line && reason) editor.reveal(line);
    }
    var what = { breakpoint: "Breakpoint", step: "Stepped", pause: "Paused" }[reason] || "";
    var place = line ? "line " + line
      : !debugMap || dirty ? "at " + hex4(emu.pc)
      : debugMap.lang === "c" ? "outside your code, at " + hex4(emu.pc) + " (library or startup)"
      : "at " + hex4(emu.pc) + ", which no line assembled to";
    el["debug-status"].textContent = what ? what + " · " + place : "";
    /* Stopping to look is what the watch list is for; a listing the student chose stays. */
    if ((reason === "breakpoint" || reason === "step") && activeTab === "messages") {
      activeTab = "watch";
      showTabs();
    } else if (activeTab === "rst") showTabs();
  }

  function clearStop() {
    stopLine = 0;
    drawGutter();
    if (editor) editor.setMarks([]);
    el["debug-status"].textContent = "";
    if (activeTab === "rst") showTabs();
  }

  function say(html, cls) {
    el.output.innerHTML = "<div class='" + (cls || "ok") + "'>" + html + "</div>";
  }

  function showErrors(errors) {
    /* Errors are no use behind another tab. */
    if (activeTab !== "messages") { activeTab = "messages"; showTabs(); }
    var keil = errors.some(function (e) { return e.hint; });
    el.output.innerHTML = (keil
      ? "<div class='hint fix'><button type='button' data-fix='keil'>Convert Keil code to SDCC</button>" +
        "rewrites the lines below, then compiles (Ctrl+Z undoes it)</div>"
      : "") + errors.slice(0, 20).map(function (e) {
      return "<div class='" + (e.hint ? "hint" : e.warning ? "warn" : "err") + "'><button type='button' data-line='" +
        e.line + "'>line " + e.line + "</button>" + escapeHtml(e.message) + "</div>";
    }).join("");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function title() {
    var name = filePath ? filePath.split(/[\\/]/).pop() : (lang === "c" ? "untitled.c" : "untitled.asm");
    el.filename.textContent = name + (fileDirty ? " •" : "");
  }

  /* The editor's bottom panel. Messages and Watch in both languages; for C, also SDCC's
     .rst, .map and .mem: MP3 asks students to read all three, so they are part of the
     interface rather than files to go hunting for on disk. */
  var TABS = [
    { key: "messages", label: "Messages" },
    { key: "watch", label: "Watch" },
    { key: "modules", label: "Modules" },
    { key: "rst", label: "Listing (.rst)", file: true },
    { key: "map", label: "Map (.map)", file: true },
    { key: "mem", label: "Memory (.mem)", file: true }
  ];
  var activeTab = "messages";

  function showTabs() {
    var tabs = TABS.filter(function (t) { return !t.file || lang === "c"; });
    var current = tabs.filter(function (t) { return t.key === activeTab; })[0];
    if (!current || (current.file && !listings[current.key])) activeTab = "messages";
    el.tabs.innerHTML = tabs.map(function (t) {
      var empty = t.file && !listings[t.key];
      return "<button type='button' data-tab='" + t.key + "'" +
        (t.key === activeTab ? " class='on'" : "") + (empty ? " disabled" : "") + ">" +
        escapeHtml(t.label) + "</button>";
    }).join("");
    var showing = activeTab !== "messages" && activeTab !== "watch" && activeTab !== "modules";
    el.output.hidden = activeTab !== "messages";
    el["watch-panel"].hidden = activeTab !== "watch";
    el["modules-panel"].hidden = activeTab !== "modules";
    if (activeTab === "modules") drawModules();
    el.listing.hidden = !showing;
    if (!showing) return;
    var text = listings[activeTab] || "";
    /* Stopped in C: mark the instruction under the PC, so the step can be followed
       through the assembly SDCC wrote for each line. */
    var row = activeTab === "rst" && emu && !running && mapFresh() && Debug ? Debug.rstRow(text, emu.pc) : -1;
    if (row < 0) { el.listing.textContent = text; return; }
    el.listing.innerHTML = text.split("\n").map(function (l, i) {
      return i === row ? "<span class='cur-row'>" + escapeHtml(l) + "</span>" : escapeHtml(l);
    }).join("\n");
    var mark = el.listing.querySelector(".cur-row");
    var top = mark.offsetTop, view = el.listing.clientHeight;
    if (top < el.listing.scrollTop || top > el.listing.scrollTop + view - 20) {
      el.listing.scrollTop = Math.max(0, top - view / 3);
    }
  }

  function setLang(next) {
    if (next === lang) return;
    lang = next;
    el.lang.value = next;
    if (editor) editor.refresh();
    el.assemble.textContent = next === "c" ? "Compile" : "Assemble";
    listings = {};
    showTabs();
    dirty = true;
    title();
    el["build-status"].textContent = "not built";
  }

  /* An opened file decides the language; ".c" is the only C extension the course uses. */
  function langFor(path) {
    return /\.c$/i.test(path || "") ? "c" : "asm";
  }

  /* Put a finished ROM on the board. Both languages converge here, so the
     simulator, the registers and the run loop never learn which one produced it. */
  function startEmu(rom, map) {
    emu = new EmuLib.Emu(rom);
    debugMap = map || null;
    stepUntil = null;
    stoppedAt = -1;
    if (watch) watch.setMap(debugMap);
    /* The LCD (lcd.js) wraps wr before anything reads the pins, so it can drive P0 when
       the program reads it back. */
    lcd = window.EE390Lcd ? window.EE390Lcd.attach(emu) : null;
    lcdDrawn = -1;
    adc = window.EE390Adc
      ? window.EE390Adc.attach(emu, { level: function (key) { return analogLevels[key]; } })
      : null;
    rtc = window.EE390Rtc && rtcChip ? window.EE390Rtc.attach(emu, rtcChip) : null;
    eeprom = window.EE390Eeprom ? window.EE390Eeprom.attach(emu, eepromMem, { onWrite: saveEeprom }) : null;
    thermo = window.EE390Thermo
      ? window.EE390Thermo.attach(emu, { temperature: function () { return temperature; } })
      : null;
    ir = window.EE390Ir ? window.EE390Ir.attach(emu) : null;
    /* Timer 2 before the UART, which wraps it to count its overflows as a baud clock. */
    timer2 = window.EE390Timer2 ? window.EE390Timer2.attach(emu) : null;
    /* Each module can only pull its pins low, so the pins are what all of them leave. */
    emu.wirePins = function (addr, latch) {
      if (addr === A.P1) return keypadPins(latch);
      if (addr === A.P0) return lcd ? lcd.busPins() : 0xFF;
      if (addr === A.P2) return eeprom ? eeprom.pins() : 0xFF;
      if (addr === A.P3) {
        return (adc ? adc.pins() : 0xFF) & (rtc ? rtc.pins() : 0xFF) &
               (thermo ? thermo.pins() : 0xFF) & (ir ? ir.pins() : 0xFF);
      }
      return 0xFF;
    };
    modulesDrawn.ee = "";
    shift595 = latch595 = 0;
    acc = null;
    now = null;
    prevP3 = 0xFF;
    applyButtons();
    /* The UART lives outside the shared engine (see uart.js); a new program gets a
       fresh one, and the monitor marks the restart in its log. */
    uart = window.EE390Uart
      ? window.EE390Uart.attach(emu, { timer2: timer2, onTx: function (b, t) { if (monitor) monitor.fromSim(b, t); } })
      : null;
    if (monitor) monitor.programStarted();
    emu.markWindow();
    refreshBoard();
    placeBreakpoints();
    /* Mark where the program starts, then forget it: a breakpoint there must still stop
       the first Run, which it would not if this counted as having stopped there. */
    showStopped(null);
    stoppedAt = -1;
    return emu;
  }

  /* What the linker would say if it knew the chip: a program has to fit the flash, and a
     C program's xdata has to fit the on-chip XRAM. Checked here rather than by passing
     --code-size to SDCC, so the compiler's command line stays the course's own. */
  function fitErrors(top, xramUsed) {
    var out = [];
    if (top >= chip.flash) {
      out.push({ line: 1, message: "The program needs " + (top + 1).toLocaleString() + " bytes of flash, but the " +
        chip.name + " has " + kb(chip.flash) + " (" + chip.flash.toLocaleString() + " bytes). " +
        "Pick a larger chip under Chip, or make the program smaller." });
    }
    if (xramUsed > chip.xram) {
      out.push({ line: 1, message: "The program uses " + xramUsed.toLocaleString() + " bytes of xdata, but the " +
        chip.name + " has " + chip.xram.toLocaleString() + " bytes of on-chip XRAM." });
    }
    return out;
  }

  /* xdata used by a C build, from the "Other memory" table at the end of SDCC's .mem. */
  function xramFromMem(mem) {
    var total = 0, re = /^\s*(PAGED EXT\. RAM|EXTERNAL RAM)\s+(?:0x[0-9a-f]+\s+0x[0-9a-f]+\s+)?(\d+)\s+\d+\s*$/gim, m;
    while ((m = re.exec(mem || ""))) total += +m[2];
    return total;
  }

  function buildFailed(status, errors) {
    built = null;
    el["build-status"].textContent = status;
    if (errors) showErrors(errors);
    return null;
  }

  /* The registers, SFRs and bits the source names, which the watch list shows
     without being asked. */
  function withUsed(map, source, lang) {
    if (map) map.used = Debug.usedRegisters(source, lang);
    return map;
  }

  /* Assembly, entirely in the browser and entirely synchronous. The toolbar
     handlers and the test page both assert straight after clicking, so this path
     must finish before it returns. */
  function buildAsm() {
    buildGen++;               // a C build still in flight is now out of date
    var res;
    try {
      res = Asm.assemble(el.source.value);
    } catch (e) {
      return buildFailed("failed", [{ line: 1, message: String(e && e.message || e) }]);
    }
    if (res.errors.length) {
      return buildFailed(res.errors.length + " error" + (res.errors.length === 1 ? "" : "s"), res.errors);
    }
    var top = Object.keys(res.code).reduce(function (t, a) { return Math.max(t, +a); }, -1);
    var tooBig = fitErrors(top, 0);
    if (tooBig.length) return buildFailed("too big for " + chip.name, tooBig);
    built = res;
    dirty = false;
    listings = {};
    showTabs();
    var rom = new Uint8Array(0x10000).fill(0xFF);
    Object.keys(res.code).forEach(function (a) { rom[a] = res.code[a]; });
    startEmu(rom, Debug ? withUsed(Debug.fromAsm(res), el.source.value, "asm") : null);
    el["build-status"].textContent = res.bytesUsed + " bytes";
    say("Assembled: " + res.bytesUsed + " bytes, no errors.");
    return emu;
  }

  /* C, which has to cross into Rust to reach SDCC, so it cannot be synchronous.
     Resolves to the emulator, or null if the build failed. */
  function buildC() {
    if (!TAURI) {
      return Promise.resolve(buildFailed("desktop only",
        [{ line: 1, message: "Compiling C needs the desktop app — the browser has no compiler." }]));
    }
    var gen = ++buildGen;
    var source = el.source.value;
    el["build-status"].textContent = "compiling…";
    say("Compiling with SDCC…");
    var name = filePath ? filePath.split(/[\\/]/).pop() : "program.c";
    return invoke("compile_c", { name: name, source: source }).then(function (res) {
      /* A later build (another click, a language or chip change) owns the board now;
         this result would put an out-of-date program on it. */
      if (gen !== buildGen || lang !== "c") return null;
      listings = { rst: res.rst || "", map: res.map || "", mem: res.mem || "" };
      showTabs();
      var errors = parseSdcc(res.stderr + "\n" + res.stdout);
      /* Keil hints go first: they name the fix the compiler's own messages only imply. */
      if (errors.length) errors = keilHints(source).concat(errors);
      if (!res.ok) {
        var n = errors.filter(function (e) { return !e.warning && !e.hint; }).length;
        /* Warnings alone never fail a build, so if nothing parsed as an error, show
           SDCC's own words as well rather than a list that only holds warnings. */
        if (!n) errors.push({ line: 1, message: (res.stderr || res.stdout || "SDCC failed").trim() });
        return buildFailed(n ? n + " error" + (n === 1 ? "" : "s") : "failed", errors);
      }
      var img = EmuLib.loadHex(res.ihx);
      var tooBig = fitErrors(img.top, xramFromMem(res.mem));
      if (tooBig.length) return buildFailed("too big for " + chip.name, tooBig);
      built = { hex: res.ihx, bytesUsed: img.top + 1, rst: res.rst, map: res.map, mem: res.mem };
      /* Edits typed while SDCC ran are not in this build. */
      dirty = el.source.value !== source;
      startEmu(img.rom, Debug ? withUsed(Debug.fromRst(res.rst), source, "c") : null);
      el["build-status"].textContent = built.bytesUsed + " bytes";
      /* SDCC warns on stderr while still succeeding; those are worth showing. */
      if (errors.length) showErrors(errors);
      else say("Compiled: " + built.bytesUsed + " bytes, no errors.");
      return emu;
    }).catch(function (e) {
      if (gen !== buildGen) return null;
      return buildFailed("failed", [{ line: 1, message: String(e && e.message || e) }]);
    });
  }

  /* SDCC's diagnostics, all of which arrive on stderr, come in three shapes:
       program.c:4: error 20: Undefined identifier 'foo'
       program.c:2: warning 158: overflow in implicit constant conversion
       program.c:6: syntax error: token -> '}' ; column 1
     and the linker's, which name no line at all:
       ?ASlink-Error-Could not get 1064 consecutive bytes in internal RAM for area DSEG.
     That last one is what Mini Project 3 asks students to explain (an initialised
     non-const array will not fit in internal RAM), so it has to reach the student
     rather than being swallowed as an unrecognised line. */
  function parseSdcc(text) {
    var out = [];
    String(text || "").split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      /* sdcc's note that the preprocessor failed; the preprocessor's own line says why. */
      if (/^subprocess error \d+$/i.test(line)) return;
      /* The preprocessor echoes the offending source under each message ("32 | #warning …",
         "| ^~~~~~~") and says where a header came from; neither is a problem of its own. */
      if (/^\d*\s*\|/.test(line) || /^In file included from /.test(line) || /^from .*:\d+[:,]$/.test(line)) return;

      /* The preprocessor reports gcc-style, with a column and sometimes "fatal":
           program.c:2:10: fatal error: reg52.h: No such file or directory */
      var m = /^(?:.*[\\/])?([^\\/:]+):(\d+)(?::\d+)?:\s*(?:fatal\s+)?(error|warning|syntax error)\s*(\d+)?:?\s*(.*)$/i.exec(line);
      if (m) {
        var kind = m[3].toLowerCase();
        /* "#warning Falling back…" is the header's own text; the label already says warning. */
        var text = m[5].replace(/^#(warning|error)\s+/i, "");
        var message = (kind === "error" ? "" : kind + ": ") + text;
        /* A problem inside a header is not at that line of the student's file. */
        var inHeader = /\.h$/i.test(m[1]);
        out.push({
          line: inHeader ? 1 : +m[2],
          warning: kind === "warning",
          message: inHeader ? m[1] + ":" + m[2] + ": " + message : message
        });
        return;
      }

      var link = /^\?ASlink-(Error|Warning)-(.*)$/i.exec(line);
      if (link) {
        out.push({ line: 1, warning: link[1].toLowerCase() === "warning", message: link[2].trim() });
        return;
      }

      /* Anything else that announces itself as a problem, so nothing is lost. */
      if (/\b(error|warning)\b/i.test(line)) {
        out.push({ line: 1, warning: /\bwarning\b/i.test(line) && !/\berror\b/i.test(line), message: line });
      }
    });
    return out;
  }

  /* Keil C is what the board vendor's examples and most web tutorials use, and SDCC
     rejects its syntax with errors that do not say what to write instead ("declaration
     ignored at 'sbit'"). Each Keil line gets a hint with its exact SDCC replacement,
     and keilConvert() applies all of them at once (the "Convert to SDCC" button). */
  var KEIL_HEADERS = { "reg51.h": 1, "reg52.h": 1, "stc89c5xrc.h": 1, "stc89.h": 1, "at89x52.h": 1 };

  /* "0x90": the form SDCC's own headers use for __at addresses. Not hex2(), which is the
     register panel's "90H". */
  function cHex(n) { return "0x" + (n < 16 ? "0" : "") + n.toString(16).toUpperCase(); }

  /* The SDCC version of one Keil line, or null when the line is fine as it is.
     Whatever follows the converted part (a trailing comment, a function body) is kept. */
  function keilLine(text) {
    var m = /^(\s*)#\s*include\s*[<"]([^>"]+)[>"]/.exec(text);
    if (m && KEIL_HEADERS[m[2].toLowerCase()]) {
      return { fixed: m[1] + "#include <8052.h>" + text.slice(m[0].length),
               why: "Keil header. SDCC's header for this board is <8052.h>" };
    }
    if (m && m[2].toLowerCase() === "intrins.h") {
      return { fixed: m[1] + "/* <intrins.h> is Keil-only; SDCC writes a NOP as __asm nop __endasm */",
               why: "SDCC has no intrins.h. For _nop_() write __asm nop __endasm; for _crol_ use (x << 1) | (x >> 7)" };
    }
    /* sbit LED = P2^0;   sbit OV_FLAG = PSW^2;   sbit X = 0x90; */
    m = /^(\s*)sbit\s+(\w+)\s*=\s*(\w+)\s*(?:\^\s*([0-7]))?\s*;/.exec(text);
    if (m) {
      var name = m[2], base = m[3].toUpperCase(), bit = m[4], sfr = Asm.SFR[base], fix = null;
      if (/^P[0-3]$/.test(base) && bit !== undefined) fix = "#define " + name + " " + base + "_" + bit;
      else if (sfr !== undefined && bit !== undefined && sfr % 8 === 0) fix = "__sbit __at (" + cHex(sfr + +bit) + ") " + name + ";";
      else if (/^(0x[0-9a-f]+|\d+)$/i.test(m[3]) && bit === undefined) fix = "__sbit __at (" + m[3] + ") " + name + ";";
      return fix ? { fixed: m[1] + fix + text.slice(m[0].length), why: "Keil syntax" } : null;
    }
    /* sfr P1 = 0x90; */
    m = /^(\s*)sfr\s+(\w+)\s*=\s*(0x[0-9a-f]+|\d+)\s*;/i.exec(text);
    if (m) {
      return { fixed: m[1] + "__sfr __at (" + m[3] + ") " + m[2] + ";" + text.slice(m[0].length), why: "Keil syntax" };
    }
    /* void isr(void) interrupt 1   /   ... interrupt 1 using 2 */
    m = /\)\s*interrupt\s+(\d+)(?:\s+using\s+(\d+))?/.exec(text);
    if (m) {
      var sd = ") __interrupt(" + m[1] + ")" + (m[2] ? " __using(" + m[2] + ")" : "");
      return { fixed: text.slice(0, m.index) + sd + text.slice(m.index + m[0].length), why: "Keil syntax" };
    }
    /* _nop_(); from intrins.h */
    if (/\b_nop_\s*\(\s*\)/.test(text)) {
      return { fixed: text.replace(/\b_nop_\s*\(\s*\)/g, "__asm nop __endasm"), why: "Keil intrinsic" };
    }
    return null;
  }

  function keilHints(source) {
    var out = [];
    source.split("\n").forEach(function (text, i) {
      var k = keilLine(text);
      if (k) out.push({ line: i + 1, hint: true, message: k.why + ". In SDCC write:  " + k.fixed.trim() });
    });
    return out;
  }

  function keilConvert(source) {
    return source.split("\n").map(function (text) {
      var k = keilLine(text);
      return k ? k.fixed : text;
    }).join("\n");
  }

  /* One entry point for "make sure the current source is on the board".
     Assembly stays synchronous so the toolbar keeps its immediate behaviour; only
     C defers, and only when C is selected. */
  function build() {
    return lang === "c" ? buildC() : Promise.resolve(buildAsm());
  }

  function whenBuilt(then) {
    if (emu && !dirty) { then(); return; }
    if (lang === "c") {
      buildC().then(function (ok) { if (ok) then(); });
      return;
    }
    if (buildAsm()) then();
  }

  function applyButtons() {
    if (!emu) return;
    var pins = 0xFF;
    Object.keys(pressed).forEach(function (b) { if (pressed[b]) pins &= ~(1 << +b); });
    emu.pinsP3 = pins & 0xFF;
  }

  /* ---------------------------------------------------------------- run loop */

  /* reason says why a running program stopped ("breakpoint", "step", "pause");
     it is shown where the program now stands. */
  function setRunning(state, reason) {
    var was = running;
    running = state;
    el.run.textContent = state ? "❚❚ Pause" : "▶ Run";
    el.run.classList.toggle("primary", !state);
    if (state) {
      lastFrame = performance.now();
      if (emu) emu.markWindow();
      clearStop();
      rafId = requestAnimationFrame(frame);
    } else {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      stepUntil = null;
      updateSound([]);
      if (was || reason) showStopped(reason || "pause");
    }
  }

  /* One slice of simulated time, stopping early at a breakpoint or when a stepping
     command is done. Returns why it stopped early, or null. */
  function runSlice(seconds, cap) {
    var skip = skipBp;
    skipBp = false;
    if (!Debug) { emu.runFor(seconds, cap); return null; }
    return Debug.run(emu, seconds, cap, bpAddr, stepUntil, skip);
  }

  /* Let the program go: Run (until is null) or a stepping command (until is its stop
     rule). Resuming from a stop runs the instruction under the PC even if it has a
     breakpoint; a step always does, or it could never leave one. */
  function go(until) {
    stepUntil = until || null;
    skipBp = !!until || emu.pc === stoppedAt;
    if (watch) watch.resume(emu);
    if (until) {
      /* Most steps take a few instructions: finish them now, so the new line shows at
         once. A step that takes longer (over a delay loop, say) carries on in the frame
         loop, with the board live and Pause to stop it. */
      var reason;
      emu.markWindow();
      try {
        reason = runSlice(0.02, 200000);
      } catch (e) {
        stepUntil = null;
        showErrors([{ line: 1, message: "stopped: " + (e.message || e) }]);
        refreshBoard();
        showStopped("pause");
        return;
      }
      if (reason) {
        stepUntil = null;
        refreshBoard();
        showStopped(reason);
        return;
      }
    }
    setRunning(true);
  }

  /* A stepping command from a button or key. While the program runs, the first press
     only stops it, so the student sees where it was before choosing the next step. */
  function stepCommand(kind) {
    if (running) { setRunning(false); return; }
    whenBuilt(function () { go(Debug ? Debug.stepper(debugMap, emu, kind) : null); });
  }

  function frame(now) {
    if (!running || !emu) return;
    var wall = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    emu.markWindow();
    var reason;
    try {
      reason = runSlice(wall * parseFloat(el.speed.value), 400000);
    } catch (e) {
      setRunning(false);
      showErrors([{ line: 1, message: "stopped: " + (e.message || e) }]);
      return;
    }
    var lamps = integrate();
    updateSound(buzzerEdges());
    refreshBoard(lamps);
    if (reason) { setRunning(false, reason); return; }
    rafId = requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- files */

  function openFile() {
    if (!TAURI) { say("Opening files needs the desktop app.", "err"); return; }
    TAURI.dialog.open({
      multiple: false,
      filters: [{ name: "8051 source", extensions: ["asm", "a51", "s", "c", "txt"] }]
    }).then(function (path) {
      if (!path) return;
      return invoke("read_text_file", { path: path }).then(function (text) {
        setRunning(false);
        el.source.value = text.replace(/\r\n?/g, "\n");
        breakpoints = {};
        filePath = path;
        fileDirty = false;
        dirty = true;
        setLang(langFor(path));
        gutter();
        title();
        build();
      });
    }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
  }

  function saveFile(forcePrompt) {
    if (!TAURI) { say("Saving needs the desktop app.", "err"); return Promise.resolve(); }
    var ext = lang === "c" ? "c" : "asm";
    var pick = (!filePath || forcePrompt)
      ? TAURI.dialog.save({ defaultPath: filePath || ("program." + ext),
          filters: [{ name: "8051 source", extensions: [ext] }] })
      : Promise.resolve(filePath);
    return pick.then(function (path) {
      if (!path) return;
      /* Source goes back out with CRLF so MIDE-51 and Notepad see the lines. */
      var text = el.source.value.replace(/\n/g, "\r\n");
      return invoke("write_text_file", { path: path, contents: text }).then(function () {
        filePath = path;
        fileDirty = false;
        title();
        say("Saved " + escapeHtml(path));
      });
    }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
  }

  function saveHex() {
    if (!TAURI) { say("Saving needs the desktop app.", "err"); return; }
    whenBuilt(function () {
      var suggested = (filePath || "program." + lang).replace(/\.[^.\\/]+$/, "") + ".hex";
      TAURI.dialog.save({ defaultPath: suggested, filters: [{ name: "Intel HEX", extensions: ["hex"] }] })
        .then(function (path) {
          if (!path) return;
          /* Written from here rather than piped through packihx: a redirect in
             PowerShell prepends a BOM, and boards then skip the reset vector. */
          return invoke("write_text_file", { path: path, contents: built.hex })
            .then(function () { say("Wrote " + escapeHtml(path) + " — program it with STC-ISP."); });
        }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
    });
  }

  /* Assemble/compile if needed, then program the board with the bundled stcgal (see
     flash_board in src-tauri/src/main.rs). stcgal waits for a power cycle before it
     does anything, so its output streams in live; while it runs, Flash becomes Cancel. */
  var flashing = false;

  function flashBoard() {
    if (flashing) {
      el.flash.disabled = true;
      invoke("cancel_flash").catch(function () {});
      return;
    }
    if (!TAURI) { say("Flashing needs the desktop app.", "err"); return; }
    var port = el.port.value;
    if (!port) {
      say("No board selected. Plug the board in with its USB cable, press Rescan, and pick the port marked ✓.", "err");
      return;
    }
    var opt = el.port.options[el.port.selectedIndex];
    var notBoard = opt && opt.getAttribute("data-board") === "0";
    whenBuilt(function () {
      flashing = true;
      el.flash.textContent = "Cancel";
      var lines = ["Flashing " + port + " at " + el.baud.value + " baud…"];
      if (notBoard) lines.push("Note: " + port + " is not a USB-serial adapter, so it is probably not the board.");
      var partial = null;   // a line stcgal has started but not finished
      function render(cls) {
        var shown = lines.slice();
        if (partial !== null) {
          shown.push(partial);
          if (/cycle power/i.test(partial)) shown.push("→ Switch the board OFF, then ON again now.");
        }
        say(shown.map(escapeHtml).join("<br>"), cls);
        el.output.scrollTop = el.output.scrollHeight;
      }
      render();
      // Subscribe before starting, or stcgal's first line (the power-cycle prompt) can be missed.
      var unlisten = TAURI.event.listen("flash-progress", function (ev) {
        if (ev.payload.done) { lines.push(ev.payload.text); partial = null; }
        else partial = ev.payload.text;
        render();
      });
      var hex = built.hex;
      /* The serial monitor lets go of the port while stcgal uses it (see resume below). */
      var release = monitor ? monitor.release(port) : Promise.resolve();
      Promise.all([unlisten, release])
        .then(function () { return invoke("flash_board", { port: port, baud: +el.baud.value, hex: hex }); })
        .then(function (res) {
          partial = null;
          var verdict = { "done": "Programmed", "cancelled": "Cancelled", "timed out": "Gave up waiting",
                          "failed": "Flashing failed" }[res.outcome] || res.outcome;
          lines.push(verdict + " after " + res.seconds.toFixed(1) + " s.");
          var other = reportedChip(res.output);
          if (other) lines.push("Note: the board reports " + other + ", but Chip is set to " + chip.name + ". Select the right one under Chip.");
          if (res.outcome === "timed out") lines.push("The board never answered. Is it on this port, and did you switch it off and on?");
          if (res.outcome === "failed") lines.push("If it failed during erase or with a protocol error, set Baud to 19200 and try again.");
          lines.push("Log: " + res.log);
          render(res.ok ? "ok" : "err");
        })
        .catch(function (e) {
          partial = null;
          lines.push(String(e && e.message || e));
          render("err");
        })
        .then(function () {
          flashing = false;
          el.flash.disabled = false;
          el.flash.textContent = "Flash board";
          unlisten.then(function (f) { f(); }, function () {});
          if (monitor) monitor.resume();
        });
    });
  }

  /* stcgal names the chip it finds as "  Name: STC89C52RC/LE52RC", the part after the
     slash being the 3.3 V twin it cannot tell apart. Returns that name when it is not
     the selected chip, so a student with a different part is told which one to pick. */
  function reportedChip(output) {
    var m = /^\s*Name:\s*(\S+)/m.exec(output || "");
    if (!m) return null;
    var found = m[1].split("/")[0];
    return found === chip.name ? null : found;
  }

  function setChip(name) {
    chip = chipNamed(name) || chipNamed(DEFAULT_CHIP);
    el.chip.value = chip.name;
    el["chip-name"].textContent = chip.name;
    try { localStorage.setItem(CHIP_KEY, chip.name); } catch (e) { /* not kept; fine */ }
  }

  function fillChips() {
    el.chip.innerHTML = CHIPS.map(function (c) {
      return "<option value='" + escapeHtml(c.name) + "' title='" + kb(c.flash) + " flash, " +
        (256 + c.xram) + " bytes RAM'>" + escapeHtml(c.name) + " — " + kb(c.flash) + "</option>";
    }).join("");
    var saved = null;
    try { saved = localStorage.getItem(CHIP_KEY); } catch (e) { /* use the default */ }
    setChip(saved);
  }

  function rescanPorts() {
    if (!TAURI) { el.port.innerHTML = "<option value=''>(desktop app only)</option>"; return; }
    invoke("list_serial_ports").then(function (ports) {
      if (!ports.length) {
        el.port.innerHTML = "<option value=''>(no serial ports found)</option>";
        return;
      }
      // Never preselect a port that is not a USB-serial adapter: a Bluetooth COM port
      // opens fine and then stcgal waits on it for a board that will never answer.
      var board = ports.find(function (p) { return p.likely_board; });
      el.port.innerHTML = (board ? "" : "<option value=''>(no board found — plug it in, then Rescan)</option>") +
        ports.map(function (p) {
          return "<option value='" + escapeHtml(p.name) + "' data-board='" + (p.likely_board ? 1 : 0) + "'>" +
            escapeHtml(p.name) + " — " + escapeHtml(p.description) + (p.likely_board ? " ✓" : "") + "</option>";
        }).join("");
      el.port.value = board ? board.name : "";
    }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
  }

  /* ---------------------------------------------------------------- wiring */

  el.open.addEventListener("click", openFile);
  el.save.addEventListener("click", function () { saveFile(false); });
  el.saveas.addEventListener("click", function () { saveFile(true); });
  el.savehex.addEventListener("click", saveHex);
  el.assemble.addEventListener("click", function () { setRunning(false); build(); });
  el.rescan.addEventListener("click", rescanPorts);
  el.flash.addEventListener("click", flashBoard);

  el.run.addEventListener("click", function () {
    if (running) { setRunning(false); return; }
    whenBuilt(function () {
      ensureAudio();
      try { if (audio && audio.state === "suspended") audio.resume(); } catch (e) { /* ignore */ }
      go(null);
    });
  });

  el.step.addEventListener("click", function () { stepCommand("instr"); });
  el["step-over"].addEventListener("click", function () { stepCommand("over"); });
  el["step-into"].addEventListener("click", function () { stepCommand("into"); });
  el["step-out"].addEventListener("click", function () { stepCommand("out"); });

  el.reset.addEventListener("click", function () { setRunning(false); build(); });

  el.gutter.addEventListener("click", function (e) {
    var row = e.target.closest && e.target.closest("[data-line]");
    if (row) toggleBreakpoint(+row.getAttribute("data-line"));
  });

  el.source.addEventListener("input", function () {
    shiftBreakpoints();
    dirty = true;
    gutter();
    fileDirty = true;
    title();
    el["build-status"].textContent = "edited";
    /* The lines no longer match the program on the board. */
    if (stopLine || el["debug-status"].textContent) clearStop();
  });

  el["watch-form"].addEventListener("submit", function (e) {
    e.preventDefault();
    if (!watch) return;
    watch.add(el["watch-input"].value);
    el["watch-input"].value = "";
    if (emu) watch.update(emu);
  });
  el.source.addEventListener("scroll", function () { el.gutter.scrollTop = el.source.scrollTop; });

  el.chip.addEventListener("change", function () {
    setChip(el.chip.value);
    setRunning(false);
    dirty = true;
    build();
  });

  el.lang.addEventListener("change", function () {
    var next = el.lang.value;
    var untouched = el.source.value === STARTER || el.source.value === STARTER_C;
    setLang(next);
    /* Only swap the text when it is still the starter, so nobody loses work. */
    if (untouched && !filePath) {
      el.source.value = next === "c" ? STARTER_C : STARTER;
      breakpoints = {};
      gutter();
      fileDirty = false;
      title();
    }
    setRunning(false);
    build();
  });

  el.tabs.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button[data-tab]");
    if (!b || b.disabled) return;
    activeTab = b.getAttribute("data-tab");
    showTabs();
  });

  el.output.addEventListener("click", function (e) {
    var fix = e.target.closest && e.target.closest("button[data-fix='keil']");
    if (fix) {
      var next = keilConvert(el.source.value);
      if (next !== el.source.value) {
        if (editor) editor.replaceAll(next);
        else { el.source.value = next; el.source.dispatchEvent(new Event("input", { bubbles: true })); }
      }
      setRunning(false);
      build();
      return;
    }
    var b = e.target.closest && e.target.closest("button[data-line]");
    if (!b) return;
    var line = +b.getAttribute("data-line"), lines = el.source.value.split("\n"), pos = 0;
    for (var i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    el.source.focus();
    el.source.setSelectionRange(pos, pos + (lines[line - 1] || "").length);
  });

  function press(bit, down) {
    pressed[bit] = down;
    applyButtons();
    document.querySelectorAll('.keybtn[data-bit="' + bit + '"]').forEach(function (b) {
      b.classList.toggle("down", down);
    });
    if (!running) refreshBoard();
  }

  function padPress(row, col, down) {
    keyDown[row + "," + col] = down;
    var sel = '.padbtn[data-row="' + row + '"][data-col="' + col + '"]';
    document.querySelectorAll(sel).forEach(function (b) { b.classList.toggle("down", down); });
    if (!running) refreshBoard();
  }

  function holdable(node, onDown, onUp) {
    ["mousedown", "touchstart"].forEach(function (ev) {
      node.addEventListener(ev, function (e) { e.preventDefault(); onDown(); });
    });
    ["mouseup", "mouseleave", "touchend", "touchcancel"].forEach(function (ev) {
      node.addEventListener(ev, onUp);
    });
  }

  document.querySelectorAll(".keybtn").forEach(function (b) {
    var bit = +b.getAttribute("data-bit");
    holdable(b, function () { press(bit, true); }, function () { press(bit, false); });
  });

  var KEYMAP = { "1": 1, "2": 0, "3": 2, "4": 3 };
  document.addEventListener("keydown", function (e) {
    /* The shortcuts work everywhere, the editor included, where students spend their time. */
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveFile(false); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); openFile(); return; }
    /* The debugger's keys are Visual Studio's and VS Code's. Holding a step key repeats
       the step, as it does there. */
    if (e.key === "F10") { e.preventDefault(); stepCommand("over"); return; }
    if (e.key === "F11") {
      e.preventDefault();
      stepCommand(e.shiftKey ? "out" : e.ctrlKey ? "instr" : "into");
      return;
    }
    if (e.repeat) return;
    if (e.key === "F5") { e.preventDefault(); el.run.click(); return; }
    if (e.key === "F9") {
      e.preventDefault();
      if (e.ctrlKey && e.shiftKey) clearBreakpoints();
      else toggleBreakpoint(caretLine());
      return;
    }
    /* Typing in the editor or the serial monitor is text, not presses of K1–K4. */
    if (/^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName)) return;
    if (KEYMAP.hasOwnProperty(e.key)) press(KEYMAP[e.key], true);
  });
  document.addEventListener("keyup", function (e) {
    if (KEYMAP.hasOwnProperty(e.key)) press(KEYMAP[e.key], false);
  });

  /* exposed for the automated tests */
  window.EE390Ide = {
    /* Run for a while as Run would, breakpoints included; returns why it stopped early. */
    advance: function (seconds) {
      if (!emu) return null;
      emu.markWindow();
      stepUntil = null;
      skipBp = emu.pc === stoppedAt;
      if (watch) watch.resume(emu);
      var reason = runSlice(seconds, 4000000);
      var lamps = integrate();
      updateSound(buzzerEdges());
      refreshBoard(lamps);
      if (reason) showStopped(reason);
      else if (stopLine) clearStop();     // it ran on: the line marked before is no longer current
      return reason;
    },
    step: stepCommand,
    toggleBreakpoint: toggleBreakpoint,
    clearBreakpoints: clearBreakpoints,
    breakpoints: function () { return Object.keys(breakpoints).map(Number).sort(function (a, b) { return a - b; }); },
    stopLine: function () { return stopLine; },
    debugMap: function () { return debugMap; },
    watchList: function () { return watch ? watch.list(emu) : []; },
    addWatch: function (text) { if (watch) { watch.add(text); if (emu) watch.update(emu); } },
    press: press,
    padPress: padPress,
    build: build,
    view: view,
    emu: function () { return emu; },
    isDesktop: function () { return !!TAURI; },
    parseSdcc: parseSdcc,
    keilHints: keilHints,
    keilConvert: keilConvert,
    setLang: setLang,
    lang: function () { return lang; },
    setChip: setChip,
    chip: function () { return chip; },
    reportedChip: reportedChip,
    xramFromMem: xramFromMem,
    lcd: function () { return lcd; },
    adc: function () { return adc; },
    setAnalog: function (key, value) {
      analogLevels[key] = value;
      if (analogEls[key]) { analogEls[key].range.value = value; analogEls[key].val.textContent = value; }
    },
    timer2: function () { return timer2; },
    uart: function () { return uart; },
    rtc: function () { return rtc; },
    rtcView: function () { if (rtc) rtc.sync(); return rtcChip ? window.EE390Rtc.view(rtcChip) : null; },
    setRtc: function (date) { if (rtc) rtc.sync(); window.EE390Rtc.setTime(rtcChip, date); },
    eeprom: function () { return eeprom; },
    eepromMem: function () { return eepromMem; },
    thermo: function () { return thermo; },
    setTemperature: function (c) { setTemperature(c); },
    ir: function () { return ir; },
    pressIr: function (code) { if (ir) ir.press(code); },
    releaseIr: function () { if (ir) ir.release(); },
    lcdText: function () {
      return lcdCells.map(function (c, i) { return (i === 16 ? "|" : "") + (c.textContent || "?"); }).join("");
    }
  };


  buildBoard();
  buildModules();
  fillChips();
  if (TAURI) invoke("app_version").then(function (v) {
    el.byline.textContent = "v" + v + " · by Ibrahim Muhammed";
  }, function () {});
  el.source.value = STARTER;
  gutter();
  title();
  build();
  rescanPorts();
})();

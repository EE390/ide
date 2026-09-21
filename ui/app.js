/* EE 390 IDE front end.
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
    "; EE 390 — new program",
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

  var el = {};
  ["open", "save", "saveas", "assemble", "savehex", "run", "step", "reset", "speed",
   "port", "rescan", "flash", "filename", "build-status", "source", "gutter", "output",
   "clock", "leds", "segments", "regs", "buzzer", "buzz-text"]
    .forEach(function (id) { el[id] = document.getElementById(id); });

  var emu = null, built = null, running = false, rafId = null, lastFrame = 0;
  var dirty = true, filePath = null, fileDirty = false;
  var pressed = {};
  var audio = null, osc = null, gain = null, audioFailed = false;

  /* ---------------------------------------------------------------- board */

  var segEls = [], ledEls = [], segLatch = [0, 0, 0, 0, 0, 0, 0, 0];
  var segClasses = ["s-a", "s-b", "s-c", "s-d", "s-e", "s-f", "s-g", "s-dp"];

  function buildBoard() {
    for (var i = 0; i < 8; i++) {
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
      segEls.push(d);

      var w = document.createElement("div");
      w.className = "led-cell";
      w.innerHTML = '<span class="led"></span><span class="led-name">D' + (i + 1) + "</span>";
      el.leds.appendChild(w);
      ledEls.push(w.querySelector(".led"));
    }
  }

  function hex2(v) { return ("0" + (v & 0xFF).toString(16).toUpperCase()).slice(-2) + "H"; }

  function refreshBoard() {
    if (!emu) return;
    var p2 = emu.sfr[A.P2], p0 = emu.sfr[A.P0], i;
    for (i = 0; i < 8; i++) ledEls[i].classList.toggle("on", !((p2 >> i) & 1));
    var dig = (p2 >> 2) & 7;
    if (p0 !== 0) segLatch[dig] = p0;
    for (i = 0; i < 8; i++) {
      for (var s = 0; s < 8; s++) {
        segEls[i].querySelector("." + segClasses[s]).classList.toggle("on", !!((segLatch[i] >> s) & 1));
      }
    }
    var pc = emu.pc.toString(16).toUpperCase();
    var rows = [["PC", "0000".slice(pc.length) + pc + "H"], ["A", hex2(emu.sfr[A.ACC])],
      ["B", hex2(emu.sfr[A.B])], ["SP", hex2(emu.sfr[A.SP])], ["PSW", hex2(emu.pswWithParity())],
      ["P0", hex2(emu.sfr[A.P0])], ["P1", hex2(emu.sfr[A.P1])], ["P2", hex2(emu.sfr[A.P2])],
      ["P3", hex2(emu.rd(A.P3))], ["TMOD", hex2(emu.sfr[A.TMOD])], ["TCON", hex2(emu.sfr[A.TCON])],
      ["TH0", hex2(emu.sfr[A.TH0])], ["TL0", hex2(emu.sfr[A.TL0])], ["TH1", hex2(emu.sfr[A.TH1])],
      ["TL1", hex2(emu.sfr[A.TL1])], ["IE", hex2(emu.sfr[A.IE])]];
    for (i = 0; i < 8; i++) rows.push(["R" + i, hex2(emu.rget(i))]);
    el.regs.innerHTML = rows.map(function (r) {
      return "<div class='reg'><span>" + r[0] + "</span><span>" + r[1] + "</span></div>";
    }).join("");
    el.clock.textContent = emu.time().toFixed(3) + " s · " + emu.cycles.toLocaleString() + " cycles";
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
    var n = el.source.value.split("\n").length, out = [];
    for (var i = 1; i <= n; i++) out.push(i);
    el.gutter.textContent = out.join("\n");
  }

  function say(html, cls) {
    el.output.innerHTML = "<div class='" + (cls || "ok") + "'>" + html + "</div>";
  }

  function showErrors(errors) {
    el.output.innerHTML = errors.slice(0, 20).map(function (e) {
      return "<div class='err'><button type='button' data-line='" + e.line + "'>line " + e.line +
        "</button>" + escapeHtml(e.message) + "</div>";
    }).join("");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function title() {
    el.filename.textContent = (filePath ? filePath.split(/[\\/]/).pop() : "untitled.asm") + (fileDirty ? " •" : "");
  }

  function build() {
    var res;
    try {
      res = Asm.assemble(el.source.value);
    } catch (e) {
      showErrors([{ line: 1, message: String(e && e.message || e) }]);
      el["build-status"].textContent = "failed";
      return null;
    }
    if (res.errors.length) {
      showErrors(res.errors);
      el["build-status"].textContent = res.errors.length + " error" + (res.errors.length === 1 ? "" : "s");
      return null;
    }
    built = res;
    dirty = false;
    var rom = new Uint8Array(0x10000).fill(0xFF);
    Object.keys(res.code).forEach(function (a) { rom[a] = res.code[a]; });
    emu = new EmuLib.Emu(rom);
    applyButtons();
    segLatch = [0, 0, 0, 0, 0, 0, 0, 0];
    el["build-status"].textContent = res.bytesUsed + " bytes";
    say("Assembled: " + res.bytesUsed + " bytes, no errors.");
    refreshBoard();
    return emu;
  }

  function applyButtons() {
    if (!emu) return;
    var pins = 0xFF;
    Object.keys(pressed).forEach(function (b) { if (pressed[b]) pins &= ~(1 << +b); });
    emu.pinsP3 = pins & 0xFF;
  }

  /* ---------------------------------------------------------------- run loop */

  function setRunning(state) {
    running = state;
    el.run.textContent = state ? "❚❚ Pause" : "▶ Run";
    el.run.classList.toggle("primary", !state);
    if (state) {
      lastFrame = performance.now();
      rafId = requestAnimationFrame(frame);
    } else {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      updateSound([]);
    }
  }

  function frame(now) {
    if (!running || !emu) return;
    var wall = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    var before = emu.p2Log.length;
    try {
      emu.runFor(wall * parseFloat(el.speed.value), 400000);
    } catch (e) {
      setRunning(false);
      showErrors([{ line: 1, message: "stopped: " + (e.message || e) }]);
      return;
    }
    var edges = [];
    for (var i = before; i < emu.p2Log.length; i++) if (emu.p2Log[i][1] === 5) edges.push(emu.p2Log[i]);
    if (emu.p2Log.length > 20000) emu.p2Log = emu.p2Log.slice(-4000);
    updateSound(edges);
    refreshBoard();
    rafId = requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- files */

  function openFile() {
    if (!TAURI) { say("Opening files needs the desktop app.", "err"); return; }
    TAURI.dialog.open({
      multiple: false,
      filters: [{ name: "8051 source", extensions: ["asm", "a51", "s", "txt"] }]
    }).then(function (path) {
      if (!path) return;
      return invoke("read_text_file", { path: path }).then(function (text) {
        setRunning(false);
        el.source.value = text.replace(/\r\n?/g, "\n");
        filePath = path;
        fileDirty = false;
        dirty = true;
        gutter();
        title();
        build();
      });
    }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
  }

  function saveFile(forcePrompt) {
    if (!TAURI) { say("Saving needs the desktop app.", "err"); return Promise.resolve(); }
    var pick = (!filePath || forcePrompt)
      ? TAURI.dialog.save({ defaultPath: filePath || "program.asm",
          filters: [{ name: "8051 source", extensions: ["asm"] }] })
      : Promise.resolve(filePath);
    return pick.then(function (path) {
      if (!path) return;
      /* Assembly files go back out with CRLF so MIDE-51 and Notepad see the lines. */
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
    if ((!built || dirty) && !build()) return;
    if (!TAURI) { say("Saving needs the desktop app.", "err"); return; }
    var suggested = (filePath || "program.asm").replace(/\.[^.\\/]+$/, "") + ".hex";
    TAURI.dialog.save({ defaultPath: suggested, filters: [{ name: "Intel HEX", extensions: ["hex"] }] })
      .then(function (path) {
        if (!path) return;
        return invoke("write_text_file", { path: path, contents: built.hex })
          .then(function () { say("Wrote " + escapeHtml(path) + " — program it with STC-ISP."); });
      }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
  }

  function rescanPorts() {
    if (!TAURI) { el.port.innerHTML = "<option value=''>(desktop app only)</option>"; return; }
    invoke("list_serial_ports").then(function (ports) {
      if (!ports.length) {
        el.port.innerHTML = "<option value=''>(no serial ports found)</option>";
        return;
      }
      el.port.innerHTML = ports.map(function (p) {
        return "<option value='" + escapeHtml(p.name) + "'>" + escapeHtml(p.name) + " — " +
          escapeHtml(p.description) + (p.likely_board ? " ✓" : "") + "</option>";
      }).join("");
      var board = ports.find(function (p) { return p.likely_board; });
      if (board) el.port.value = board.name;
    }).catch(function (e) { say(escapeHtml(String(e && e.message || e)), "err"); });
  }

  /* ---------------------------------------------------------------- wiring */

  el.open.addEventListener("click", openFile);
  el.save.addEventListener("click", function () { saveFile(false); });
  el.saveas.addEventListener("click", function () { saveFile(true); });
  el.savehex.addEventListener("click", saveHex);
  el.assemble.addEventListener("click", function () { setRunning(false); build(); });
  el.rescan.addEventListener("click", rescanPorts);

  el.run.addEventListener("click", function () {
    if (running) { setRunning(false); return; }
    if ((!emu || dirty) && !build()) return;
    ensureAudio();
    try { if (audio && audio.state === "suspended") audio.resume(); } catch (e) { /* ignore */ }
    setRunning(true);
  });

  el.step.addEventListener("click", function () {
    if (running) setRunning(false);
    if ((!emu || dirty) && !build()) return;
    try { emu.step(); } catch (e) { showErrors([{ line: 1, message: "stopped: " + (e.message || e) }]); }
    refreshBoard();
  });

  el.reset.addEventListener("click", function () { setRunning(false); build(); });

  el.source.addEventListener("input", function () {
    gutter();
    dirty = true;
    fileDirty = true;
    title();
    el["build-status"].textContent = "edited";
  });
  el.source.addEventListener("scroll", function () { el.gutter.scrollTop = el.source.scrollTop; });

  el.output.addEventListener("click", function (e) {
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

  document.querySelectorAll(".keybtn").forEach(function (b) {
    var bit = +b.getAttribute("data-bit");
    b.addEventListener("mousedown", function (e) { e.preventDefault(); press(bit, true); });
    ["mouseup", "mouseleave"].forEach(function (ev) { b.addEventListener(ev, function () { press(bit, false); }); });
  });

  var KEYMAP = { "1": 1, "2": 0, "3": 2, "4": 3 };
  document.addEventListener("keydown", function (e) {
    if (e.target === el.source || e.repeat) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveFile(false); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); openFile(); return; }
    if (e.key === "F5") { e.preventDefault(); el.run.click(); return; }
    if (e.key === "F10") { e.preventDefault(); el.step.click(); return; }
    if (KEYMAP.hasOwnProperty(e.key)) press(KEYMAP[e.key], true);
  });
  document.addEventListener("keyup", function (e) {
    if (KEYMAP.hasOwnProperty(e.key)) press(KEYMAP[e.key], false);
  });

  /* exposed for the automated tests */
  window.EE390Ide = {
    advance: function (seconds) {
      if (!emu) return 0;
      var before = emu.p2Log.length;
      emu.runFor(seconds, 4000000);
      var edges = [];
      for (var i = before; i < emu.p2Log.length; i++) if (emu.p2Log[i][1] === 5) edges.push(emu.p2Log[i]);
      updateSound(edges);
      refreshBoard();
      return emu.cycles;
    },
    press: press,
    build: build,
    emu: function () { return emu; },
    isDesktop: function () { return !!TAURI; }
  };

  buildBoard();
  el.source.value = STARTER;
  gutter();
  title();
  build();
  rescanPorts();
})();

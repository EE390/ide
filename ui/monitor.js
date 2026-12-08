/* 8051 IDE: the serial monitor, a UART debug panel for the simulator and real boards.
 *
 * Bytes come from the simulated UART (uart.js) or, over USB, from a real board through
 * the Rust serial_* commands. Either way they are shown as text or hex, and what the
 * student types goes back the same way. The status line reads the program's own UART
 * setup in the simulator, so a wrong TH1, a stopped Timer 1 or a forgotten REN is named
 * rather than left to look like a hang.
 */
(function (global) {
  "use strict";

  var MAX_BYTES = 20000;          // older bytes scroll away; keeps redraws cheap

  function $(id) { return document.getElementById(id); }
  function esc(s) { return s.replace(/[&<>]/g, function (c) { return c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"; }); }
  function hex(b) { return ("0" + b.toString(16).toUpperCase()).slice(-2); }

  function attach(opts) {
    var invoke = opts.invoke, listen = opts.listen;
    var el = {
      pane: $("serial"), toggle: $("serial-toggle"), close: $("ser-close"),
      source: $("ser-source"), baud: $("ser-baud"), connect: $("ser-connect"),
      view: $("ser-view"), time: $("ser-time"), echo: $("ser-echo"), clear: $("ser-clear"),
      count: $("ser-count"), log: $("ser-log"), status: $("ser-status"),
      form: $("ser-form"), input: $("ser-input"), sendas: $("ser-sendas"), eol: $("ser-eol")
    };
    var data = [];                // { dir: "rx" | "tx" | "note", b, t }
    var rxCount = 0, txCount = 0, version = 0, drawn = -1, userClosed = false;
    var board = { port: null, wanted: null, error: "" };   // wanted: port to reopen after flashing

    function source() { return el.source.value; }
    function baud() { return +el.baud.value; }

    function show(open) {
      el.pane.hidden = !open;
      el.toggle.classList.toggle("on", open);
      if (open) { drawn = -1; render(); }
      if (opts.onLayout) opts.onLayout();
    }

    function push(dir, bytes, t) {
      for (var i = 0; i < bytes.length; i++) data.push({ dir: dir, b: bytes[i] & 0xFF, t: t });
      if (dir === "rx") rxCount += bytes.length;
      if (dir === "tx") txCount += bytes.length;
      if (data.length > MAX_BYTES) data.splice(0, data.length - MAX_BYTES);
      version++;
    }

    function note(text) {
      data.push({ dir: "note", text: text });
      version++;
    }

    /* ---------------------------------------------------------------- drawing */

    function stamp(t) {
      if (!el.time.checked || t === undefined) return "";
      var s = typeof t === "number" ? t.toFixed(4) + " s" : t;
      return "<span class='ser-time'>[" + s + "] </span>";
    }

    function renderText() {
      var out = [], lineStart = true, dir = null;
      var showTx = el.echo.checked;
      /* Consecutive printable bytes become one span, not one span each. */
      var run = "", runCls = "";
      var push0 = out.push;
      function flush() {
        var r = run;
        run = "";
        if (r) push0.call(out, "<span class='" + runCls + "'>" + esc(r) + "</span>");
      }
      out.push = function (s) { flush(); return push0.call(out, s); };
      for (var i = 0; i < data.length; i++) {
        var d = data[i];
        if (d.dir === "note") {
          if (!lineStart) out.push("\n");
          out.push("<span class='ser-note'>" + esc(d.text) + "</span>\n");
          lineStart = true; dir = null;
          continue;
        }
        if (d.dir === "tx" && !showTx) continue;
        if (d.dir !== dir) {
          if (!lineStart && dir !== null) out.push("\n");
          lineStart = true;
          dir = d.dir;
        }
        if (lineStart) {
          out.push(stamp(d.t) + (d.dir === "tx" ? "<span class='ser-tx'>→ </span>" : ""));
          lineStart = false;
        }
        var b = d.b, cls = d.dir === "tx" ? "ser-tx" : "ser-rx";
        if (b === 0x0A) { out.push("\n"); lineStart = true; continue; }
        if (b === 0x0D) {
          var next = data[i + 1];
          if (next && next.dir === d.dir && next.b === 0x0A) continue;   // CR LF is one line break
          out.push("\n"); lineStart = true; continue;
        }
        if (b === 0x09 || (b >= 0x20 && b < 0x7F)) {
          if (cls !== runCls) { flush(); runCls = cls; }
          run += String.fromCharCode(b);
        } else out.push("<span class='ser-ctl' title='byte " + b + "'>[" + hex(b) + "]</span>");
      }
      flush();
      return out.join("");
    }

    function renderHex() {
      var out = [], dir = null, n = 0;
      var showTx = el.echo.checked;
      for (var i = 0; i < data.length; i++) {
        var d = data[i];
        if (d.dir === "note") {
          out.push((n ? "\n" : "") + "<span class='ser-note'>" + esc(d.text) + "</span>\n");
          dir = null; n = 0;
          continue;
        }
        if (d.dir === "tx" && !showTx) continue;
        if (d.dir !== dir || n === 16) {
          if (n) out.push("\n");
          out.push(stamp(d.t) + (d.dir === "tx" ? "<span class='ser-tx'>→ </span>" : "<span class='ser-rx'>← </span>"));
          dir = d.dir; n = 0;
        }
        out.push("<span class='" + (d.dir === "tx" ? "ser-tx" : "ser-rx") + "'>" + hex(d.b) + "</span> ");
        n++;
      }
      return out.join("");
    }

    function render() {
      el.count.textContent = "RX " + rxCount + " · TX " + txCount;
      if (el.pane.hidden || drawn === version) return;
      var atEnd = el.log.scrollTop + el.log.clientHeight >= el.log.scrollHeight - 4;
      el.log.innerHTML = el.view.value === "hex" ? renderHex() : renderText();
      if (atEnd) el.log.scrollTop = el.log.scrollHeight;
      drawn = version;
    }

    /* ---------------------------------------------------------------- status */

    var MODES = ["mode 0 (shift register)", "mode 1 (8-bit UART)", "mode 2 (9-bit, fixed rate)", "mode 3 (9-bit UART)"];

    function simStatus(st) {
      if (!st) return { text: "Simulator: build and run a program to use its UART.", warn: [] };
      var parts = [], warn = [];
      if (!st.mode && !st.ren && !st.sent && !st.busy) {
        parts.push("The program has not set up the UART yet (SCON = 00H).");
      } else {
        parts.push("UART " + MODES[st.mode] + (st.baud ? ", " + Math.round(st.baud) + " baud" : "") +
          (st.clock ? " — " + st.clock + (st.smod ? ", SMOD = 1" : "") : ""));
        parts.push(st.ren ? "receiver on" : "receiver off (REN = 0)");
      }
      if (st.clock === "stopped" && st.mode !== 0 && st.mode !== 2 && (st.busy || st.mode)) {
        warn.push(st.busy
          ? "SBUF was written but Timer 1 is not running, so nothing is sent and TI never sets. Set TMOD to 20H and TR1 = 1."
          : "Timer 1 is not running, so the UART has no baud clock. Set TMOD to 20H and TR1 = 1.");
      }
      if (st.clock === "timer2 stopped") warn.push("T2CON hands the UART to Timer 2 (RCLK/TCLK), but Timer 2 is not running as a timer. Set TR2, with C/T2 = 0.");
      if (st.split) warn.push("Only one direction runs on Timer 2 (RCLK or TCLK); the other still uses Timer 1.");
      if (st.clock === "counter") warn.push("Timer 1 is counting the T1 pin (C/T = 1), so it gives no baud clock. Use TMOD = 20H.");
      if (/^Timer 1 mode [01]$/.test(st.clock)) warn.push("Timer 1 is not in auto-reload mode 2, so the baud rate will drift. Use TMOD = 20H.");
      if (st.baud && st.mode !== 0 && Math.abs(st.baud - baud()) / baud() > 0.03) {
        warn.push("The program sends at " + Math.round(st.baud) + " baud but the monitor is set to " + baud() +
          ": on a real board you would see garbage. Change Baud, or TH1 in the program.");
      }
      if (st.waiting && !st.ren) warn.push(st.waiting + " byte" + (st.waiting === 1 ? "" : "s") + " waiting: the receiver is off. Set REN (SCON = 50H).");
      if (st.overruns) warn.push(st.overruns + " received byte" + (st.overruns === 1 ? " was" : "s were") +
        " lost: RI was still set when the next one arrived. Read SBUF and clear RI promptly.");
      if (st.collisions) warn.push("SBUF was written " + st.collisions + " time" + (st.collisions === 1 ? "" : "s") +
        " before the previous byte had gone. Wait for TI, then clear it, before the next write.");
      return { text: parts.join(" · "), warn: warn };
    }

    function update() {
      render();
      var s;
      if (source() === "board") {
        s = { text: board.port ? "Connected to " + board.port + " at " + baud() + " baud."
                    : board.error ? "Not connected: " + board.error
                    : "Not connected. Pick the board's port at the top, then Connect.", warn: [] };
      } else {
        var u = opts.uart();
        s = simStatus(u && u.status());
        if (u && !opts.running() && u.status().waiting) s.warn.push("Typed bytes reach the program while it runs: press Run.");
      }
      var html = esc(s.text) + s.warn.map(function (w) { return "<div class='ser-warn'>" + esc(w) + "</div>"; }).join("");
      if (el.status.innerHTML !== html) el.status.innerHTML = html;
      el.connect.hidden = source() !== "board";
      el.connect.textContent = board.port ? "Disconnect" : "Connect";
    }

    /* ---------------------------------------------------------------- board */

    function open(port) {
      board.error = "";
      return invoke("serial_open", { port: port, baud: baud() }).then(function () {
        board.port = port;
        note("— connected to " + port + " at " + baud() + " baud —");
        update();
      }, function (e) {
        board.port = null;
        board.error = String(e && e.message || e);
        update();
      });
    }

    function close(quiet) {
      if (!board.port) return Promise.resolve(false);
      var was = board.port;
      board.port = null;
      return invoke("serial_close").then(function () {
        if (!quiet) note("— disconnected from " + was + " —");
        update();
        return true;
      }, function () { return false; });
    }

    /* ---------------------------------------------------------------- sending */

    function parseHex(s) {
      var clean = s.replace(/0x/gi, "").replace(/[\s,]+/g, "");
      if (!/^([0-9a-f]{2})*$/i.test(clean)) return null;
      var out = [];
      for (var i = 0; i < clean.length; i += 2) out.push(parseInt(clean.substr(i, 2), 16));
      return out;
    }

    function send(e) {
      e.preventDefault();
      var text = el.input.value, bytes;
      if (el.sendas.value === "hex") {
        bytes = parseHex(text);
        if (!bytes) { el.status.innerHTML = "<div class='ser-warn'>Hex to send must be pairs of digits, like 48 65 0D 0A.</div>"; return; }
      } else {
        bytes = [];
        var s = text + el.eol.value.replace(/\\r/g, "\r").replace(/\\n/g, "\n");
        for (var i = 0; i < s.length; i++) {
          var c = s.charCodeAt(i);
          if (c > 0xFF) { el.status.innerHTML = "<div class='ser-warn'>Only 8-bit characters can be sent; use Hex for other bytes.</div>"; return; }
          bytes.push(c);
        }
      }
      if (!bytes.length) return;
      if (source() === "board") {
        if (!board.port) { update(); return; }
        invoke("serial_write", { bytes: bytes }).then(function () {
          push("tx", bytes, new Date().toLocaleTimeString());
          el.input.value = "";
          update();
        }, function (err) { board.error = String(err && err.message || err); close(true); update(); });
      } else {
        var u = opts.uart();
        if (!u) { update(); return; }
        u.send(bytes);
        push("tx", bytes, opts.simTime());
        el.input.value = "";
        update();
      }
    }

    /* ---------------------------------------------------------------- wiring */

    el.toggle.addEventListener("click", function () { userClosed = !el.pane.hidden; show(el.pane.hidden); });
    el.close.addEventListener("click", function () { userClosed = true; show(false); });
    el.clear.addEventListener("click", function () { data = []; rxCount = txCount = 0; version++; render(); });
    [el.view, el.time, el.echo].forEach(function (c) { c.addEventListener("change", function () { drawn = -1; render(); }); });
    el.form.addEventListener("submit", send);
    el.sendas.addEventListener("change", function () {
      el.eol.disabled = el.sendas.value === "hex";
      el.input.placeholder = el.sendas.value === "hex" ? "Hex bytes, e.g. 48 65 0D 0A — Enter sends" : "Type and press Enter to send";
    });
    el.source.addEventListener("change", function () {
      if (source() === "sim") close();
      update();
    });
    el.baud.addEventListener("change", function () {
      if (board.port) { var p = board.port; close(true).then(function () { open(p); }); }
      update();
    });
    el.connect.addEventListener("click", function () {
      if (board.port) { close(); return; }
      var port = opts.port();
      if (!port) { board.error = "no port selected. Plug the board in, press Rescan, and pick its port at the top."; update(); return; }
      open(port);
    });

    if (listen) {
      listen("serial-data", function (ev) {
        if (ev.payload.port !== board.port) return;
        push("rx", ev.payload.bytes, new Date().toLocaleTimeString());
        if (el.pane.hidden && !userClosed) show(true);
        render();
      });
      listen("serial-closed", function (ev) {
        if (ev.payload.port !== board.port) return;
        board.port = null;
        board.error = ev.payload.reason;
        note("— " + ev.payload.port + " closed: " + ev.payload.reason + " —");
        update();
      });
    } else {
      el.source.querySelector("option[value='board']").disabled = true;
    }

    update();

    return {
      /* A byte the simulated 8051 sent. */
      fromSim: function (b, t) {
        if (source() !== "sim") return;
        push("rx", [b], t);
        if (el.pane.hidden && !userClosed) show(true);
      },
      programStarted: function () { if (data.length) note("— program restarted —"); },
      update: update,
      /* stcgal needs the port: let go of it while flashing, then take it back. */
      release: function (port) {
        if (!board.port || board.port !== port) return Promise.resolve();
        board.wanted = port;
        return close(true).then(function () { note("— " + port + " handed to the programmer —"); });
      },
      resume: function () {
        var p = board.wanted;
        board.wanted = null;
        return p ? open(p) : Promise.resolve();
      }
    };
  }

  global.EE390Monitor = { attach: attach };
})(window);

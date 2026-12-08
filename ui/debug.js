/* 8051 IDE debugger: where each line's code is, breakpoints, stepping and the watch list.
 *
 * Like uart.js, this lives outside the shared engines. The IDE runs its own loop over
 * Emu.step(), which is public, instead of Emu.runFor(), so the engines stay byte for
 * byte the website's (scripts/sync_engines.py --check).
 *
 * Both languages end in the same source map:
 *   lineOf[addr]   the source line an instruction byte belongs to; 0 for none (library
 *                  code, SDCC's startup code, the interrupt vector table)
 *   isStart[addr]  1 where a line's code begins: stepping stops only there
 *   starts[line]   those addresses, by line; a C "for" line has more than one
 *   vars           what the watch list shows without being asked
 *   funcs          C functions: their code range and their local variables
 *
 * Assembly gets it from the assembler's own line records. C gets it from SDCC's .rst
 * listing, which the linker fills in with final addresses: every ";	name.c:12:" comment
 * is followed by the code that line produced. That is why the build needs no --debug,
 * and the compiler's command line stays the course's own.
 */
(function (global) {
  "use strict";

  var EmuLib = global.EE390Emu;
  var SP = 0x81;

  function newMap(lang) {
    return {
      lang: lang,
      lineOf: new Int32Array(0x10000),
      isStart: new Uint8Array(0x10000),
      starts: {},
      lines: [],
      vars: [],
      funcs: []
    };
  }

  function addCode(map, line, addr, len, start) {
    for (var k = 0; k < len; k++) map.lineOf[(addr + k) & 0xFFFF] = line;
    if (start) {
      map.isStart[addr] = 1;
      (map.starts[line] = map.starts[line] || []).push(addr);
    }
  }

  function finish(map) {
    map.lines = Object.keys(map.starts).map(Number).sort(function (a, b) { return a - b; });
    map.funcs.sort(function (a, b) { return a.start - b.start; });
    return map;
  }

  /* ------------------------------------------------------------ assembly */

  /* Symbols the DATA, IDATA, XDATA and BIT directives define name a place in memory,
     so they are worth watching. EQU could be anything, a constant as often as not. */
  var ASM_SPACE = { data: "data", idata: "idata", xdata: "xdata", bit: "bit" };

  function fromAsm(res) {
    var map = newMap("asm");
    (res.lines || []).forEach(function (rec) {
      var mn = String(rec.mn || "").toUpperCase();
      if (!rec.bytes || !rec.bytes.length || rec.addr == null || mn === "DB" || mn === "DW") return;
      addCode(map, rec.n, rec.addr, rec.bytes.length, true);
    });
    var syms = res.symbols || {};
    Object.keys(syms)
      .filter(function (name) { return ASM_SPACE[syms[name].kind]; })
      .sort(function (a, b) { return syms[a].line - syms[b].line; })
      .forEach(function (name) {
        var s = syms[name];
        map.vars.push({ name: name, space: ASM_SPACE[s.kind], addr: s.value, size: 1 });
      });
    return finish(map);
  }

  /* ------------------------------------------------------------ C, from SDCC's .rst */

  var RST_AREA = /^\s+\d+\s+\.area\s+(\w+)\s*(?:\(([^)]*)\))?/;
  /* ";	blink.c:12: LED = 0;". Non-greedy, so "C:\sdcc\include\8052.h:40:" still reads right. */
  var RST_MARK = /^\s+\d+\s+;\s*(.+?):(\d+):(?:\s|$)/;
  /* "      0000C2 EF               [12]  468 	mov	a,r7": address, bytes, cycles. Data
     (.db) has no cycle count, so only instructions match. */
  var RST_CODE = /^\s+([0-9A-F]{6})((?: [0-9A-F]{2})+)\s+\[\s*\d+\]/;
  var RST_LABEL = /^\s+([0-9A-F]{6})\s+\d+\s+([A-Za-z_][\w$]*)(::?)\s*$/;
  var RST_DS = /^\s+[0-9A-F]{6}\s+\d+\s+\.ds\s+(\d+)/;
  var RST_FUNC = /^\s+\d+\s+;\s+function\s+(\w+)\s*$/;
  var RST_ALLOC_HEAD = /;Allocation info for local variables in function '(\w+)'/;
  var RST_ALLOC = /^\s+\d+\s+;(\w+)\s+Allocated (.*?)\s*$/;

  function areaSpace(area, attrs) {
    if (/^(SSEG|RSEG|REG_BANK)/.test(area)) return null;   // the stack and register banks
    attrs = (attrs || "").toUpperCase();
    if (/XDATA/.test(attrs)) return "xdata";
    if (/BIT/.test(attrs)) return "bit";
    if (/CODE/.test(attrs)) return null;
    if (/DATA/.test(attrs)) return area === "ISEG" ? "idata" : "data";
    return null;
  }

  /* One line of SDCC's "Allocation info for local variables": where a local lives. */
  function localFrom(name, how, named) {
    var m;
    if ((m = /^with name '(\w+)'/.exec(how))) {
      named[m[1]] = true;
      return { name: name, label: m[1] };
    }
    if ((m = /^to registers\s*(.*)$/.exec(how))) {
      var regs = m[1].trim() ? m[1].trim().split(/\s+/) : [];
      if (!regs.length) return { name: name, gone: true };
      /* Listed low byte first: an int in "r6 r7" is loaded with mov r6,dpl / mov r7,dph. */
      if (regs.every(function (r) { return /^r[0-7]$/.test(r); })) {
        return { name: name, regs: regs.map(function (r) { return +r.charAt(1); }), inRegister: true };
      }
      return { name: name, other: regs.join(" ") };
    }
    if (/^to stack/.test(how)) return { name: name, stack: true };
    return { name: name, other: how };
  }

  function fromRst(rst) {
    var map = newMap("c");
    var file = null, line = 0, pending = false;
    var space = null, inCode = false;
    var label = null;               // a data label waiting for its .ds
    var data = {}, order = [];      // label -> { addr, size, space, global }
    var allocFor = null, allocs = {}, named = {};
    var wantFunc = null, func = null;

    String(rst || "").split(/\r?\n/).forEach(function (text) {
      var m;
      if ((m = RST_AREA.exec(text))) {
        space = areaSpace(m[1], m[2]);
        inCode = /CODE/i.test(m[2] || "");
        label = null;
        func = null;
        return;
      }
      if ((m = RST_ALLOC_HEAD.exec(text))) { allocFor = m[1]; allocs[allocFor] = []; return; }
      if (allocFor && (m = RST_ALLOC.exec(text))) {
        /* sloc0, sloc1...: the compiler's own temporaries, not the student's variables. */
        if (!/^sloc\d+$/.test(m[1])) allocs[allocFor].push(localFrom(m[1], m[2], named));
        return;
      }
      if ((m = RST_FUNC.exec(text))) { wantFunc = m[1]; allocFor = null; return; }
      if ((m = RST_MARK.exec(text))) {
        /* The first marker names the student's file; code from any other (a header's
           inline function, say) has no line in the editor. */
        if (file === null && /\.c$/i.test(m[1])) file = m[1];
        line = m[1] === file ? +m[2] : 0;
        pending = true;
        return;
      }
      if ((m = RST_CODE.exec(text))) {
        var addr = parseInt(m[1], 16), len = m[2].trim().split(" ").length;
        if (line) addCode(map, line, addr, len, pending);
        pending = false;
        if (func) func.end = Math.max(func.end, addr + len);
        return;
      }
      if ((m = RST_LABEL.exec(text))) {
        var at = parseInt(m[1], 16);
        if (inCode && wantFunc && m[2] === "_" + wantFunc) {
          func = { name: wantFunc, start: at, end: at, locals: allocs[wantFunc] || [] };
          map.funcs.push(func);
          wantFunc = null;
          return;
        }
        label = space ? { label: m[2], addr: at, space: space, global: m[3] === "::" } : null;
        return;
      }
      if (label && (m = RST_DS.exec(text))) {
        label.size = +m[1];
        data[label.label] = label;
        order.push(label.label);
        label = null;
      }
    });

    /* Locals and parameters SDCC keeps in memory have names of their own
       (_work_sum_10000_6, _add_PARM_2); they show under their function, not as globals. */
    map.funcs.forEach(function (f) {
      f.locals.forEach(function (l) {
        var d = l.label && data[l.label];
        if (d) { l.space = d.space; l.addr = d.addr; l.size = d.size; }
        else if (l.label) l.other = "not found in the listing";
      });
    });
    order.forEach(function (name) {
      if (named[name] || /^__/.test(name) || name.charAt(0) !== "_") return;
      var d = data[name];
      map.vars.push({ name: name.slice(1), space: d.space, addr: d.addr, size: d.size, isStatic: !d.global });
    });
    return finish(map);
  }

  /* ------------------------------------------------------------ queries */

  /* The line a breakpoint on `line` really stops at: that line if it has code,
     otherwise the next one that does (a blank line, a comment, "while (1) {"). */
  function codeLine(map, line) {
    if (!map) return null;
    for (var i = 0; i < map.lines.length; i++) if (map.lines[i] >= line) return map.lines[i];
    return null;
  }

  function funcAt(map, pc) {
    if (!map) return null;
    for (var i = 0; i < map.funcs.length; i++) {
      var f = map.funcs[i];
      if (pc >= f.start && pc < f.end) return f;
    }
    return null;
  }

  /* The row of the .rst listing that holds the instruction at pc, or -1. */
  function rstRow(rst, pc) {
    var want = ("00000" + pc.toString(16).toUpperCase()).slice(-6);
    var lines = String(rst || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var m = /^\s+([0-9A-F]{6}) [0-9A-F]{2}/.exec(lines[i]);
      if (m && m[1] === want) return i;
    }
    return -1;
  }

  /* ------------------------------------------------------------ running */

  /* Emu.runFor with breakpoints and a stop rule. Returns why it stopped early
     ("breakpoint" or "step"), or null when the time slice ran out.
       bp         a Uint8Array over code space, 1 at every breakpoint address
       until      a stepping command's stop rule, checked after every instruction
       skipFirst  resuming from a stop: the instruction under the PC runs even if it
                  carries a breakpoint, or Run could never leave one */
  function run(emu, seconds, cap, bp, until, skipFirst) {
    var end = emu.cycles + Math.round(seconds / EmuLib.CYCLE_S);
    var steps = 0, max = cap || 2000000;
    while (emu.cycles < end && steps < max) {
      if (bp && bp[emu.pc] && !(skipFirst && steps === 0)) return "breakpoint";
      emu.step();
      steps++;
      if (until && until()) return "step";
    }
    return null;
  }

  /* The stop rule for a stepping command, taken where the program stands now.
       into   the start of the next line, entering any function it calls
       over   the same, but not inside anything the current line calls
       out    as soon as the current function returns
       instr  after one instruction
     Interrupts that fire during a step run to completion, so stepping through the main
     loop is not dragged into a timer's service routine; a breakpoint in one still stops.
     Code with no line (library code, the startup code) is run through, not stopped in. */
  function stepper(map, emu, kind) {
    if (kind === "instr") return function () { return true; };
    var pc0 = emu.pc, sp0 = emu.sfr[SP], lv0 = emu.levels.length;
    var lineOf = map ? map.lineOf : null, isStart = map ? map.isStart : null;
    var line0 = lineOf ? lineOf[pc0] : 0;
    if (kind === "out") {
      return function () { return emu.levels.length <= lv0 && emu.sfr[SP] < sp0; };
    }
    if (!lineOf) return function () { return true; };
    var over = kind === "over";
    /* An interrupt taken on the first instruction returns to that same instruction, which
       is the start of the current line: the step must not count that as having moved. It
       has moved once an instruction both started and finished outside any handler. */
    var prev = lv0, moved = false;
    return function () {
      var lv = emu.levels.length;
      if (prev <= lv0 && lv <= lv0) moved = true;
      prev = lv;
      if (!moved || lv > lv0) return false;
      if (over && emu.sfr[SP] > sp0) return false;
      var pc = emu.pc, l = lineOf[pc];
      return l !== 0 && (isStart[pc] === 1 || l !== line0);
    };
  }

  /* ------------------------------------------------------------ values */

  function hexDigits(v, n) {
    var s = v.toString(16).toUpperCase();
    while (s.length < n) s = "0" + s;
    return s;
  }

  /* Hex the way each language writes it: 0CH in assembly, 0x0C in C. */
  function hex(v, bytes, lang) {
    var s = hexDigits(v, bytes * 2);
    if (lang === "c") return "0x" + s;
    return (/^[A-F]/.test(s) ? "0" : "") + s + "H";
  }

  function bitValue(emu, b) {
    b &= 0xFF;
    return b < 0x80 ? (emu.iram[0x20 + (b >> 3)] >> (b & 7)) & 1 : (emu.sfr[b & 0xF8] >> (b & 7)) & 1;
  }

  /* The bytes a watch reads, low address first. Reads the arrays directly, never
     through Emu.rd, so watching SBUF or a port cannot disturb the program. */
  function readBytes(emu, v) {
    if (v.regs) return v.regs.map(function (r) { return emu.rget(r); });
    var out = [], base = v.space === "ind" ? emu.rget(v.reg) : v.addr;
    for (var i = 0; i < v.size; i++) {
      var a = base + i;
      if (v.space === "xdata") out.push(emu.xram[a & 0xFFFF]);
      else if (v.space === "code") out.push(emu.rom[a & 0xFFFF]);
      else if (v.space === "idata" || v.space === "ind") out.push(emu.iram[a & 0xFF]);
      else out.push(a < 0x80 ? emu.iram[a] : emu.sfr[a & 0xFF]);   // direct: SFRs above 7FH
    }
    return out;
  }

  var FORMATS = ["auto", "unsigned", "signed", "hex", "char", "bytes", "float"];

  function charOf(b) {
    if (b >= 0x20 && b < 0x7F) return b === 0x27 ? "\\'" : b === 0x5C ? "\\\\" : String.fromCharCode(b);
    return { 0: "\\0", 9: "\\t", 10: "\\n", 13: "\\r" }[b] || "\\x" + hexDigits(b, 2);
  }

  /* Without SDCC's --debug output the IDE knows a variable's size but not its type, so
     "auto" guesses from the size and the format menu lets the student say otherwise. */
  function format(bytes, fmt, lang) {
    var n = bytes.length, i;
    if (!n) return "";
    var numeric = n === 1 || n === 2 || n === 4;
    if (fmt === "char") return "'" + bytes.slice(0, 32).map(charOf).join("") + "'" + (n > 32 ? " …" : "");
    if (fmt === "bytes" || !numeric || (fmt === "float" && n !== 4)) {
      return bytes.slice(0, 16).map(function (b) { return hexDigits(b, 2); }).join(" ") + (n > 16 ? " …" : "");
    }
    var u = 0;
    for (i = n - 1; i >= 0; i--) u = u * 256 + bytes[i];          // little-endian, as SDCC stores them
    if (fmt === "unsigned") return String(u);
    if (fmt === "signed") {
      var full = Math.pow(2, 8 * n);
      return String(u >= full / 2 ? u - full : u);
    }
    if (fmt === "hex") return hex(u, n, lang);
    if (fmt === "float") {
      var dv = new DataView(new ArrayBuffer(4));
      for (i = 0; i < 4; i++) dv.setUint8(i, bytes[i]);
      return String(+dv.getFloat32(0, true).toPrecision(7));
    }
    return u + " (" + hex(u, n, lang) + ")";
  }

  /* ------------------------------------------------------------ watch expressions */

  function number(s) {
    s = s.trim();
    if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s.slice(2), 16);
    if (/^[0-9][0-9a-f]*h$/i.test(s)) return parseInt(s.slice(0, -1), 16);
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    return null;
  }

  var PREFIX = { X: "xdata", I: "idata", C: "code", D: "data" };

  /* What the student can type into the watch list:
       a variable or symbol   count, LED_STATE
       a register             R3, @R0
       an address             30H, 0x30, I:90H, X:0100H, C:0003H
     with ",n" to read n bytes from an address. Returns a watch descriptor or { error }. */
  function parseWatch(text, map, func) {
    var t = String(text || "").trim(), m, size = 1;
    if (!t) return { error: "empty" };
    if ((m = /^(.*?),\s*(\d+)$/.exec(t))) { t = m[1].trim(); size = Math.max(1, Math.min(+m[2], 64)); }
    if ((m = /^R([0-7])$/i.exec(t))) return { regs: [+m[1]], where: "R" + m[1] };
    if ((m = /^@R([01])$/i.exec(t))) return { space: "ind", reg: +m[1], size: size, where: "@R" + m[1] };
    if ((m = /^([XICD]):(.+)$/i.exec(t))) {
      var a = number(m[2]);
      if (a === null) return { error: "not an address: " + m[2] };
      return { space: PREFIX[m[1].toUpperCase()], addr: a, size: size };
    }
    var n = number(t);
    if (n !== null) {
      if (n > 0xFF) return { error: "a data address is 00H–FFH; use X: for xdata" };
      return { space: "data", addr: n, size: size };
    }
    var c = map && map.lang === "c", i, l;
    if (func) {
      for (i = 0; i < func.locals.length; i++) {
        l = func.locals[i];
        if (l.name === t) return l;
      }
    }
    if (map) {
      for (i = 0; i < map.vars.length; i++) {
        l = map.vars[i];
        if (c ? l.name === t : l.name.toUpperCase() === t.toUpperCase()) return l;
      }
    }
    return { error: "no variable named " + t + (func ? " here" : "") };
  }

  /* Where a watched value lives, for the middle column. */
  function where(v, lang) {
    if (v.where) return v.where;
    if (v.regs) return v.regs.map(function (r) { return "r" + r; }).join(" ");
    if (v.space === "bit") return "bit " + hex(v.addr, 1, lang);
    var sp = { data: "data", idata: "idata", xdata: "xdata", code: "code" }[v.space] || v.space;
    return sp + " " + hex(v.addr, v.space === "xdata" || v.space === "code" ? 2 : 1, lang);
  }

  /* ------------------------------------------------------------ registers the code uses */

  function stripAsm(src) {
    return String(src || "").split(/\r?\n/).map(function (line) {
      var out = "", q = null;
      for (var i = 0; i < line.length; i++) {
        var ch = line.charAt(i);
        if (q) { if (ch === q) q = null; out += " "; continue; }
        if (ch === ";") break;
        if (ch === "'" || ch === '"') { q = ch; out += " "; continue; }
        out += ch;
      }
      return out;
    }).join("\n");
  }

  function stripC(src) {
    return String(src || "")
      .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ")
      .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, " ")
      .replace(/^\s*#[^\n]*/gm, " ");       // #include <8052.h> names no register
  }

  /* The working registers, accumulator, SFRs and bits a program names, so the watch
     list can show them without the student adding each one. Sorted the way the
     8051 manual lists them: A, B, R0–R7, DPTR, then SFRs and bits by address. In
     assembly a name given to one of them (K1 EQU P3.1) is shown under that name. */
  function usedRegisters(source, lang) {
    var A = global.EE390Asm || {}, SFR = A.SFR || {}, BIT = A.BIT || {};
    var c = lang === "c", seen = {}, out = [], alias = {};
    var text = c ? stripC(source) : stripAsm(source);

    function sfrV(addr, where) {
      return { space: "data", addr: addr, size: 1, where: where || "SFR " + hex(addr, 1, lang) };
    }
    /* What a token names, as { name, sort, v }, or null. */
    function resolve(tok) {
      var t = c ? tok : tok.toUpperCase(), m;
      if (!/^[A-Z_]/i.test(t)) return null;            // a number such as 0FFH
      if (!c) {
        if ((m = /^R([0-7])$/.exec(t))) return { name: t, sort: 10 + +m[1], v: { regs: [+m[1]], where: "this bank" } };
        if (t === "A" || t === "ACC") return { name: "A", sort: 0, v: sfrV(0xE0, "ACC") };
        if (t === "DPTR") return { name: "DPTR", sort: 20, v: { space: "data", addr: 0x82, size: 2, where: "DPH:DPL" } };
        if (t === "C" || t === "CY") return { name: "C", sort: 400 + 0xD7, v: { space: "bit", addr: 0xD7, where: "carry" } };
        if ((m = /^(\w+)\.([0-7])$/.exec(t)) && SFR.hasOwnProperty(m[1]) && !(SFR[m[1]] & 7)) {
          return { name: t, sort: 400 + SFR[m[1]] + +m[2], v: { space: "bit", addr: SFR[m[1]] + +m[2] } };
        }
      } else {
        if ((m = /^P([0-3])_([0-7])$/.exec(t))) {
          return { name: t, sort: 400 + SFR["P" + m[1]] + +m[2], v: { space: "bit", addr: SFR["P" + m[1]] + +m[2] } };
        }
        if (t === "ACC") return { name: t, sort: 0, v: sfrV(0xE0) };
      }
      if (t === "B") return { name: "B", sort: 1, v: sfrV(0xF0) };
      if (SFR.hasOwnProperty(t)) return { name: t, sort: 100 + SFR[t], v: sfrV(SFR[t]) };
      if (BIT.hasOwnProperty(t)) return { name: t, sort: 400 + BIT[t], v: { space: "bit", addr: BIT[t] } };
      return null;
    }
    function add(r) {
      if (!r || seen[r.name]) return;
      seen[r.name] = true;
      out.push(r);
    }

    if (!c) {
      /* K1 EQU P3.1, LED BIT P2.0, CNT EQU R2: the line itself is not a use of P3.1. */
      text = text.replace(/^[ \t]*([A-Za-z_?][\w?]*)[ \t]+(?:EQU|SET|BIT)[ \t]+([\w.]+)[ \t]*$/gim,
        function (line, name, target) {
          var r = resolve(target);
          if (!r) return line;
          alias[name.toUpperCase()] = { name: name, sort: r.sort + 0.5,
            v: Object.assign({}, r.v, { where: r.name + (r.v.space === "bit" ? " · bit" : "") }) };
          return "";
        });
    }
    (text.match(c ? /\b[A-Za-z_]\w*/g : /[\w.?$]+/g) || []).forEach(function (tok) {
      if (!c && tok.toUpperCase() === "AB") { add(resolve("A")); add(resolve("B")); return; }
      add(!c && alias.hasOwnProperty(tok.toUpperCase()) ? alias[tok.toUpperCase()] : resolve(tok));
    });
    return out.sort(function (x, y) { return x.sort - y.sort; })
      .map(function (e) { var v = e.v; v.name = e.name; return v; });
  }

  var REG_NOTE = "Held in a register. SDCC hands the register to other work once the variable " +
    "is no longer needed, so the value is only the variable's while it is in use.";

  /* ------------------------------------------------------------ the watch panel */

  function attachWatch(opts) {
    var tbody = opts.rows, scope = opts.scope;
    var map = null, user = [], formats = {}, before = {}, sig = null, rows = [];

    function esc(s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    /* Everything the panel shows for the program as it stands: the program's variables,
       the locals of the function the PC is in, and what the student added. */
    function entries(emu) {
      var lang = opts.lang(), list = [], func = emu ? funcAt(map, emu.pc) : null;
      if (map) {
        map.vars.forEach(function (v) {
          list.push({ key: "v:" + v.name, name: v.name, v: v, group: lang === "c" ? "Globals" : "Symbols",
                      note: v.isStatic ? "static" : "" });
        });
        var named = {};
        map.vars.forEach(function (v) { named[v.name.toUpperCase()] = true; });
        (map.used || []).forEach(function (v) {
          if (named[v.name.toUpperCase()]) return;         // LED BIT P2.0 is already a symbol
          list.push({ key: "r:" + v.name, name: v.name, v: v, group: "Registers" });
        });
      }
      if (func) {
        func.locals.forEach(function (l) {
          list.push({ key: "l:" + func.name + ":" + l.name, name: l.name, v: l, group: "In " + func.name + "()" });
        });
      }
      user.forEach(function (text, i) {
        var v = parseWatch(text, map, func);
        list.push({ key: "u:" + i + ":" + text, name: text, v: v, group: "Added", user: i });
      });
      return { list: list, func: func };
    }

    function valueOf(e, emu) {
      var v = e.v;
      if (!emu) return { text: "" };
      if (v.error) return { text: v.error, bad: true };
      if (v.gone) return { text: "not stored (the compiler removed it)", bad: true };
      if (v.stack) return { text: "on the stack (not shown)", bad: true };
      if (v.other) return { text: v.other, bad: true };
      if (v.space === "bit") return { text: String(bitValue(emu, v.addr)) };
      return { text: format(readBytes(emu, v), formats[e.key] || "auto", opts.lang()) };
    }

    function build(list) {
      var group = null, html = [];
      list.forEach(function (e, i) {
        if (e.group !== group) {
          group = e.group;
          html.push("<tr class='group'><td colspan='4'>" + esc(group) + "</td></tr>");
        }
        /* The agreed label for a C local the compiler keeps in a register. */
        var v = e.v, title = v.inRegister ? REG_NOTE : "";
        var loc = v.error || v.gone || v.stack ? "" : v.other ? "?" : where(v, opts.lang()) + (v.inRegister ? " · register" : "");
        var canFormat = !v.error && !v.gone && !v.stack && !v.other && v.space !== "bit";
        html.push("<tr data-i='" + i + "'>" +
          "<td class='name'>" + esc(e.name) + (e.note ? " <span class='where'>" + esc(e.note) + "</span>" : "") + "</td>" +
          "<td class='where'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(loc) + "</td>" +
          "<td class='val'></td>" +
          "<td class='ctl'>" + (canFormat ? "<select aria-label='Format'>" + FORMATS.map(function (f) {
            return "<option" + ((formats[e.key] || "auto") === f ? " selected" : "") + ">" + f + "</option>";
          }).join("") + "</select>" : "") +
          (e.user != null ? "<button type='button' class='rm' title='Remove' data-rm='" + e.user + "'>✕</button>" : "") +
          "</td></tr>");
      });
      if (!list.length) {
        html.push("<tr class='empty'><td colspan='4'>" + (opts.lang() === "c"
          ? "No global variables. Locals show here while the program is inside their function."
          : "Symbols from DATA, IDATA, XDATA and BIT, and the registers the program names, show here.") + "</td></tr>");
      }
      tbody.innerHTML = html.join("");
      rows = Array.prototype.map.call(tbody.querySelectorAll("tr[data-i]"), function (tr) {
        return { tr: tr, val: tr.querySelector(".val") };
      });
    }

    function update(emu) {
      var got = entries(emu), list = got.list;
      var s = (map ? map.lang : "") + "|" + list.map(function (e) { return e.key; }).join(",");
      if (s !== sig) { sig = s; build(list); }
      if (scope) scope.textContent = got.func ? "in " + got.func.name + "()" : "";
      list.forEach(function (e, i) {
        var r = rows[i];
        if (!r) return;
        var out = valueOf(e, emu);
        if (r.val.textContent !== out.text) r.val.textContent = out.text;
        r.tr.classList.toggle("bad", !!out.bad);
        r.tr.classList.toggle("changed", !out.bad && before.hasOwnProperty(e.key) && before[e.key] !== out.text);
      });
      tbody.__list = list;
    }

    /* Called as the program is let go: values that differ from these at the next stop
       are what that run or step changed. */
    function resume(emu) {
      before = {};
      entries(emu).list.forEach(function (e) { before[e.key] = valueOf(e, emu).text; });
    }

    tbody.addEventListener("change", function (e) {
      var tr = e.target.closest("tr[data-i]");
      if (!tr || !tbody.__list) return;
      var entry = tbody.__list[+tr.getAttribute("data-i")];
      if (entry) formats[entry.key] = e.target.value;
      if (opts.changed) opts.changed();
    });
    tbody.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-rm]");
      if (!b) return;
      user.splice(+b.getAttribute("data-rm"), 1);
      if (opts.changed) opts.changed();
    });

    return {
      setMap: function (m) { map = m; before = {}; },
      update: update,
      resume: resume,
      add: function (text) { text = String(text || "").trim(); if (text) user.push(text); },
      list: function (emu) { return entries(emu).list.map(function (e) { return { name: e.name, group: e.group, value: valueOf(e, emu).text }; }); }
    };
  }

  global.EE390Debug = {
    fromAsm: fromAsm,
    fromRst: fromRst,
    codeLine: codeLine,
    funcAt: funcAt,
    rstRow: rstRow,
    run: run,
    stepper: stepper,
    readBytes: readBytes,
    format: format,
    parseWatch: parseWatch,
    usedRegisters: usedRegisters,
    attachWatch: attachWatch
  };
})(window);

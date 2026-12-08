/* 8051 IDE editor: syntax colours and indentation on top of the plain <textarea>.
 *
 * The textarea stays the editor. Its text is drawn transparent, and a <pre> behind it
 * shows the same text coloured, so selection, undo, IME, copy and paste and the tests
 * that set `.value` directly all keep working with no editor library to vendor.
 *
 * Edits go through execCommand("insertText"), the one way to change a textarea that
 * keeps Ctrl+Z working; it also fires the "input" event app.js already listens to.
 */
(function (global) {
  "use strict";

  var Asm = global.EE390Asm || {};

  function set(words) {
    var s = {};
    words.split(/\s+/).forEach(function (w) { if (w) s[w] = true; });
    return s;
  }

  /* ------------------------------------------------------------ assembly */

  var MNEMONICS = set("ACALL ADD ADDC AJMP ANL CALL CJNE CLR CPL DA DEC DIV DJNZ INC JB JBC JC JMP " +
    "JNB JNC JNZ JZ LCALL LJMP MOV MOVC MOVX MUL NOP ORL POP PUSH RET RETI RL RLC RR RRC SETB SJMP " +
    "SUBB SWAP XCH XCHD XRL");
  /* The assembler's own DIRECTIVES, plus ASEM-51 controls students meet in kit code. */
  var DIRECTIVES = set("ORG EQU SET DATA BIT CODE XDATA IDATA DB DW DS END USING " +
    "$INCLUDE $NOMOD51 $MOD51 $NOLIST $LIST");
  /* Directives that define a symbol in column 0: the next line is usually another one. */
  var DEFINERS = set("EQU SET DATA BIT CODE XDATA IDATA");
  var REGISTERS = set("A B C AB DPTR PC R0 R1 R2 R3 R4 R5 R6 R7 @R0 @R1 @DPTR @A");
  var ASM_SFR = Asm.SFR || {}, ASM_BIT = Asm.BIT || {}, ASM_VECT = Asm.VECT || {};

  var ASM_TOKEN = new RegExp([
    /("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)/.source,              // 1 string / char
    /(#?(?:0[xX][0-9A-Fa-f]+|\d[0-9A-Fa-f]*[HhBbOoQqDd]?)(?![\w?]))/.source, // 2 number, maybe #immediate
    /(@?[A-Za-z_?$][\w?$]*(?:\.[0-7])?)/.source,                   // 3 word (P2.0 included)
    /(#)/.source,                                                  // 4 lone #
    /([\s\S])/.source                                              // 5 anything else
  ].join("|"), "g");

  function asmWord(word, atLineStart, next) {
    var up = word.toUpperCase();
    if (next === ":" || (atLineStart && !MNEMONICS[up] && !DIRECTIVES[up])) return "label";
    if (MNEMONICS[up]) return "kw";
    if (DIRECTIVES[up]) return "dir";
    if (REGISTERS[up]) return "reg";
    var base = up.replace(/\.[0-7]$/, "");
    if (ASM_SFR.hasOwnProperty(base) || ASM_BIT.hasOwnProperty(up) || ASM_VECT.hasOwnProperty(up)) return "sfr";
    return null;
  }

  /* The comment's start, ignoring ';' inside quotes (as the assembler's stripComment does). */
  function commentAt(line) {
    var q = null;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) { if (c === q) q = null; }
      else if (c === "'" || c === '"') q = c;
      else if (c === ";") return i;
    }
    return -1;
  }

  function highlightAsm(text) {
    return text.split("\n").map(function (line) {
      var cut = commentAt(line);
      var code = cut < 0 ? line : line.slice(0, cut);
      var out = "", m, first = true;
      ASM_TOKEN.lastIndex = 0;
      while ((m = ASM_TOKEN.exec(code))) {
        var t = m[0];
        if (m[1]) out += span("str", t);
        else if (m[2]) out += span("num", t);
        else if (m[3]) {
          var rest = code.slice(ASM_TOKEN.lastIndex).replace(/^\s+/, "");
          out += span(asmWord(t, first && m.index === 0, rest.charAt(0)), t);
        } else if (m[4]) out += span("num", t);
        else out += esc(t);
        if (!/^\s+$/.test(t)) first = false;
      }
      if (cut >= 0) out += span("com", line.slice(cut));
      return out;
    }).join("\n");
  }

  /* ------------------------------------------------------------ C */

  var C_KEYWORDS = set("auto break case const continue default do else enum extern for goto if " +
    "inline register restrict return sizeof static struct switch typedef union volatile while " +
    "__interrupt interrupt __using using __critical critical __naked naked __reentrant reentrant " +
    "__at at __asm __endasm __banked __nonbanked");
  var C_TYPES = set("void char short int long float double signed unsigned bool _Bool " +
    "uint8_t uint16_t uint32_t int8_t int16_t int32_t size_t " +
    "__bit bit __sbit sbit __sfr sfr __sfr16 sfr16 __data data __idata idata __xdata xdata " +
    "__pdata pdata __code code");
  var C_CONSTANTS = set("NULL true false");

  var C_TOKEN = new RegExp([
    /(\/\*[\s\S]*?(?:\*\/|$(?![\s\S])))/.source,                   // 1 block comment (may be unclosed)
    /(\/\/[^\n]*)/.source,                                         // 2 line comment
    /(^[ \t]*#[ \t]*[A-Za-z]+)/.source,                            // 3 preprocessor directive
    /(<[\w.\/]+>)(?=[ \t]*(?:\/[\/*]|$))/.source,                  // 4 <header.h> after #include
    /("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)/.source,          // 5 string / char
    /(\b(?:0[xX][0-9A-Fa-f]+|0[bB][01]+|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*\b)/.source, // 6 number
    /([A-Za-z_]\w*)/.source,                                       // 7 identifier
    /([\s\S])/.source                                              // 8 anything else
  ].join("|"), "gm");

  function cWord(word, after) {
    if (C_KEYWORDS[word]) return "kw";
    if (C_TYPES[word]) return "type";
    if (C_CONSTANTS[word]) return "num";
    if (/^P[0-3]_[0-7]$/.test(word) || ASM_SFR.hasOwnProperty(word) ||
        (ASM_BIT.hasOwnProperty(word) && word !== "P")) return "sfr";
    if (/^\s*\(/.test(after)) return "label";      // a function name
    return null;
  }

  function highlightC(text) {
    var out = "", m, include = false;
    C_TOKEN.lastIndex = 0;
    while ((m = C_TOKEN.exec(text))) {
      var t = m[0];
      if (m[1] || m[2]) out += span("com", t);
      else if (m[3]) { out += span("dir", t); include = /include$/.test(t); continue; }
      else if (m[4] && include) out += span("str", t);
      else if (m[5]) out += span("str", t);
      else if (m[6]) out += span("num", t);
      else if (m[7]) out += span(cWord(t, text.slice(C_TOKEN.lastIndex, C_TOKEN.lastIndex + 40)), t);
      else out += esc(t);
      if (t.indexOf("\n") >= 0 || !/^[ \t]*$/.test(t)) include = false;
    }
    return out;
  }

  /* ------------------------------------------------------------ shared */

  function esc(s) {
    return s.replace(/[&<>]/g, function (c) { return c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"; });
  }
  function span(cls, s) { return cls ? "<span class='t-" + cls + "'>" + esc(s) + "</span>" : esc(s); }

  function highlight(text, lang) {
    return lang === "c" ? highlightC(text) : highlightAsm(text);
  }

  /* ------------------------------------------------------------ indentation */

  /* Assembly follows MIDE-51: labels in column 0, instructions at the next 8-column
     tab stop. C uses 4-space levels. Both indent with spaces so files look the same
     in Notepad and MIDE-51. */
  function unit(lang) { return lang === "c" ? 4 : 8; }
  function spaces(n) { return n > 0 ? new Array(n + 1).join(" ") : ""; }

  /* Visual width of a run of text, with tabs expanded the way the editor shows them. */
  function width(s, tab) {
    var col = 0;
    for (var i = 0; i < s.length; i++) col = s[i] === "\t" ? col + tab - (col % tab) : col + 1;
    return col;
  }
  function leading(s) { return /^[ \t]*/.exec(s)[0]; }

  /* The indent for a new line opened after `before` (the current line up to the caret). */
  function newLineIndent(before, lang) {
    var ws = leading(before), u = unit(lang);
    if (lang === "c") {
      var code = before.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "").replace(/\s+$/, "");
      var extra = /[{(]$/.test(code) ? u : 0;
      return spaces(width(ws, u) + extra);
    }
    if (ws) return ws;                                             // keep an indented line's indent
    var code1 = before.slice(0, commentAt(before) < 0 ? before.length : commentAt(before));
    var m = /^([A-Za-z_?$][\w?$]*:?)([ \t]+)(\S+)/.exec(code1);
    if (m) {
      if (DEFINERS[m[3].toUpperCase()]) return "";                 // "K1  EQU P3.1": more of the same
      return spaces(width(m[1] + m[2], 8));                        // "MAIN:   JB K1": line up with JB
    }
    if (/^[A-Za-z_?$][\w?$]*:\s*$/.test(code1)) return spaces(u);  // "LOOP:" alone: body goes under it
    return "";
  }

  function attach(textarea, opts) {
    var lang = opts.lang;
    var area = textarea.parentNode;
    var pre = document.createElement("pre");
    pre.className = "hl";
    pre.setAttribute("aria-hidden", "true");
    area.insertBefore(pre, textarea);
    /* Whole-line marks (the debugger's current line) sit behind the coloured text and
       follow it up and down, but not sideways: a bar spans the line however far the
       text is scrolled. */
    var marks = document.createElement("div");
    marks.className = "marks";
    marks.setAttribute("aria-hidden", "true");
    area.insertBefore(marks, pre);

    function sync() {
      pre.style.transform = "translate(" + (-textarea.scrollLeft) + "px," + (-textarea.scrollTop) + "px)";
      marks.style.transform = "translateY(" + (-textarea.scrollTop) + "px)";
    }

    /* [{ line, cls }]. Lines are 1.5em tall below a 10px padding, the same metrics the
       textarea uses (app.css), so a mark's top is plain arithmetic. */
    function setMarks(list) {
      marks.innerHTML = (list || []).map(function (m) {
        return "<div class='line-mark " + m.cls + "' data-line='" + m.line + "' style='top:calc(10px + " +
          (m.line - 1) + " * 1.5em)'></div>";
      }).join("");
    }

    /* Scroll so the line is in view, a third of the way down if it has to move. */
    function reveal(line) {
      var lh = parseFloat(getComputedStyle(textarea).lineHeight) || 18;
      var top = 10 + (line - 1) * lh, view = textarea.clientHeight;
      if (top < textarea.scrollTop || top + lh > textarea.scrollTop + view) {
        textarea.scrollTop = Math.max(0, top - view / 3);
      }
      sync();
    }

    function refresh() {
      var l = lang();
      area.setAttribute("data-lang", l);
      /* The trailing space keeps a final empty line as tall as the textarea's. */
      pre.innerHTML = highlight(textarea.value, l) + "\n ";
      sync();
    }

    function insert(text) {
      textarea.focus();
      if (!document.execCommand || !document.execCommand("insertText", false, text)) {
        textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }

    /* Indent (dir 1) or outdent (dir -1) every line the selection touches. */
    function shiftLines(dir) {
      var v = textarea.value, s = textarea.selectionStart, e = textarea.selectionEnd;
      var from = v.lastIndexOf("\n", s - 1) + 1;
      var stop = e > s && v[e - 1] === "\n" ? e - 1 : e;            // a selection ending at a line start excludes it
      var to = v.indexOf("\n", stop);
      if (to < 0) to = v.length;
      var u = unit(lang()), tab = u;
      var lines = v.slice(from, to).split("\n");
      var firstDelta = 0, total = 0;
      var next = lines.map(function (line, i) {
        var ws = leading(line), w = width(ws, tab);
        var nw = dir > 0 ? (line.trim() ? w + u : w) : Math.max(0, w - (w % u || u));
        var out = spaces(nw) + line.slice(ws.length);
        if (i === 0) firstDelta = out.length - line.length;
        total += out.length - line.length;
        return out;
      }).join("\n");
      textarea.setSelectionRange(from, to);
      insert(next);
      textarea.setSelectionRange(Math.max(from, s + firstDelta), Math.max(from, e + total));
    }

    textarea.addEventListener("keydown", function (e) {
      if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      var v = textarea.value, s = textarea.selectionStart, end = textarea.selectionEnd;
      var lineStart = v.lastIndexOf("\n", s - 1) + 1;
      var before = v.slice(lineStart, s);
      var l = lang(), u = unit(l);

      if (e.key === "Tab") {
        e.preventDefault();
        var multi = v.slice(s, end).indexOf("\n") >= 0;
        if (e.shiftKey || multi) { shiftLines(e.shiftKey ? -1 : 1); return; }
        var col = width(before, u);
        insert(spaces(u - (col % u)));
        return;
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        var indent = newLineIndent(before, l);
        var after = v.slice(end, (v.indexOf("\n", end) + 1 || v.length + 1) - 1);
        /* Enter between { and }: open a body and put the brace on its own line. */
        if (l === "c" && /\{\s*$/.test(before) && /^\s*\}/.test(after)) {
          var outer = spaces(width(leading(before), u));
          insert("\n" + indent + "\n" + outer);
          var at = textarea.selectionStart - outer.length - 1;
          textarea.setSelectionRange(at, at);
          return;
        }
        insert("\n" + indent);
        return;
      }

      /* A closing brace typed on an empty line steps back one level. */
      if (e.key === "}" && l === "c" && /^[ \t]+$/.test(before) && s === end) {
        e.preventDefault();
        var w = width(before, u);
        textarea.setSelectionRange(lineStart, s);
        insert(spaces(Math.max(0, w - (w % u || u))) + "}");
        return;
      }

      /* A label typed on an indented line belongs in column 0. */
      if (e.key === ":" && l === "asm" && s === end && /^[ \t]+[A-Za-z_?$][\w?$]*$/.test(before)) {
        var name = before.trim();
        if (!MNEMONICS[name.toUpperCase()] && !DIRECTIVES[name.toUpperCase()]) {
          e.preventDefault();
          textarea.setSelectionRange(lineStart, s);
          insert(name + ":");
        }
      }
    });

    /* No "input" listener here: app.js redraws the gutter and calls refresh() on every
       change, typed or loaded, so listening too would colour each keystroke twice. */
    textarea.addEventListener("scroll", sync);
    refresh();

    /* Replace the whole text as one edit that Ctrl+Z takes back, keeping the caret's line. */
    function replaceAll(text) {
      var line = textarea.value.slice(0, textarea.selectionStart).split("\n").length;
      textarea.focus();
      textarea.select();
      insert(text);
      var lines = text.split("\n"), pos = 0;
      for (var i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
      textarea.setSelectionRange(pos, pos);
    }

    return { refresh: refresh, replaceAll: replaceAll, setMarks: setMarks, reveal: reveal };
  }

  global.EE390Editor = {
    attach: attach,
    highlight: highlight,
    newLineIndent: newLineIndent
  };
})(window);

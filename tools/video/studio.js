// 動画づくりの土台（ブラウザの中で動く）。ゲームの計算と描画をそのまま使い、
// 決めた入力でキャラを動かして、上に字幕・入力の表示を重ねる。録画は tools/video/record.js が行う。
//
// 1本の動画は「場面（scene）」の並び。場面は次のどちらか：
//   { card: { title, sub, lines }, frames }                   … 文字だけの画面
//   { chars, setup(st), p1, p2, frames, title, sub, chain, … } … ゲームの画面
//     p1・p2 は「何フレーム目に何を押すか」。track([...]) か、コンボの手順（comboTrack）で作る。
//     keep: true なら、前の場面の続きから（立ち位置などをそのまま）。
(function (root) {
  const SF = root.SF;
  const C = SF.constants;
  const S = C.SCALE;
  const B = SF.input.BUTTON;
  const G = SF.game;
  const { CHARACTERS } = SF.characters;
  const W = C.STAGE_WIDTH;
  const H = C.STAGE_HEIGHT;

  // ---- 入力の書き方（右向き基準のテンキー＋ボタン）----
  // "6"・"2+B"・"SA2"（＝2+S+A）・"JA" は使わない（空中かどうかはゲームが決める）。"w" は何も押さない。
  // "66"・"44" はステップ。"T"＝投げ、"T4"＝後ろ投げ、"RC6"＝前へのキャンセル、"1G"・"3G"・"BU"・"GG"（S＋4）
  const DIRS = { 1: "bd", 2: "d", 3: "fd", 4: "b", 5: "", 6: "f", 7: "bu", 8: "u", 9: "fu" };
  const BTN = { A: B.LIGHT, B: B.MEDIUM, C: B.HEAVY, S: B.SPECIAL };
  function parse(spec) {
    // 方向と、ボタンのビット
    let dir = "";
    let bits = 0;
    const one = (tok) => {
      if (!tok || tok === "w" || tok === "5") return;
      if (/^[1-9]$/.test(tok)) return void (dir += DIRS[tok]);
      if (tok === "T") return void (bits |= B.LIGHT | B.MEDIUM);
      if (tok === "BU") return void (bits |= B.LIGHT | B.MEDIUM | B.HEAVY);
      if (tok === "1G") return void (bits |= B.SPECIAL | B.LIGHT | B.MEDIUM);
      if (tok === "3G") return void (bits |= B.SPECIAL | B.MEDIUM | B.HEAVY);
      let m = /^RC([1-9]?)$/.exec(tok);
      if (m) return void ((bits |= B.MEDIUM | B.HEAVY), (dir += DIRS[m[1] || 5]));
      m = /^S([ABC])([1-9])$/.exec(tok);
      if (m) return void ((bits |= B.SPECIAL | BTN[m[1]]), (dir += DIRS[m[2]]));
      m = /^T([1-9])$/.exec(tok);
      if (m) return void ((bits |= B.LIGHT | B.MEDIUM), (dir += DIRS[m[1]]));
      m = /^([ABC])([1-9])$/.exec(tok);
      if (m) return void ((bits |= BTN[m[1]]), (dir += DIRS[m[2]]));
      for (const ch of tok) {
        if (BTN[ch] === undefined) throw new Error(`入力が読めない：${spec}`);
        bits |= BTN[ch];
      }
    };
    spec.split("+").forEach(one);
    return { dir, bits };
  }
  function toInput({ dir, bits }, facing) {
    let v = bits;
    if (dir.includes("f")) v |= facing === 1 ? B.RIGHT : B.LEFT;
    if (dir.includes("b")) v |= facing === 1 ? B.LEFT : B.RIGHT;
    if (dir.includes("d")) v |= B.DOWN;
    if (dir.includes("u")) v |= B.JUMP;
    return v;
  }
  // track([["6", 40], ["A", 1], ["w", 20], ["66"], ...])：上から順に、書いたフレーム数だけ押し続ける（数がなければ1F）。
  // ボタンは押し続けても1回しか出ない（押した瞬間だけ数える）ので、同じボタンを続けて押すときは間に "w" を入れる。
  function track(items) {
    const list = [];
    for (const it of items) {
      const [spec, n = 1] = Array.isArray(it) ? it : [it, 1];
      if (spec === "66" || spec === "44") {
        const d = spec[0];
        list.push([d, 1], ["w", 1], [d, n > 1 ? n - 2 : 1]);
      } else list.push([spec, n]);
    }
    const frames = [];
    for (const [spec, n] of list) {
      const p = parse(spec);
      for (let i = 0; i < n; i++) frames.push({ p, first: i === 0, spec });
    }
    let facingAt = 1;
    const fn = (t, f) => {
      const x = frames[t];
      if (!x) return 0;
      if (x.first) facingAt = f.facing; // 向きは押し始めた時のもの
      return toInput(x.p, facingAt);
    };
    fn.length_ = frames.length;
    fn.specAt = (t) => frames[t] && frames[t].spec;
    return fn;
  }

  // ---- コンボの手順（tools/find-combos.js の steps）を入力にする ----
  function comboTrack(steps) {
    const memo = {};
    return (t, f) => SF.combo.inputAt(steps, t, f, memo);
  }
  // 手順の1つを、プロジェクトの書き方（A・B2・SC2・JB・RC6・9 など）にする。air＝押したとき空中にいたか
  function notation(act, air) {
    let m = /^(n|c)(Light|Medium|Heavy)$/.exec(act);
    const P = { Light: "A", Medium: "B", Heavy: "C" };
    if (m) return (air ? "J" : "") + P[m[2]] + (m[1] === "c" && !air ? "2" : "");
    m = /^s([fdb]?)(Light|Medium|Heavy)$/.exec(act);
    if (m) return (air ? "J" : "") + "S" + P[m[2]] + { "": "5", f: "6", d: "2", b: "4" }[m[1]];
    m = /^x([fbudfu]*)$/.exec(act);
    if (m) return "RC" + ({ "": "", f: "6", b: "4", u: "8", d: "2", fu: "9", fd: "3" }[m[1]] || "");
    return { throw: "T", jumpF: "9", jumpN: "8", dash: "66", walk: "6", back: "4", super1: "1G", super3: "3G" }[act] || act;
  }

  // 書き方を、初めの設定のキーにする（右向きのとき）。例：SB6 → D＋P＋I
  const KEY_OF = { 1: "[S]＋[A]", 2: "[S]", 3: "[S]＋[D]", 4: "[A]", 6: "[D]", 7: "[スペース]＋[A]", 8: "[スペース]", 9: "[スペース]＋[D]", A: "[U]", B: "[I]", C: "[O]", S: "[P]" };
  function keysOf(spec) {
    let s = spec.replace(/^J/, "").replace(/（.*）$/, "");
    if (/^[1-9]$/.test(s)) return KEY_OF[s];
    if (s === "66") return "[D] [D]";
    if (s === "44") return "[A] [A]";
    if (s === "T") return "[U]＋[I]";
    if (s === "T抜け") return "[U]＋[I]";
    if (s === "1G") return "[P]＋[U]＋[I]";
    if (s === "3G") return "[P]＋[I]＋[O]";
    if (s === "BU") return "[U]＋[I]＋[O]";
    let m = /^RC([1-9]?)$/.exec(s);
    if (m) return "[I]＋[O]" + (m[1] ? `（${KEY_OF[m[1]]}）` : "");
    m = /^S([ABC])([1-9])$/.exec(s);
    if (m) return [m[2] !== "5" && KEY_OF[m[2]], "[P]", KEY_OF[m[1]]].filter(Boolean).join("＋");
    m = /^([ABC])([1-9])?$/.exec(s);
    if (m) return [m[2] && KEY_OF[m[2]], KEY_OF[m[1]]].filter(Boolean).join("＋");
    m = /^S\+([1-9])$/.exec(s);
    if (m) return `[P]＋${KEY_OF[m[1]]}`;
    return null;
  }
  function keyLine(chain) {
    const seen = new Set();
    const out = [];
    for (const c of chain) {
      if (seen.has(c)) continue;
      seen.add(c);
      const k = keysOf(c);
      if (k) out.push(`${c}＝${k}`);
    }
    // 画面の幅に入るだけ
    let n = out.length;
    const line = (k) => `キー（右向きのとき）　${out.slice(0, k).join("　")}`;
    while (n > 1 && width(line(n), 15) > W - 30) n -= 1;
    return out.length ? line(n) : "";
  }

  // ---- 描画の小物 ----
  let ctx = null;
  function txt(s, x, y, size, color, align = "center", weight = "bold", stroke = true) {
    ctx.font = `${weight} ${size}px "Noto Sans CJK JP", "IPAGothic", "IPAPGothic", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    if (stroke) {
      ctx.lineWidth = Math.max(3, size / 5);
      ctx.strokeStyle = "rgba(12, 6, 10, 0.9)";
      ctx.lineJoin = "round";
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  }
  function width(s, size, weight = "bold") {
    ctx.font = `${weight} ${size}px "Noto Sans CJK JP", "IPAGothic", "IPAPGothic", sans-serif`;
    return ctx.measureText(s).width;
  }
  function panel(x, y, w, h, a = 0.7) {
    ctx.fillStyle = `rgba(10, 5, 8, ${a})`;
    ctx.fillRect(x, y, w, h);
  }

  // 「A > B > SC2」の並び。now 番目を明るく。長いときは折り返す
  function drawChain(chain, now, y) {
    if (!chain || !chain.length) return y;
    const size = chain.length > 14 ? 15 : 18;
    const sep = "  >  ";
    const maxW = W - 330; // 左の連続技の数と、入力の履歴にかからないように
    const lines = [[]];
    let w = 0;
    chain.forEach((c, i) => {
      const cw = width(c, size) + (i ? width(sep, size) : 0);
      if (w + cw > maxW && lines[lines.length - 1].length) {
        lines.push([]);
        w = 0;
      }
      lines[lines.length - 1].push(i);
      w += cw;
    });
    lines.forEach((idx) => {
      const parts = idx.map((i, k) => ({ i, s: (k || idx[0] ? (k ? sep : "") : "") + chain[i], lead: k === 0 && idx[0] > 0 }));
      const full = parts.map((p) => (p.lead ? ">  " : "") + p.s).join("");
      let x = W / 2 - width(full, size) / 2;
      parts.forEach((p) => {
        const s = (p.lead ? ">  " : "") + p.s;
        const color = p.i === now ? "#ffe27a" : p.i < now ? "#9fe7ff" : "rgba(159, 231, 255, 0.55)";
        x += txt(s, x, y, size, color, "left");
      });
      y += size + 8;
    });
    return y;
  }

  // 押している入力（テンキーの数字とボタン）。右向き基準に直して出す
  function numpad(input, facing) {
    const fwd = facing === 1 ? B.RIGHT : B.LEFT;
    const back = facing === 1 ? B.LEFT : B.RIGHT;
    const f = input & fwd ? 1 : input & back ? -1 : 0;
    const v = input & B.JUMP ? 1 : input & B.DOWN ? -1 : 0;
    return String(5 + f + v * 3);
  }
  function buttonsOf(input) {
    const out = [];
    if (input & (B.LIGHT | B.THROW | B.BURST | B.SUPER1)) out.push("A");
    if (input & (B.MEDIUM | B.THROW | B.CANCEL | B.BURST | B.SUPER1 | B.SUPER3)) out.push("B");
    if (input & (B.HEAVY | B.CANCEL | B.BURST | B.SUPER3)) out.push("C");
    if (input & (B.SPECIAL | B.SUPER1 | B.SUPER3 | B.GAUGE_GUARD)) out.push("S");
    return out;
  }
  // 入力の履歴（格ゲーのトレーニングモードのような縦の並び）
  function drawHistory(hist, x, y) {
    const rows = hist.slice(-Math.max(3, Math.min(9, Math.floor((452 - y) / 24)))).reverse();
    panel(x - 6, y - 4, 128, rows.length * 24 + 8, 0.5);
    rows.forEach((r, i) => {
      const yy = y + 12 + i * 24;
      const a = i === 0 ? 1 : 0.75;
      txt(String(Math.min(r.n, 99)), x + 22, yy, 13, `rgba(243,234,216,${a * 0.8})`, "right", "normal", false);
      txt(r.dir, x + 40, yy, 17, `rgba(255,255,255,${a})`, "center");
      let bx = x + 58;
      for (const b of r.btn) {
        ctx.fillStyle = { A: "#5aa0ff", B: "#ffcc4d", C: "#ff6a4d", S: "#b98cff" }[b];
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(bx + 7, yy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        txt(b, bx + 7, yy + 1, 12, "#1a0e10", "center", "bold", false);
        bx += 20;
      }
    });
  }

  // 文字だけの画面
  function drawCard(card, k, total) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#2a1420");
    g.addColorStop(0.6, "#6e2c1c");
    g.addColorStop(1, "#1a0c0c");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255, 196, 120, 0.85)";
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.78, 90, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = "#140a0c";
    ctx.fillRect(0, H * 0.78, W, H);
    const fade = Math.min(1, k / 10, (total - k) / 10);
    ctx.globalAlpha = Math.max(0, fade);
    const lines = card.lines || [];
    let y = H / 2 - 70 - lines.length * 16;
    if (card.kicker) {
      txt(card.kicker, W / 2, y - 44, 18, "#ffd8a0", "center", "bold");
    }
    txt(card.title, W / 2, y, 40, "#f3ead8", "center", "bold");
    y += 46;
    if (card.sub) {
      txt(card.sub, W / 2, y, 20, "#ffe27a", "center", "bold");
      y += 40;
    }
    for (const l of lines) {
      txt(l, W / 2, y, 18, "rgba(243,234,216,0.95)", "center", "normal");
      y += 32;
    }
    ctx.globalAlpha = 1;
  }

  // ---- 場面を動かす ----
  function createStudio(canvas) {
    // canvas なし（node）なら描かずに計算だけ（確かめ用）
    ctx = canvas ? canvas.getContext("2d") : null;
    const renderer = canvas ? SF.renderer.createRenderer(canvas) : null;
    let scenes = [];
    let si = -1; // 今の場面
    let k = 0; // 場面の中のフレーム
    let st = null;
    let hist = [[], []];
    let chainAt = -1;
    let chainMarks = null; // コンボの手順の、何フレーム目に何番目を押すか
    let moveName = "";
    let moveNameLife = 0;
    let lastMove = "";
    let total = 0;
    let slowAt = 0;

    function load(list) {
      scenes = list;
      si = -1;
      k = 0;
      total = list.reduce((n, s) => n + s.frames * (s.slow || 1), 0);
      return total;
    }
    let events = [];
    let lastPose = [null, null];
    let maxCombo = [0, 0];
    function report() {
      const sc = scenes[si];
      if (!sc || sc.card) return;
      const hp = st.fighters.map((f) => `${f.health}/${CHARACTERS[f.charId].health}`);
      console.log(`■ ${sc.title || sc.log || ""}  combo受け ${maxCombo.join("/")}  hp ${hp.join(" ")}  gauge ${st.fighters.map((f) => (f.gauge / G.GAUGE_FULL).toFixed(2)).join("/")}\n   ${events.join("  ")}`);
    }
    function begin(sc) {
      events = [];
      lastPose = [null, null];
      maxCombo = [0, 0];
      if (sc.card) return;
      if (sc.make) st = sc.make();
      else if (!sc.keep || !st) {
        st = G.createGame(1, sc.chars, { intro: false, training: true });
        if (sc.setup) sc.setup(st);
      }
      slowAt = 0;
      hist = [[], []];
      chainAt = -1;
      chainMarks = sc.marks || null;
      moveName = "";
      moveNameLife = 0;
      lastMove = "";
      if (sc.init) sc.init(st);
    }
    // 1フレーム（1/60秒）進めて描く
    function tick() {
      if (si < 0 || k >= scenes[si].frames) {
        if (si >= 0) report();
        si += 1;
        k = 0;
        if (si >= scenes.length) return false;
        begin(scenes[si]);
      }
      const sc = scenes[si];
      if (sc.card) {
        if (ctx) drawCard(sc.card, k, sc.frames);
        k += 1;
        return true;
      }
      // slow：n なら、ゲームを n 回に1回だけ進める（ゆっくり再生）。frames はゲームのフレーム数のまま
      if (sc.slow > 1) {
        slowAt += 1;
        if (slowAt % sc.slow !== 1) {
          if (ctx) draw(sc, k - 1);
          return true;
        }
      }
      const t = k;
      const ins = [sc.p1, sc.p2].map((p, i) => (p ? p(t, st.fighters[i], st) : 0));
      if (sc.before) sc.before(st, t);
      G.step(st, ins);
      if (sc.after) sc.after(st, t);
      // 確かめ用の記録（record.js --log で出す）
      st.fighters.forEach((f, i) => {
        const key = `${f.pose}|${f.move || ""}`;
        if (key !== lastPose[i]) {
          const m = f.move && CHARACTERS[f.charId].moves[f.move];
          if (f.move && (!lastPose[i] || !lastPose[i].endsWith("|" + f.move))) events.push(`${t}:P${i + 1}${f.onGround ? "" : "J"} ${m ? m.name : f.move}`);
          if (["block", "hit", "thrown", "tech", "launch", "down", "airHit", "guardStand", "guardCrouch", "backstep", "jump"].includes(f.pose) && !(lastPose[i] || "").startsWith(f.pose + "|")) events.push(`${t}:P${i + 1} ${f.pose}`);
          lastPose[i] = key;
        }
        if (f.combo > 1 && f.combo > (maxCombo[i] || 0)) maxCombo[i] = f.combo;
      });
      if (st.effects.some((e) => e.kind === "text" && e.counter && e.life >= 44)) events.push(`${t}:CH`);
      // 入力の履歴
      ins.forEach((v, i) => {
        const f = st.fighters[i];
        const row = { dir: numpad(v, f.facing), btn: buttonsOf(v) };
        const h = hist[i];
        const last = h[h.length - 1];
        if (last && last.dir === row.dir && last.btn.join() === row.btn.join()) last.n += 1;
        else h.push({ ...row, n: 1 });
      });
      if (chainMarks) while (chainAt + 1 < chainMarks.length && chainMarks[chainAt + 1] <= t) chainAt += 1;
      // 今出ている技の名前
      const who = st.fighters[sc.nameOf === undefined ? 0 : sc.nameOf];
      if (who.move && who.move !== lastMove && CHARACTERS[who.charId].moves[who.move]) {
        moveName = CHARACTERS[who.charId].moves[who.move].name;
        moveNameLife = 70;
      }
      lastMove = who.move || "";
      if (moveNameLife > 0) moveNameLife -= 1;
      if (ctx) draw(sc, t);
      k += 1;
      return true;
    }

    function draw(sc, t) {
      renderer.draw(st, { sideLabels: sc.sideLabels || ["", ""], training: false, showBoxes: false, overlay: null, input: 0 });
      // 下の「Esc：一時停止…」を隠す
      ctx.fillStyle = "#1d1214";
      ctx.fillRect(0, H - 30, W, 30);
      // 上の字幕
      let y = 104;
      if (sc.title) {
        txt(sc.title, W / 2, y, 24, "#ffe27a");
        y += 32;
      }
      if (sc.sub) {
        const subs = Array.isArray(sc.sub) ? sc.sub : [sc.sub];
        for (const s of subs) {
          txt(s, W / 2, y, 17, "#f3ead8");
          y += 26;
        }
      }
      y = drawChain(sc.chain, sc.marks ? chainAt : sc.chainNow ? sc.chainNow(t, st) : -1, y + 4);
      // 下の帯：キーと説明
      const keys = sc.keys !== undefined ? sc.keys : sc.chain ? keyLine(sc.chain) : "";
      if (keys) txt(keys, W / 2, H - 15, 15, "#ffd8a0", "center", "bold", false);
      // 入力の履歴（左）。相手も見せる場面は右にも
      const hy = Math.max(196, y + 4);
      if (sc.history !== false) drawHistory(hist[0], 14, hy);
      if (sc.history2) drawHistory(hist[1], W - 136, hy);
      // 技の名前（今出た技）
      if (sc.showName !== false && moveNameLife > 0 && moveName) {
        const f = st.fighters[sc.nameOf === undefined ? 0 : sc.nameOf];
        const x = Math.max(80, Math.min(W - 80, f.x / S));
        ctx.globalAlpha = Math.min(1, moveNameLife / 12);
        txt(moveName, x, 438, 16, "#ffffff");
        ctx.globalAlpha = 1;
      }
      if (sc.draw) sc.draw(ctx, st, t, { txt, panel });
    }

    return { load, tick, get state() { return st; } };
  }

  SF.studio = { createStudio, track, comboTrack, notation, parse, toInput, keysOf };
})(globalThis);

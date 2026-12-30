// スマホ・タブレットの画面ボタン。スマホでは自分で戦う操作はむずかしいので、CPU同士の対戦（観戦）を見るためのもの。
// メニュー・資料・一時停止では、左の方向と A（決定）・B（もどる）を出し、矢印キー・Enter・Esc を押したことにする（キーボードと同じ道を通る）。
// 試合中は左上の一時停止ボタンだけを出す。試合の入力（read）はいつも 0（戦うボタンはない）。
(function (root) {
  const SF = (root.SF = root.SF || {});

  // 右側のボタン。menu＝押したことにするキー
  const BUTTONS = [
    { id: "A", label: "A", menu: "Enter", menuLabel: "決定" },
    { id: "B", label: "B", menu: "Escape", menuLabel: "もどる" },
  ];

  const isTouchDevice = () => (root.matchMedia && root.matchMedia("(pointer: coarse)").matches) || "ontouchstart" in root;

  // opts.fighting()：今が試合の操作中か（一時停止やメニューでないか）
  function createTouch(opts) {
    const doc = root.document;
    const layer = doc.createElement("div");
    layer.id = "touch";
    layer.innerHTML = `
      <div class="t-pad">${[["8", "▲"], ["4", "◀"], ["6", "▶"], ["2", "▼"]].map(([n, a]) => `<div class="t-key t-key${n}" data-n="${n}">${a}</div>`).join("")}</div>
      <button class="t-pause" type="button" aria-label="一時停止">II</button>
      <div class="t-buttons">${BUTTONS.map((b) => `<div class="t-btn t-${b.id}${b.small ? " t-small" : ""}" data-id="${b.id}"><span>${b.label}</span>${b.menuLabel ? `<small>${b.menuLabel}</small>` : ""}</div>`).join("")}</div>
      <div class="t-rotate">スマホを横にしてください</div>`;
    doc.body.appendChild(layer);
    const pad = layer.querySelector(".t-pad");
    const els = {};
    layer.querySelectorAll(".t-btn").forEach((el) => (els[el.dataset.id] = el));

    let enabled = false;
    function enable() {
      if (enabled) return;
      enabled = true;
      doc.body.classList.add("touch-on");
    }
    if (isTouchDevice()) enable();
    root.addEventListener("touchstart", enable, { passive: true });

    // ---- 指ごとの状態 ----
    // 方向の指：{ kind: "pad", x, y }（方向は dir に入る）。ボタンの指：{ kind: "btn", ids: [...] }
    const fingers = new Map();
    let dir = { x: 0, y: 0 }; // x：-1 左 / 1 右、y：-1 上 / 1 下（画面の向き。前・後ろは計算部分が向きで決める）
    let mode = "battle"; // "battle"（一時停止ボタンだけ）か "menu"（方向と A・B）

    // 十字キー（テンキーの並び：8＝上、4＝左、6＝右、2＝下）。3×3のマスのどこを押しているかで決める。
    // 角と真ん中は何も押していない（斜めはメニューで使わないので、押しまちがいを防ぐ）
    function padDir(e) {
      const r = pad.getBoundingClientRect();
      const col = Math.floor(((e.clientX - r.left) / r.width) * 3);
      const row = Math.floor(((e.clientY - r.top) / r.height) * 3);
      const n = { "1,0": "8", "0,1": "4", "2,1": "6", "1,2": "2" }[`${col},${row}`];
      pad.querySelectorAll(".t-key").forEach((k) => k.classList.toggle("on", k.dataset.n === n));
      return { 8: { x: 0, y: -1 }, 4: { x: -1, y: 0 }, 6: { x: 1, y: 0 }, 2: { x: 0, y: 1 } }[n] || { x: 0, y: 0 };
    }

    // 指の下にあるボタン。2つのボタンの間（両方の端から少しの所）なら両方
    function buttonsAt(x, y) {
      const hit = [];
      let best = null;
      let bestD = Infinity;
      for (const b of BUTTONS) {
        const el = els[b.id];
        if (el.offsetParent === null) continue; // 隠れているボタン
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const d = Math.hypot(x - cx, y - cy) / (r.width / 2);
        if (d < bestD) {
          bestD = d;
          best = b.id;
        }
        if (d <= 1.0) hit.push({ id: b.id, d });
      }
      if (hit.length >= 2) {
        hit.sort((p, q) => p.d - q.d);
        // 2つ目のボタンにもしっかりかかっているときだけ両方（端に少しかかっただけなら近い方だけ）
        if (hit[1].d < 0.95 && hit[0].d > 0.55) return [hit[0].id, hit[1].id];
        return [hit[0].id];
      }
      if (hit.length === 1) return [hit[0].id];
      return bestD <= 1.25 ? [best] : [];
    }

    // ---- メニューのときは、キーを押したことにする ----
    function sendKey(code, repeat) {
      const ev = new KeyboardEvent("keydown", { code, key: code, repeat: !!repeat, bubbles: true, cancelable: true });
      root.dispatchEvent(ev);
      root.dispatchEvent(new KeyboardEvent("keyup", { code, key: code, bubbles: true }));
    }
    let menuRepeat = null;
    function menuDir(d) {
      if (menuRepeat) clearInterval(menuRepeat.timer), clearTimeout(menuRepeat.wait);
      menuRepeat = null;
      // 上下を優先（斜めは上下として扱う）
      const code = d.y < 0 ? "ArrowUp" : d.y > 0 ? "ArrowDown" : d.x < 0 ? "ArrowLeft" : d.x > 0 ? "ArrowRight" : null;
      if (!code) return;
      sendKey(code, false);
      // 押しっぱなしで、くり返し動く
      const rep = { code };
      rep.wait = setTimeout(() => (rep.timer = setInterval(() => sendKey(code, true), 110)), 380);
      menuRepeat = rep;
    }

    function refreshPressed() {
      const on = new Set();
      for (const f of fingers.values()) if (f.kind === "btn") f.ids.forEach((id) => on.add(id));
      for (const b of BUTTONS) els[b.id].classList.toggle("on", on.has(b.id));
      return on;
    }

    function onDown(e) {
      if (!enabled) return;
      const t = e.target;
      if (t.closest && t.closest(".t-pause")) return; // 一時停止はクリックで受ける
      if (pad.contains(t)) {
        e.preventDefault();
        pad.setPointerCapture && pad.setPointerCapture(e.pointerId);
        const f = { kind: "pad" };
        fingers.set(e.pointerId, f);
        const d = padDir(e);
        setDir(d);
        return;
      }
      if (t.closest && t.closest(".t-buttons")) {
        e.preventDefault();
        const ids = buttonsAt(e.clientX, e.clientY);
        fingers.set(e.pointerId, { kind: "btn", ids });
        pressButtons(ids, []);
      }
    }
    function onMove(e) {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      e.preventDefault();
      if (f.kind === "pad") setDir(padDir(e));
      else {
        const ids = buttonsAt(e.clientX, e.clientY);
        if (ids.join() !== f.ids.join()) {
          const old = f.ids;
          f.ids = ids;
          pressButtons(ids, old);
        }
      }
    }
    function onUp(e) {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      fingers.delete(e.pointerId);
      if (f.kind === "pad") {
        pad.querySelectorAll(".t-key").forEach((k) => k.classList.remove("on"));
        setDir({ x: 0, y: 0 });
      } else refreshPressed();
    }

    function setDir(d) {
      if (d.x === dir.x && d.y === dir.y) return;
      dir = d;
      pad.dataset.dir = `${d.x},${d.y}`;
      if (mode === "menu") menuDir(d);
    }
    function pressButtons(ids, old) {
      refreshPressed();
      const fresh = ids.filter((id) => !old.includes(id));
      if (mode !== "menu") return;
      for (const id of fresh) sendKey(BUTTONS.find((x) => x.id === id).menu, false);
    }

    layer.addEventListener("pointerdown", onDown);
    root.addEventListener("pointermove", onMove, { passive: false });
    root.addEventListener("pointerup", onUp);
    root.addEventListener("pointercancel", onUp);
    // 長押しのメニューや、画面の拡大・スクロールを出さない
    layer.addEventListener("contextmenu", (e) => e.preventDefault());
    layer.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
    layer.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
    layer.querySelector(".t-pause").addEventListener("click", () => sendKey("Escape", false));
    layer.querySelector(".t-pause").addEventListener("touchend", (e) => {
      e.preventDefault();
      sendKey("Escape", false);
    });

    function releaseAll() {
      fingers.clear();
      dir = { x: 0, y: 0 };
      pad.querySelectorAll(".t-key").forEach((k) => k.classList.remove("on"));
      refreshPressed();
      if (menuRepeat) clearInterval(menuRepeat.timer), clearTimeout(menuRepeat.wait);
      menuRepeat = null;
    }
    root.addEventListener("blur", releaseAll);
    doc.addEventListener("visibilitychange", () => doc.hidden && releaseAll());

    return {
      get enabled() {
        return enabled;
      },
      // 毎フレーム呼ぶ。メニューか試合かで、ボタンの役目と見た目を切り替える
      setMode(next) {
        if (next === mode) return;
        mode = next;
        layer.dataset.mode = mode;
        // 切り替わった瞬間に押していたものは、次のモードへ持ち越さない
        releaseAll();
      },
      // 試合の入力。戦うボタンはないので、いつも何も押していない
      read() {
        return 0;
      },
    };
  }

  SF.touch = { createTouch, BUTTONS };
})(globalThis);

// 連続技・セットプレイ探しの道具（src/core/combo.js・setplay.js）が、正しく調べているか確かめる（éclair さんのレビューの13〜17）。
// 使い方: node tools/search-check.js
const assert = require("node:assert");
for (const f of ["constants", "rng", "input", "characters", "game", "combo", "combo-data", "setplay"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const { BUTTON: B } = SF.input;
const G = SF.game;
const K = SF.combo;
const P = SF.setplay;
const FULL = G.GAUGE_FULL;
const CHARS = ["soma", "gou4", "genma4"];

const failed = [];
const check = (name, fn) => {
  try {
    console.log(`OK ${name}${fn()}`);
  } catch (e) {
    failed.push(name);
    console.log(`NG ${name}: ${e.message.split("\n")[0]}`);
  }
};
// 描画だけのもの（effects）を除いて、状態を文字にする
const text = (st) => JSON.stringify({ ...st, effects: 0 });

// 13. コピーを進めても、元の状態は少しも変わらず、同じ入力なら元と同じように進む
check("状態のコピー", () => {
  const rng = SF.rng.createRng(3);
  const R = (n) => SF.rng.nextInt(rng, n);
  const buttons = Object.values(B);
  const seen = new Set();
  let copies = 0;
  for (let g = 0; g < 36; g++) {
    const st = G.createGame(g + 1, g >= 33 ? ["genma4", "genma4"] : [CHARS[g % 3], CHARS[Math.floor(g / 3) % 3]], { intro: false, training: true });
    let keys = [0, 0];
    if (g >= 33) {
      // 闇柱・極（ゲンマ）で相手を縛っているところから
      st.fighters[1 - (g % 2)].x = st.fighters[g % 2].x + (g % 2 ? -60 : 60) * SF.constants.SCALE;
      for (let i = 0; i < 40 && !st.fighters.some((f) => f.hold); i++) G.step(st, g % 2 ? [0, i ? 0 : B.SPECIAL | B.DOWN | B.HEAVY] : [i ? 0 : B.SPECIAL | B.DOWN | B.HEAVY, 0]);
    }
    for (let i = 0; i < 900; i++) {
      if (i % 6 === 0) keys = [0, 1].map(() => buttons[R(buttons.length)] | (R(2) ? buttons[R(buttons.length)] : 0));
      for (const f of st.fighters) f.gauge = 3 * FULL;
      if (i % 25 === 0) {
        const before = text(st);
        const [c, e] = [K.cloneState(st), K.cloneState(st)];
        for (const f of st.fighters) for (const k in f) if (f[k] && typeof f[k] === "object") seen.add(k);
        for (let k = 0; k < 12; k++) G.step(c, k < 3 ? keys : [0, 0]);
        assert.strictEqual(text(st), before, "コピーを進めたら元が変わった");
        for (let k = 0; k < 12; k++) G.step(e, k < 3 ? keys : [0, 0]);
        assert.strictEqual(text(e), text(c), "同じコピーから違う結果になった");
        copies += 1;
      }
      G.step(st, i % 6 < 3 ? keys : [0, 0]);
    }
  }
  for (const k of ["gates", "echo", "hold", "cancelling", "grab", "warpTo"]) assert.ok(seen.has(k), `${k} がある場面を試せていない`);
  return `：${copies}回コピーして、元は変わらない（${[...seen].sort().join("・")}）`;
});

// 14. 3ゲージ技が始まってすぐの状態から調べる
check("3ゲージ技の始まり", () => {
  const left = CHARS.map((char) => {
    const st = K.start({ chars: [char, char], starter: "light", place: "mid", gauge: 0, echo: true });
    const a = st.fighters[0];
    const timer = a.echo ? a.echo.timer : a.kongo || a.gates.timer;
    assert.ok(timer >= 340, `${char} の残りが ${timer}F`);
    assert.strictEqual(st.projectiles.length, 0, `${char} の弾がもう飛んでいる`);
    return timer;
  });
  return `：残り ${left.join("・")}F から、弾のない状態で始める`;
});

// 15. 1ゲージないとキャンセルを試さない。押しても出なかったものを、手順に入れない
check("出ないキャンセル", () => {
  const at = (gauge) => {
    const setup = { chars: ["soma", "soma"], starter: "medium", place: "mid", gauge };
    const st = K.start(setup);
    let t = 0;
    for (; t < 40 && !st.fighters[1].combo; t++) G.step(st, [K.inputAt(K.STARTERS.medium.steps, t, st.fighters[0]), 0]);
    return { st, t, steps: K.STARTERS.medium.steps, waited: 0 };
  };
  const cost = SF.characters.BATTLE.cancel.cost;
  for (const [bars, ok] of [[cost - 0.4, false], [cost, true]]) {
    const n = at(bars * FULL);
    assert.strictEqual(K.choices(n.st).includes("x"), ok, `${bars}本でキャンセルを試す・試さないが逆`);
    assert.strictEqual(!!K.expand(n, "x"), ok, `${bars}本のキャンセルの結果が逆`);
  }
  // 空中では、出なかったキャンセルも「出た」ことになっていた
  const air = at(0);
  for (let i = 0; i < 40; i++) G.step(air.st, [0, 0]);
  const f = air.st.fighters[0];
  Object.assign(f, { onGround: false, pose: G.POSE.JUMP, y: f.y - 200 * SF.constants.SCALE, vy: 0, gauge: 0.6 * FULL });
  Object.assign(air.st.fighters[1], { combo: 1, pose: G.POSE.HIT, stun: 80 });
  assert.strictEqual(K.expand(air, "xf"), null, "空中で出なかったキャンセルが手順に入る");
  return `：${cost}本ないと試さず、出なかったものは手順に入らない`;
});

// 16. セットプレイの判定：相打ち・対空・キャラごとの反撃・ゲージガード
check("セットプレイの得点", () => {
  const values = { me: { light: 200, antiAir: 300 }, opp: { light: 200 } };
  const hit = (move, air = false) => ({ move, counter: false, air });
  const none = { chip: 0, spent: 0 };
  const s = (r) => P.score(["soma", "soma"], { ...none, ...r }, values);
  assert.strictEqual(s({ by: 0, hit: hit("standLight") }), 200);
  assert.strictEqual(s({ by: 0, hit: hit("standLight", true) }), 30, "空中の相手に、地上の連続技の点が付く");
  assert.strictEqual(s({ by: 0, hit: hit("riseLight", true) }), 300);
  assert.strictEqual(s({ by: 2, hit: hit("standLight"), hurt: hit("standMedium") }), 30 - 60, "相打ちが攻めの勝ちになる");
  assert.ok(s({ by: -1, spent: 1 }) > 0, "相手がゲージを使わされた分が入らない");
  // 本当に相打ちになる場面が、相打ちと判定される
  let trades = 0;
  for (const char of CHARS) {
    const sit = P.wakeup({ chars: [char, char], where: "mid", gap: 56 });
    for (let at = -12; at < 12; at++) if (P.duel(sit, { steps: [{ at, act: "nLight" }] }, P.DEFENCES.mash, false, 0).by === 2) trades += 1;
  }
  assert.ok(trades > 0, "相打ちの場面がない");
  // 反撃は、そのキャラの発生と届く距離で決める（ゴウの立ち中は12F、立ち弱は8F）
  const me = (charId, x) => ({ charId, x: x * SF.constants.SCALE });
  assert.strictEqual(K.punishButton(me("soma", 0), me("soma", 80), 9), B.MEDIUM);
  assert.strictEqual(K.punishButton(me("gou4", 0), me("soma", 80), 9), B.LIGHT);
  assert.strictEqual(K.punishButton(me("gou4", 0), me("soma", 80), 6), 0);
  // ゴウのB（頭突き）はしゃがんだ相手の上を通るので、しゃがんだ相手への反撃には使わない（ver 0.17.5）
  assert.strictEqual(K.punishButton(me("gou4", 0), me("gou4", 80), 13), B.MEDIUM);
  assert.strictEqual(K.punishButton(me("gou4", 0), { ...me("gou4", 80), crouching: true }, 13), B.LIGHT);
  const sit = P.wakeup({ chars: ["soma", "soma"], where: "mid", gap: 72 });
  const r = P.duel(sit, { steps: [{ at: -7, act: "nMedium" }] }, P.DEFENCES.gaugeGuard, false, 0);
  assert.ok(r.by !== 0 && r.spent > 0, `ゲージガードがゲージを使っていない ${JSON.stringify(r)}`);
  // 跳びを見てからの対空が、遅い飛び込みに勝つ
  const wins = CHARS.filter((char) => {
    const s0 = P.wakeup({ chars: [char, char], where: "mid", gap: 140 });
    return [18, 22, 26].some((h) => P.duel(s0, { steps: [{ at: 0, act: "jumpF" }, { at: h, act: "nHeavy" }] }, P.DEFENCES.antiAir, true, 0).by === 1);
  });
  assert.deepStrictEqual(wins, CHARS, "対空が勝たない");
  return `：相打ち（${trades}通り）・空中の相手・使ったゲージを数え、反撃はキャラごとの発生で決める`;
});

// 17. 浮遊（ゲンマ）を試せる。探したときと、手順どおりに押したときで同じになる
check("浮遊", () => {
  const setup = { chars: ["genma4", "genma4"], starter: "jumpin", place: "mid", gauge: 0 };
  const st = K.start(setup);
  Object.assign(st.fighters[0], { onGround: false, pose: G.POSE.JUMP, y: st.fighters[0].y - 100 * SF.constants.SCALE, vy: 0, floatLeft: 40 });
  assert.ok(K.choices(st).includes("float") && !K.choices(K.start({ ...setup, chars: ["soma", "soma"] })).includes("float"));
  const steps = [{ t: 0, act: "floatF" }, { t: 6, act: "nLight" }, { t: 20, act: "floatEnd" }];
  let used = 0;
  let x = 0;
  for (let t = 0; t < 24; t++) {
    const f = st.fighters[0];
    G.step(st, [K.inputAt(steps, t, f), 0]);
    if (t === 5) x = f.x;
    if (f.floating) used += 1;
    if (t === 7) assert.strictEqual(f.move, "airLight", "浮いたまま攻撃が出ない");
  }
  assert.ok(used >= 18 && used <= 21, `浮いていたのは ${used}F`);
  assert.ok(x > 315 * SF.constants.SCALE, "前へ動かない");
  return `：${used}F 浮いたまま前へ動いて攻撃でき、やめると落ちる`;
});

if (failed.length) process.exit(1);

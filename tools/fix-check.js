// ver 0.17.3 で直した不具合が戻っていないか確かめる（éclair さんのレビューの重大バグ1〜5）。
// 使い方: node tools/fix-check.js
const assert = require("node:assert");
for (const f of ["constants", "rng", "input", "characters", "game", "dummy"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const { BUTTON: B } = SF.input;
const G = SF.game;
const { POSE } = G;
const S = SF.constants.SCALE;
const CH = SF.characters.CHARACTERS;

const near = (chars, gap) => {
  const st = G.createGame(1, chars, { intro: false });
  const [a, d] = st.fighters;
  d.x = a.x + gap * S;
  return st;
};

const failed = [];
const check = (name, fn) => {
  try {
    fn();
  } catch (e) {
    failed.push(name);
    console.log(`NG ${name}: ${e.message.split("\n")[0]}`);
  }
};

// 1. 闇柱・極で縛られている間にバーストしても、浮いたままにならず着地する
check("縛り中のバースト", () => {
  const st = near(["genma4", "soma"], 90);
  const [a, d] = st.fighters;
  a.gauge = 3 * G.GAUGE_FULL;
  for (let i = 0; i < 200 && !d.hold; i++) G.step(st, [i === 0 ? B.SPECIAL | B.DOWN | B.HEAVY : 0, 0]);
  assert.ok(d.hold, "闇柱・極で縛れない");
  d.gauge = 3 * G.GAUGE_FULL;
  for (let i = 0; i < 60 && d.move !== "burst"; i++) G.step(st, [0, i % 2 ? 0 : B.BURST]);
  assert.strictEqual(d.move, "burst", "縛られている間にバーストが出ない");
  assert.ok(!d.hold, "バーストしても縛りが残る");
  let top = d.y;
  for (let i = 0; i < 300; i++) {
    G.step(st, [0, 0]);
    top = Math.min(top, d.y);
  }
  assert.ok(d.onGround && !d.hold, "バーストのあと着地しない");
  assert.ok(top > -200 * S, "バーストのあと上へ飛んでいく");
  console.log("OK 縛られている間のバースト: 縛りが解けて、ふつうに着地する");
});
// 2. 踏ん張り（アーマー）で重環掌を受けても、合計が重環掌の総ダメージを超えない
check("踏ん張りと重環掌", () => {
  const total = CH.soma.moves.super1.hits.reduce((s, h) => s + h.damage, 0);
  for (let t = 0; t < 40; t++) {
    const st = near(["soma", "gou4"], 70);
    const [a, d] = st.fighters;
    a.gauge = 3 * G.GAUGE_FULL;
    const hp = d.health;
    for (let i = 0; i < 160; i++) {
      G.step(st, [i === 0 ? B.SUPER1 : 0, i === t ? B.HEAVY : 0]);
    }
    assert.ok(hp - d.health <= total, `踏ん張りで重環掌が ${hp - d.health} 入った（総ダメージは ${total}）`);
  }
  console.log(`OK 踏ん張りと重環掌: どのタイミングでも合計 ${total} 以下`);
});
// 3. バーストは、範囲の外にある相手の飛び道具を消さない
check("バーストと遠くの飛び道具", () => {
  const st = near(["soma", "genma4"], 560);
  const [a, d] = st.fighters;
  for (let i = 0; i < 40 && !st.projectiles.length; i++) G.step(st, [0, i === 0 ? B.SPECIAL | B.LIGHT : 0]);
  assert.ok(st.projectiles.length, "異空間弾が出ない");
  a.gauge = 3 * G.GAUGE_FULL;
  a.pose = POSE.HIT;
  a.stun = 30;
  const p = st.projectiles[0];
  for (let i = 0; i < 60 && a.move !== "burst"; i++) G.step(st, [i % 2 ? 0 : B.BURST, 0]);
  assert.strictEqual(a.move, "burst", "バーストが出ない");
  for (let i = 0; i < 30 && a.move === "burst"; i++) {
    G.step(st, [0, 0]);
    if (Math.abs(p.x - a.x) / S > 250) assert.ok(!p.dead, "遠くの飛び道具がバーストで消えた");
  }
  console.log("OK バースト: 範囲の外の飛び道具は消えない");
});
// 4. 影重ねの影の空中技も、対空無敵（airInvincible）の技には当たらない
check("影の空中技と対空無敵", () => {
  // 当たり判定の関数だけを、影の姿を作って確かめる
  const st = near(["soma", "gou4"], 60);
  const [a, d] = st.fighters;
  const def = CH.gou4.moves.liftLight;
  d.move = "liftLight";
  d.moveFrame = 1;
  const e = { ...a, onGround: false, y: a.y - 80 * S, move: "airLight", moveFrame: CH.soma.moves.airLight.startup, moveHit: false, echo: null, clone: null, cloneOf: 0, echoKey: "x" };
  a.echo = { timer: 100, trail: [], now: e, seq: 0, hit: "", lastMove: null, lastFrame: 0 };
  const hp = d.health;
  G.step(st, [0, 0]);
  assert.ok(def.airInvincible >= 1, "つかみ上げ・速に対空無敵がない");
  assert.strictEqual(d.health, hp, "影の空中技が対空無敵の技に当たった");
  console.log("OK 影重ね: 影の空中技も対空無敵の技には当たらない");
});
// 5. 練習相手のガード系モードは、飛んでくる飛び道具もガードする
check("練習相手のガード", () => {
  for (const mode of ["guardStand", "guardCrouch", "guardTech"]) {
    const st = near(["soma", "gou4"], 400);
    const [a, d] = st.fighters;
    const dm = SF.dummy.createDummy();
    dm.mode = SF.dummy.MODES.findIndex((m) => m.id === mode);
    const hp = d.health;
    let shot = false;
    let blocked = false;
    for (let i = 0; i < 150; i++) {
      G.step(st, [i === 0 ? B.SPECIAL | B.LIGHT : 0, SF.dummy.input(dm, st, 1)]);
      if (st.projectiles.length) shot = true;
      if (d.pose === POSE.BLOCK) blocked = true;
    }
    assert.ok(shot, "ソウマの環気・緩が出ない");
    assert.ok(blocked && hp - d.health < CH.soma.moves.shotLight.damage, `練習相手（${mode}）が飛び道具をガードしない`);
  }
  console.log("OK 練習相手: ガード系のモードで飛び道具をガードする");
});
if (failed.length) process.exit(1);

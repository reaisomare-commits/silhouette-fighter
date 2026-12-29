// 確認版の調整案（src/core/characters.js の BATTLE の「確認版の調整案」）の動きを確かめる。
// 使い方: node tools/tuning-check.js
const assert = require("node:assert");
for (const f of ["constants", "rng", "input", "characters", "game"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const { BUTTON: B } = SF.input;
const G = SF.game;
const { POSE } = G;
const BATTLE = SF.characters.BATTLE;
const S = SF.constants.SCALE;
BATTLE.preJump = 3;
BATTLE.wakeupAct = true;

const near = (chars, gap) => {
  const st = G.createGame(1, chars, { intro: false });
  const [a, d] = st.fighters;
  d.x = a.x + gap * S;
  return st;
};

// 1. 踏み切り：押したフレームから3Fは地上で立ち、4F目に跳ぶ
for (const id of ["soma", "gou4", "genma4"]) {
  const st = near([id, id], 300);
  const f = st.fighters[0];
  const ground = [];
  for (let i = 0; i < 5; i++) {
    G.step(st, [i === 0 ? B.JUMP | B.RIGHT : B.RIGHT, 0]);
    ground.push(f.onGround && f.pose === POSE.STAND);
  }
  assert.deepStrictEqual(ground, [true, true, true, false, false], `${id}: 踏み切りが3Fでない`);
  assert.ok(f.vx > 0, `${id}: 前ジャンプにならない`);
}
console.log("OK 踏み切り: ソウマ・ゴウ・ゲンマとも、押してから3Fは地上で立ち、4F目に跳ぶ（方向も残る）");

// 2. 踏み切りの間は投げられる。投げ抜けもできる
function throwDuringPreJump(tech) {
  for (let t = 0; t < 12; t++) {
    const st = near(["soma", "soma"], 50);
    const [a, d] = st.fighters;
    let caught = false;
    let caughtPre = false;
    for (let i = 0; i < 60; i++) {
      const di = i === 8 ? B.JUMP : tech && caught ? B.THROW : 0;
      const wasPre = d.preJump > 0;
      G.step(st, [i === t ? B.THROW : 0, di]);
      if (d.pose === POSE.THROWN && !caught) {
        caught = true;
        caughtPre = wasPre;
        if (!wasPre) break;
      }
    }
    if (caughtPre) return { st, a, d };
  }
  return null;
}
{
  const r = throwDuringPreJump(false);
  assert.ok(r, "踏み切りの間に投げが決まらない");
  assert.ok(r.d.health < SF.characters.CHARACTERS.soma.health, "投げのダメージが入らない");
  const t = throwDuringPreJump(true);
  assert.ok(t, "踏み切りの間に投げが決まらない（投げ抜け）");
  assert.strictEqual(t.d.health, SF.characters.CHARACTERS.soma.health, "踏み切りの間の投げを投げ抜けできない");
}
console.log("OK 踏み切り中の投げ: 踏み切りの間は投げが決まり、投げ抜けもできる");

// 3. 踏み切りの間は地上の立ち状態：しゃがみ弱（下段）が当たり、ガードはできない。当たったらジャンプは出ない
{
  let hitPre = false;
  for (let t = 0; t < 12 && !hitPre; t++) {
    const st = near(["soma", "soma"], 60);
    const [a, d] = st.fighters;
    const back = d.facing === 1 ? B.LEFT : B.RIGHT;
    for (let i = 0; i < 40; i++) {
      const pre = d.preJump > 0;
      G.step(st, [i === t ? B.DOWN | B.LIGHT : 0, i === 8 ? B.JUMP | back : back | B.DOWN]);
      if (d.pose === POSE.HIT && pre) {
        hitPre = true;
        for (let k = 0; k < 30; k++) G.step(st, [0, 0]);
        assert.ok(d.onGround, "踏み切り中に攻撃を受けたのに跳んだ");
        break;
      }
      if (d.pose === POSE.HIT || d.pose === POSE.BLOCK) break;
    }
  }
  assert.ok(hitPre, "踏み切りの間に下段が当たらない");
}
console.log("OK 踏み切り中の攻撃: 下段が当たり、そのあとジャンプは出ない");

// 4. 起き上がり：起き上がったフレームに無敵技が出る
for (const [id, act] of [["soma", B.SPECIAL | B.DOWN | B.LIGHT], ["genma4", B.SPECIAL | B.DOWN | B.LIGHT]]) {
  const st = near([id, id], 200);
  const d = st.fighters[1];
  Object.assign(d, { pose: POSE.DOWN, downTimer: 10, downFrame: 1 });
  let wokeMove = null;
  for (let i = 0; i < 12; i++) {
    const wasDown = d.pose === POSE.DOWN;
    G.step(st, [0, i === 8 ? act : 0]);
    if (wasDown && d.pose !== POSE.DOWN) wokeMove = d.move;
  }
  assert.ok(wokeMove && /^(rise|pillar)/.test(wokeMove), `${id}: 起き上がったフレームに無敵技が出ない（${wokeMove}）`);
}
console.log("OK 起き上がり: 起き上がったフレームに無敵技が出る");

// 5. 地上で空中攻撃を3発受けたら、3発目でダウン（低く浮く）。
//    飛び込み強（1発目）→ 着地して前ジャンプ → 上りの空中弱（2発目）→ 空中強（3発目）。ver 0.16.0 では、これがくり返せた
{
  require("../src/core/combo.js");
  const K = SF.combo;
  BATTLE.airGroundDown = 3;
  BATTLE.preJump = 0;
  const st = G.createGame(1, ["genma4", "genma4"], { intro: false, training: true });
  const [a, d] = st.fighters;
  d.x = 480 * S;
  a.x = (480 - 175) * S;
  const open = [{ t: 2, act: "jumpF" }, { t: 32, act: "nHeavy" }];
  const memo = {};
  for (let t = 0; t < 120 && !(d.combo > 0 && a.onGround && G.isFree(a) && a.landingTimer === 0 && st.hitstop === 0); t++) G.step(st, [K.inputAt(open, t, a, memo), 0]);
  assert.strictEqual(d.combo, 1, "飛び込み強が当たらない");
  const steps = [{ t: 0, act: "jumpF" }, { t: 1, act: "nLight" }, { t: 18, act: "nHeavy" }];
  const memo2 = {};
  let t = 0;
  const poses = [];
  for (let n = 0; n < 200; n++) {
    const frozen = st.hitstop > 0;
    const before = d.combo;
    const grounded = d.onGround;
    G.step(st, [frozen ? 0 : K.inputAt(steps, t, a, memo2), 0]);
    if (!frozen) t += 1;
    if (d.combo > before) poses.push(`${grounded ? "地上" : "空中"}:${d.pose}`);
  }
  assert.deepStrictEqual(poses.slice(0, 2), ["地上:hit", "地上:launch"], `3発目でダウンしない（${poses.join(" ")}）`);
  BATTLE.airGroundDown = 0;
  BATTLE.preJump = 3;
  console.log("OK 地上で空中攻撃3発: 飛び込み強 → 上りの空中弱 → 空中強 の3発目で浮いてダウンになる");
}

// 6. 罠（呪縛陣）は立ちガードでも防げる（trapMid）。切ると立ちガードでは縛られる
for (const mid of [true, false]) {
  BATTLE.trapMid = mid;
  const st = near(["genma4", "soma"], 70);
  const [a, d] = st.fighters;
  let bound = false;
  let blocked = false;
  for (let i = 0; i < 90; i++) {
    G.step(st, [i === 0 ? B.SPECIAL | (a.facing === 1 ? B.LEFT : B.RIGHT) | B.LIGHT : 0, d.facing === 1 ? B.LEFT : B.RIGHT]);
    if (d.pose === POSE.HIT) bound = true;
    if (d.pose === POSE.BLOCK) blocked = true;
  }
  assert.strictEqual(mid ? blocked && !bound : bound, true, `罠の立ちガード（trapMid=${mid}）：ガード${blocked}・縛られた${bound}`);
}
BATTLE.trapMid = true;
console.log("OK 罠のガード: 立ちガードで防げる（切ると前と同じ下段で、立ちガードでは縛られる）");

// 7. 投げ抜けできない投げ（ゴウの岩落とし）は、踏み切り中の相手を掴めない（preJumpDodge）。切ると掴む
for (const dodge of [true, false]) {
  BATTLE.preJumpDodge = dodge;
  let caughtPre = false;
  for (let t = 0; t < 12 && !caughtPre; t++) {
    const st = near(["gou4", "soma"], 60);
    const [a, d] = st.fighters;
    for (let i = 0; i < 40; i++) {
      const wasPre = d.preJump > 0;
      G.step(st, [i === t ? B.SPECIAL | B.LIGHT : 0, i === 8 ? B.JUMP : 0]);
      if (d.pose === POSE.THROWN) {
        caughtPre = wasPre;
        break;
      }
    }
  }
  assert.strictEqual(caughtPre, !dodge, `岩落としと踏み切り（preJumpDodge=${dodge}）`);
}
BATTLE.preJumpDodge = true;
console.log("OK 投げ抜けできない投げと踏み切り: 踏み切り中は岩落としで掴めない（切ると掴める）");

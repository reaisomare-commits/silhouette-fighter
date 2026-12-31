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

// 2. preJumpThrowDodge を切ると、前と同じく踏み切りの間も投げられ、投げ抜けもできる（今の設定は 7-2 で確かめる）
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
  BATTLE.preJumpThrowDodge = false;
  const r = throwDuringPreJump(false);
  assert.ok(r, "踏み切りの間に投げが決まらない");
  assert.ok(r.d.health < SF.characters.CHARACTERS.soma.health, "投げのダメージが入らない");
  const t = throwDuringPreJump(true);
  assert.ok(t, "踏み切りの間に投げが決まらない（投げ抜け）");
  assert.strictEqual(t.d.health, SF.characters.CHARACTERS.soma.health, "踏み切りの間の投げを投げ抜けできない");
  BATTLE.preJumpThrowDodge = true;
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
// 7-2. ふつうの投げ（T）も、踏み切り中の相手を掴めない（preJumpThrowDodge、ver 0.17.5）。踏み切っていない相手は掴める
for (const dodge of [true, false]) {
  BATTLE.preJumpThrowDodge = dodge;
  for (const char of ["soma", "gou4", "genma4"]) {
    let caughtPre = false;
    let caught = false;
    for (let t = 0; t < 12; t++) {
      const st = near([char, "soma"], 60);
      const d = st.fighters[1];
      for (let i = 0; i < 40; i++) {
        const wasPre = d.preJump > 0;
        G.step(st, [i === t ? B.THROW : 0, i === 8 ? B.JUMP : 0]);
        if (d.pose !== POSE.THROWN) continue;
        caught = true;
        caughtPre ||= wasPre;
        break;
      }
    }
    assert.ok(caught, `${char} のTで掴めない`);
    assert.strictEqual(caughtPre, !dodge, `${char} のTと踏み切り（preJumpThrowDodge=${dodge}）`);
  }
}
BATTLE.preJumpThrowDodge = true;
console.log("OK ふつうの投げと踏み切り: 踏み切り中はTで掴めない（切ると掴める）");

// ---- 確認版4（ゴウ・ゲンマ・共通） ----
const CH = SF.characters.CHARACTERS;
// 66（R, 0, R）を入れて、踏み込みが始まった状態にする
function stepStart(st, f) {
  const fwd = f.facing === 1 ? B.RIGHT : B.LEFT;
  for (const k of [fwd, 0, fwd]) G.step(st, [k, 0]);
  return fwd;
}

// 8. RCは1ゲージ
{
  const st = near(["soma", "soma"], 400);
  const f = st.fighters[0];
  f.gauge = 3 * G.GAUGE_FULL;
  const before = f.gauge;
  G.step(st, [B.CANCEL, 0]);
  for (let i = 0; i < 40; i++) G.step(st, [0, 0]);
  const used = (before - f.gauge) / G.GAUGE_FULL;
  assert.ok(Math.abs(used - 1) < 0.01, `RCで使うゲージが1本でない（${used}）`);
  console.log("OK RC: 1ゲージ使う");
}

// 9. ゴウの66：14Fすべてと止まり際まで、攻撃も投げも当たらない（止まり際は当たる）。どのフレームからでもAでキャンセルでき、66をもう一度は出ない
{
  const st = near(["gou4", "soma"], 400);
  const f = st.fighters[0];
  const fwd = stepStart(st, f);
  const inv = [];
  while (f.action === POSE.STEP) {
    inv.push(G.hurtbox(f) === null);
    G.step(st, [0, 0]);
  }
  assert.strictEqual(inv.length, CH.gou4.forwardDash.frames);
  assert.ok(inv.every(Boolean), `66の途中で無敵が切れる（${inv.map(Number).join("")}）`);
  for (let t = 0; t < CH.gou4.forwardDash.frames + CH.gou4.forwardDash.recovery; t++) {
    const s2 = near(["gou4", "soma"], 400);
    const g = s2.fighters[0];
    stepStart(s2, g);
    for (let i = 0; i < t; i++) G.step(s2, [0, 0]);
    if (!g.action) break;
    G.step(s2, [B.LIGHT, 0]);
    assert.strictEqual(g.move, "standLight", `66の${t + 1}F目からAが出ない（${g.action}）`);
  }
  const s3 = near(["gou4", "soma"], 400);
  const g3 = s3.fighters[0];
  stepStart(s3, g3);
  let restarted = false;
  let prev = g3.actionTimer;
  for (const k of [0, fwd, 0, fwd, 0, 0, 0, 0]) {
    G.step(s3, [k, 0]);
    if (g3.action === POSE.STEP && g3.actionTimer > prev) restarted = true;
    prev = g3.action === POSE.STEP ? g3.actionTimer : 99;
  }
  assert.ok(!restarted, "66 > 66 が出た");

  console.log("OK ゴウの66: 14Fすべて無敵、どのフレームからでもAでキャンセルできる、66 > 66 は出ない");
}

// 10. 66キャンセルから当てた技は、補正50%から始まる（投げも）
function gouDamage(viaStep, button, gap) {
  const st = near(["gou4", "soma"], gap);
  const [a, d] = st.fighters;
  if (viaStep) {
    stepStart(st, a);
    G.step(st, [0, 0]);
  }
  const h = d.health;
  G.step(st, [button, 0]);
  for (let i = 0; i < 90; i++) G.step(st, [0, 0]);
  return h - d.health;
}
{
  const plain = gouDamage(false, B.LIGHT, 60);
  const step = gouDamage(true, B.LIGHT, 85);
  assert.ok(plain > 0 && step > 0, `Aが当たらない（${plain} / ${step}）`);
  assert.ok(Math.abs(step - plain / 2) <= 1, `66キャンセルのA：${step}（ふつう ${plain}）`);
  const tp = gouDamage(false, B.SPECIAL | B.LIGHT, 55);
  const ts = gouDamage(true, B.SPECIAL | B.LIGHT, 80);
  assert.ok(tp > 0 && ts > 0, `SA5が決まらない（${tp} / ${ts}）`);
  assert.ok(Math.abs(ts - tp / 2) <= 1, `66キャンセルのSA5：${ts}（ふつう ${tp}）`);
  console.log(`OK 66キャンセルの補正: A ${plain}→${step}、SA5（岩落とし・小） ${tp}→${ts}`);
}

// 11. ゴウのコマンド投げ +50、通常技の発生
{
  const m = CH.gou4.moves;
  assert.deepStrictEqual([m.grabLight, m.grabMedium, m.grabHeavy, m.liftLight, m.liftMedium, m.liftHeavy, m.airGrabLight, m.airGrabMedium, m.airGrabHeavy].map((x) => x.damage), [210, 240, 270, 180, 200, 220, 170, 190, 210]);
  assert.deepStrictEqual(["standLight", "crouchLight", "standMedium", "crouchMedium", "standHeavy", "crouchHeavy"].map((k) => m[k].startup), [8, 8, 12, 12, 21, 16]);
  console.log("OK ゴウの数字: コマンド投げ+50、通常技の発生 A/A2 8・B/B2 12・C 21・C2 16");
}

// 12. 空中投げ：掴んだ所で相手が真下へ落ちてダウン。ゴウはそのまま落ちる（一緒に落ちない）
{
  let ok = false;
  for (let t = 4; t < 30 && !ok; t++) {
    const st = near(["gou4", "soma"], 40);
    const [a, d] = st.fighters;
    const h = d.health;
    let caughtY = null;
    for (let i = 0; i < 120; i++) {
      G.step(st, [i === 0 ? B.JUMP : i === t ? B.SPECIAL | B.LIGHT : 0, i === 0 ? B.JUMP : 0]);
      if (caughtY === null && d.health < h) {
        caughtY = d.y;
        assert.ok(!a.grab, "空中投げで掴んだまま");
        assert.ok(!d.onGround && d.pose === POSE.LAUNCH, `相手が落ちない（${d.pose}）`);
      }
    }
    if (caughtY !== null) {
      assert.ok(d.pose === POSE.DOWN || d.onGround, "相手がダウンしない");
      assert.ok(h - d.health >= 150, `ダメージ ${h - d.health}`);
      ok = true;
    }
  }
  assert.ok(ok, "空中投げが決まらない");
  console.log("OK 空中投げ: 掴んだ所で相手を真下へ落とす（ダメージは掴んだときに入る）");
}

// 13. 金剛（ゴウの3G）：66が速く長く、止まり際まで無敵。ジャンプ中に1発だけ踏ん張る。投げは伸びない・抜けられる
{
  const dist = (kongo) => {
    const st = near(["gou4", "soma"], 500);
    const f = st.fighters[0];
    if (kongo) f.kongo = 300;
    stepStart(st, f);
    const x = f.x;
    const inv = [];
    while (f.action) {
      inv.push(G.hurtbox(f) === null);
      G.step(st, [0, 0]);
    }
    return { d: (f.x - x) / S, inv };
  };
  const n = dist(false);
  const k = dist(true);
  assert.ok(k.d > n.d * 1.2, `金剛中の66が遠くならない（${n.d} → ${k.d}）`);
  assert.ok(k.inv.every(Boolean), "金剛中の66の止まり際に無敵がない");
  assert.ok(!n.inv.every(Boolean), "ふつうの66の止まり際まで無敵");
  // ジャンプ中の踏ん張り：ソウマのBを受けても空中でやられない（1発だけ）。金剛なしならやられる
  const air = (kongo) => {
    const st = near(["gou4", "soma"], 150);
    const [a] = st.fighters;
    if (kongo) a.kongo = 300;
    const poses = [];
    for (let i = 0; i < 70; i++) {
      const h = a.health;
      G.step(st, [i === 0 ? B.JUMP | B.RIGHT : 0, i >= 5 && i % 2 ? B.MEDIUM : 0]);
      if (a.health < h) poses.push(a.pose);
    }
    return poses;
  };
  const p0 = air(false);
  const p1 = air(true);
  assert.strictEqual(p0[0], POSE.AIR_HIT, `金剛なしのジャンプ：${p0}`);
  assert.strictEqual(p1[0], POSE.JUMP, `金剛中のジャンプで踏ん張らない：${p1}`);
  const hit = p1.length > 1;
  console.log(`OK 金剛: 66が ${n.d.toFixed(0)}→${k.d.toFixed(0)}px、止まり際まで無敵、ジャンプ中に1発踏ん張る（2発目で${hit ? "やられる" : "やられない"}）`);
}

// 14. ゲンマ：SA5/SC5 は相手を緩く追う。闇柱は空中の攻撃だけ当たらない。百鬼門は40Fごと
{
  const gm = CH.genma4.moves;
  assert.ok(gm.orbLight.projectile.homing && gm.orbHeavy.projectile.homing, "SA5/SC5 がサーチしない");
  for (const k of ["pillarLight", "pillarMedium", "pillarHeavy"]) assert.ok(gm[k].airInvincible && !gm[k].emergeInvincible, `${k} の無敵`);
  assert.strictEqual(BATTLE.hyakki.every, 40);
  // 地上の相手に向けた玉が、相手が少し下がっても追う：弾の y が相手の方へ曲がるかを、ジャンプした相手で見る
  const st = near(["genma4", "soma"], 300);
  const [a, d] = st.fighters;
  let bent = false;
  for (let i = 0; i < 60; i++) {
    G.step(st, [i === 0 ? B.SPECIAL | B.LIGHT : 0, i === 4 ? B.JUMP : 0]);
    const p = st.projectiles.find((q) => q.owner === 0 || q.owner === a || q.ownerIndex === 0) || st.projectiles[0];
    if (p && p.vy && p.vy < 0) bent = true;
  }
  assert.ok(bent, "SA5がジャンプした相手の方へ曲がらない");
  console.log("OK ゲンマ: SA5/SC5 が緩く追う、闇柱は対空の無敵だけ、百鬼門は40Fごと");
}

// 15. SC2（闇柱・極）で縛った相手に追撃が当たる。当たると縛りが解ける
{
  let ok = false;
  for (let t = 1; t < 60 && !ok; t++) {
    const st = near(["genma4", "soma"], 90);
    const [a, d] = st.fighters;
    a.gauge = 3 * G.GAUGE_FULL;
    let held = false;
    for (let i = 0; i < 200; i++) {
      G.step(st, [i === 0 ? B.SPECIAL | B.DOWN | B.HEAVY : 0, 0]);
      if (d.hold) held = true;
      if (held && d.hold) break;
    }
    if (!held) break;
    for (let i = 0; i < t; i++) G.step(st, [0, 0]);
    if (!d.hold) continue;
    const c = d.combo;
    let pressed = false;
    for (let i = 0; i < 40 && d.combo === c; i++) {
      const free = G.isFree(a) && !pressed;
      G.step(st, [free ? B.SPECIAL | B.LIGHT : 0, 0]);
      if (a.move === "orbLight") pressed = true;
    }
    if (d.combo > c) {
      assert.ok(!d.hold, "当たっても縛りが解けない");
      ok = true;
    }
  }
  assert.ok(ok, "縛った相手に SA5 が当たらない");
  console.log("OK SC2の縛り: 縛っている間に SA5 が当たり、縛りが解ける");
}

// 15b. 縛られている相手に SC2 を重ねても縛り直さない（SC2 > SC2 > … の永久に見える動き対策）。間に RC を挟めば縛り直す
{
  const run = (rc) => {
    const st = near(["genma4", "soma"], 60);
    const [a, d] = st.fighters;
    a.gauge = 3 * G.GAUGE_FULL;
    const sc2 = B.SPECIAL | B.DOWN | B.HEAVY;
    let rcAt = -1;
    let reheld = false;
    for (let i = 0; i < 400; i++) {
      let inp = i === 0 ? sc2 : 0;
      if (rc && rcAt < 0 && d.combo === 1 && st.hitstop === 0 && a.move === "pillarHeavy") (inp = B.CANCEL), (rcAt = i);
      else if (rc && rcAt >= 0 && i === rcAt + SF.characters.BATTLE.cancel.freeze) inp = sc2;
      else if (!rc && d.combo === 1 && st.hitstop === 0 && G.isFree(a) && a.onGround) inp = sc2;
      const c = d.combo;
      G.step(st, [inp, 0]);
      if (d.combo === 2 && c === 1) {
        reheld = !!d.hold;
        break;
      }
    }
    return reheld;
  };
  assert.ok(!run(false), "縛られている相手に SC2 が当たって、縛り直した");
  assert.ok(run(true), "RC を挟んだのに SC2 で縛り直さない");
  console.log("OK SC2の縛り直し: SC2 > SC2 は縛り直さず、SC2 > RC > SC2 は縛り直す");
}

// 16. 確認版の数字で探し直した連続技のデータ（src/core/combo-data.js）が、そのとおりにつながる。セットプレイのデータは知っている入力だけ
{
  for (const f of ["combo", "combo-data", "setplay-data"]) require(`../src/core/${f}.js`);
  const K = SF.combo;
  let routes = 0;
  let plans = 0;
  for (const char of ["soma", "gou4", "genma4"]) {
    const STARTERS = K.startersOf(char);
    for (const [starter, places] of Object.entries(SF.comboData[char])) for (const [place, bars] of Object.entries(places)) for (const [b, kinds] of Object.entries(bars)) for (const r of Object.values(kinds)) {
      const setup = { chars: [char, char], starter, place, gauge: b === "echo" ? 0 : b * G.GAUGE_FULL, echo: b === "echo" };
      let hit = -1;
      K.replay(setup, STARTERS[starter].steps, { watch: (st, t) => { if (hit < 0 && st.fighters[1].combo > 0) hit = t + 1; } });
      const res = K.replay(setup, [...STARTERS[starter].steps, ...r.steps.map(([t, act]) => ({ t: hit + t, act }))]);
      assert.ok(res.hits >= r.hits && res.damage === r.damage, `${char} の連続技のデータが古い ${starter}/${place}/${b} ${res.hits}/${r.hits} ${res.damage}/${r.damage}`);
      routes += 1;
    }
    for (const group of Object.values(SF.setplayData[char])) for (const bars of Object.values(group)) for (const sits of Object.values(bars)) for (const d of Object.values(sits)) {
      assert.ok(d.plans.length > 0);
      for (const p of d.plans) {
        assert.ok(p.w > 0 && p.steps.every(([at, act], i) => K.ACTS[act] && (i === 0 || at > p.steps[i - 1][0])), JSON.stringify(p));
        plans += 1;
      }
    }
  }
  console.log(`OK 探し直したデータ: 連続技 ${routes}通りが今の数字でそのとおりにつながる、セットプレイ ${plans}通り`);
}

// 17. ソウマの空環気（JSA5・JSB5・JSC5）は、撃ってから reuse（45F）たつまで次を出せない。低いジャンプから撃ち続けても 45F に1発より速くならない
{
  const cycle = (delay) => {
    const st = near(["soma", "gou4"], 300);
    const f = st.fighters[0];
    const shots = [];
    let air = -1;
    let prev = 0;
    for (let i = 0; i < 400; i++) {
      let inp = 0;
      if (f.onGround && !(prev & B.JUMP)) inp = B.JUMP;
      air = f.onGround ? -1 : air + 1;
      if (air === delay) inp = B.SPECIAL | B.LIGHT;
      prev = inp;
      const n = st.projectiles.length;
      G.step(st, [inp, 0]);
      if (st.projectiles.length > n) shots.push(i);
    }
    return Math.min(...shots.slice(1).map((t, k) => t - shots[k]));
  };
  for (const delay of [0, 2, 6]) assert.ok(cycle(delay) >= 45, `空環気が ${cycle(delay)}F ごとに撃てる（跳んで ${delay}F 目）`);
  assert.strictEqual(cycle(17), 53, "高い所からの空環気の間隔が変わった");
  console.log("OK 空環気の連打: 低いジャンプから撃ち続けても 45F に1発まで（高いジャンプからは今までどおり 53F）");
}

// 18. トレーニングでは体力が1より下に減らない。体力が残り少なくても、A はダウンさせない（ver 0.17.1 までは、くり返し当てて体力が1になると全部の技でダウンした）
for (const id of ["soma", "gou4", "genma4"]) {
  const st = G.createGame(1, [id, id], { intro: false, training: true });
  const [a, d] = st.fighters;
  d.x = a.x + 80 * S;
  d.health = 1;
  let hit = false;
  for (let i = 0; i < 60; i++) {
    G.step(st, [i < 3 ? B.LIGHT : 0, 0]);
    if (d.combo > 0) hit = true;
    assert.ok(d.pose !== "down" && d.pose !== "launch", `${id}: 体力1の相手が A でダウンした`);
    assert.ok(d.health >= 1, `${id}: トレーニングで体力が0になった`);
  }
  assert.ok(hit, `${id}: A が当たらなかった`);
}
console.log("OK トレーニングの体力: 残り1でも A はダウンさせない（体力は1で止まる）");

// 18. 昇りJA をガードしたら、続く JC を対空の必殺技（SA2）で落とせる。BATTLE.riseLightStun を切ると、JC までつながって固められる
{
  const run = (att, defId, react, wait) => {
    const st = near([att, defId], 0);
    const [a, d] = st.fighters;
    d.x = a.x + Math.round(((SF.characters.CHARACTERS[att].width + SF.characters.CHARACTERS[defId].width) / 2 + 10) * S);
    const away = () => (d.x >= a.x ? B.RIGHT : B.LEFT);
    G.step(st, [B.JUMP | B.RIGHT, 0]);
    while (a.onGround) G.step(st, [0, 0]);
    for (let i = 0; i < 2; i++) G.step(st, [0, 0]);
    G.step(st, [B.LIGHT, away()]);
    for (let i = 0; i < 20 && d.pose !== POSE.BLOCK; i++) G.step(st, [0, away()]);
    assert.ok(d.pose === POSE.BLOCK && a.vy <= 0, `${att}: 昇りJA をガードしていない`);
    const [ha, hd] = [a.health, d.health];
    let after = 0;
    let free = 0; // JA のあと、守る側が動けたフレーム
    let pressed = false;
    for (let t = 0; t < 70; t++) {
      if (st.hitstop === 0) after += 1;
      if (st.hitstop === 0 && G.isFree(d)) free += 1;
      const anti = react !== null && free > react && !pressed;
      if (anti) pressed = true;
      G.step(st, [after === wait ? B.HEAVY : 0, anti ? B.SPECIAL | B.DOWN | B.LIGHT : pressed ? 0 : away()]);
      if (a.health < ha || a.pose === POSE.THROWN) return "対空";
      if (d.health < hd) return "攻め";
      if (react === null && a.move === "airHeavy" && a.moveHit) return free === 0 ? "固め" : "隙間";
    }
    return "なし";
  };
  const keep = BATTLE.riseLightStun;
  for (const att of ["soma", "gou4", "genma4"]) {
    for (const def of ["soma", "gou4", "genma4"]) for (const react of [0, 2]) for (const wait of [2, 6]) assert.strictEqual(run(att, def, react, wait), "対空", `${att} の昇りJA > JC を ${def} の SA2 で落とせない（${react}F 遅れ・JC ${wait}F）`);
    assert.strictEqual(run(att, "gou4", null, 6), "隙間", att);
  }
  BATTLE.riseLightStun = 0;
  assert.strictEqual(run("soma", "gou4", null, 6), "固め", "切ると前と同じ");
  BATTLE.riseLightStun = keep;
  console.log("OK 昇りJAのガード: 続くJCを、3キャラともどの相手の昇りJAからでも SA2 で落とせる（切ると前と同じ固め）");
}

// 19. ゲージガード：両方が大きく離れる・端では下がれる側が下がる・空中でもできる・球は離れずに硬直だけ短い
{
  const W = SF.constants.STAGE_WIDTH;
  const guard = ({ gg, where = 480, attack = B.LIGHT, face = 1, gap = 60, air = false, crouch = 0, id = "soma" }) => {
    const st = near([id, "soma"], 300);
    const [a, d] = st.fighters;
    a.gauge = d.gauge = G.gaugeMax(d);
    d.x = where * S;
    a.x = d.x - face * gap * S;
    a.facing = face;
    d.facing = -face;
    const away = (face === 1 ? B.RIGHT : B.LEFT) | (gg ? B.SPECIAL : 0) | crouch;
    if (air) {
      G.step(st, [0, B.JUMP]);
      for (let i = 0; i < 28; i++) G.step(st, [0, 0]);
      d.vx = 0;
    }
    G.step(st, [attack, away]);
    const g0 = d.gauge;
    let xs = null;
    let stun = 0;
    for (let i = 0; i < 80; i++) {
      if (!xs && d.pose === POSE.BLOCK) {
        xs = [a.x, d.x];
        stun = d.stun;
      }
      G.step(st, [0, xs ? (gg ? B.SPECIAL : 0) : away]);
      if (xs && Math.abs(d.pushVx) + Math.abs(a.pushVx) === 0 && st.hitstop === 0 && d.stun === 0) break;
    }
    assert.ok(xs, "ガードしていない");
    return { att: (-face * (a.x - xs[0])) / S, def: (face * (d.x - xs[1])) / S, stun, spent: g0 - d.gauge, chip: 1000 - d.health };
  };
  const n = guard({ gg: false });
  const g = guard({ gg: true });
  assert.ok(g.att > n.att + 40 && g.def > n.def + 40, `両方が離れる ${JSON.stringify([n, g])}`);
  const both = g.att + g.def;
  const dc = guard({ gg: true, where: W - SF.constants.STAGE_MARGIN - 27 });
  assert.ok(dc.def < 2 && Math.abs(dc.att - both) < 8, `守る側が端 ${JSON.stringify(dc)}`);
  const ac = guard({ gg: true, where: SF.constants.STAGE_MARGIN + 27 + 60 });
  assert.ok(ac.att < 2 && Math.abs(ac.def - both) < 8, `攻める側が端 ${JSON.stringify(ac)}`);
  const an = guard({ gg: false, air: true });
  const ag = guard({ gg: true, air: true });
  assert.ok(ag.def > an.def + 20 && ag.att > an.att + 20 && ag.spent > 0, `空中のゲージガード ${JSON.stringify([an, ag])}`);
  for (const id of ["soma", "genma4"]) {
    const pn = guard({ gg: false, id, attack: B.SPECIAL | B.LIGHT, gap: 180, crouch: B.DOWN });
    const pg = guard({ gg: true, id, attack: B.SPECIAL | B.LIGHT, gap: 180, crouch: B.DOWN });
    assert.strictEqual(pg.stun, pn.stun - BATTLE.gaugeGuard.projectileStun, "球の硬直");
    assert.ok(pg.def < 1 && pg.att < 1 && pg.chip === 0 && pn.chip > 0, JSON.stringify(pg));
  }
  console.log(`OK ゲージガード: 弱で ${Math.round(n.att + n.def)}px → ${Math.round(both)}px（攻め ${Math.round(g.att)}・守り ${Math.round(g.def)}）、端では反対側が全部下がる、空中でもできる、球は離れずに硬直が ${BATTLE.gaugeGuard.projectileStun}F 短い`);
}

// 20. 空中の必殺技は、地上の対空無敵の技に負ける（球・突進・空中の対空・急降下）
{
  const clash = (att, act, defId, start, frames = 3) => {
    const st = near([att, defId], 0);
    const [a, d] = st.fighters;
    const m = SF.characters.CHARACTERS[defId].moves[start];
    const am = SF.characters.CHARACTERS[att].moves[act];
    // 対空の当たる時間の最初のフレームに、空中の必殺技も当たる時間に入って重なっている
    Object.assign(a, { onGround: false, pose: POSE.ATTACK, y: a.y - 70 * S, vx: 0, vy: 0, move: act, moveFrame: am.startup, facing: 1 });
    Object.assign(d, { x: a.x + 45 * S, facing: -1, pose: POSE.ATTACK, move: start, moveFrame: m.startup - 1 });
    if (am.projectile) st.projectiles.push({ owner: 0, clone: false, move: act, x: d.x, y: d.y - 60 * S, hitsLeft: 1, cooldown: 0, strong: false, vx: 0, vy: 0, homing: null, facing: 1, w: 34, h: 34, age: 0 });
    const [ha, hd] = [a.health, d.health];
    for (let i = 0; i < frames; i++) G.step(st, [0, 0]);
    return { lost: a.health < ha || a.pose === POSE.THROWN, safe: d.health === hd, ball: st.projectiles.length };
  };
  const airs = { soma: ["airRushMedium", "airRushHeavy", "airRiseLight", "airRiseMedium", "airRiseHeavy", "airShotLight"], gou4: ["airDiveLight", "airDiveMedium", "airDiveHeavy"], genma4: ["airOrbLight", "airOrbMedium", "airOrbHeavy"] };
  for (const [att, list] of Object.entries(airs)) for (const act of list) for (const [def, aa] of [["soma", "riseLight"], ["gou4", "liftLight"], ["genma4", "pillarLight"]]) {
    const r = clash(att, act, def, aa);
    assert.ok(r.lost && r.safe && r.ball === 0, `${att} ${act} 対 ${def} ${aa}: ${JSON.stringify(r)}`);
  }
  BATTLE.antiAirBeats = false;
  assert.ok(clash("soma", "airRiseLight", "soma", "riseLight", 1).lost === false && !clash("soma", "airRiseLight", "gou4", "liftLight", 1).lost, "切ると、空中の対空の無敵が勝つ");
  BATTLE.antiAirBeats = true;
  console.log("OK 対空無敵: 3キャラの SA2 が、空中の必殺技12種類（球・突進・空中の対空・急降下）に一方的に勝ち、球は消える");
}

// 21. ゲージガードの消費：始めに start、そのあと毎フレーム drain。ガード硬直の切れ目や着地では取り直さず、離して押し直すと取り直す
{
  const { start, drain } = BATTLE.gaugeGuard;
  const BACK = B.RIGHT | B.DOWN;
  const on = BACK | B.SPECIAL;
  const make = (gauge = 20000) => {
    const st = near(["soma", "soma"], 400);
    st.fighters[1].gauge = gauge;
    return [st, st.fighters[1]];
  };
  const spend = (inputs) => {
    const [st, d] = make();
    for (const i of inputs) G.step(st, [0, i]);
    return 20000 - d.gauge;
  };
  // 押し続けて、始めの分を取った回数を数える
  const starts = (st, d, inputs) => {
    let n = 0;
    for (const [p, q] of inputs) {
      const g = d.gauge;
      G.step(st, [p, q]);
      if (g - d.gauge > drain) n += 1;
    }
    return n;
  };
  assert.strictEqual(spend([on]), start + drain, "始めの1フレーム");
  assert.strictEqual(spend(Array(60).fill(on)), start + 60 * drain, "1秒押し続ける");
  assert.strictEqual(spend([on, BACK, on, BACK, on]), 3 * (start + drain), "離して押し直すたびに始めの分");
  assert.strictEqual(spend([BACK, BACK]), 0);
  {
    const [st, d] = make();
    st.fighters[0].x = d.x - 60 * S;
    const n = starts(st, d, Array.from({ length: 90 }, (_, i) => [i === 0 ? B.LIGHT : 0, on]));
    assert.ok(st.fighters[0].x < d.x - 100 * S && n === 1, `ガード硬直の前後で始めの分を ${n}回`);
  }
  {
    const [st, d] = make();
    G.step(st, [0, B.JUMP]);
    for (let i = 0; i < 20; i++) G.step(st, [0, 0]);
    const n = starts(st, d, Array(60).fill([0, B.RIGHT | B.SPECIAL]));
    assert.ok(d.onGround && n === 1, `空中から着地で始めの分を ${n}回`);
  }
  {
    // 始めの分（0.05本）が足りなければゲージガードにならず、ゲージも減らない（ver 0.17.3。前は全部払って成り立たなかった）
    const [st, d] = make(300);
    G.step(st, [0, on]);
    assert.ok(d.gauge === 300 && !G.gaugeGuarding(d), "足りないのにゲージガードになった・ゲージが減った");
    // 始めの分ちょうどなら、払って0になったそのフレームは成り立つ
    const [st2, d2] = make(start);
    G.step(st2, [0, on]);
    assert.ok(d2.gauge === 0 && G.gaugeGuarding(d2), "始めの分ちょうどなのに、そのフレームにゲージガードにならない");
  }
  console.log(`OK ゲージガードの消費: 始めに ${start / 10000}本、そのあと1秒で約 ${((drain * 60) / 10000).toFixed(2)}本。硬直の切れ目・着地では取り直さず、押し直すと取り直す`);
}

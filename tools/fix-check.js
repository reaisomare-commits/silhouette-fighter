// ver 0.17.3 で直した不具合が戻っていないか確かめる（éclair さんのレビューの重大バグ1〜5、中くらいの不具合6〜9・11・12、昇りJA・JCの硬直）。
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
// 6. 残りゲージが少なくても、始めの分を払えたフレームはゲージガードが成り立つ（ふつうのガードより大きく離れる）
check("少ないゲージのGG", () => {
  // 後ろを押してガードし、当たるフレームの前後で必殺技ボタンを押し始める（どこかで当たったフレームに始めの分を払う）
  const pushed = (gauge, from) => {
    const st = near(["soma", "soma"], 70);
    const [a, d] = st.fighters;
    d.gauge = gauge;
    const x0 = d.x - a.x;
    for (let i = 0; i < 40; i++) G.step(st, [i === 6 ? B.LIGHT : 0, B.RIGHT | (i >= from ? B.SPECIAL : 0)]);
    return (d.x - a.x - x0) / S;
  };
  const full = pushed(3 * G.GAUGE_FULL, 0);
  const none = pushed(0, 0);
  const low = Math.max(...Array.from({ length: 12 }, (_, t) => pushed(SF.characters.BATTLE.gaugeGuard.start, 4 + t)));
  assert.ok(full > none + 20, `ゲージガードで離れない（${full} / ${none}）`);
  assert.ok(Math.abs(low - full) < 1, `0.05本ちょうどでは、当たったフレームに押し始めてもゲージガードにならない（${low} / ${full}）`);
  console.log(`OK ゲージガード: 0.05本ちょうどでも、当たったフレームに押し始めれば成り立つ（${Math.round(low)}px 離れる。ゲージなしは ${Math.round(none)}px）`);
});

// 7. 踏み切りの途中でRCしたら、そのジャンプはしない
check("踏み切り中のRC", () => {
  const st = near(["soma", "soma"], 300);
  const [a] = st.fighters;
  a.gauge = 3 * G.GAUGE_FULL;
  let cancelled = false;
  let jumped = false;
  for (let i = 0; i < 60; i++) {
    G.step(st, [i === 0 ? B.JUMP : i === 1 ? B.CANCEL : 0, 0]);
    if (a.gauge < 3 * G.GAUGE_FULL) cancelled = true;
    if (!a.onGround) jumped = true;
  }
  assert.ok(cancelled, "踏み切りの途中でRCが出ない");
  assert.ok(!jumped, "RCのあとに勝手にジャンプした");
  console.log("OK 踏み切り中のRC: RCのあとは跳ばない");
});

// 8. RCから3Gに変わったら、RCの効き目（闇柱・極の縛り直しなど）は残らない
check("RCから3G", () => {
  const st = near(["genma4", "soma"], 90);
  const [a, d] = st.fighters;
  a.gauge = 3 * G.GAUGE_FULL;
  for (let i = 0; i < 200 && !d.hold; i++) G.step(st, [i === 0 ? B.SPECIAL | B.DOWN | B.HEAVY : 0, 0]);
  assert.ok(d.hold, "闇柱・極で縛れない");
  for (let i = 0; i < 60 && !G.isFree(a); i++) G.step(st, [0, 0]);
  a.gauge = 3 * G.GAUGE_FULL;
  let gates = false;
  for (let i = 0; i < 4; i++) {
    G.step(st, [i === 0 ? B.CANCEL : i === 1 ? B.SPECIAL : 0, 0]);
    if (a.gates) gates = true;
  }
  assert.ok(gates, "RCのあとすぐ必殺技を押しても百鬼門にならない");
  assert.ok(!d.hold || !d.hold.rc, "RCしていないのに、闇柱・極で縛り直せる");
  console.log("OK RCから3G: 3Gに変わったら、RCの縛り直しは残らない");
});

// 9. 真上・真下から来る球は、何も押していなければ空中ガードにならない
check("真上からの球", () => {
  const st = near(["genma4", "soma"], 300);
  const [a, d] = st.fighters;
  d.onGround = false;
  d.pose = POSE.JUMP;
  d.y -= 150 * S;
  d.vy = 0;
  const pr = CH.genma4.moves.gateOrb.projectile;
  st.projectiles.push({ owner: 0, clone: false, move: "gateOrb", x: d.x, y: d.y - 250 * S, hitsLeft: 1, cooldown: 0, strong: false, vx: 0, vy: 20 * S, homing: null, speed: 20 * S, turning: false, turned: false, vanishOnHit: false, facing: -1, w: pr.width, h: pr.height, age: 0, gate: true });
  const hp = d.health;
  let blocked = false;
  for (let i = 0; i < 20; i++) {
    G.step(st, [0, 0]);
    if (d.pose === POSE.BLOCK) blocked = true;
  }
  assert.ok(!blocked && d.health < hp, "何も押していないのに、真上からの球を空中ガードした");
  console.log("OK 真上からの球: 何も押していなければ当たる");
});

// 11. ダウン中にずっと前に押した攻撃は、起き上がりで出ない（起き上がりの少し前に押したものは出る）
check("ダウン中の先行入力", () => {
  const wake = (pressAt) => {
    const st = near(["soma", "soma"], 60);
    const [a, d] = st.fighters;
    let down = -1;
    let out = null;
    for (let i = 0; i < 200 && out === null; i++) {
      if (down < 0 && d.pose === POSE.DOWN) down = i;
      const di = down >= 0 && (pressAt >= 0 ? i === down + pressAt : d.downTimer === -pressAt) ? B.LIGHT : 0;
      G.step(st, [i === 0 ? B.DOWN | B.HEAVY : 0, di]);
      if (down >= 0 && d.pose !== POSE.DOWN) out = d.move;
    }
    assert.ok(down >= 0, "足払いでダウンしない");
    return out;
  };
  assert.notStrictEqual(wake(1), "standLight", "ダウンした直後に押した攻撃が、起き上がりで出た");
  assert.strictEqual(wake(-5), "standLight", "起き上がりの少し前に押した攻撃が出ない");
  console.log("OK ダウン中の先行入力: 倒れた直後に押した攻撃は出ず、起き上がりの5F前に押した攻撃は出る");
});

// 12. 空環気の reuse は、撃てたときから数える（発生前に潰されたら、すぐ次を出せる）
check("空環気のreuse", () => {
  const st = near(["soma", "soma"], 400);
  const [a] = st.fighters;
  for (let i = 0; i < 12 && a.move !== "airShotLight"; i++) G.step(st, [i === 0 ? B.JUMP : i >= 6 ? (i % 2 ? B.SPECIAL | B.LIGHT : 0) : 0, 0]);
  assert.strictEqual(a.move, "airShotLight", "空環気が出ない");
  assert.ok(a.moveFrame < CH.soma.moves.airShotLight.startup, "空環気の発生前に止められない");
  // 発生前に潰されたことにする
  a.move = null;
  a.pose = POSE.JUMP;
  assert.strictEqual(a.reuseCool, 0, "撃つ前に潰されたのに、次の空環気を出せない時間が残っている");
  console.log("OK 空環気: 撃つ前に潰されたら、次を出せない時間は残らない");
});

// 昇りで出したJA・JCは、頂点を過ぎてから当たっても、ガードした側の硬直が上限（BATTLE.riseLightStun）まで
check("昇りJA・JC", () => {
  const cap = SF.characters.BATTLE.riseLightStun;
  let n = 0;
  for (const id of ["soma", "gou4", "genma4"]) for (const [move, btn] of [["airLight", B.LIGHT], ["airHeavy", B.HEAVY]]) for (let g = 60; g <= 180; g += 20) for (let k = 4; k <= 30; k++) {
    const st = near([id, "soma"], g);
    const [a, d] = st.fighters;
    let rising = null;
    let pv = 0;
    for (let i = 0; i < 80; i++) {
      const was = d.stun;
      G.step(st, [i === 0 ? B.JUMP | B.RIGHT : i === k ? btn : 0, d.x > a.x ? B.RIGHT : B.LEFT]);
      if (a.move === move && rising === null) rising = pv < 0;
      pv = a.vy;
      if (rising !== null && d.pose === POSE.BLOCK && d.stun > was) {
        if (rising) {
          assert.ok(d.stun <= cap, `${id} の昇り${move === "airLight" ? "JA" : "JC"}で、ガード硬直が ${d.stun}F（上限 ${cap}F）`);
          n += 1;
        }
        break;
      }
    }
  }
  assert.ok(n > 100, "昇りのJA・JCをガードさせられない");
  console.log(`OK 昇りJA・JC: 昇りで出したら、頂点を過ぎて当たってもガード硬直は ${cap}F まで（${n}通り）`);
});

// 通常技のガード硬直が解けたちょうどそのフレームに弾が当たっても、GGを押し続けていればGGになる
check("硬直明けのGG", () => {
  const cut = SF.characters.BATTLE.gaugeGuard.projectileStun;
  let edge = 0;
  for (const [name, normal] of [["B", B.MEDIUM], ["B2", B.DOWN | B.MEDIUM]]) for (const shot of [B.LIGHT, B.MEDIUM, B.HEAVY]) for (let g = 50; g <= 110; g += 5) {
    const ballStun = (special) => {
      const st = near(["soma", "soma"], g);
      const [a, d] = st.fighters;
      d.gauge = 3 * G.GAUGE_FULL;
      let blocks = 0;
      let fired = false;
      for (let i = 0; i < 100; i++) {
        const was = d.stun;
        const press = blocks === 1 && !fired;
        G.step(st, [i === 0 ? normal : press ? B.SPECIAL | shot : 0, B.RIGHT | B.DOWN | (blocks && special ? B.SPECIAL : 0)]);
        if (press) fired = true;
        if (d.pose === POSE.BLOCK && d.stun > was && ++blocks === 2) return { stun: d.stun, was };
      }
      return null;
    };
    const plain = ballStun(false);
    const gg = ballStun(true);
    if (!plain || !gg) continue;
    if (plain.was === 1) edge += 1;
    assert.strictEqual(gg.stun, plain.stun - cut, `${name} キャンセル弾（間合い ${g}px）でGGが外れた`);
  }
  assert.ok(edge > 0, "硬直が解けるちょうどのフレームに当たる場面がない");
  console.log(`OK 硬直明けのGG: 硬直が解けたフレームに弾が当たってもGGになる（${edge}通り）`);
});

// ver 0.17.5：画面中央で岩落とし（ゴウのS5系）を決めたあと、44をどのタイミング（0〜20F遅らせ）で出しても、
// 起き上がった相手に、44を見てからの 66 > T や起き上がりのTで投げられない
check("岩落としのあとの44", () => {
  const caught = [];
  for (const [k, b] of [["SA5", B.LIGHT], ["SB5", B.MEDIUM], ["SC5", B.HEAVY]])
    for (const dc of ["soma", "gou4", "genma4"])
      for (let delay = 0; delay <= 20; delay++)
        for (const dash of [false, true])
          for (let w = 0; w <= 12; w++) {
            const st = near(["gou4", dc], 70);
            const [a, d] = st.fighters;
            let grabbed = false, free = -1, wake = -1, step = -1;
            for (let i = 0; i < 200; i++) {
              let ia = i === 0 ? B.SPECIAL | b : 0, id = 0;
              if (free >= 0 && (i - free - delay === 0 || i - free - delay === 2)) ia = B.LEFT;
              const u = wake >= 0 ? i - wake - w : -1;
              if (u >= 0) id = dash ? (u === 0 || u === 2 ? B.LEFT : u > 2 && u % 2 ? B.THROW : 0) : u % 2 ? 0 : B.THROW;
              G.step(st, [ia, id]);
              if (a.grab) grabbed = true;
              if (grabbed && free < 0 && !a.grab && G.isFree(a)) free = i;
              if (step < 0 && a.action === POSE.BACKSTEP) step = i;
              if (free >= 0 && wake < 0 && d.onGround && d.pose === POSE.STAND) wake = i;
              if (step >= 0 && a.pose === POSE.THROWN) {
                if (i - step <= CH.gou4.backDash.frames + CH.gou4.backDash.recovery + 1) caught.push(`${k} vs ${dc} 遅らせ${delay}F ${dash ? "66 > T" : "T"}`);
                break;
              }
            }
          }
  assert.strictEqual(caught.length, 0, `44が投げられた：${caught.slice(0, 3).join("、")}`);
  console.log("OK 岩落としのあとの44: 画面中央では、0〜20F遅らせても投げられない");
});

// ver 0.17.5：ガードのあとの大地落とし（ゴウの1G）は、暗転より前に押したジャンプで避けられる。暗転してから押しても避けられず、のけぞっているときは掴む
check("大地落としと暗転前のジャンプ", () => {
  const flip = (x) => (x & ~(B.LEFT | B.RIGHT)) | (x & B.LEFT ? B.RIGHT : 0) | (x & B.RIGHT ? B.LEFT : 0);
  const run = (side, dc, lead, at, guard) => {
    const st = near(side ? [dc, "gou4"] : ["gou4", dc], 72);
    const [a, d] = [st.fighters[side], st.fighters[1 - side]];
    a.gauge = 3 * G.GAUGE_FULL;
    let touch = -1, flash = -1;
    for (let i = 0; i < 150; i++) {
      let ia = i === 0 ? lead : touch >= 0 && i === touch + 8 ? B.SUPER1 : 0;
      let id = guard ? B.RIGHT : 0;
      if (touch >= 0 && at !== null && i === touch + 8 + at) id = B.JUMP | id;
      if (side) [ia, id] = [flip(ia), flip(id)];
      G.step(st, side ? [id, ia] : [ia, id]);
      if (touch < 0 && (d.pose === POSE.BLOCK || d.pose === POSE.HIT)) touch = i;
      if (flash < 0 && st.superFreeze > 0) flash = i;
      if (d.pose === POSE.THROWN) return true;
    }
    assert.ok(touch >= 0 && flash >= 0, "大地落としが出ない");
    return false;
  };
  for (const side of [0, 1])
    for (const dc of ["soma", "gou4", "genma4"])
      for (const lead of [B.LIGHT, B.MEDIUM, B.SPECIAL | B.LIGHT | B.RIGHT]) {
        for (const at of [-6, -3, -1]) assert.ok(!run(side, dc, lead, at, true), `${dc}：暗転の${-at}F前のジャンプで避けられない`);
        assert.ok(run(side, dc, lead, 12, true), `${dc}：暗転してからのジャンプで避けられた`);
        assert.ok(run(side, dc, lead, null, true), `${dc}：何もしない相手を掴めない`);
        assert.ok(run(side, dc, lead, -2, false), `${dc}：のけぞっている相手を掴めない`);
      }
  console.log("OK 大地落としと暗転前のジャンプ: ガード中に暗転前に押せば避けられ、暗転してからでは掴まれる");
});

if (failed.length) process.exit(1);

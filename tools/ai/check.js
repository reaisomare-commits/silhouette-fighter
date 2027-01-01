// 学習AI（src/core/ai.js）の確認。node tools/ai/check.js
const assert = require("node:assert");
require("./rollout.js");
const SF = globalThis.SF;
const AI = SF.ai;
const { BUTTON: B } = SF.input;
const rng = SF.rng.createRng(5);
const rnd = () => SF.rng.nextInt(rng, 2001) / 1000 - 1;
const sizes = [AI.OBS, 16, 16, AI.N];
let count = 0;
for (let i = 0; i + 1 < sizes.length; i++) count += (sizes[i] + 1) * sizes[i + 1];
const model = AI.modelFrom(sizes, Float32Array.from({ length: count }, () => rnd() * 0.3));

// 1. 何も学んでいないモデルでも最後まで戦え、同じ種なら同じ試合になる。できない行動は選ばず、数字は変な値にならない
const run = (seed) => {
  const st = SF.game.createGame(seed, ["soma", "soma"]);
  const ais = [0, 1].map((k) => AI.createAi(model, seed * 2 + k));
  const used = new Set();
  for (const ai of ais)
    ai.onDecide = () => {
      assert.ok(ai.mask[ai.action], AI.ACTIONS[ai.action].id);
      assert.ok(ai.obs.every((v) => Number.isFinite(v) && Math.abs(v) < 20) && ai.logp <= 1e-6);
      ai.mask.forEach((ok, i) => ok && used.add(i)); // 選べた行動（どれを選ぶかは学習していないモデルしだいなので、選べたかで見る）
    };
  for (let i = 0; i < 40000 && st.round.phase !== "matchEnd"; i++) {
    if (i % 500 === 0) for (const f of st.fighters) f.gauge = SF.game.gaugeMax(f); // ゲージの行動も試せるように
    SF.game.step(st, ais.map((a, k) => AI.input(a, st, k)));
  }
  assert.strictEqual(st.round.phase, "matchEnd");
  return { hash: SF.game.hashState(st), used };
};
const first = run(1);
assert.strictEqual(run(1).hash, first.hash);
const used = new Set([1, 2, 3, 4, 5, 6].flatMap((s) => [...run(s).used]));
assert.deepStrictEqual(AI.ACTIONS.filter((_, i) => !used.has(i)).map((a) => a.id), [], "一度も選べない行動がある");

// 2. 相手の様子は遅れて見える：相手が弱を出しても、15フレームは見るものが変わらず、技の種類も同じ（SEE と SEE_MOVE）
const watch = (press) => {
  const st = SF.game.createGame(1, ["soma", "soma"], { intro: false });
  st.fighters[0].x = 30000;
  st.fighters[1].x = 60000;
  const zero = AI.modelFrom([AI.OBS, AI.N], new Float32Array((AI.OBS + 1) * AI.N));
  zero.b[0][0] = 1000; // いつも「何もしない」を選ぶ
  const ai = AI.createAi(zero, 1);
  const seen = [];
  ai.onDecide = () => seen.push([st.frame, Array.from(ai.obs)]);
  for (let i = 0; i < 60; i++) SF.game.step(st, [AI.input(ai, st, 0), press && i === 20 ? B.HEAVY : 0]);
  return seen;
};
const [calm, hit] = [watch(false), watch(true)];
const diff = calm.map(([t, a], i) => [t, a.some((v, j) => v !== hit[i][1][j])]).find(([, d]) => d);
assert.ok(diff && diff[0] >= 21 + AI.SEE && diff[0] <= 21 + AI.SEE + AI.HOLD, `相手の動きが見えるのが早すぎるか遅すぎる ${diff}`);
// 2-2. 飛び道具・体力・ゲージ・相手の場面も、同じだけ遅れて見える（ver 0.17.6。前は遅れなしだった）
for (const [name, change] of Object.entries({
  飛び道具: (st) => st.projectiles.push({ owner: 1, x: 45000, y: st.fighters[1].y - 8000, vx: 0, vy: 0, move: "shotLight", charId: "soma" }),
  体力: (st) => (st.fighters[1].health -= 200),
  ゲージ: (st) => (st.fighters[1].gauge = 25000),
  長く続く技: (st) => (st.fighters[1].kongo = 300),
})) {
  // 試合は進めず、見るものだけを比べる
  const look = (on) => {
    const st = SF.game.createGame(1, ["soma", "soma"], { intro: false });
    const zero = AI.modelFrom([AI.OBS + AI.HABITS, AI.N], new Float32Array((AI.OBS + AI.HABITS + 1) * AI.N));
    const ai = AI.createAi(zero, 1, { rate: SF.aiData.rate });
    const got = [];
    ai.onDecide = () => got.push([st.frame, Array.from(ai.obs)]);
    for (let i = 0; i < 60; i++) {
      if (on && i === 20) change(st);
      AI.input(ai, st, 0);
      st.frame += 1;
    }
    return got;
  };
  const [a, b] = [look(false), look(true)];
  const first = a.map(([t, v], i) => [t, v.some((x, j) => x !== b[i][1][j])]).find(([, d]) => d);
  assert.ok(first && first[0] >= 20 + AI.SEE && first[0] <= 20 + AI.SEE + AI.HOLD, `${name}が見えるのが早すぎるか遅すぎる ${first}`);
}
// 3. 学習の道具が使う速い計算（forward.js）は、ゲームの中の計算と同じ答えになる
const quick = require("./forward.js")({ ...model });
for (let k = 0; k < 20; k++) {
  const x = Float32Array.from({ length: AI.OBS }, () => (rnd() > 0 ? rnd() : 0));
  const a = Array.from(AI.forward(model, x, model.acts));
  const b = quick.run(x);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-4, `速い計算の答えが違う ${v} ${b[i]}`));
}
console.log(`OK: 学習AI（見るもの ${AI.OBS}個・行動 ${AI.N}種類。同じ種なら同じ試合、できる行動だけを選ぶ、相手は${AI.SEE}フレーム遅れて見える）`);

// 4. 合格判定（gate.js）：どの相手にも弱くならず、全体で強くなったときだけ合格
{
  const { judge } = require("./gate.js");
  const row = (m) => Array.from({ length: 200 }, (_, i) => m + (i % 2 ? 0.1 : -0.1));
  assert.ok(judge({ a: row(0.05), b: row(0) }).ok);
  assert.ok(!judge({ a: row(0), b: row(0) }).ok, "変わらないのに合格した");
  assert.deepStrictEqual(judge({ a: row(0.2), b: row(-0.05) }).worse, ["b"]);
  assert.ok(!judge({ a: row(0.2), b: row(-0.05) }).ok, "弱くなった相手がいるのに合格した");
  console.log("OK: 合格判定（同じ・一部で弱くなった は不合格、強くなったら合格）");
}

// 5. 投げ抜け（ver 0.17.5）：掴まれたのを見てからは投げ抜けしない（抜けられるのは、掴まれる前にTを押していたときだけ）
{
  let grabs = 0, techs = 0;
  for (let s = 1; s <= 30; s++) {
    const st = SF.game.createGame(s, ["soma", "soma"], { intro: false });
    const ai = AI.createAi(model, s);
    let was = false;
    for (let i = 0; i < 400; i++) {
      const [a, d] = st.fighters;
      d.x = a.x + 70 * SF.constants.SCALE;
      // AIのTは掴まれている間だけ通す（掴まれる前に押したTで抜けたのでは、確かめたいことにならない）
      const mine = AI.input(ai, st, 1);
      SF.game.step(st, [i % 40 === 10 ? B.THROW : 0, d.pose === SF.game.POSE.THROWN ? mine : mine & ~B.THROW]);
      const now = d.pose === SF.game.POSE.THROWN;
      if (now && !was) grabs++;
      if (was && d.pose === SF.game.POSE.TECH) techs++;
      was = now;
    }
  }
  assert.ok(grabs > 0, "掴めていない");
  assert.strictEqual(techs, 0, `掴まれてから投げ抜けした（${grabs}回中${techs}回）`);
  console.log(`OK: 投げ抜け（掴まれてから押しても抜けない：${grabs}回中0回）`);
}

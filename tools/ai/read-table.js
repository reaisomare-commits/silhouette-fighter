// 癖読みの「癖の人がすることの割合」（habit-rate.json）を作る：癖をでたらめに付けた相手と戦わせ、
// 場面ごとに、癖のない人と、dをくり返す癖のある人が、それぞれ何をどれだけするかを数える。habits.js の guess が使う。
// 使い方: node tools/ai/read-table.js 自分のモデルのフォルダ 相手のモデルのフォルダ [--rounds 1000] [--threads 4]
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const { load, habitPlayer } = require("./rollout.js");
const SF = globalThis.SF;
const AI = SF.ai;
const S = SF.habits.SCENES.length;
const D = SF.habits.DEEDS.length;
const H = D + 1; // 0番＝癖なし、d+1番＝dをくり返す人

function play({ me, opp, char, oppChar, from, rounds }) {
  const rate = new Float64Array(S * H * D);
  for (let r = from; r < from + rounds; r++) {
    const rng = SF.rng.createRng(3000000 + r * 77);
    const habit = habitPlayer((k) => SF.rng.nextInt(rng, k));
    const type = habit.bias.map((row) => row.findIndex((v) => v > 0) + 1);
    const side = r % 2;
    const st = SF.game.createGame(r + 7000000, side ? [oppChar, char] : [char, oppChar], { intro: false });
    const ai = AI.createAi(load(me), r * 3 + 1, { watch: true });
    const op = AI.createAi(load(opp), r * 3 + 2, habit);
    ai.watch.onCount = (scene, deed) => (rate[(scene * H + type[scene]) * D + deed] += 1);
    for (let i = 0; i < 4000 && st.round.phase === SF.game.PHASE.FIGHT; i++) SF.game.step(st, side ? [AI.input(op, st, 0), AI.input(ai, st, 1)] : [AI.input(ai, st, 0), AI.input(op, st, 1)]);
  }
  return rate;
}
if (!isMainThread) parentPort.postMessage(play(workerData));
else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d);
  const chars = AI.OPPONENTS.filter((c) => fs.existsSync(path.join(args[0], c, "model.bin")));
  const jobs = [];
  const chunk = 250;
  for (const char of chars) for (const oppChar of chars) for (let from = 0; from < opt("--rounds", 1000); from += chunk) jobs.push({ char, oppChar, me: path.join(args[0], char, "model.bin"), opp: path.join(args[1], oppChar, "model.bin"), from: from + jobs.length * 10000, rounds: chunk });
  const all = {};
  const next = () => {
    const j = jobs.shift();
    if (!j) return Promise.resolve();
    return new Promise((ok, ng) => new Worker(__filename, { workerData: j }).on("message", (r) => {
      const t = (all[`${j.char}:${j.oppChar}`] ||= new Float64Array(S * H * D));
      r.forEach((v, i) => (t[i] += v));
      ok();
    }).on("error", ng)).then(next);
  };
  Promise.all(Array.from({ length: opt("--threads", 4) }, next)).then(() => {
    const out = {};
    for (const key in all) {
      const rate = all[key];
      for (let s = 0; s < S; s++) for (let h = 0; h < H; h++) {
        const row = rate.subarray((s * H + h) * D, (s * H + h + 1) * D);
        const sum = row.reduce((a, b) => a + b, 0);
        // 回数の少ないものをならすため、癖の人には、癖のない人の割合を少し混ぜる
        for (let d = 0; d < D; d++) row[d] = (row[d] + 0.5 + (h ? 10 * rate[s * H * D + d] : 0)) / (sum + 0.5 * D + (h ? 10 : 0));
      }
      out[key] = [...rate].map((v) => +v.toFixed(3));
    }
    fs.writeFileSync(path.join(__dirname, "habit-rate.json"), JSON.stringify(out));
  });
}

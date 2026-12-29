// いくつかのモデルを、「どの場面でも同じ動きをくり返す人」と動きの種類ごとに戦わせ、ラウンドの勝率の表を出す。
// 使い方: node tools/ai/versus-habits.js 保存先.json キャラ 相手のモデルのフォルダ モデル1.bin,モデル2.bin,… [--rounds 100（相手キャラごと）] [--deeds 3,4,5]
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const { load, habitPlayer } = require("./rollout.js");
const SF = globalThis.SF;
const AI = SF.ai;
const share = (f) => f.health / SF.characters.CHARACTERS[f.charId].health;
if (!isMainThread) {
  const { model, opp, char, oppChar, deed, rounds } = workerData;
  let win = 0, lead = 0;
  for (let r = 0; r < rounds; r++) {
    const rng = SF.rng.createRng(5000000 + r * 77 + deed * 1000003);
    const habit = deed < 0 ? {} : habitPlayer((k) => SF.rng.nextInt(rng, k), true, deed);
    const side = r % 2;
    const st = SF.game.createGame(r + deed * 1000 + 90000, side ? [oppChar, char] : [char, oppChar], { intro: false });
    const ais = [0, 1].map((k) => (k === side ? AI.createAi(load(model), r + 11) : AI.createAi(load(opp), r + 500011, habit)));
    for (let i = 0; i < 4000 && st.round.phase === SF.game.PHASE.FIGHT; i++) SF.game.step(st, ais.map((a, k) => AI.input(a, st, k)));
    win += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
    lead += share(st.fighters[side]) - share(st.fighters[1 - side]);
  }
  parentPort.postMessage([win, lead]);
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const [out, char, dir, list] = args;
  const models = list.split(",");
  const rounds = Number(opt("--rounds", 100));
  const deeds = opt("--deeds", "0,1,2,3,4,5,6,7").split(",").map(Number);
  const table = models.map(() => deeds.map(() => [0, 0, 0]));
  const jobs = [];
  models.forEach((model, m) => deeds.forEach((deed, d) => AI.OPPONENTS.forEach((oppChar) => fs.existsSync(path.join(dir, oppChar, "model.bin")) && jobs.push({ m, d, job: { model, opp: path.join(dir, oppChar, "model.bin"), char, oppChar, deed, rounds } }))));
  const next = () => {
    const j = jobs.shift();
    if (!j) return Promise.resolve();
    return new Promise((ok, ng) => new Worker(__filename, { workerData: j.job }).on("message", ([w, l]) => {
      const q = table[j.m][j.d];
      q[0] += rounds;
      q[1] += w;
      q[2] += l;
      ok();
    }).on("error", ng)).then(next);
  };
  Promise.all([1, 2, 3, 4].map(next)).then(() => {
    fs.writeFileSync(out, JSON.stringify({ models, deeds, table }));
    console.log("勝率（体力差）", deeds.map((d) => (d < 0 ? "癖なし" : SF.habits.DEEDS[d].label)).join("｜"));
    models.forEach((m, i) => console.log(m.split("/").slice(-2, -1)[0].padEnd(10), table[i].map(([n, w, l]) => `${((w / n) * 100).toFixed(0)}（${((l / n) * 100).toFixed(0)}）`.padEnd(9)).join(" ")));
  });
}

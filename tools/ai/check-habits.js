// 癖読みAIが、同じ人と戦うほど強くなるかを調べる。癖のある相手（決まった動きをくり返す）と続けて戦い、何ラウンド目かごとの勝率を見る。
// 比べるため、毎ラウンド記録を消した場合も同じ相手・同じ種で戦わせる。
// 使い方: node tools/ai/check-habits.js 癖読みAIのフォルダ 相手のモデルのフォルダ [--people 200] [--rounds 12] [--json 保存先]
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const { load, habitPlayer } = require("./rollout.js");
const SF = globalThis.SF;
const AI = SF.ai;
const share = (f) => f.health / SF.characters.CHARACTERS[f.charId].health;

function play({ me, opp, char, oppChar, from, people, rounds }) {
  const out = { read: [], blank: [] };
  for (let p = from; p < from + people; p++) {
    for (const mode of ["read", "blank"]) {
      const rng = SF.rng.createRng(900000 + p * 77);
      const R = (n) => SF.rng.nextInt(rng, n);
      const habit = habitPlayer(R);
      let table = SF.habits.createTable();
      for (let r = 0; r < rounds; r++) {
        if (mode === "blank") table = SF.habits.createTable();
        const side = (p + r) % 2;
        const st = SF.game.createGame(p * 100 + r, side ? [oppChar, char] : [char, oppChar], { intro: false });
        const ais = [0, 1].map((k) => (k === side ? AI.createAi(load(me), p * 1000 + r, { table }) : AI.createAi(load(opp), p * 1000 + r + 500, habit)));
        for (let i = 0; i < 4000 && st.round.phase === SF.game.PHASE.FIGHT; i++) SF.game.step(st, ais.map((a, k) => AI.input(a, st, k)));
        const q = (out[mode][r] ||= [0, 0, 0]);
        q[0] += 1;
        q[1] += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
        q[2] += share(st.fighters[side]) - share(st.fighters[1 - side]);
      }
    }
  }
  return out;
}
if (!isMainThread) parentPort.postMessage(play(workerData));
else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const chars = AI.OPPONENTS.filter((c) => fs.existsSync(path.join(args[0], c, "model.bin")));
  const people = Number(opt("--people", 200));
  const rounds = Number(opt("--rounds", 12));
  const jobs = [];
  for (const char of chars) for (const oppChar of chars) jobs.push({ char, oppChar, me: path.join(args[0], char, "model.bin"), opp: path.join(args[1], oppChar, "model.bin"), from: jobs.length * 10000, people: Math.ceil(people / chars.length), rounds });
  const all = {};
  const next = () => {
    const j = jobs.shift();
    if (!j) return Promise.resolve();
    return new Promise((ok, ng) => new Worker(__filename, { workerData: j }).on("message", (r) => ok((all[`${j.char}:${j.oppChar}`] = r))).on("error", ng)).then(next);
  };
  Promise.all([1, 2, 3, 4].map(next)).then(() => {
    for (const c of chars) for (const mode of ["read", "blank"]) {
      const sum = Array.from({ length: rounds }, (_, r) => chars.reduce((a, o) => a.map((v, i) => v + all[`${c}:${o}`][mode][r][i]), [0, 0, 0]));
      const show = [];
      for (let r = 0; r < rounds; r += 3) {
        const q = sum.slice(r, r + 3).reduce((a, x) => a.map((v, i) => v + x[i]), [0, 0, 0]);
        show.push(`${r + 1}〜${r + 3}: ${((q[1] / q[0]) * 100).toFixed(1)}%（体力差 ${((q[2] / q[0]) * 100).toFixed(1)}）`);
      }
      console.log(c, mode === "read" ? "覚える　" : "毎回忘れる", show.join("　"));
    }
    if (opt("--json", null)) fs.writeFileSync(opt("--json"), JSON.stringify(all));
  });
}

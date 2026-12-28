// 学習したAIモデルを戦わせて、勝率・技の使い方・時間切れの割合を見る。
// 使い方: node tools/ai/evaluate.js モデル.bin [--char soma] [--opp soma] [--level 2 | --vs 相手のモデル.bin] [--matches 200] [--json 保存先]
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const { evaluate } = require("./rollout.js");
const AI = globalThis.SF.ai;
if (!isMainThread) {
  parentPort.postMessage(evaluate(workerData));
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const char = opt("--char", "soma");
  const opp = opt("--opp", char);
  const vs = opt("--vs", null);
  const total = Number(opt("--matches", 200));
  const T = 4;
  const jobs = Array.from({ length: T }, (_, i) => ({ char, model: args[0], seed: 700000 + i * 10000, matches: Math.ceil(total / T), opponent: vs ? { kind: "model", char: opp, model: vs } : { kind: "cpu", char: opp, level: Number(opt("--level", 2)) } }));
  Promise.all(jobs.map((j) => new Promise((ok, ng) => new Worker(__filename, { workerData: j }).on("message", ok).on("error", ng)))).then((R) => {
    const n = R.reduce((a, r) => a + r.matches, 0);
    const avg = (f) => R.reduce((a, r) => a + f(r) * r.matches, 0) / n;
    const win = avg((r) => r.win);
    const uses = R[0].uses.map((_, i) => R.reduce((a, r) => a + r.uses[i], 0));
    const all = uses.reduce((a, b) => a + b, 0);
    const moves = {};
    for (const r of R) for (const [k, v] of Object.entries(r.moves)) for (const q in v) (moves[k] ||= { uses: 0, hits: 0, blocks: 0, damage: 0 })[q] += v[q];
    const dmg = Object.values(moves).reduce((a, m) => a + m.damage, 0);
    console.log(`${char} 対 ${opp}（${vs || ["よわい", "ふつう", "つよい"][Number(opt("--level", 2))]}）：勝率 ${(win * 100).toFixed(1)}%（±${(196 * Math.sqrt((win * (1 - win)) / n)).toFixed(1)}、${n}試合）　1試合 ${avg((r) => r.sec).toFixed(0)}秒　時間切れ ${(avg((r) => r.timeouts) * 100).toFixed(1)}%`);
    console.log("選んだ行動：" + uses.map((u, i) => [u, AI.ACTIONS[i].label]).sort((a, b) => b[0] - a[0]).filter(([u]) => u > all * 0.008).map(([u, l]) => `${l} ${((u / all) * 100).toFixed(1)}%`).join("、"));
    console.log("技（1試合の回数・当たった割合・ダメージの割合）：" + Object.entries(moves).sort((a, b) => b[1].damage - a[1].damage).slice(0, 16).map(([k, m]) => `${(globalThis.SF.characters.CHARACTERS[char].moves[k] || { name: k }).name} ${(m.uses / n).toFixed(1)}回 ${Math.round((m.hits / Math.max(1, m.uses)) * 100)}% ${((m.damage / dmg) * 100).toFixed(1)}%`).join("、"));
    if (opt("--json", null)) require("node:fs").writeFileSync(opt("--json"), JSON.stringify({ win, n, uses, moves }));
  });
}

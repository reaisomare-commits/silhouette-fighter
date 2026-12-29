// 別々に学習した強いAIを総当たりさせて、キャラの相性を確かめる（学習のたまたまの差をならす）。
// 使い方: node tools/ai/cross.js 保存先.json フォルダ1 フォルダ2 … [--matches 60] [--threads 4]
const fs = require("node:fs");
const path = require("node:path");
const { run } = require("./measure.js");
const chars = globalThis.SF.ai.OPPONENTS;
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d);
const dirs = args.slice(1, args.findIndex((x) => x.startsWith("--")) < 0 ? undefined : args.findIndex((x) => x.startsWith("--")));
const jobs = [];
const put = [];
for (let i = 0; i < chars.length; i++) for (let j = i; j < chars.length; j++) for (const [p, d] of dirs.entries()) for (const [q, e] of dirs.entries()) {
  if (i === j && p >= q) continue;
  const model = (dir, c) => ({ char: c, model: path.join(dir, c, "model.bin") });
  jobs.push({ a: model(d, chars[i]), b: model(e, chars[j]), matches: opt("--matches", 60), seed: 300000 });
  put.push([chars[i], chars[j], p, q]);
}
run(jobs, opt("--threads", 4)).then((R) => {
  const out = R.map((r, k) => ({ a: put[k][0], b: put[k][1], p: put[k][2], q: put[k][3], win: r.win / r.matches, timeouts: r.timeouts / r.rounds }));
  fs.writeFileSync(args[0], JSON.stringify(out));
  for (let i = 0; i < chars.length; i++) for (let j = i; j < chars.length; j++) {
    const x = out.filter((r) => r.a === chars[i] && r.b === chars[j]);
    console.log(`${chars[i]} 対 ${chars[j]}：平均 ${((x.reduce((s, r) => s + r.win, 0) / x.length) * 100).toFixed(0)}%`, x.map((r) => `${r.p + 1}-${r.q + 1}: ${(r.win * 100).toFixed(0)}%`).join("、"));
  }
});

// 強いAIから、調整の指標を作る：キャラの相性・技ごとの価値・場面の価値・ゲージの使い道・行動の使い分け。
// 使い方: node tools/ai/report.js モデルのフォルダ 保存先.json [--matches 200] [--ban 100] [--only matrix,hard,ban] [--threads 4]
//   フォルダは キャラ/model.bin が入ったもの（league.py の保存先）。
//   --ban は、技を1つ禁止したときの試合数（相手1人につき）。元の勝率からどれだけ下がるかが、その技の価値になる
const fs = require("node:fs");
const path = require("node:path");
const { run } = require("./measure.js");
const SF = globalThis.SF;
const AI = SF.ai;

// 禁止して調べるもの。複数の行動をまとめて禁止するものもある
const BANS = {
  ...Object.fromEntries(AI.ACTIONS.filter((a) => /^([nc]|s[fdb]?)(Light|Medium|Heavy)$|^super|^burst$/.test(a.id)).map((a) => [a.id, [a.id]])),
  throw: ["throw", "throwB"],
  gaugeGuard: ["gaugeGuard", "gaugeGuardLow"],
  cancel: ["x", "xf", "xb", "xu"],
  jump: ["jumpF", "jumpN", "jumpB"],
  dash: ["dash", "backdash"],
  combos: ["combo", "comboGauge"],
  setplays: Object.keys(AI.SET_KINDS).map((k) => `set_${k}`),
};
async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const [dir, file] = args;
  const only = opt("--only", "matrix,hard,ban").split(",");
  const threads = Number(opt("--threads", 4));
  const chars = AI.OPPONENTS.filter((c) => fs.existsSync(path.join(dir, c, "model.bin")));
  const model = (c) => path.join(dir, c, "model.bin");
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const jobs = [];
  const put = [];
  const job = (key, id, j) => {
    jobs.push(j);
    put.push([key, id]);
  };
  const n = Number(opt("--matches", 200));
  if (only.includes("matrix")) for (const a of chars) for (const b of chars) job("matrix", `${a}:${b}`, { a: { char: a, model: model(a) }, b: { char: b, model: model(b) }, matches: n });
  if (only.includes("hard")) for (const a of chars) for (const b of chars) job("hard", `${a}:${b}`, { a: { char: a, model: model(a) }, b: { char: b, level: 2 }, matches: n, seed: 600000 });
  if (only.includes("ban")) for (const a of chars) for (const b of chars) for (const id in BANS) job("ban", `${a}:${b}:${id}`, { a: { char: a, model: model(a), ban: BANS[id] }, b: { char: b, model: model(b) }, matches: Number(opt("--ban", 100)) });
  const res = await run(jobs, threads);
  res.forEach((r, i) => {
    const [key, id] = put[i];
    (out[key] ||= {})[id] = key === "ban" ? { win: r.win, matches: r.matches } : r;
  });
  fs.writeFileSync(file, JSON.stringify(out));
  const pct = (r) => `${((r.win / r.matches) * 100).toFixed(0)}%`;
  for (const key of ["matrix", "hard"]) if (out[key]) console.log(key, Object.entries(out[key]).map(([id, r]) => `${id} ${pct(r)}（${(r.frames / 60 / r.matches).toFixed(0)}秒・時間切れ${((r.timeouts / r.rounds) * 100).toFixed(0)}%）`).join("\n  "));
}
main();

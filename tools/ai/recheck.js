// 作戦書の候補のうち効いて見えたものを、別の種で多めに戦わせて確かめ直す（たくさん試した中の最大値は、まぐれで大きく出やすいため）。
// 使い方: node tools/ai/recheck.js 保存先.json モデルのフォルダ playbook.jsの結果.json [--min 5] [--matches 300] [--threads 2]
const fs = require("node:fs");
const path = require("node:path");
const { run, SPOTS } = require("./measure.js");
const AI = globalThis.SF.ai;
const GROUP = { guardLow: "ガード", guard: "ガード", gaugeGuard: "ガード", gaugeGuardLow: "ガード", x: "キャンセル", xf: "キャンセル", xb: "キャンセル", xu: "キャンセル", throw: "投げ", throwB: "投げ", combo: "連続技", comboGauge: "連続技" };
const membersOf = (g) => AI.ACTIONS.map((a) => a.id).filter((id) => (GROUP[id] || id) === g);
const [out, dir, from, ...rest] = process.argv.slice(2);
const opt = (k, d) => (rest.includes(k) ? Number(rest[rest.indexOf(k) + 1]) : d);
const N = opt("--matches", 300);
const jobs = [];
const names = [];
for (const [key, { plans }] of Object.entries(JSON.parse(fs.readFileSync(from, "utf8")))) {
  const [a, b] = key.split(":");
  const side = (char, more) => ({ char, model: path.join(dir, char, "model.bin"), ...more });
  const add = (plan, more) => names.push([key, plan]) && jobs.push({ a: side(a, more), b: side(b), matches: N, seed: 5000000 });
  add(null);
  for (const p of plans) if (p.drop[0] >= opt("--min", 5)) add(p, { banAt: [p.spot, membersOf(p.group)] });
}
run(jobs, opt("--threads", 2)).then((res) => {
  const data = {};
  res.forEach((r, i) => {
    const [key, p] = names[i];
    const w = r.win / r.matches;
    if (!p) data[key] = { win: w, plans: [] };
    else data[key].plans.push({ spot: p.spot, group: p.group, first: p.drop[0], win: w, n: r.matches });
  });
  fs.writeFileSync(out, JSON.stringify(data));
  for (const key in data) {
    console.log(`\n${key} 勝率 ${(data[key].win * 100).toFixed(1)}`);
    for (const p of data[key].plans) {
      const se = Math.sqrt((p.win * (1 - p.win) + data[key].win * (1 - data[key].win)) / p.n) * 100;
      console.log(`  ${SPOTS[p.spot]}：${(AI.ACTIONS.find((x) => x.id === p.group) || { label: p.group }).label}　1回目 -${p.first.toFixed(0)}　確かめ直し ${((p.win - data[key].win) * 100).toFixed(1)}（誤差 ±${(2 * se).toFixed(1)}）`);
    }
  }
});

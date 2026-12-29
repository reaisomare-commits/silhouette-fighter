// 作戦書の材料を作る：組み合わせごとに、強いAIが「どの場面で、何を、どれだけ選び、どれだけ得をしたか」から作戦の候補を選び、
// その場面でその行動を禁止すると勝率が本当に下がるかを確かめる。
// 使い方: node tools/ai/playbook.js 保存先.json モデルのフォルダ=report.jsの結果.json [2回目… 3回目…] [--tests 7] [--matches 100] [--threads 4]
const fs = require("node:fs");
const path = require("node:path");
const { run, SPOTS } = require("./measure.js");
const AI = globalThis.SF.ai;

// 同じ意味の行動はまとめる
const GROUP = { guardLow: "ガード", guard: "ガード", gaugeGuard: "ガード", gaugeGuardLow: "ガード", x: "キャンセル", xf: "キャンセル", xb: "キャンセル", xu: "キャンセル", throw: "投げ", throwB: "投げ", combo: "連続技", comboGauge: "連続技" };
const groupOf = (id) => GROUP[id] || id;
const membersOf = (g) => AI.ACTIONS.map((a) => a.id).filter((id) => groupOf(id) === g);
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d);
const runs = args.slice(1).filter((x) => x.includes("=")).map((x) => {
  const [dir, file] = x.split("=");
  return { dir, data: JSON.parse(fs.readFileSync(file, "utf8")) };
});
const out = {};
const jobs = [];
const put = [];
for (const key of Object.keys(runs[0].data.matrix)) {
  const [a, b] = key.split(":");
  const all = new Map();
  runs.forEach(({ data }, r) => {
    const m = data.matrix[key];
    for (const spot in SPOTS) {
      const rows = {};
      for (const [id, [n, sum]] of Object.entries(m.spots[spot] || {})) {
        const g = (rows[groupOf(id)] ||= [0, 0]);
        g[0] += n;
        g[1] += sum;
      }
      const total = Object.values(rows).reduce((x, v) => x + v[0], 0);
      const mean = Object.values(rows).reduce((x, v) => x + v[1], 0) / Math.max(1, total);
      for (const [g, [n, sum]] of Object.entries(rows)) {
        const c = all.get(`${spot}|${g}`) || { spot, group: g, share: [], gain: [], over: [], per: [] };
        c.share[r] = n / total;
        c.gain[r] = sum / n;
        c.over[r] = sum / n - mean; // その場面の平均より、どれだけ得か
        c.per[r] = n / m.matches;
        all.set(`${spot}|${g}`, c);
      }
    }
  });
  // どの学習でも選ばれている行動から、「1試合に何回×平均よりどれだけ得」が大きい順に候補にする
  const avg = (x) => Array.from({ length: runs.length }, (_, i) => x[i] || 0).reduce((p, v) => p + v, 0) / runs.length;
  const list = [...all.values()].filter((c) => c.group !== "wait" && !(c.spot === "contact" && /^set_/.test(c.group)) && c.per.filter((v) => v > 0.3).length >= Math.min(2, runs.length) && avg(c.over) > 0.3);
  list.sort((x, y) => avg(y.per) * avg(y.over) - avg(x.per) * avg(x.over));
  out[key] = { win: runs.map(({ data }) => data.matrix[key].win / data.matrix[key].matches), plans: list.slice(0, opt("--tests", 7)) };
  for (const c of out[key].plans) {
    c.drop = [];
    runs.forEach(({ dir }, r) => {
      jobs.push({ a: { char: a, model: path.join(dir, a, "model.bin"), banAt: [c.spot, membersOf(c.group)] }, b: { char: b, model: path.join(dir, b, "model.bin") }, matches: opt("--matches", 100) });
      put.push((res) => (c.drop[r] = ((a === b ? 0.5 : out[key].win[r]) - res.win / res.matches) * 100));
    });
  }
}
run(jobs, opt("--threads", 4)).then((res) => {
  res.forEach((x, i) => put[i](x));
  fs.writeFileSync(args[0], JSON.stringify(out));
  const label = (g) => (AI.ACTIONS.find((x) => x.id === g) || { label: g }).label;
  const f = (x, d = 1) => x.map((v) => (v === undefined ? "－" : v.toFixed(d))).join("/");
  for (const key in out) {
    console.log(`\n${key} 勝率 ${f(out[key].win.map((v) => v * 100), 0)}`);
    for (const c of out[key].plans) console.log(`  ${SPOTS[c.spot]}：${label(c.group)}　選ぶ割合 ${f(c.share.map((v) => v * 100), 0)}%　1試合 ${f(c.per)}回　得 ${f(c.gain)}　禁止すると -${f(c.drop, 0)}`);
  }
});

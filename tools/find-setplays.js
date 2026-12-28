// セットプレイ探しを画面なしで行い、表示して src/core/setplay-data.js に保存する（しくみは src/core/setplay.js）。
// 使い方: node tools/find-setplays.js [--dry] [--char キャラ] [保存先.json]
//   先に tools/find-combos.js --data で連続技のデータを作っておく（当てたときの得点に使う）。
//   場面＝起き上がり（距離6通り）と有利フレームのあと（12通り）× 画面中央・画面端 × ゲージなし・1本 × ふつう・影重ね中（影はゲージなしだけ）。
//   --dry：表示だけして、ゲームのデータは変えない
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
for (const f of ["constants", "rng", "input", "characters", "game", "combo", "combo-data", "setplay"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const P = SF.setplay;

// 始動ごとのダメージ：簡単な連続技と難しい連続技の平均
function values(char, where, bars) {
  const out = {};
  for (const [starter, by] of Object.entries(SF.comboData[char])) {
    const r = by[where][bars];
    const v = [r.easy, r.good].filter(Boolean).map((x) => x.damage);
    if (v.length) out[starter] = Math.round(v.reduce((a, b) => a + b, 0) / v.length);
  }
  return out;
}
function job(char, { kind, id, where, bars, echo }) {
  const chars = [char, char];
  const sit = kind === "wake" ? P.wakeup({ chars, where, gap: id, echo }) : P.advantage({ chars, where, id });
  if (kind !== "wake" && echo) return null;
  const r = P.study(sit, chars, { me: values(char, where, echo ? "echo" : bars), opp: values(char, "mid", 0) }, { me: bars, opp: bars }, echo);
  return { kind, id, where, bars, echo, dist: Math.round(sit.dist), ...r };
}

if (!isMainThread) {
  parentPort.on("message", (j) => parentPort.postMessage(job(workerData, j)));
} else {
  const args = process.argv.slice(2);
  const char = args.includes("--char") ? args[args.indexOf("--char") + 1] : "soma";
  const out = args.find((a) => a.endsWith(".json"));
  const jobs = [];
  for (const where of ["mid", "corner"]) {
    for (const bars of [0, 1]) {
      for (const id of P.GAPS) jobs.push({ kind: "wake", id, where, bars, echo: false });
      for (const id of Object.keys(P.ADVANTAGES)) jobs.push({ kind: "adv", id, where, bars, echo: false });
    }
    for (const id of P.GAPS) jobs.push({ kind: "wake", id, where, bars: 0, echo: true });
  }
  const results = [];
  const t0 = Date.now();
  let next = 0;
  let done = 0;
  const finish = () => {
    for (const r of results) {
      const name = r.kind === "wake" ? `起き上がり・距離${r.id}${r.echo ? "・影重ね中" : ""}` : P.ADVANTAGES[r.id].label;
      console.log(`\n■ ${name}・${r.where === "mid" ? "画面中央" : "画面端"}・ゲージ${r.bars}本：取れる点 ${r.value}　相手の返し ${Object.entries(r.answers).map(([k, v]) => `${P.DEFENCES[k].label}${v}%`).join("・")}`);
      for (const p of r.plans) console.log(`  ${String(p.weight).padStart(3)}% ${p.group}（${p.steps.map((s) => `${s.at}:${s.act}`).join(" ")}）`);
    }
    const slim = (r) => ({ value: r.value, dist: r.dist, plans: r.plans.map((p) => ({ w: p.weight, id: p.group, steps: p.steps.map((s) => [s.at, s.act]), ...(p.bait ? { bait: true } : {}) })), answers: r.answers });
    const data = { wake: {}, echo: {}, adv: {} };
    for (const r of results) {
      const group = r.kind === "adv" ? data.adv : r.echo ? data.echo : data.wake;
      const at = ((group[r.where] ||= {})[r.bars] ||= {});
      at[r.id] = slim(r);
    }
    console.log(`\n${jobs.length}の場面で ${results.reduce((n, r) => n + r.runs, 0)} 回戦わせた（${((Date.now() - t0) / 1000).toFixed(0)}秒）`);
    if (out) fs.writeFileSync(out, JSON.stringify({ version: SF.constants.VERSION, char, results }, null, 1));
    if (args.includes("--dry")) return;
    const file = path.join(__dirname, "../src/core/setplay-data.js");
    fs.writeFileSync(file, `// CPU が使うセットプレイ（tools/find-setplays.js が作る。手で直さない）。ver ${SF.constants.VERSION} の数字で探したもの\n(function (root) {\n  const SF = (root.SF = root.SF || {});\n  SF.setplayData = SF.setplayData || {};\n  SF.setplayData.${char} = ${JSON.stringify(data)};\n})(globalThis);\n`);
    console.log(`${file} に書いた（${(fs.statSync(file).size / 1024).toFixed(0)}KB）`);
  };
  for (let i = 0; i < Math.min(os.cpus().length, jobs.length); i++) {
    const w = new Worker(__filename, { workerData: char });
    let mine = -1;
    const give = () => (next < jobs.length ? w.postMessage(jobs[(mine = next++)]) : w.terminate());
    w.on("message", (r) => {
      results[mine] = r;
      done += 1;
      give();
      if (done === jobs.length) finish();
    });
    w.on("error", (e) => {
      throw e;
    });
    give();
  }
}

// コンボ探しを画面なしで行い、見つかったものを表示・保存する（しくみは src/core/combo.js）。
// 使い方: node tools/find-combos.js [保存先.json] [--only 始動] [--gauge 0,1,2,3,echo] [--char キャラ] [--loops] [--data [--from 保存.json]] [--rule 名前=数字,…]
//   例: node tools/find-combos.js combos.json
//   始動（light・low・medium・heavy・sweep・overhead・jumpin・throw・antiAir・crumple・any）× 画面中央・画面端 × 始めのゲージ（使わない・1本・2本・3本・影重ね中）ごとに探す。
//   それぞれ3つを選ぶ：
//     easy … 入力が7つまでで、押すタイミングの幅が4フレーム以上ある（簡単）
//     good … 入力が14までで、幅が3フレーム以上ある（人が練習すれば出せる）
//     max  … 押し方の難しさを考えない、いちばんダメージの大きいもの
//   --data：見つけたものを、CPU が使う形で src/core/combo-data.js に書く。--from 保存.json[,保存2.json]：探さずに、保存した結果から書く
//   --loops：ダメージではなく当たった数の多いものを探す。ずっと続いてしまう連続技（永久コンボ）がないかの確認用
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
for (const f of ["constants", "rng", "input", "characters", "game", "combo"]) require(`../src/core/${f}.js`);
const K = globalThis.SF.combo;
// --rule 名前=数字：src/core/characters.js の BATTLE の数字を、試しに変えて探す（ゲームの数字は変えない）
const ruleAt = process.argv.indexOf("--rule");
if (ruleAt > 0)
  for (const kv of process.argv[ruleAt + 1].split(",")) {
    const [k, v] = kv.split("=");
    if (typeof globalThis.SF.characters.BATTLE[k] !== "number") throw new Error(`--rule の ${k} がない`);
    globalThis.SF.characters.BATTLE[k] = Number(v);
  }
const FULL = globalThis.SF.game.GAUGE_FULL;

const EASY = { inputs: 7, window: 4 };
const GOOD = { inputs: 14, window: 3 };
const LOOP_HITS = 60; // これだけ当たり続けたら、終わらないとみなす

const minWindow = (w) => Math.min(...w.filter((x) => x !== null), 99);
// 候補の上から順に確かめて、条件に合う最初のものを返す
function pick(setup, list, rule) {
  for (const row of list) {
    if (rule && row.steps.length > rule.inputs + 3) continue; // 要らない入力を取りのぞいても長すぎる
    const ok = K.verify(setup, row);
    const t = ok && K.trim(setup, ok);
    if (!t || (rule && t.steps.length > rule.inputs)) continue;
    const w = K.windows(setup, t);
    if (rule && minWindow(w) < rule.window) continue;
    const v = K.verify(setup, t);
    if (v) return { damage: v.damage, hits: v.hits, spent: v.spent, gaugeEnd: v.gaugeEnd, window: minWindow(w), windows: w, steps: v.steps, names: K.names(setup, v.steps) };
  }
  return null;
}

function job({ starter, place, bars, chars, loops }) {
  const echo = bars === "echo";
  const setup = { chars, starter, place, gauge: echo ? 0 : bars * FULL, echo };
  const spend = bars !== 0;
  if (loops) {
    const r = K.search(setup, { by: "hits", spend, maxHits: LOOP_HITS, depth: 120, limit: 200, keep: 5 });
    return { starter, place, bars, ongoing: r.ongoing, hits: r.list[0].hits, damage: r.list[0].damage, steps: r.list[0].steps, tried: r.tried };
  }
  const human = K.search(setup, { spend, margin: 2, limit: 250 });
  const free = K.search(setup, { spend, limit: 300 });
  const good = pick(setup, human.list, GOOD);
  const easy = pick(setup, human.list, EASY);
  const max = [pick(setup, free.list), pick(setup, human.list)].filter(Boolean).sort((a, b) => b.damage - a.damage)[0] || null;
  return { starter, place, bars, easy, good, max, tried: human.tried + free.tried, ongoing: human.ongoing + free.ongoing };
}

if (!isMainThread) {
  parentPort.on("message", (j) => parentPort.postMessage(job({ ...j, ...workerData })));
} else {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const only = opt("--only");
  const gauge = opt("--gauge");
  const char = opt("--char") || "soma";
  const loops = args.includes("--loops");
  const out = args.find((a) => a.endsWith(".json") && args[args.indexOf(a) - 1] !== "--from");
  const from = opt("--from");
  // CPU が使うデータ：[始動][場所][ゲージ] に、簡単なもの（easy）と難しいもの（good）
  // 前のデータにもっと強いものがあり、今の数字でも確かめ（verify）と幅の条件に通るなら、それを残す（探し方を変えると、少しだけ見のがすことがあるため）
  const keepOld = (setup, kind, found) => {
    const old = ((((((globalThis.SF.comboData || {})[char] || {})[setup.starter] || {})[setup.place] || {})[setup.echo ? "echo" : setup.gauge / FULL]) || {})[kind];
    if (!old || (found && found.damage >= old.damage)) return found;
    const first = K.starterOf(setup).steps;
    let hit = -1;
    K.replay(setup, first, { watch: (st, t) => hit < 0 && st.fighters[1].combo > 0 && (hit = t + 1) });
    const steps = [...first, ...old.steps.map(([t, act]) => ({ t: hit + t, act }))];
    const v = K.verify(setup, { steps, damage: old.damage, hits: old.hits });
    const rule = kind === "easy" ? EASY : GOOD;
    if (!v || steps.length > rule.inputs || minWindow(K.windows(setup, v)) < rule.window) return found;
    kept += 1;
    return v;
  };
  let kept = 0;
  const writeData = (list) => {
    const data = {};
    require("../src/core/combo-data.js");
    for (const r of list) {
      if (r.starter === "any") continue;
      const setup = { chars: [char, char], starter: r.starter, place: r.place, gauge: r.bars === "echo" ? 0 : r.bars * FULL, echo: r.bars === "echo" };
      const at = ((((data[r.starter] ||= {})[r.place] ||= {})[r.bars] ||= {}));
      for (const k of ["easy", "good"]) r[k] = keepOld(setup, k, r[k]);
      for (const k of ["easy", "good"]) if (r[k] && r[k].hits > 1) at[k] = { damage: r[k].damage, hits: r[k].hits, spent: r[k].spent, ...K.compile(setup, r[k].steps) };
    }
    const file = path.join(__dirname, "../src/core/combo-data.js");
    const size = require("./data-file.js").writeCharData(file, `CPU が使う連続技（tools/find-combos.js --data が作る。手で直さない）`, "comboData", char, data, globalThis.SF.constants.VERSION);
    console.log(`前のデータから残したもの ${kept}通り`);
    console.log(`${file} の ${char} を書いた（全体 ${(size / 1024).toFixed(0)}KB）`);
  };
  if (from) {
    writeData(from.split(",").flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")).results));
    process.exit(0);
  }
  // 百鬼門（ゲンマ）は門の場所が毎回違い、そのとおりにはつながらないので調べない
  const boost = !globalThis.SF.characters.CHARACTERS[char].moves.super3.gates;
  const jobs = [];
  for (const starter of Object.keys(K.startersOf(char))) for (const place of Object.keys(K.PLACES)) for (const bars of [...(loops ? [0, 3] : [0, 1, 2, 3]), ...(boost ? ["echo"] : [])]) if ((!only || only.split(",").includes(starter)) && (!gauge || gauge.split(",").includes(String(bars)))) jobs.push({ starter, place, bars });
  const results = new Array(jobs.length);
  const t0 = Date.now();
  let next = 0;
  let done = 0;
  const finish = () => {
    // ゲージが少なくても出せるものは、多いときにも出せる。そちらの方が強ければ、それに差しかえる
    for (const r of loops ? [] : results) {
      const less = results.find((x) => x.starter === r.starter && x.place === r.place && x.bars === r.bars - 1);
      if (!less) continue;
      const setup = { chars: [char, char], starter: r.starter, place: r.place, gauge: r.bars * FULL };
      for (const k of ["easy", "good", "max"]) {
        const c = less[k];
        const v = c && c.damage > (r[k] ? r[k].damage : 0) && K.verify(setup, c);
        if (v) r[k] = { ...c, gaugeEnd: v.gaugeEnd };
      }
    }
    for (const r of results) {
      console.log(`\n■ ${K.startersOf(char)[r.starter].label}・${K.PLACES[r.place]}・${r.bars === "echo" ? "影重ね中（残りゲージ0）" : r.bars ? `ゲージ${r.bars}本から` : "ゲージなし"}`);
      if (loops) {
        console.log(`  いちばん長いもの ${r.hits}発（${r.damage}ダメージ）${r.ongoing ? `  ★ ${LOOP_HITS}発を超えて続くものがある` : ""}`);
        continue;
      }
      for (const k of ["easy", "good", "max"]) {
        const c = r[k];
        if (c) console.log(`  ${k.padEnd(4)} ${c.damage}ダメージ ${c.hits}発 ゲージ${c.spent}本 幅${c.window}F：${c.names.join(" → ")}`);
      }
    }
    const tried = results.reduce((n, r) => n + r.tried, 0);
    console.log(`\n${jobs.length}通りの条件で ${tried} 回試した（${((Date.now() - t0) / 1000).toFixed(0)}秒）。続きすぎるもの ${results.reduce((n, r) => n + r.ongoing, 0)} 件`);
    if (args.includes("--data")) writeData(results);
    if (out) fs.writeFileSync(out, JSON.stringify({ version: globalThis.SF.constants.VERSION, char, tried, results }, null, 1));
  };
  for (let i = 0; i < Math.min(os.cpus().length, jobs.length); i++) {
    const w = new Worker(__filename, { argv: process.argv.slice(2), workerData: { chars: [char, char], loops } });
    let mine = -1;
    const give = () => (next < jobs.length ? w.postMessage(jobs[(mine = next++)]) : w.terminate());
    w.on("message", (r) => {
      results[mine] = r;
      done += 1;
      if (process.stderr.isTTY) process.stderr.write(`\r${done}/${jobs.length}`);
      give();
      if (done === jobs.length) finish();
    });
    w.on("error", (e) => {
      throw e;
    });
    give();
  }
}

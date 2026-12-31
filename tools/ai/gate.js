// 癖読みAIの合格判定：新しいモデルと今のモデルを、同じ相手・同じ種で戦わせて比べ、キャラごとに「入れ替えてよいか」を決める。
// 使い方: node tools/ai/gate.js 候補の ai-data.js [--now 今の ai-data.js（初めの値は src/core/ai-data.js）] [--people 60（相手の種類・キャラの組み合わせごと）] [--threads 4] [--json 保存先] [--only-now（今のモデルだけを測る）]
//   相手はいつも同じ（tools/ai/fixed-opponents.js に入れた、ver 0.17.2 の土台と、練習に使っていない別の学習のモデル。ゲームのAIを入れ替えても変えない）
//   1人の相手と6ラウンド続けて戦い、癖の記録は次のラウンドへ持ち越す（ゲームの中と同じ）。
//   どちらのモデルも、癖のある人とは、癖をまったく記録しない場合（読まない）と、記録は見るが専門AIに切りかえない場合でも戦わせ、癖読みそのものの効果を測る。
// 合格（キャラごと）：どの種類の相手でも、差の下限（95%）が −3ポイントより上。そのうえで、全部をならした差の下限が 0 より上
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
require("./rollout.js");
const fast = require("./forward.js");
const SF = globalThis.SF;
const AI = SF.ai;
const { SCENES, DEEDS, createTable } = SF.habits;
const ROUNDS = 6;
const KINDS = {
  plain: "癖のないAI（ver 0.17.2）",
  other: "癖のないAI（練習に使っていない学習）",
  cpu: "つよいCPU",
  mild: "弱い癖（練習より弱い）",
  strong: "強い癖",
  change: "途中で癖が変わる人",
  otherStrong: "強い癖（練習に使っていない学習）",
};
const HABITS = ["mild", "strong", "change", "otherStrong"];
const LIMIT = -3;

// ai-data.js の形のファイルを、今のゲームのデータと混ぜずに読む
function readData(file) {
  const keep = SF.aiData;
  SF.aiData = undefined;
  new Function(fs.readFileSync(file, "utf8"))();
  const data = SF.aiData;
  SF.aiData = keep;
  return data;
}
const cache = {};
function modelsOf(file) {
  if (cache[file]) return cache[file];
  const data = readData(file);
  const made = {};
  const get = (key) => (key in made ? made[key] : (made[key] = data[key] ? fast(AI.unpack(data[key])) : null));
  return (cache[file] = { rate: data.rate, get });
}
const FIXED = path.join(__dirname, "fixed-opponents.js");

// その人の癖。どの場面でも deed をしたがる（k＝強さ。練習では 4〜9）
const habit = (deed, k) => SCENES.map(() => DEEDS.map((_, d) => (d === deed ? k : 0)));
function person(kind, p, round) {
  const d = p % DEEDS.length;
  if (kind === "mild") return habit(d, 3);
  if (kind === "strong" || kind === "otherStrong") return habit(d, 6.5);
  if (kind === "change") return habit(round < ROUNDS / 2 ? d : (d + 3) % DEEDS.length, 5);
  return null;
}

// 1人と6ラウンド。返り値＝勝ち数（引き分けは0.5）
function meet({ file, char, oppChar, kind, p, read }) {
  const mine = modelsOf(file);
  const fixed = modelsOf(FIXED);
  const table = createTable();
  let win = 0;
  for (let r = 0; r < ROUNDS; r++) {
    const side = (p + r) % 2;
    const seed = 40000000 + p * 100 + r;
    const st = SF.game.createGame(seed, side ? [oppChar, char] : [char, oppChar], { intro: false });
    const me = AI.createAi(mine.get(char), seed + 1, { table, rate: mine.rate, book: read === "table" ? null : (id) => mine.get(`${char}_${id}`), noRead: !read });
    const byRule = kind === "cpu";
    const opp = byRule ? SF.cpu.createCpu(2, seed + 2) : AI.createAi(fixed.get(`${oppChar}_${/^other/.test(kind) ? "other" : "base"}`), seed + 2, { bias: person(kind, p, r), rate: fixed.rate });
    for (let i = 0; i < 4000 && st.round.phase === SF.game.PHASE.FIGHT; i++) {
      const a = AI.input(me, st, side);
      const b = byRule ? SF.cpu.input(opp, st, 1 - side) : AI.input(opp, st, 1 - side);
      SF.game.step(st, side ? [b, a] : [a, b]);
    }
    win += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
  }
  return win / ROUNDS;
}

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
// 差の平均と、95%の幅（ポイント）
function gap(v) {
  const m = mean(v);
  return { mean: m * 100, err: (196 * Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1))) / Math.sqrt(v.length) };
}
// rows＝種類ごとの、同じ相手との勝率の差の並び。種類を同じ重みでならした差と合否を返す
function judge(rows) {
  const by = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, gap(v)]));
  const g = Object.values(by);
  const all = { mean: mean(g.map((x) => x.mean)), err: Math.sqrt(g.reduce((a, x) => a + x.err ** 2, 0)) / g.length };
  const worse = Object.keys(by).filter((k) => by[k].mean - by[k].err <= LIMIT);
  return { by, all, worse, ok: worse.length === 0 && all.mean - all.err > 0 };
}
const show = (g) => `${g.mean >= 0 ? "+" : ""}${g.mean.toFixed(1)}（±${g.err.toFixed(1)}）`;

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const now = path.resolve(opt("--now", path.join(__dirname, "../../src/core/ai-data.js")));
  const files = args.includes("--only-now") ? { now } : { now, new: path.resolve(args[0]) };
  const people = Number(opt("--people", 60));
  const jobs = [];
  const CHUNK = 10;
  for (const char of AI.OPPONENTS) for (const oppChar of AI.OPPONENTS) for (const kind of Object.keys(KINDS)) for (const who in files) for (const read of HABITS.includes(kind) ? [true, "table", false] : [true]) for (let from = 0; from < people; from += CHUNK) jobs.push({ file: files[who], who, char, oppChar, kind, read, from, n: Math.min(CHUNK, people - from) });
  const got = {}; // 名前 → 人ごとの勝率
  const threads = Number(opt("--threads", 4));
  let next = 0;
  await Promise.all(Array.from({ length: threads }, () => new Promise((ok, ng) => {
    const w = new Worker(__filename, { workerData: "gate" });
    let j = null;
    const give = () => (next < jobs.length ? w.postMessage((j = jobs[next++])) : w.terminate().then(ok));
    w.on("message", (list) => {
      list.forEach((v, i) => ((got[[j.who, j.char, j.kind, j.read].join()] ||= {})[`${j.oppChar}${j.from + i}`] = v));
      give();
    });
    w.on("error", ng);
    give();
  })));
  const list = (...k) => got[k.join()];
  const diff = (a, b) => Object.keys(a).map((p) => a[p] - b[p]);
  const out = { version: SF.constants.VERSION, people, rounds: ROUNDS, chars: {} };
  for (const char of AI.OPPONENTS) {
    const c = (out.chars[char] = { win: {}, reading: {} });
    console.log(`\n■ ${SF.characters.CHARACTERS[char].name}`);
    for (const who in files) {
      c.win[who] = Object.fromEntries(Object.keys(KINDS).map((k) => [k, +(mean(Object.values(list(who, char, k, true))) * 100).toFixed(1)]));
      console.log(`  ${who === "now" ? "今　　" : "新しい"} 勝率：${Object.entries(c.win[who]).map(([k, v]) => `${KINDS[k]} ${v}%`).join("、")}`);
      const effect = (read) => judge(Object.fromEntries(HABITS.map((k) => [k, diff(list(who, char, k, read), list(who, char, k, false))])));
      c.reading[who] = { full: effect(true), table: effect("table") };
      console.log(`  　　　 癖読みの効果（読まないときとの差）：専門AIに切りかえる ${show(c.reading[who].full.all)}、切りかえない ${show(c.reading[who].table.all)}`);
    }
    if (files.new) {
      c.judge = judge(Object.fromEntries(Object.keys(KINDS).map((k) => [k, diff(list("new", char, k, true), list("now", char, k, true))])));
      console.log(`  差：${Object.entries(c.judge.by).map(([k, g]) => `${KINDS[k]} ${show(g)}`).join("、")}`);
      console.log(`  → ${c.judge.ok ? "合格" : "不合格"}　全部をならした差 ${show(c.judge.all)}${c.judge.worse.length ? `　弱くなったかもしれない相手：${c.judge.worse.map((k) => KINDS[k]).join("・")}` : ""}`);
    }
  }
  if (opt("--json", null)) fs.writeFileSync(opt("--json"), JSON.stringify(out, null, 1));
}

if (!isMainThread && workerData === "gate") parentPort.on("message", (j) => parentPort.postMessage(Array.from({ length: j.n }, (_, i) => meet({ ...j, p: j.from + i }))));
else if (require.main === module) main();
module.exports = { judge, gap, meet, readData, FIXED };

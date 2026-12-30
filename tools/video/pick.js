// 動画に使うものを選んで tools/video/combos.json に書く。
//   1. 技の見本：技ごとに、相手との距離と押すタイミングを総当たりして、当たる（掴む）置き方を選ぶ
//   2. コンボ：tools/find-combos.js が保存した結果（キャラごとの .json）から、入門と最難関を選ぶ
// 使い方: node tools/video/pick.js [コンボ探しの結果のフォルダ]（中に soma.json・gou4.json・genma4.json）
const fs = require("node:fs");
const path = require("node:path");
for (const f of ["constants", "rng", "input", "keyconfig", "characters", "game", "combo"]) require(`../../src/core/${f}.js`);
require("./studio.js");
require("./scenes.js");
const SF = globalThis.SF;
const { track } = SF.studio;
const { place } = SF.videoKit;
const { CHARACTERS } = SF.characters;
const G = SF.game;
const CHARS = ["soma", "gou4", "genma4"];

// ---- 1. 技の見本 ----
const OK = new Set(["hit", "launch", "airHit", "thrown", "down"]);
// 1回動かして、相手が何フレーム目に当たったか（掴まれたか）。当たらなければ -1
function trial(char, gap, p1, p2, n = 150) {
  const st = G.createGame(1, [char, "soma"], { intro: false, training: true });
  place(gap)(st);
  const f0 = st.fighters[0];
  f0.gauge = G.gaugeMax(f0); // 1G が出るように
  let move = "";
  for (let t = 0; t < n; t++) {
    G.step(st, [p1(t, f0, st), p2 ? p2(t, st.fighters[1], st) : 0]);
    if (f0.move) move = move || f0.move;
    if (OK.has(st.fighters[1].pose)) return { at: t, move };
  }
  return { at: -1, move };
}
// 技の書き方の一覧（キャラごと）
function movesOf(char) {
  const out = [];
  for (const d of ["5", "6", "2", "4"]) for (const b of ["A", "B", "C"]) out.push(`S${b}${d}`);
  for (const d of ["5", "6", "2"]) for (const b of ["A", "B", "C"]) out.push(`JS${b}${d}`);
  out.push("T", "1G");
  return out;
}
// 技の見本の置き方を探す。結果 { spec, gap, p1:[...], p2:[...], hit, move }
function demo(char, spec) {
  const air = spec.startsWith("J");
  const press = air ? spec.slice(1) : spec;
  const tries = [];
  // 飛び道具は遠くから、対空（ソウマの天衝掌・ゲンマの闇柱・ゴウのつかみ上げ）は跳んでくる相手に
  const ch = CHARACTERS[char];
  const m = /^S([ABC])([5624])$/.exec(spec);
  const kind = m && ch.specials[{ 5: "neutral", 6: "forward", 2: "down", 4: "back" }[m[2]]];
  const mv = kind && ch.moves[kind + { A: "Light", B: "Medium", C: "Heavy" }[m[1]]];
  const far = mv && mv.projectile;
  const antiAir = m && m[2] === "2";
  const gaps = far ? [300, 250, 200, 160] : [70, 90, 120, 160, 200, 250, 300];
  if (!air) {
    // 地上：そのまま押す／跳んでくる相手に押す（対空）／歩いてくる相手に押す（罠）
    const aa = [];
    for (const gap of [160, 200, 240]) for (let t = 6; t <= 36; t += 2) aa.push({ gap, p1: [["w", t], press, ["w", 100]], p2: [["9", 4], ["w", 80]], aa: true });
    if (antiAir) tries.push(...aa);
    for (const gap of gaps) tries.push({ gap, p1: [["w", 4], press, ["w", 100]], p2: [] });
    if (!antiAir) tries.push(...aa);
    for (const gap of [120, 160, 200, 250]) tries.push({ gap, p1: [["w", 4], press, ["w", 100]], p2: [["w", 30], ["6", 80]] });
  } else {
    // 空中：前ジャンプか垂直ジャンプのあとで押す／一緒に跳んだ相手に押す（空中の投げ）
    for (const j of ["9", "8"]) for (const gap of [90, 130, 170, 220]) for (let t = 8; t <= 30; t += 2) tries.push({ gap, p1: [[j, 4], ["w", t - 4], press, ["w", 100]], p2: [] });
    for (const gap of [70, 100, 130]) for (let t = 6; t <= 30; t += 2) tries.push({ gap, p1: [["9", 4], ["w", t - 4], press, ["w", 100]], p2: [["8", 4], ["w", 80]] });
  }
  let first = null;
  for (const x of tries) {
    const r = trial(char, x.gap, track(x.p1), x.p2.length ? track(x.p2) : null);
    if (!first) first = { ...x, hit: -1, move: r.move };
    if (r.at >= 0) return { spec, ...x, hit: r.at, move: r.move };
  }
  return { spec, ...first }; // 当たらない技（攻撃しない移動など）は、いちばん素直な置き方
}

// ---- 2. コンボ ----
// find-combos.js の結果の1行を、動画で使う形に（相手が何もしていなくても同じだけ当たるか確かめる）
function combo(char, r, kind) {
  const row = r[kind];
  if (!row) return null;
  const setup = { chars: [char, char], starter: r.starter, place: r.place, gauge: r.bars === "echo" ? 0 : r.bars * G.GAUGE_FULL, echo: r.bars === "echo" };
  const rep = SF.combo.replay(setup, row.steps);
  if (rep.hits !== row.hits || rep.damage !== row.damage) return null;
  return { starter: r.starter, starterLabel: SF.combo.startersOf(char)[r.starter].label, place: r.place, bars: r.bars, kind, damage: row.damage, hits: row.hits, spent: row.spent, window: row.window, windows: row.windows, steps: row.steps, names: row.names };
}
function pickCombos(char, results) {
  const rows = [];
  for (const r of results) for (const kind of ["easy", "good", "max"]) {
    const c = combo(char, r, kind);
    if (c) rows.push(c);
  }
  const plain = (c) => c.bars !== "echo";
  // 入門：画面中央・弱（A）から・easy（入力7つまで・幅4F以上）。ゲージなしと、ゲージ1本から1つずつ
  const easy = rows.filter((c) => plain(c) && c.kind === "easy" && c.place === "mid" && c.starter === "light");
  const intro = [0, 1].map((b) => easy.find((c) => c.bars === b)).filter(Boolean);
  // 最難関：押し方の難しさを考えずに探した max のうち、いちばん痛いもの。ゲージなしと、ゲージ3本から1つずつ
  const maxOf = (bars) => rows.filter((c) => plain(c) && c.bars === bars && c.kind === "max").sort((a, b) => b.damage - a.damage || a.window - b.window);
  const hardOf = (bars) => maxOf(bars)[0];
  const hard = [hardOf(0), hardOf(3)].filter(Boolean);
  return { intro, hard };
}

function main() {
  const dir = process.argv[2];
  const out = { moves: {}, combos: {} };
  for (const char of CHARS) {
    out.moves[char] = {};
    for (const spec of movesOf(char)) {
      const d = demo(char, spec);
      out.moves[char][spec] = d;
      const name = d.move && CHARACTERS[char].moves[d.move] ? CHARACTERS[char].moves[d.move].name : d.move || "（出ない）";
      console.log(`${char} ${spec} ${name}  距離${d.gap} ${d.aa ? "対空 " : ""}${d.hit >= 0 ? `${d.hit}F目に当たる` : "当たらない"}`);
    }
    const file = dir && path.join(dir, `${char}.json`);
    if (file && fs.existsSync(file)) {
      out.combos[char] = pickCombos(char, JSON.parse(fs.readFileSync(file, "utf8")).results);
      for (const c of [...out.combos[char].intro, ...out.combos[char].hard]) console.log(`  ${c.kind} ${c.starterLabel}・${c.place}・${c.bars}本 ${c.damage}ダメージ ${c.hits}発 幅${c.window}F：${c.names.join(" → ")}`);
    }
  }
  fs.writeFileSync(path.join(__dirname, "combos.json"), JSON.stringify(out));
}
main();

// 癖読みAIが、同じ人と戦うほど強くなるかを調べる。癖のある相手（決まった動きをくり返す）と続けて戦い、何ラウンド目かごとの勝率を見る。
// 比べるため、毎ラウンド記録を消した場合と、まったく読まない場合も、同じ相手・同じ種で戦わせる。
// 使い方: node tools/ai/check-habits.js 癖読みAIのフォルダ 相手のモデルのフォルダ [--people 200] [--rounds 12] [--known 10（始めから、場面ごとに約10回見た記録を持たせる）] [--books 専門のモデルのフォルダ（キャラ-種類/model.bin）] [--same（どの場面でも同じことをする人だけ）] [--json 保存先]
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");
const { load, habitPlayer, pastTable } = require("./rollout.js");
const SF = globalThis.SF;
const AI = SF.ai;
const share = (f) => f.health / SF.characters.CHARACTERS[f.charId].health;

function play({ books, same, known, me, opp, char, oppChar, from, people, rounds }) {
  const styles = {};
  for (const { id } of SF.habits.STYLES) if (books && fs.existsSync(`${books}/${char}-${id}/model.bin`)) styles[id] = load(`${books}/${char}-${id}/model.bin`);
  const book = books ? (id) => styles[id] || null : null;
  const out = { read: [], blank: [], blind: [], people: [] };
  for (let p = from; p < from + people; p++) {
    const person = { read: [0, 0, 0], blank: [0, 0, 0], blind: [0, 0, 0] }; // 前半と後半のラウンドの勝ち数（人ごと）
    out.people.push(person);
    for (const mode of ["read", "blank", "blind"]) {
      const rng = SF.rng.createRng(900000 + p * 77);
      const R = (n) => SF.rng.nextInt(rng, n);
      const habit = habitPlayer(R, same || undefined);
      person.one = habit.one;
      let table = known && mode === "read" ? pastTable(R, habit, SF.aiData.rate[`${char}:${oppChar}`], known) : SF.habits.createTable();
      for (let r = 0; r < rounds; r++) {
        if (mode === "blank") table = SF.habits.createTable();
        const side = (p + r) % 2;
        const st = SF.game.createGame(p * 100 + r, side ? [oppChar, char] : [char, oppChar], { intro: false });
        const ais = [0, 1].map((k) => (k === side ? AI.createAi(load(me), p * 1000 + r, { table, book }) : AI.createAi(load(opp), p * 1000 + r + 500, habit)));
        if (mode === "blind") ais[side].watch.onCount = () => (ais[side].watch.wait.length = 0); // 記録を1つも残さない
        for (let i = 0; i < 4000 && st.round.phase === SF.game.PHASE.FIGHT; i++) SF.game.step(st, ais.map((a, k) => AI.input(a, st, k)));
        const q = (out[mode][r] ||= [0, 0, 0]);
        q[0] += 1;
        person[mode][r < 3 ? 0 : 1] += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
        q[1] += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
        if (r >= 3) person[mode][2] += share(st.fighters[side]) - share(st.fighters[1 - side]);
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
  for (const char of chars) for (const oppChar of chars) jobs.push({ books: opt("--books", ""), same: args.includes("--same"), known: Number(opt("--known", 0)), char, oppChar, me: path.join(args[0], char, "model.bin"), opp: path.join(args[1], oppChar, "model.bin"), from: jobs.length * 10000, people: Math.ceil(people / chars.length), rounds });
  const all = {};
  const next = () => {
    const j = jobs.shift();
    if (!j) return Promise.resolve();
    return new Promise((ok, ng) => new Worker(__filename, { workerData: j }).on("message", (r) => ok((all[`${j.char}:${j.oppChar}`] = r))).on("error", ng)).then(next);
  };
  Promise.all([1, 2, 3, 4].map(next)).then(() => {
    for (const c of chars) for (const mode of ["read", "blank", "blind"]) {
      const sum = Array.from({ length: rounds }, (_, r) => chars.reduce((a, o) => a.map((v, i) => v + all[`${c}:${o}`][mode][r][i]), [0, 0, 0]));
      const show = [];
      for (let r = 0; r < rounds; r += 3) {
        const q = sum.slice(r, r + 3).reduce((a, x) => a.map((v, i) => v + x[i]), [0, 0, 0]);
        show.push(`${r + 1}〜${r + 3}: ${((q[1] / q[0]) * 100).toFixed(1)}%（体力差 ${((q[2] / q[0]) * 100).toFixed(1)}）`);
      }
      console.log(c, { read: "覚える　　", blank: "毎回忘れる", blind: "読まない　" }[mode], show.join("　"));
    }
    // 4ラウンド目からの「覚える」と「毎回忘れる」の差と、その誤差（人ごとの差から）
    const later = Math.max(1, rounds - 3);
    for (const c of [...chars, "全体"]) {
      const of = (k, than) => {
        const d = Object.entries(all).filter(([key]) => c === "全体" || key.startsWith(`${c}:`)).flatMap(([, v]) => v.people.map((p) => ((p.read[k] - p[than][k]) / later) * 100));
        const mean = d.reduce((a, b) => a + b, 0) / d.length;
        return `${mean >= 0 ? "+" : ""}${mean.toFixed(1)}（誤差 ±${((2 * Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length)) / Math.sqrt(d.length)).toFixed(1)}）`;
      };
      console.log(`${c} 4ラウンド目から：毎回忘れるときとの差 勝率 ${of(1, "blank")} 体力差 ${of(2, "blank")}　読まないときとの差 勝率 ${of(1, "blind")} 体力差 ${of(2, "blind")}`);
    }
    // どの場面でも同じことをする人：動きごとの勝率（4ラウンド目から）
    if (args.includes("--same")) SF.habits.DEEDS.forEach((d, k) => {
      const list = Object.values(all).flatMap((v) => v.people).filter((p) => p.one === k);
      const rate = (m) => ((list.reduce((x, p) => x + p[m][1], 0) / list.length / later) * 100).toFixed(1);
      console.log(`  「${d.label}」をくり返す人（${list.length}人） 読まない ${rate("blind")}　毎回忘れる ${rate("blank")}　覚える ${rate("read")}`);
    });
    if (opt("--json", null)) fs.writeFileSync(opt("--json"), JSON.stringify(all));
  });
}

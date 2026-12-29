// 試合をして、AIが考えた場面・選んだ行動・得点を記録する（tools/ai/train.py が呼ぶ。1行に1つ、JSON の仕事を受け取る）。
//   仕事 { type: "play", char, model, samples, seed, out, style, opponents: [{ w, kind: "self"|"model"|"cpu", char, model, level }] }
//        { type: "eval", char, model, seed, matches, opponent } … 記録せずに勝率だけ
const fs = require("node:fs");
const readline = require("node:readline");
const path = require("node:path");
const fast = require("./forward.js");
for (const f of ["constants", "rng", "input", "characters", "game", "combo", "combo-data", "setplay-data", "cpu-play", "cpu", "habits", "ai"]) require(path.join(__dirname, `../../src/core/${f}.js`));
const SF = globalThis.SF;
SF.aiData ||= {};
SF.aiData.rate ||= JSON.parse(require("node:fs").readFileSync(path.join(__dirname, "habit-rate.json"), "utf8")); // 癖の人がすることの割合（read-table.js）
const AI = SF.ai;
const { CHARACTERS } = SF.characters;
const PHASE = SF.game.PHASE;

const cache = new Map();
function load(file) {
  const key = `${file}:${fs.statSync(file).mtimeMs}`;
  if (!cache.has(key)) {
    if (cache.size > 40) cache.clear();
    const buf = fs.readFileSync(file);
    const n = buf.readInt32LE(0);
    const sizes = Array.from({ length: n }, (_, i) => buf.readInt32LE(4 + i * 4));
    const at = 4 + n * 4;
    cache.set(key, fast(AI.modelFrom(sizes, new Float32Array(buf.buffer.slice(buf.byteOffset + at, buf.byteOffset + buf.length)))));
  }
  return cache.get(key);
}
const share = (f) => f.health / CHARACTERS[f.charId].health;

// 記録の入れ物。考えるたびに1行：見たもの・本当の相手・行動・確率・（次に考えるまでの）得点と長さ・ラウンドが終わったか
function recorder(cap, width) {
  return { n: 0, cap, obs: new Float32Array(cap * width), tru: new Float32Array(cap * AI.TRUE), act: new Int32Array(cap), logp: new Float32Array(cap), rew: new Float32Array(cap), len: new Float32Array(cap), done: new Uint8Array(cap) };
}

// 癖のある人のまね：ふだんは強いAIと同じように戦うが、ついくり返してしまう「いつもの動き」がある。
// 3人に2人は、どの場面でも同じことをしたがる人（跳んでばかり、投げてばかり など）。残りは、場面ごとに違う癖の人
function habitPlayer(R, same = R(3) > 0, one = R(SF.habits.DEEDS.length)) {
  const { SCENES, DEEDS } = SF.habits;
  const much = () => 4 + R(50) / 10;
  const k = much();
  const bias = SCENES.map(() => {
    const row = new Array(DEEDS.length).fill(0);
    if (same) row[one] = k;
    else if (R(10) < 7) row[R(DEEDS.length)] = much();
    return row;
  });
  return { bias, see: AI.SEE + R(4), one: same ? one : -1 };
}

// 何試合か戦ったあとの、その人の記録のまね（学習の始めから、記録がたまった相手とも戦わせるため）。much＝記録の多さ
function pastTable(R, habit, rate, much = R(3) === 0 ? 0 : 1 + R(12)) {
  const table = SF.habits.createTable();
  const { SCENES, DEEDS } = SF.habits;
  for (let s = 0; s < SCENES.length; s++) {
    const h = habit.bias[s].findIndex((v) => v > 0) + 1;
    for (let k = R(2 * much + 1); k > 0; k--) {
      let r = R(1 << 20) / (1 << 20);
      let d = 0;
      while (d < DEEDS.length - 1 && (r -= rate[(s * (DEEDS.length + 1) + h) * DEEDS.length + d]) >= 0) d += 1;
      table[s][d] += 1;
    }
  }
  return table;
}

function play(job) {
  const rng = SF.rng.createRng(job.seed);
  const R = (n) => SF.rng.nextInt(rng, n);
  const style = { hit: 1, hurt: 1, stall: 0, ...job.style }; // 攻め重視・守り重視・時間切れを嫌う度合い
  const parts = []; // 1人1ラウンドごとの記録
  let total = 0;
  let frames = 0;
  const stats = {};
  const byRound = {};
  const uses = new Array(AI.N).fill(0);
  const width = load(job.model).sizes[0]; // 1場面で見る数字の数（癖読みAIは多い）
  let person = null; // 今の相手の人（癖読みAIの学習では、同じ人と何ラウンドか続けて戦う）
  const sumW = job.opponents.reduce((a, o) => a + o.w, 0);
  while (total < job.samples) {
    let r = (R(1 << 20) / (1 << 20)) * sumW;
    let o = job.opponents[0];
    for (const x of job.opponents) {
      o = x;
      r -= x.w;
      if (r < 0) break;
    }
    if (job.rounds) {
      if (!person || person.left <= 0) person = { o, left: 1 + R(job.rounds), round: 0, habit: o.kind !== "habit" ? null : job.one && job.one.length ? habitPlayer(R, true, job.one[R(job.one.length)]) : habitPlayer(R) };
      if (!person.table) person.table = person.habit ? pastTable(R, person.habit, SF.aiData.rate[`${job.char}:${o.char}`]) : SF.habits.createTable();
      o = person.o;
      person.left -= 1;
      person.round += 1;
    }
    const side = R(2);
    const chars = side ? [o.char, job.char] : [job.char, o.char];
    const st = SF.game.createGame(R(1 << 30), chars, { intro: false });
    // いろいろな場面から始める（ゲージ・体力・位置・残り時間・どちらかのダウン）
    const scene = R(100);
    if (scene < 70) {
      for (const f of st.fighters) {
        f.gauge = R(4) === 0 ? 30000 : R(30000);
        f.health = Math.round(CHARACTERS[f.charId].health * (0.3 + R(71) / 100));
      }
      const mid = 150 + R(660);
      const gap = scene < 30 ? 56 + R(90) : 60 + R(260);
      st.fighters[0].x = Math.max(60, mid - gap / 2) * SF.constants.SCALE;
      st.fighters[1].x = Math.min(900, mid + gap / 2) * SF.constants.SCALE;
      if (R(3) === 0) st.round.timer = 600 + R(3000);
      if (scene < 18) Object.assign(st.fighters[R(2)], { pose: SF.game.POSE.DOWN, downTimer: 25 + R(35), downFrame: 1 });
    }
    const ctrl = [0, 1].map((k) => {
      const mine = k === side;
      if (mine || o.kind === "self") return { ai: AI.createAi(load(job.model), R(1 << 30), mine && person ? { table: person.table } : {}), rec: true };
      if (o.kind === "habit") return { ai: AI.createAi(load(o.model), R(1 << 30), person ? person.habit : habitPlayer(R)) };
      if (o.kind === "model") return { ai: AI.createAi(load(o.model), R(1 << 30)) };
      return { cpu: SF.cpu.createCpu(o.level, R(1 << 30)) };
    });
    const recs = ctrl.map((c, k) => {
      if (!c.rec) return null;
      const rec = recorder(900, width);
      let base = [0, 0];
      let at = 0;
      rec.close = (state, done) => {
        // 前の行動の得点：体力の割合の差がどれだけよくなったか
        if (!rec.n) return;
        rec.rew[rec.n - 1] = style.hit * (base[1] - share(state.fighters[1 - k])) - style.hurt * (base[0] - share(state.fighters[k]));
        rec.len[rec.n - 1] = Math.max(1, state.frame - at);
        if (done) {
          const w = state.round.winner;
          rec.rew[rec.n - 1] += w === k ? 1 : w === 1 - k ? -1 : 0;
          if (state.round.reason === "time") rec.rew[rec.n - 1] -= style.stall;
          rec.done[rec.n - 1] = 1;
        }
      };
      c.ai.onDecide = (ai, state) => {
        rec.close(state, false);
        if (rec.n >= rec.cap) return;
        base = [share(state.fighters[k]), share(state.fighters[1 - k])];
        at = state.frame;
        rec.obs.set(ai.obs, rec.n * width);
        AI.observeTrue(state, k, rec.tru.subarray(rec.n * AI.TRUE, (rec.n + 1) * AI.TRUE));
        rec.act[rec.n] = ai.action;
        rec.logp[rec.n] = ai.logp;
        uses[ai.action] += 1;
        rec.n += 1;
      };
      return rec;
    });
    let i = 0;
    for (; i < 4000 && st.round.phase === PHASE.FIGHT; i++) SF.game.step(st, ctrl.map((c, k) => (c.ai ? AI.input(c.ai, st, k) : SF.cpu.input(c.cpu, st, k))));
    frames += i;
    for (const rec of recs) {
      if (!rec || !rec.n) continue;
      rec.close(st, true);
      parts.push(rec);
      total += rec.n;
    }
    const s = (stats[o.name] ||= { n: 0, win: 0, frames: 0, time: 0 });
    s.n += 1;
    s.win += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
    s.frames += i;
    s.time += st.round.reason === "time" ? 1 : 0;
    if (person && person.habit) {
      // 同じ人との何ラウンド目かごとの勝率（癖を覚えるほど上がるか）
      const q = (byRound[Math.min(9, person.round)] ||= [0, 0]);
      q[0] += 1;
      q[1] += st.round.winner === side ? 1 : st.round.winner === 1 - side ? 0 : 0.5;
    }
  }
  const bytes = (a, n) => Buffer.from(a.buffer, a.byteOffset, n * a.BYTES_PER_ELEMENT);
  const chunks = [];
  for (const [k, w] of [["obs", width], ["tru", AI.TRUE], ["act", 1], ["logp", 1], ["rew", 1], ["len", 1], ["done", 1]]) for (const r of parts) chunks.push(bytes(r[k], r.n * w));
  fs.writeFileSync(job.out, Buffer.concat(chunks));
  return { n: total, frames, stats, uses, byRound };
}

// 3本勝負の試合で勝率を見る
function evaluate(job) {
  const o = job.opponent;
  let win = 0;
  let frames = 0;
  let time = 0;
  let rounds = 0;
  const uses = new Array(AI.N).fill(0);
  const moves = {};
  for (let s = 0; s < job.matches; s++) {
    const seed = job.seed + s;
    const side = s % 2;
    const st = SF.game.createGame(seed, side ? [o.char, job.char] : [job.char, o.char], { record: true });
    const ctrl = [0, 1].map((k) => {
      if (k === side) {
        const ai = AI.createAi(load(job.model), seed * 2 + k);
        ai.onDecide = () => (uses[ai.action] += 1);
        return { ai };
      }
      return o.kind === "cpu" ? { cpu: SF.cpu.createCpu(o.level, seed * 2 + k) } : { ai: AI.createAi(load(o.model), seed * 2 + k) };
    });
    let ph = "";
    for (let i = 0; i < 40000 && st.round.phase !== PHASE.MATCH_END; i++) {
      SF.game.step(st, ctrl.map((c, k) => (c.ai ? AI.input(c.ai, st, k) : SF.cpu.input(c.cpu, st, k))));
      frames += 1;
      if (st.round.phase !== ph) {
        ph = st.round.phase;
        if (ph === PHASE.ROUND_END) {
          rounds += 1;
          if (st.round.reason === "time") time += 1;
        }
      }
    }
    win += st.round.matchWinner === side ? 1 : st.round.matchWinner === 1 - side ? 0 : 0.5;
    for (const [k, v] of Object.entries(st.log.moves[side])) {
      const m = (moves[k] ||= { uses: 0, hits: 0, blocks: 0, damage: 0 });
      for (const q in m) m[q] += v[q] || 0;
    }
  }
  return { win: win / job.matches, matches: job.matches, sec: frames / 60 / job.matches, timeouts: rounds ? time / rounds : 0, uses, moves };
}

if (require.main === module) {
  if (process.argv[2] === "--sizes") {
    console.log(JSON.stringify({ version: AI.VERSION, obs: AI.OBS, habits: AI.HABITS, tru: AI.TRUE, n: AI.N, actions: AI.ACTIONS.map((a) => a.id), base: AI.OBS - 2 * AI.N }));
    process.exit(0);
  }
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const job = JSON.parse(line);
    console.log(JSON.stringify(job.type === "eval" ? evaluate(job) : play(job)));
  });
}
module.exports = { play, evaluate, load, habitPlayer, pastTable };

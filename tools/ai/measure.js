// 強いAI同士を戦わせて、調整の指標と作戦書の材料を集める（report.js が使う）。
//   measure({ a: { char, model, ban, banAt }, b: { char, model | level }, matches, seed }) … a から見た結果。banAt＝[場面, [行動…]]（その場面だけ使わせない）
//   run(仕事の一覧, 同時に動かす数) … 何個か同時に計算する
const { Worker, isMainThread, parentPort } = require("node:worker_threads");
const { load } = require("./rollout.js");
const SF = globalThis.SF;
const AI = SF.ai;
const { CHARACTERS } = SF.characters;
const { POSE, PHASE } = SF.game;
const S = SF.constants.SCALE;
const share = (f) => f.health / CHARACTERS[f.charId].health;

const SPOTS = { wakeOki: "相手がダウン中", contact: "技が触れた瞬間", meDown: "自分の起き上がり", block: "ガード中", air: "自分が空中", antiAir: "相手が空中", near: "近い（100未満）", mid: "中くらい（100〜200）", far: "遠い（200以上）" };
function spotOf(state, k, mask) {
  const me = state.fighters[k];
  const opp = state.fighters[1 - k];
  if (mask[AI.ACTIONS.findIndex((a) => a.id === "combo")] || me.move) return "contact";
  if (me.pose === POSE.DOWN) return "meDown";
  if (me.pose === POSE.BLOCK) return "block";
  if (!me.onGround) return "air";
  if (opp.pose === POSE.DOWN) return "wakeOki";
  if (!opp.onGround) return "antiAir";
  const d = Math.abs(me.x - opp.x) / S;
  return d < 100 ? "near" : d < 200 ? "mid" : "far";
}
const AFTER = 90; // 行動の得：そのあと1.5秒で、体力の割合の差がどれだけよくなったか

function measure({ a, b, matches, seed }) {
  const out = { win: 0, matches, frames: 0, rounds: 0, timeouts: 0, moves: {}, spots: {}, plans: {}, routes: {}, strings: {}, gauge: { guard: 0, cancel: 0, super1: 0, burst: 0, super3: 0 }, scenes: { down: [0, 0], corner: [0, 0] } };
  for (let s = 0; s < matches; s++) {
    const side = s % 2;
    const sd = seed + s;
    const st = SF.game.createGame(sd, side ? [b.char, a.char] : [a.char, b.char], { record: true });
    const make = (p, k) => (p.model ? { ai: AI.createAi(load(p.model), sd * 2 + k, { ban: p.ban }) } : { cpu: SF.cpu.createCpu(p.level, sd * 2 + k) });
    const ctrl = [0, 1].map((k) => make(k === side ? a : b, k));
    const me = ctrl[side].ai;
    if (me && a.banAt) {
      const off = a.banAt[1].map((id) => AI.ACTIONS.findIndex((x) => x.id === id));
      me.limit = (score, state, k) => {
        if (spotOf(state, k, me.mask) === a.banAt[0]) for (const i of off) score[i] = -Infinity;
      };
    }
    const lead = () => (share(st.fighters[side]) - share(st.fighters[1 - side])) * 100;
    let wait = []; // { at, from, add } … 時間がたったら得を数える
    const later = (frames, row) => wait.push({ at: st.frame + frames, from: lead(), row });
    const flush = (all) => {
      while (wait.length && (all || wait[0].at <= st.frame)) {
        const w = wait.shift();
        w.row[0] += 1;
        w.row[1] += lead() - w.from;
      }
    };
    if (me)
      me.onDecide = () => {
        const spot = (out.spots[spotOf(st, side, me.mask)] ||= {});
        later(AFTER, (spot[AI.ACTIONS[me.action].id] ||= [0, 0]));
      };
    let ph = "";
    let plan = null;
    let route = null;
    let wasDown = false;
    let cornered = false;
    let gauge = st.fighters[side].gauge;
    let string = null; // いま入っている連続技 { moves, dealt, hits }
    let last = ["", 0];
    for (let i = 0; i < 40000 && st.round.phase !== PHASE.MATCH_END; i++) {
      SF.game.step(st, ctrl.map((c, k) => (c.ai ? AI.input(c.ai, st, k) : SF.cpu.input(c.cpu, st, k))));
      out.frames += 1;
      if (st.round.phase !== ph) {
        ph = st.round.phase;
        if (ph === PHASE.ROUND_END) {
          out.rounds += 1;
          if (st.round.reason === "time") out.timeouts += 1;
          flush(true);
        }
        wait = [];
        wasDown = cornered = false;
        gauge = st.fighters[side].gauge;
      }
      if (ph !== PHASE.FIGHT) continue;
      flush(false);
      const f = st.fighters[side];
      const o = st.fighters[1 - side];
      const drop = gauge - f.gauge;
      if (drop > 0) out.gauge[drop >= 29000 ? "super3" : drop >= 19000 ? "burst" : drop >= 9500 ? "super1" : drop >= 4500 ? "cancel" : "guard"] += drop;
      gauge = f.gauge;
      // 実際に入った連続技：技の順番ごとに、回数とダメージ
      const move = f.move && (f.move !== last[0] || f.moveFrame < last[1]) ? f.move : null;
      if (move && string) string.moves.push(move);
      last = [f.move, f.moveFrame];
      if (o.combo > 0) {
        if (!string) string = { moves: [f.move || "throw"], dealt: 0, hits: 0, used: 0 };
        string.dealt = Math.max(string.dealt, o.comboDamage);
        string.hits = Math.max(string.hits, o.combo);
        if (drop > 0) string.used += drop;
      } else if (string) {
        if (string.hits >= 2) {
          const row = (out.strings[string.moves.join(" ")] ||= [0, 0, 0, 0]);
          row[0] += 1;
          row[1] += string.dealt;
          row[2] += string.hits;
          row[3] += string.used;
        }
        string = null;
      }
      const down = o.pose === POSE.DOWN;
      if (down && !wasDown) later(300, out.scenes.down);
      wasDown = down;
      const x = o.x / S;
      const c = Math.min(x, SF.constants.STAGE_WIDTH - x) < 90 && (x < 480 ? f.x > o.x : f.x < o.x);
      if (c && !cornered) later(300, out.scenes.corner);
      cornered = c;
      if (me) {
        const p = me.cpu.play;
        if (p.plan && p.plan !== plan) {
          const where = o.pose === POSE.DOWN ? "起き攻め" : "有利フレーム";
          later(150, (out.plans[`${where}|${p.plan.id}`] ||= [0, 0]));
        }
        plan = p.plan;
        if (p.route && p.route !== route) later(150, (out.routes[`${f.move || "throw"}|${p.route.steps.map((q) => q.act).join(" ")}`] ||= [0, 0]));
        route = p.route;
      }
    }
    out.win += st.round.matchWinner === side ? 1 : st.round.matchWinner === 1 - side ? 0 : 0.5;
    for (const [k, v] of Object.entries(st.log.moves[side])) {
      const m = (out.moves[k] ||= { uses: 0, hits: 0, blocks: 0, damage: 0 });
      for (const q in m) m[q] += v[q] || 0;
    }
  }
  return out;
}

// 同じ仕事を分けて計算した結果を足す
function merge(x, y) {
  if (typeof x === "number" || typeof y === "number") return (x || 0) + (y || 0);
  if (Array.isArray(x)) return x.map((v, i) => v + y[i]);
  const o = { ...x };
  for (const k in y) o[k] = k in o ? merge(o[k], y[k]) : y[k];
  return o;
}

// jobs をすべて計算して、同じ順で結果を返す。1つの仕事は chunk 試合ずつに分ける
function run(jobs, threads = 4, chunk = 25) {
  const queue = [];
  jobs.forEach((j, i) => {
    for (let at = 0; at < j.matches; at += chunk) queue.push({ i, job: { ...j, seed: (j.seed || 500000) + at, matches: Math.min(chunk, j.matches - at) } });
  });
  const out = jobs.map(() => null);
  return Promise.all(
    Array.from({ length: Math.min(threads, queue.length) }, () => new Promise((ok, ng) => {
      const w = new Worker(__filename);
      let now;
      const next = () => {
        now = queue.shift();
        if (now) w.postMessage(now.job);
        else {
          w.terminate();
          ok();
        }
      };
      w.on("message", (r) => {
        out[now.i] = out[now.i] ? merge(out[now.i], r) : r;
        next();
      });
      w.on("error", ng);
      next();
    })),
  ).then(() => out);
}
if (!isMainThread && parentPort) parentPort.on("message", (job) => parentPort.postMessage(measure(job)));
module.exports = { measure, merge, run, SPOTS, spotOf };

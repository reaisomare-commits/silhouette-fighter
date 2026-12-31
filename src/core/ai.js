// AIモデルで戦う「学習AI」（4ボタンのキャラ用。前の表で学ぶ学習AIは learn.js）。
//
// しくみ：
//   1. 見る（observe）：位置・姿勢・技・体力・ゲージなどを、0前後の数字の並びにする。
//      相手の様子は、つよいCPUと同じだけ遅れて見える（位置と姿勢は10フレーム前、技の種類と進み具合は15フレーム前のもの）。
//      今どうなっているかは見えない。自分の技が当たったかガードされたかも、相手の姿勢を見てわかる
//   2. 選ぶ（decide）：小さなAIモデル（全結合2層）が、今できる行動それぞれの確率を出し、その割合で1つ選ぶ。
//      いつも同じ行動ではなく割合で選ぶので、読まれにくい混ぜ方をそのまま学べる
//   3. 動かす：選んだ行動を数フレームのキー入力にする。連続技とセットプレイは、道具が見つけたもの（cpu-play.js）を1つの行動として使う
// 癖読みAI：モデルの入力が HABITS 個だけ多いときは、相手の癖の記録（habits.js）も見て選ぶ。
// 相手の種類（守ってばかり、跳んでばかり など）に強い専門のモデルへ切りかえることもできる（opts.book）が、ver 0.17.4 からゲームでは使っていない。
// 学習は tools/ai/train.py（モデルを直す）と tools/ai/rollout.js（試合をして記録する）。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const { BUTTON: B } = SF.input;
  const { CHARACTERS, BATTLE } = SF.characters;
  const G = SF.game;
  const K = SF.combo;
  const C = SF.constants;
  const { POSE, PHASE } = G;
  const S = C.SCALE;

  const VERSION = 2; // 見るもの・行動の並びを変えたら上げる（古いモデルは使えない）
  const SEE = 15; // 相手の位置と姿勢・飛び道具・体力・ゲージが、何フレーム遅れて見えるか（ver 0.17.6 で 10 → 15。前は飛び道具・体力・ゲージは遅れなしだった）
  const SEE_MOVE = 15; // 相手の技の種類が、何フレームたつとわかるか
  const HOLD = 4; // 何フレームごとに考えるか
  // 掴まれたのを見てから投げ抜けしてよいか（ver 0.17.5 の暫定の直し：false）。
  // false なら、掴まれる前（受付の8F以内）にTを押していたときだけ抜けられる（「つよい」CPUと同じく、投げを読んでいたときだけ）。
  // true で ver 0.17.4 と同じ（掴まれたことが遅れなしでわかるので、ほぼ必ず抜ける）
  const TECH_AFTER_GRAB = false;
  const OPPONENTS = ["soma", "gou4", "genma4"]; // 相手のキャラの見分け（足すときは最後に。数が変わったら VERSION を上げる）

  // ---- 行動 ----
  const ACTIONS = [];
  const add = (id, label, extra = {}) => ACTIONS.push({ id, label, ...extra });
  add("wait", "何もしない");
  add("forward", "前に歩く");
  add("guard", "立ちガード（後ろ）");
  add("guardLow", "しゃがみガード");
  add("dash", "ステップ");
  add("backdash", "バックステップ");
  add("jumpF", "前ジャンプ");
  add("jumpN", "垂直ジャンプ");
  add("jumpB", "後ろジャンプ");
  for (const id of ["nLight", "nMedium", "nHeavy", "cLight", "cMedium", "cHeavy"]) add(id, K.ACTS[id].label, { act: id });
  for (const d of ["", "f", "d", "b"]) for (const p of ["Light", "Medium", "Heavy"]) add(`s${d}${p}`, K.ACTS[`s${d}${p}`].label, { act: `s${d}${p}`, special: true });
  add("throw", "投げ・投げ抜け");
  add("throwB", "後ろ投げ");
  add("super1", "1ゲージ技", { act: "super1" });
  add("super3", "3ゲージ技", { act: "super3" });
  add("gaugeGuard", "ゲージガード（立ち・空中）");
  add("gaugeGuardLow", "ゲージガード（しゃがみ）");
  for (const d of ["", "f", "b", "u"]) add(`x${d}`, K.ACTS[`x${d}`].label, { act: `x${d}`, cancel: true });
  add("burst", "バースト");
  add("combo", "連続技（ゲージなし）");
  add("comboGauge", "連続技（ゲージあり）");
  const SET_KINDS = { strike: "打撃を重ねる", low: "下段を重ねる", over: "中段を重ねる", throw: "投げを重ねる", jump: "飛び込みを重ねる", bait: "様子見" };
  for (const k in SET_KINDS) add(`set_${k}`, `セットプレイ：${SET_KINDS[k]}`, { set: k });
  const N = ACTIONS.length;
  const A = Object.fromEntries(ACTIONS.map((a, i) => [a.id, i]));

  // 連続技・セットプレイの使い方（cpu-play.js の SKILL に、AI用のものを足す）
  Object.assign(SF.cpuPlay.SKILL, {
    aiCombo: { routes: { good: 100 }, gauge: 0, go: 100, setplay: 0, sharp: 100, slip: 0, shadow: 0 },
    aiGauge: { routes: { good: 100 }, gauge: 100, go: 100, setplay: 0, sharp: 100, slip: 0, shadow: 0 },
  });
  for (const k in SET_KINDS) SF.cpuPlay.SKILL[`aiSet_${k}`] = { routes: { good: 100 }, gauge: 50, go: 100, setplay: 100, sharp: 100, slip: 0, shadow: 0, kind: k };
  const LV = Object.fromEntries(["aiCombo", "aiGauge", ...Object.keys(SET_KINDS).map((k) => `aiSet_${k}`)].map((id) => [id, { id, see: SEE_MOVE, combo: 100, commit: 50 }]));

  // ---- 見る ----
  const HURT = new Set([POSE.HIT, POSE.LAUNCH, POSE.AIR_HIT]);
  const SELF = 27; // 1人ぶんの数字の数
  // 1人の様子を out の at 番目から書く。f＝位置と姿勢、g＝技（遅れが違うので分ける）
  function writeFighter(out, at, f, g, charId, facing) {
    out[at] = f.y;
    out[at + 1] = f.vx * facing;
    out[at + 2] = f.vy;
    const p = f.pose;
    out[at + 3] = f.onGround ? 1 : 0;
    out[at + 4] = p === POSE.CROUCH || p === POSE.GUARD_CROUCH ? 1 : 0;
    out[at + 5] = p === POSE.BLOCK ? 1 : 0;
    out[at + 6] = HURT.has(p) ? 1 : 0;
    out[at + 7] = p === POSE.DOWN ? 1 : 0;
    out[at + 8] = p === POSE.THROW || p === POSE.THROWN || p === POSE.TECH ? 1 : 0;
    out[at + 9] = p === POSE.ATTACK ? 1 : 0;
    out[at + 10] = p === POSE.STEP || p === POSE.RUN || p === POSE.WARP ? 1 : 0;
    out[at + 11] = p === POSE.BACKSTEP || p === POSE.DASH_RECOVERY || p === POSE.LANDING ? 1 : 0;
    out[at + 12] = f.stun / 30;
    out[at + 13] = f.down / 50;
    const m = g.move ? CHARACTERS[charId].moves[g.move] : null;
    if (!m) return;
    const t = g.moveFrame;
    out[at + 14] = 1;
    out[at + 15] = Math.max(0, m.startup - t) / 20;
    const active = m.active || 1;
    out[at + 16] = t >= m.startup && t < m.startup + active ? 1 : 0;
    out[at + 17] = m.recovery === null ? 0.5 : Math.max(0, Math.min(60, m.startup - 1 + active + m.recovery - t)) / 30;
    out[at + 18] = m.guard === "low" ? 1 : 0;
    out[at + 19] = m.guard === "high" || m.guard === "air" ? 1 : 0;
    out[at + 20] = m.kind === "throw" ? 1 : 0;
    out[at + 21] = m.kind === "special" ? 1 : 0;
    out[at + 22] = m.kind === "super" ? 1 : 0;
    out[at + 23] = m.projectile ? 1 : 0;
    out[at + 24] = m.hitbox ? m.hitbox.x2 / 150 : 0;
    out[at + 25] = typeof m.blockAdv === "number" ? m.blockAdv / 20 : 0;
    out[at + 26] = g.moveHit ? 1 : 0;
  }
  const snap = (f) => ({ x: f.x / S, y: (C.GROUND_Y - f.y / S) / 150, vx: f.vx / S / 5, vy: f.vy / S / 10, pose: f.pose, onGround: f.onGround, stun: f.stun, down: f.downTimer, move: f.move, moveFrame: f.moveFrame, moveHit: f.moveHit, combo: f.combo });
  // 相手側のものを、遅れて見せるために写しておく：相手の様子・体力・ゲージ・長く続く技の残り・飛び道具と罠・癖の場面
  function look(ai, state, index) {
    const opp = state.fighters[1 - index];
    const v = snap(opp);
    v.health = opp.health;
    v.gauge = opp.gauge;
    v.long = opp.echo ? opp.echo.timer / 360 : opp.kongo ? opp.kongo / 360 : opp.gates ? 1 : 0;
    v.shots = [];
    for (const p of state.projectiles) if (p.owner !== index) v.shots.push({ x: p.x, y: p.y, vx: p.vx || 0, trap: !!p.trap });
    v.scene = ai.watch ? SF.habits.sceneOf(ai.watch, state, 1 - index) : -1;
    return v;
  }

  const BASE = 30; // 2人の様子のほかの数字
  const OBS = BASE + SELF * 2 + N * 2; // モデルに渡す数字の数（最後は、できる行動と、前に選んだ行動）
  const TRUE = SELF + 3; // 学習のときだけ使う、相手の本当の今の様子（得点の見積もりを正確にするため。戦うときは使わない）

  function observe(ai, state, index, out) {
    out.fill(0);
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    const h = ai.history;
    const seen = h[Math.max(0, h.length - 1 - ai.see)];
    const seenMove = h[Math.max(0, h.length - 1 - ai.seeMove)];
    const mx = me.x / S;
    const dir = seen.x >= mx ? 1 : -1; // 相手のいる方を前とする
    const mine = snap(me);
    const front = dir > 0 ? C.STAGE_WIDTH - mx : mx;
    out[0] = Math.abs(seen.x - mx) / 200;
    out[1] = front / 480;
    out[2] = (C.STAGE_WIDTH - front) / 480;
    out[3] = (dir > 0 ? C.STAGE_WIDTH - seen.x : seen.x) / 480;
    out[4] = me.health / CHARACTERS[me.charId].health;
    out[5] = seen.health / CHARACTERS[opp.charId].health;
    out[6] = out[4] - out[5];
    out[7] = me.gauge / 30000;
    out[8] = seen.gauge / 30000;
    out[9] = me.gauge >= 5000 ? 1 : 0;
    out[10] = seen.gauge >= 10000 ? 1 : 0;
    out[11] = seen.gauge >= 20000 ? 1 : 0;
    out[12] = state.round.timer / 3600;
    out[13] = seen.combo / 10;
    out[14] = me.combo / 10;
    out[15] = me.echo ? me.echo.timer / 360 : me.kongo ? me.kongo / 360 : me.gates ? 1 : 0;
    out[16] = seen.long;
    // いちばん近い相手の飛び道具（遅れて見える）と、自分の飛び道具
    // 地面の罠（呪縛陣）は、相手のものは自分から、自分のものは相手から、どれだけ離れているか
    let near = null;
    let own = null;
    for (const p of seen.shots) {
      if (p.trap) {
        out[25] = 1;
        out[26] = ((p.x / S - mx) * dir) / 300;
      } else if (!near || Math.abs(p.x - me.x) < Math.abs(near.x - me.x)) near = p;
    }
    for (const p of state.projectiles) {
      if (p.owner !== index) continue;
      if (p.trap) {
        out[27] = 1;
        out[28] = ((p.x / S - seen.x) * dir) / 300;
      } else own = p;
    }
    if (near) {
      out[17] = 1;
      out[18] = ((near.x / S - mx) * dir) / 300;
      out[19] = (near.vx / S) * dir / 8;
      out[29] = (C.GROUND_Y - near.y / S) / 150;
    }
    if (own) out[20] = 0.5 + Math.abs(own.x / S - mx) / 600;
    out[21] = ai.touchAt >= 0 ? Math.max(0, 1 - (state.frame - ai.touchAt) / 40) : 0; // 自分の技が触れてからの時間
    const o = OPPONENTS.indexOf(opp.charId);
    if (o >= 0) out[22 + o] = 1;
    writeFighter(out, BASE, mine, mine, me.charId, dir);
    writeFighter(out, BASE + SELF, seen, seenMove, opp.charId, dir);
    for (let i = 0; i < N; i++) out[BASE + SELF * 2 + i] = ai.mask[i];
    out[BASE + SELF * 2 + N + ai.last] = 1;
    if (ai.obs.length > OBS) SF.habits.features(ai.watch, state, 1 - index, ai.rate[`${me.charId}:${opp.charId}`], out, OBS, seen.scene);
  }
  function observeTrue(state, index, out) {
    out.fill(0);
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    const s = snap(opp);
    writeFighter(out, 0, s, s, opp.charId, opp.x >= me.x ? 1 : -1);
    out[SELF] = Math.abs(opp.x - me.x) / S / 200;
    out[SELF + 1] = opp.combo / 10;
    out[SELF + 2] = opp.comboDamage / 300;
  }

  // ---- 今できる行動 ----
  // できる行動が「何もしない」だけなら false（考えなくてよい）
  function fillMask(ai, state, index, contact) {
    const mask = ai.mask;
    mask.fill(0);
    mask[0] = 1;
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    const on = (...ids) => ids.forEach((id) => (mask[A[id]] = 1));
    const bars = me.gauge / G.GAUGE_FULL;
    if (G.canBurst(me)) on("burst");
    if (me.pose === POSE.THROWN) {
      if (!TECH_AFTER_GRAB) return mask.some((v, i) => i > 0 && v); // 抜けるかどうかは掴まれる前に決まっている。できるのはバーストだけ
      on("throw");
      return true;
    }
    const soon = me.pose === POSE.DOWN ? me.downTimer <= HOLD : (me.pose === POSE.HIT || me.pose === POSE.BLOCK || me.landingTimer > 0) && me.stun <= HOLD && me.landingTimer <= HOLD;
    const free = G.isFree(me) || soon;
    const canGuardGauge = me.gauge > 0;
    if (me.pose === POSE.BLOCK) {
      on("guard", "guardLow");
      if (canGuardGauge) on("gaugeGuard", "gaugeGuardLow");
    }
    if (free && (me.onGround || soon)) {
      on("forward", "guard", "guardLow", "dash", "backdash", "jumpF", "jumpN", "jumpB", "throw", "throwB");
      if (canGuardGauge) on("gaugeGuard", "gaugeGuardLow");
      for (let i = A.nLight; i <= A.sbHeavy; i++) mask[i] = 1;
      if (bars >= 1) on("super1");
      if (bars >= 3) on("super3");
      if (G.isFree(me) && me.landingTimer === 0 && (opp.pose === POSE.DOWN || (ai.touch && state.frame - ai.touch.frame >= SEE_MOVE && state.frame - ai.touch.frame <= 60))) for (const k in SET_KINDS) mask[A[`set_${k}`]] = 1;
    } else if (!me.onGround && G.isFree(me)) {
      on("guard");
      if (canGuardGauge && SF.characters.BATTLE.gaugeGuard.air) on("gaugeGuard"); // 空中のゲージガード
      if (!me.airAttackUsed) on("nLight", "nMedium", "nHeavy");
      if (!me.airSpecialUsed) for (const a of ACTIONS) if (a.special) mask[A[a.id]] = 1;
    } else if (me.move && me.moveHit) {
      // 触れたあと：つなぐ
      if (me.onGround) for (let i = A.nLight; i <= A.sbHeavy; i++) mask[i] = 1;
      else {
        on("nLight", "nMedium", "nHeavy", "jumpF");
        if (!me.airSpecialUsed) for (const a of ACTIONS) if (a.special) mask[A[a.id]] = 1;
      }
      on("jumpF"); // 当たったかガードされたかは、まだ見えない（ガードされていたら、押しても跳ばない）
      if (bars >= 1) on("super1");
      if (bars >= 3) on("super3");
    }
    if (contact) {
      on("combo");
      if (bars >= SF.characters.BATTLE.cancel.cost) on("comboGauge");
    }
    if ((me.move || me.pose === POSE.THROW || !me.onGround) && G.canCancel(me)) on("x", "xf", "xb", "xu");
    for (let i = 1; i < N; i++) if (mask[i]) return true;
    return false;
  }

  // ---- モデル ----
  // model＝{ sizes: [入力, 中間…, 出力], w: [行列…], b: [足す数…] }。w[l] は [入力 i][出力 j] の順
  function forward(model, x, acts) {
    let inp = x;
    const L = model.w.length;
    for (let l = 0; l < L; l++) {
      const n = model.sizes[l];
      const m = model.sizes[l + 1];
      const w = model.w[l];
      const out = acts[l];
      out.set(model.b[l]);
      for (let i = 0; i < n; i++) {
        const v = inp[i];
        if (v === 0) continue; // 0が多いので、飛ばすと速い
        const o = i * m;
        for (let j = 0; j < m; j++) out[j] += v * w[o + j];
      }
      if (l < L - 1) for (let j = 0; j < m; j++) if (out[j] < 0) out[j] = 0;
      inp = out;
    }
    return inp;
  }
  // 数字の並び（Float32Array）からモデルを作る。並びは w0, b0, w1, b1, …
  function modelFrom(sizes, flat) {
    const w = [];
    const b = [];
    let at = 0;
    for (let l = 0; l + 1 < sizes.length; l++) {
      w.push(flat.subarray(at, (at += sizes[l] * sizes[l + 1])));
      b.push(flat.subarray(at, (at += sizes[l + 1])));
    }
    if (at !== flat.length) throw new Error(`モデルの大きさが合わない ${at} ${flat.length}`);
    return { sizes, w, b, acts: w.map((_, l) => new Float32Array(sizes[l + 1])) };
  }

  // ゲームに入っているモデル（ai-data.js）。数字は8ビットの整数にして小さくしてある。
  // style＝"" なら、だれとでも戦うモデル。habits.js の STYLES の id なら、その種類の相手に強い専門のモデル（なければ null）
  const models = {};
  function modelOf(charId, style = "") {
    const key = style ? `${charId}_${style}` : charId;
    if (key in models) return models[key];
    return (models[key] = SF.aiData[key] ? unpack(SF.aiData[key]) : null);
  }
  function unpack({ sizes, scale, data }) {
    const raw = atob(data);
    const flat = new Float32Array(raw.length);
    let at = 0;
    for (let l = 0; l + 1 < sizes.length; l++) {
      const parts = [sizes[l] * sizes[l + 1], sizes[l + 1]]; // かける数と足す数で、元の大きさにもどす割合が違う
      parts.forEach((n, k) => {
        for (let i = 0; i < n; i++, at++) flat[at] = ((raw.charCodeAt(at) << 24) >> 24) * scale[l * 2 + k];
      });
    }
    return modelFrom(sizes, flat);
  }
  // その組み合わせで、モデルを使って戦えるか
  const ready = (charId, oppId) => !!SF.aiData && !!SF.aiData[charId] && SF.aiData[charId].version === VERSION && OPPONENTS.includes(oppId);

  // ---- 動かす ----
  // opts.table＝前の試合から続けて使う癖の記録、opts.see＝相手の動きが見えるまでの遅れ（つよいCPUより遅い人のまねをさせるとき）、
  // opts.bias＝場面ごとに、どの動きをどれだけ選びやすくするか（癖のある人のまね。学習のときだけ使う）
  // opts.book＝相手の種類（habits.js の STYLES）の id を渡すと、専門のモデルか null を返す関数。渡すと、記録に合わせてモデルを切りかえる
  // opts.ban＝使わせない行動の id（技の価値を調べるとき。連続技とセットプレイも、その技を含むものは使わない）
  // opts.rate＝割合の表（新旧のモデルを比べるとき、それぞれの表を使う）、opts.noRead＝癖を記録しない（癖読みがどれだけ役に立つかを調べるとき。tools/ai/gate.js）
  function createAi(model, seed = 1, opts = {}) {
    const cpu = SF.cpu.createCpu(2, seed); // 連続技とセットプレイの進み具合を入れておく入れ物
    cpu.play.ban = opts.ban && opts.ban.length ? new Set(opts.ban) : null;
    return {
      model,
      base: model,
      book: opts.book || null,
      rate: opts.rate || (SF.aiData && SF.aiData.rate) || {}, // 癖の人がすることの割合（habits.js の guess）
      noRead: !!opts.noRead,
      style: "", // 今、相手をどの種類と読んでいるか
      rng: SF.rng.createRng(seed ^ 0x2f6e2b1),
      cpu,
      history: [],
      see: opts.see || SEE,
      seeMove: (opts.see || SEE) + SEE_MOVE - SEE,
      watch: model.sizes[0] > OBS || opts.watch ? SF.habits.createWatch(opts.table) : null, // 相手の癖の見張り
      bias: opts.bias || null,
      self: opts.bias ? SF.habits.createWatch() : null, // 自分が今どの場面にいるか（癖のある人のまね用）
      mask: new Float32Array(N),
      obs: new Float32Array(model.sizes[0]),
      last: 0, // 前に選んだ行動
      action: 0,
      t: 0, // その行動を始めてから何フレームか
      len: 0, // その行動を何フレーム続けるか
      dir: 1, // 行動を始めたときの向き
      lv: null, // 使っている連続技・セットプレイの設定（使っていなければ null）
      touch: null,
      touchAt: -1,
      touchKey: -1,
      moveId: 0,
      lastMove: null,
      lastFrame: 0,
      wasFree: false,
      logp: 0,
      limit: null, // 調べものの用：場面によって使わせない行動の点数を -Infinity にする関数
      onDecide: null, // 学習の記録用：考えるたびに呼ばれる
    };
  }
  function reset(ai) {
    ai.history.length = 0;
    ai.last = ai.action = ai.t = ai.len = 0;
    ai.lv = ai.touch = ai.lastMove = null;
    ai.touchAt = ai.touchKey = -1;
    ai.cpu.play = Object.assign(SF.cpuPlay.create(), { ban: ai.cpu.play.ban });
  }

  // 行動が、癖の記録（habits.js の DEEDS）のどれにあたるか
  const DEED_OF = ACTIONS.map(({ id, act }) => {
    const name = /^(wait|guard|gaugeGuard)$/.test(id) ? "stand" : /Low$/.test(id) && !act ? "crouch" : /^(forward|dash)$/.test(id) ? "forward" : /^jump/.test(id) ? "jump" : /^[nc](Light|Medium|Heavy)$/.test(id) ? "normal" : /^throw/.test(id) ? "throw" : /^s/.test(id) && act ? "special" : id === "backdash" ? "back" : "";
    return SF.habits.DEEDS.findIndex((d) => d.id === name);
  });

  // できる行動の中から、モデルの確率で1つ選ぶ
  function choose(ai, state, index) {
    const y = ai.model.run ? ai.model.run(ai.obs) : forward(ai.model, ai.obs, ai.model.acts); // run＝学習の道具が使う速い計算
    // 調べもの用に行動を禁止するときは、モデルには「できる行動」をそのまま見せ、選ぶときだけ外す（見たことのない入力で弱くなるのを防ぐ）
    const { ban } = ai.cpu.play;
    if (ban) for (let i = 1; i < N; i++) if (ban.has(ACTIONS[i].id)) y[i] = -Infinity;
    if (ai.limit) ai.limit(y, state, index);
    if (ai.bias && ai.self.now >= 0) {
      const add = ai.bias[ai.self.now];
      for (let i = 0; i < N; i++) if (DEED_OF[i] >= 0) y[i] += add[DEED_OF[i]];
    }
    let max = -Infinity;
    for (let i = 0; i < N; i++) if (ai.mask[i] && y[i] > max) max = y[i];
    let sum = 0;
    for (let i = 0; i < N; i++) sum += y[i] = ai.mask[i] ? Math.exp(y[i] - max) : 0;
    let r = (SF.rng.nextInt(ai.rng, 1 << 24) / (1 << 24)) * sum;
    let a = 0;
    for (let i = 0; i < N; i++) {
      if (!y[i]) continue;
      a = i;
      r -= y[i];
      if (r < 0) break;
    }
    ai.logp = Math.log(y[a] / sum);
    return a;
  }

  // 行動の k フレーム目の入力
  function keys(id, k, dir) {
    const fwd = dir === 1 ? B.RIGHT : B.LEFT;
    const back = dir === 1 ? B.LEFT : B.RIGHT;
    switch (id) {
      case "wait": return 0;
      case "forward": return fwd;
      case "guard": return back;
      case "guardLow": return back | B.DOWN;
      case "gaugeGuard": return back | B.GAUGE_GUARD;
      case "gaugeGuardLow": return back | B.DOWN | B.GAUGE_GUARD;
      case "dash": return k === 0 || k === 2 ? fwd : 0;
      case "backdash": return k === 0 || k === 2 ? back : 0;
      case "jumpF": return k === 0 ? B.JUMP | fwd : 0;
      case "jumpN": return k === 0 ? B.JUMP : 0;
      case "jumpB": return k === 0 ? B.JUMP | back : 0;
      case "throw": return k === 0 ? B.THROW : 0;
      case "throwB": return k === 0 ? B.THROW | back : 0;
      case "burst": return k === 0 ? B.BURST : 0;
      default: return K.inputOf(ACTIONS[A[id]].act, k, dir);
    }
  }

  // このフレームの入力を作る
  function input(ai, state, index) {
    if (state.round.phase !== PHASE.FIGHT) {
      reset(ai);
      for (const w of [ai.watch, ai.self]) if (w) SF.habits.resetWatch(w);
      return 0;
    }
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    if (ai.watch) SF.habits.watch(ai.watch, state, 1 - index);
    if (ai.noRead) ai.watch.wait.length = 0; // 今の場面は見るが、したことは1つも記録に残さない
    if (ai.self) SF.habits.watch(ai.self, state, index);
    ai.history.push(look(ai, state, index));
    if (ai.history.length > ai.seeMove + 1) ai.history.shift();
    if (me.move && (me.move !== ai.lastMove || me.moveFrame < ai.lastFrame)) ai.moveId += 1;
    ai.lastMove = me.move;
    ai.lastFrame = me.moveFrame;
    const cpu = ai.cpu;
    const p = cpu.play;
    cpu.myMoveId = ai.moveId;

    // 自分の技が触れた瞬間（当たったかガードされたかは、まだわからない）
    const thrown = opp.combo > 0 && p.combo === 0 && !me.move && me.pose === POSE.THROW;
    const contact = thrown || (!!me.move && me.moveHit && ai.touchKey !== ai.moveId && (opp.pose === POSE.HIT || opp.pose === POSE.BLOCK || opp.pose === POSE.LAUNCH));
    if (contact) {
      ai.touchKey = ai.moveId;
      ai.touchAt = state.frame;
      ai.touch = { frame: state.frame, move: me.move || "throw", hit: opp.pose !== POSE.BLOCK };
    }

    // 連続技・セットプレイの続き
    if (ai.lv && (p.route || p.plan)) {
      const v = SF.cpuPlay.step(cpu, state, index, ai.lv);
      if (v !== null) return v;
      ai.lv = null;
      p.route = p.plan = null;
      ai.action = 0;
      ai.len = 0;
    }

    // 止まっている間（暗転・キャンセル）は、前の行動を続ける
    const frozen = state.superFreeze > 0 || state.cancelFreeze > 0;
    const free = G.isFree(me);
    if (contact || (free && !ai.wasFree)) ai.len = 0; // 場面が変わったら考え直す
    ai.wasFree = free;
    if (ai.t >= ai.len && !frozen) {
      if (fillMask(ai, state, index, contact && !p.route)) {
        if (ai.book) {
          // 相手の種類が読めたら、その種類に強いモデルに切りかえる
          ai.style = SF.habits.styleOf(ai.watch.table, ai.rate[`${me.charId}:${opp.charId}`]);
          ai.model = (ai.style && ai.book(ai.style)) || ai.base;
        }
        observe(ai, state, index, ai.obs);
        ai.action = choose(ai, state, index);
        if (ai.onDecide) ai.onDecide(ai, state, index);
        ai.last = ai.action;
      } else ai.action = 0;
      const id = ACTIONS[ai.action].id;
      ai.t = 0;
      ai.dir = me.facing;
      ai.len = id[0] === "x" ? BATTLE.cancel.freeze : HOLD;
      if (ai.action >= A.combo) ai.action = 0; // 自分では入力を持たない
      if (id === "combo" || id === "comboGauge") {
        ai.lv = LV[id === "combo" ? "aiCombo" : "aiGauge"];
        p.combo = thrown ? 0 : p.combo;
        p.touchKey = "";
        const v = SF.cpuPlay.step(cpu, state, index, ai.lv);
        if (v !== null) return v;
        ai.lv = null;
      } else if (ACTIONS[A[id]].set) {
        ai.lv = LV[`aiSet_${ACTIONS[A[id]].set}`];
        p.down = null;
        p.touch = ai.touch;
        ai.touch = null;
        const v = SF.cpuPlay.step(cpu, state, index, ai.lv);
        if (v !== null) return v;
        ai.lv = null;
      }
    }
    if (contact) p.touchKey = `${ai.moveId}`;
    p.combo = opp.combo;
    SF.cpuPlay.note(p, me, opp);
    return keys(ACTIONS[ai.action].id, ai.t++, ai.dir);
  }

  SF.ai = { VERSION, ACTIONS, SET_KINDS, OPPONENTS, unpack, N, OBS, HABITS: SF.habits.SIZE, DEED_OF, TRUE, SEE, SEE_MOVE, HOLD, modelOf, ready, createAi, reset, input, modelFrom, forward, observeTrue };
})(globalThis);

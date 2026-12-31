// CPU が、見つけた連続技（combo-data.js）とセットプレイ（setplay-data.js）を実際に使うところ。cpu.js から毎フレーム呼ばれる。
// ここでも特別な動きはしない：出すのはキー入力だけで、
//   ・当たったかガードされたかは「見てから反応」（see）のフレーム数がたつまでわからない。それまでは、どちらでも同じ入力をする
//   ・ガードされると反撃される必殺技は、当たったのが見えるまで待つ。待っていてはつながらないときは、見ずに出すか止めるかを決める
//   ・連続技の途中で当たりそこなったら、そこで止める
(function (root) {
  const SF = (root.SF = root.SF || {});
  const { BUTTON: B } = SF.input;
  const { CHARACTERS, BATTLE } = SF.characters;
  const G = SF.game;
  const K = SF.combo;
  const { POSE } = G;
  const S = SF.constants.SCALE;

  // 強さごとの使い方（確率は%）
  //   routes: 使う連続技の割合。easy＝入力が少なくタイミングもやさしいもの、good＝長くて難しいもの
  //   gauge: ゲージを使う連続技にする確率
  //   go: 弱・中が触れたとき、連続技を狙う確率（狙わなければ、そこで止めてセットプレイへ）
  //   setplay: 起き上がりや有利フレームのあとに、セットプレイをする確率
  //   sharp: 計算した割合どおりに攻め方を選ぶ確率。外れたら、割合を無視してどれかを選ぶ（読まれやすく、返されやすい）
  //   slip: 押すタイミングが1〜3フレームずれる確率
  //   shadow: 相手をダウンさせたとき、3本あれば影重ねを出して攻める確率
  const SKILL = {
    easy: { routes: { easy: 100 }, gauge: 0, go: 35, setplay: 15, sharp: 0, slip: 50, shadow: 0 },
    normal: { routes: { easy: 80, good: 20 }, gauge: 40, go: 70, setplay: 50, sharp: 50, slip: 20, shadow: 30 },
    hard: { routes: { easy: 15, good: 85 }, gauge: 60, go: 85, setplay: 90, sharp: 90, slip: 4, shadow: 75 },
  };

  // 自分の技が触れたあとの場面（setplay.js の ADVANTAGES）。[ガードされた, 当たった]
  const AFTER = { standLight: ["lightBlock", "lightHit"], crouchLight: ["lowBlock", "lowHit"], standMedium: ["mediumBlock", "mediumHit"], crouchMedium: ["mediumBlock", "mediumHit"], rushLight: ["stabBlock", "stabHit"], airHeavy: ["jumpBlock", null], standHeavy: [null, "heavyHit"], feintHeavy: [null, "overheadHit"], feintLight: [null, "lowKickHit"] };
  const AFTER_BY = {
    genma4: { standLight: ["lightBlock", "lightHit"], crouchLight: ["lowBlock", "lowHit"], standMedium: ["mediumBlock", "mediumHit"], crouchMedium: ["mediumBlock", "mediumHit"], airHeavy: ["jumpBlock", null], walkLight: [null, "walkHit"] },
    gou4: { standLight: ["lightBlock", "lightHit"], crouchLight: ["lowBlock", "lowHit"], standMedium: ["mediumBlock", "mediumHit"], airHeavy: ["jumpBlock", null], standHeavy: [null, "heavyHit"], rushHeavy: [null, "rushHit"], stompLight: [null, "stompHit"] } };

  // セットプレイの種類。学習AI（ai.js）は、どの種類で攻めるかを自分で選ぶ
  function kindOf(plan) {
    const id = plan.id;
    if (plan.bait) return "bait";
    if (/throw$|(^|:)(sLight|sMedium|sHeavy)$/.test(id)) return "throw"; // ゴウの岩落とし（コマンド投げ）もここ
    if (/^(jump|cross)/.test(id)) return "jump";
    if (/c(Light|Heavy)$|sbLight$/.test(id)) return "low";
    if (/sbHeavy$/.test(id)) return "over";
    return "strike";
  }

  const chance = (cpu, p) => SF.rng.nextInt(cpu.rng, 100) < p;
  function pickBy(cpu, list, weight) {
    let r = SF.rng.nextInt(cpu.rng, Math.max(1, list.reduce((n, x) => n + weight(x), 0)));
    for (const x of list) {
      r -= weight(x);
      if (r < 0) return x;
    }
    return list[list.length - 1];
  }

  function create() {
    return {
      route: null, // 今やっている連続技
      plan: null, // 今やっているセットプレイ
      touch: null, // 自分の技が最後に触れたとき { frame, move, hit }
      touchKey: "",
      combo: 0, // 前のフレームの、相手の連続ヒット数
      down: null, // 相手のダウン1回ごとの決めごと
      oppAir: false, // 前のフレームで、相手が空中にいたか（当たったのが対空だったか）
      grabMove: "throw", // 最後に掴んだ技
    };
  }
  // 次のフレームで技が当たったときのために、当たる前の様子を覚えておく（毎フレーム呼ぶ）
  function note(p, me, opp) {
    p.oppAir = !opp.onGround;
    if (me.grab) p.grabMove = me.grab.move;
  }
  // 3ゲージ技（影重ね・金剛・百鬼門）が付いているか、残りは何フレームか
  const boostOf = (f) => (f.echo ? f.echo.timer : f.kongo > 0 ? f.kongo : f.gates ? f.gates.timer : 0);
  // 専用のデータ（echo）があるのは影重ねと金剛だけ。百鬼門は門の場所が毎回違うので、ふだんのデータを使う
  const hasBoost = (f) => !!f.echo || f.kongo > 0;
  const usable = (cpu, me, opp) => !cpu.learner && !!SF.comboData && !!SF.comboData[me.charId] && !!SF.setplayData && !!SF.setplayData[me.charId] && CHARACTERS[opp.charId].buttons === 4;
  const skillOf = (lv) => SKILL[lv.id] || SKILL.hard;
  const dirOf = (from, to) => (from.x < to.x ? B.RIGHT : B.LEFT);
  // 相手が画面端にいるか（自分から見て、相手の後ろがすぐ壁）
  function placeOf(me, opp) {
    const wall = me.x < opp.x ? SF.constants.STAGE_WIDTH - SF.constants.STAGE_MARGIN - opp.x / S : opp.x / S - SF.constants.STAGE_MARGIN;
    return wall < CHARACTERS[opp.charId].width / 2 + 30 ? "corner" : "mid";
  }
  const slipOf = (cpu, skill) => (chance(cpu, skill.slip) ? 1 + SF.rng.nextInt(cpu.rng, 3) : 0);

  // ---- 連続技 ----
  function chooseRoute(cpu, lv, me, opp, starter, dist) {
    const skill = skillOf(lv);
    const by = (SF.comboData[me.charId][starter] || {})[placeOf(me, opp)] || {};
    const kind = pickBy(cpu, Object.keys(skill.routes), (k) => skill.routes[k]);
    const bars = Math.floor(me.gauge / G.GAUGE_FULL);
    const use = bars > 0 && chance(cpu, skill.gauge) ? bars : 0;
    // 当たったのを見てからでは間に合わない難しい連続技は、待てる簡単な方にする
    const { ban } = cpu.play;
    const near = (x) => x && dist <= x.reach + 3 && !(ban && x.steps.some(([, act]) => ban.has(act))); // 届く距離で当たったか
    const canSee = (x) => near(x) && (x.risk < 0 || x.steps[x.risk][0] + x.wait >= lv.see);
    const get = (n) => by[n] && ((canSee(by[n][kind]) ? by[n][kind] : canSee(by[n].easy) ? by[n].easy : null) || [by[n][kind], by[n].easy, by[n].good].find(near));
    let r = hasBoost(me) && get("echo") ? get("echo") : get(use) || get(0);
    // 少ないゲージで倒しきれるなら、そちらを使う
    if (r) for (let n = 0; n < use; n++) if (get(n) && get(n).damage >= opp.health) return get(n);
    if (!r && use === 0 && bars > 0 && chance(cpu, skill.gauge)) r = get(bars);
    return r || null;
  }
  function startRoute(cpu, state, lv, me, opp, hit) {
    const p = cpu.play;
    const move = me.move || p.grabMove;
    const counter = hit && move === "standHeavy" && state.hitstop > G.hitstopOf(me.charId, move, false);
    const found = K.starterFor(me.charId, move, p.oppAir);
    const starter = counter && found === "heavy" ? "crumple" : found;
    if (!starter) return;
    const skill = skillOf(lv);
    if (/^(light|low|medium|lowMedium)$/.test(starter) && !chance(cpu, skill.go)) return;
    const dist = Math.abs(me.x - opp.x) / S;
    const r = chooseRoute(cpu, lv, me, opp, starter, dist) || chooseRoute(cpu, lv, me, opp, `${starter}Far`, dist);
    if (!r) return;
    // 最後までできるか。失敗するときは、途中のどこかで止まる
    const stop = chance(cpu, lv.combo) ? r.steps.length : SF.rng.nextInt(cpu.rng, r.steps.length);
    // カウンターのときは、止まる時間が長いぶん遅らせる
    const late = hit ? Math.max(0, state.hitstop - G.hitstopOf(me.charId, me.move || "standLight", false)) : 0;
    p.route = { steps: r.steps.map(([t, act, hits]) => ({ t, act, hits })), risk: r.risk, wait: r.wait, land: r.land || 0, stop, from: state.frame, late: starter === "crumple" || !me.move || !BATTLE.hitstop4 ? 0 : Math.min(late, BATTLE.hitstop4.counter), shifted: false, memo: {}, i: 0 };
    p.plan = null;
    cpu.queue = [];
    cpu.hold = 0;
    cpu.thinkTimer = 0;
  }
  function runRoute(cpu, state, lv, me, opp) {
    const p = cpu.play;
    const r = p.route;
    const t = state.frame - r.from;
    const end = (v = null) => {
      p.route = null;
      return v;
    };
    if (me.pose === POSE.HIT || me.pose === POSE.LAUNCH || me.pose === POSE.DOWN || me.pose === POSE.BLOCK) return end();
    const known = t >= lv.see; // 当たったかどうかが、もう見えたか
    if (known && opp.combo === 0) return end();
    if (!r.shifted && t > 0) {
      r.shifted = true;
      for (const s of r.steps) if (s.t > 0) s.t += r.late;
    }
    // 飛び込み：着地したところから数え直す
    if (r.land) {
      if (!me.onGround) return known && opp.combo === 0 ? end() : 0;
      for (const s of r.steps) s.t = Math.max(s.t, r.land) + t - r.land;
      r.land = 0;
    }
    while (r.i < r.steps.length && r.steps[r.i].t <= t) {
      const s = r.steps[r.i];
      if (r.i >= r.stop) return end();
      if (r.i === r.risk && !known) {
        const need = lv.see - s.t;
        if (need <= r.wait) {
          for (let k = r.i; k < r.steps.length; k++) r.steps[k].t += need;
          break;
        }
        if (!chance(cpu, lv.commit)) return end();
      }
      if (known && opp.combo < s.hits) return end(); // 当たりそこなった
      if (/^x/.test(s.act) && !G.hasBars(me, BATTLE.cancel.cost)) return end();
      if (s.act === "super1" && !G.hasBars(me, 1)) return end();
      if (s.act === "super3" && !G.hasBars(me, 3)) return end();
      r.i += 1;
    }
    const last = r.steps[r.steps.length - 1];
    if (r.i >= r.steps.length && t >= last.t + K.lengthOf(last.act)) return end();
    return K.inputAt(r.steps, t, me, r.memo);
  }

  // ---- セットプレイ ----
  const fits = (cpu, skill, plan) => (!skill.kind || kindOf(plan) === skill.kind) && !(cpu.play.ban && plan.steps.some(([, act]) => cpu.play.ban.has(act))); // skill.kind があれば、その種類だけを使う
  function choosePlan(cpu, skill, data, early) {
    // もう間に合わないもの（最初に押す時を過ぎている）は外す
    const list = data.plans.filter((x) => fits(cpu, skill, x) && (!x.steps.length || x.steps[0][0] >= early));
    if (!list.length) return null;
    return chance(cpu, skill.sharp) ? pickBy(cpu, list, (x) => x.w) : list[SF.rng.nextInt(cpu.rng, list.length)];
  }
  function startPlan(cpu, state, lv, plan, now, gap) {
    const slip = slipOf(cpu, skillOf(lv));
    cpu.play.plan = { steps: plan.steps.map(([at, act]) => ({ t: at + slip, act })), bait: !!plan.bait, now, gap, memo: {}, id: plan.id };
    cpu.hold = 0;
    cpu.queue = [];
    cpu.thinkTimer = 0;
  }
  // 相手がダウンしたら：影重ねを出すか、どの距離から何をするかを決める
  function planWake(cpu, state, lv, me, opp) {
    const p = cpu.play;
    const skill = skillOf(lv);
    if (!p.down) p.down = { go: chance(cpu, skill.setplay), shadow: chance(cpu, skill.shadow), done: false };
    if (!p.down.go || p.down.done) return null;
    if (p.down.shadow && !boostOf(me) && G.hasBars(me, 3) && opp.downTimer > 30) {
      p.down.shadow = false;
      return B.SUPER3;
    }
    const place = placeOf(me, opp);
    const all = SF.setplayData[me.charId];
    const bars = G.hasBars(me, 1) && chance(cpu, skill.gauge) ? 1 : 0;
    const shadow = hasBoost(me) && boostOf(me) > opp.downTimer + 30 && all.echo[place];
    const by = shadow ? all.echo[place][0] : all.wake[place][bars];
    const dist = Math.abs(me.x - opp.x) / S;
    const { walkForward, walkBack } = CHARACTERS[me.charId];
    let best = null;
    for (const [gap, data] of Object.entries(by)) {
      const move = +gap - dist;
      const early = -opp.downTimer + Math.ceil(Math.abs(move) / (move > 0 ? walkBack : walkForward));
      if (!data.plans.some((x) => fits(cpu, skill, x) && (!x.steps.length || x.steps[0][0] >= early))) continue;
      const score = data.value + SF.rng.nextInt(cpu.rng, 30); // いつも同じ距離にならないように
      if (!best || score > best.score) best = { score, gap: +gap, data, early };
    }
    p.down.done = true;
    const plan = best && choosePlan(cpu, skill, best.data, best.early);
    if (plan) startPlan(cpu, state, lv, plan, -opp.downTimer, best.gap);
    return null;
  }
  // 自分の技のあと、先に動けるようになったら
  function planAfter(cpu, state, lv, me, opp) {
    const p = cpu.play;
    const c = p.touch;
    p.touch = null;
    const id = ((AFTER_BY[me.charId] || AFTER)[c.move] || [])[c.hit ? 1 : 0];
    const skill = skillOf(lv);
    if (!id || state.frame - c.frame < lv.see || state.frame - c.frame > 60 || !opp.onGround || !chance(cpu, skill.setplay)) return;
    const bars = G.hasBars(me, 1) && chance(cpu, skill.gauge) ? 1 : 0;
    const data = SF.setplayData[me.charId].adv[placeOf(me, opp)][bars][id];
    if (Math.abs(Math.abs(me.x - opp.x) / S - data.dist) > 25) return;
    const plan = choosePlan(cpu, skill, data, 0);
    if (plan) startPlan(cpu, state, lv, plan, 0, 0);
  }
  // 様子見：相手の技が空振りして、隙がもう見えていて、届くなら反撃
  function punish(lv, me, opp) {
    const m = G.moveData(opp);
    if (!m || m.recovery === null || !opp.onGround || opp.moveFrame < Math.max(lv.see, m.startup + m.active)) return 0;
    const left = m.startup - 1 + m.active + m.recovery - opp.moveFrame;
    return K.punishButton(me, opp, left);
  }
  function runPlan(cpu, state, lv, me, opp) {
    const p = cpu.play;
    const q = p.plan;
    const end = () => {
      p.plan = null;
      return null;
    };
    if (me.pose === POSE.HIT || me.pose === POSE.LAUNCH || me.pose === POSE.DOWN || me.pose === POSE.BLOCK || me.pose === POSE.THROWN) return end();
    // 起き上がりに合わせて数える（0＝相手が動けるようになるフレーム）
    if (opp.pose === POSE.DOWN && opp.downTimer > 0) q.now = -opp.downTimer;
    const t = q.now;
    q.now += 1;
    const last = q.steps.length ? q.steps[q.steps.length - 1] : null;
    const over = last ? last.t + K.lengthOf(last.act) : 0;
    if (q.bait && t >= over) {
      if (t > 26) return end();
      const v = me.onGround && G.isFree(me) ? punish(lv, me, opp) : 0;
      if (v) {
        p.plan = null;
        return v;
      }
      return dirOf(opp, me) | B.DOWN;
    }
    if (last && t >= over) return end();
    // 最初の入力までは、決めた距離へ歩いて待つ
    if (t < 0 && q.gap && (!q.steps.length || t < q.steps[0].t)) {
      const off = Math.abs(me.x - opp.x) / S - q.gap;
      return off > 4 ? dirOf(me, opp) : off < -4 ? dirOf(opp, me) : 0;
    }
    return K.inputAt(q.steps, t, me, q.memo);
  }

  // このフレームの入力を返す。使わないなら null（cpu.js のふだんの動きに任せる）
  function step(cpu, state, index, lv) {
    const v = think(cpu, state, index, lv);
    if (cpu.play) note(cpu.play, state.fighters[index], state.fighters[1 - index]);
    return v;
  }
  function think(cpu, state, index, lv) {
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    if (!usable(cpu, me, opp)) return null;
    const p = cpu.play;
    // 自分の技が触れた（連続技の1発目・ガードさせた）
    const began = opp.combo > 0 && p.combo === 0;
    p.combo = opp.combo;
    const key = `${cpu.myMoveId}`;
    const contact = me.move && me.moveHit && (opp.pose === POSE.HIT || opp.pose === POSE.BLOCK || opp.pose === POSE.LAUNCH) && p.touchKey !== key;
    if (contact || (began && !me.move && me.pose === POSE.THROW)) {
      p.touchKey = key;
      const hit = opp.pose !== POSE.BLOCK;
      p.touch = { frame: state.frame, move: me.move || p.grabMove, hit };
      // 続きのあるセットプレイ（飛び込みから下段など）の途中なら、見ずに連続技へ切り替えるか、予定どおり続けるか
      const more = p.plan && p.plan.steps.some((s) => s.t >= p.plan.now);
      if (!p.route && (hit ? began : true) && (!more || chance(cpu, lv.commit))) startRoute(cpu, state, lv, me, opp, hit);
    }
    if (p.route) {
      const v = runRoute(cpu, state, lv, me, opp);
      if (v !== null) return v;
    }
    const free = G.isFree(me) && me.onGround && me.landingTimer === 0 && !me.move;
    if (opp.pose !== POSE.DOWN) p.down = null;
    else if (!p.plan && free && opp.health > 0) {
      const v = planWake(cpu, state, lv, me, opp);
      if (v !== null) return v;
    }
    if (!p.plan && p.touch && free && state.hitstop === 0) planAfter(cpu, state, lv, me, opp);
    return p.plan ? runPlan(cpu, state, lv, me, opp) : null;
  }

  SF.cpuPlay = { SKILL, create, note, usable, kindOf, step };
})(globalThis);

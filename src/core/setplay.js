// セットプレイ探し：相手の起き上がりと、自分が先に動ける場面（有利フレームのあと）で、返されにくい攻め方を見つける。
//
// しくみ：
//   1. 場面を作る：相手がダウンしていて距離が gap、または「弱をガードさせた」など自分の技のあと。
//   2. 攻め方（重ねる技・投げ・歩いて投げ・飛び込み・すかし・裏回り・様子見…）を、押すタイミングを変えてたくさん作る。
//   3. それぞれを、相手の返し方すべて（ガード・しゃがみガード・ジャンプ・暴れ・投げ抜け・バックステップ・無敵技…）と実際に戦わせる。
//      得点＝当てたら、そこから入る連続技のダメージ（combo-data.js）。当てられたら、そのぶんマイナス。
//   4. じゃんけんと同じで、1つだけくり返すと読まれる。どの返し方をされても損をしにくい「混ぜる割合」を計算する（後悔が減るように
//      割合を少しずつ直す方法。regret matching）。あわせて、相手から見ていちばんよい返し方の割合も出る。
// 使うのは tools/find-setplays.js（探して src/core/setplay-data.js に保存する）。ゲーム中は保存した割合だけを CPU（cpu.js）が使う。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const { BUTTON: B } = SF.input;
  const G = SF.game;
  const K = SF.combo;
  const { POSE } = G;
  const { CHARACTERS } = SF.characters;
  const S = SF.constants.SCALE;

  const WAKE = 60; // 起き上がりの場面：相手が動けるようになるまでのフレーム
  const REACT = 18; // これより長く見えていた遅い攻撃は、半分の確率で見てから防がれる
  const PUNISH_SEE = 12; // 相手の空振りは、これだけ見えてから反撃する

  // 自分が先に動ける（または、ほぼ五分の）場面。steps＝相手に触れるまでの入力、block＝相手はガードしている
  const ADVANTAGES = {
    lightBlock: { label: "弱をガードさせた", move: "standLight", block: "stand", gap: 60, act: "nLight" },
    lowBlock: { label: "しゃがみ弱をガードさせた", move: "crouchLight", block: "crouch", gap: 60, act: "cLight" },
    mediumBlock: { label: "中をガードさせた", move: "standMedium", block: "stand", gap: 70, act: "nMedium" },
    stabBlock: { label: "踏雷肘・刻をガードさせた", move: "rushLight", block: "stand", gap: 100, act: "sfLight" },
    jumpBlock: { label: "飛び込み強をガードさせた", move: "airHeavy", block: "stand", gap: 175, act: "nHeavy", jump: 24 },
    lightHit: { label: "弱を当てて止めた", move: "standLight", gap: 60, act: "nLight" },
    lowHit: { label: "しゃがみ弱を当てて止めた", move: "crouchLight", gap: 60, act: "cLight" },
    mediumHit: { label: "中を当てて止めた", move: "standMedium", gap: 70, act: "nMedium" },
    heavyHit: { label: "立ち強を当てた", move: "standHeavy", gap: 80, act: "nHeavy" },
    stabHit: { label: "踏雷肘・刻を当てた", move: "rushLight", gap: 100, act: "sfLight" },
    overheadHit: { label: "落雷踵を当てた", move: "feintHeavy", gap: 80, act: "sbHeavy" },
    lowKickHit: { label: "退き払いを当てた", move: "feintLight", gap: 80, act: "sbLight" },
  };
  // キャラごとの場面（ないキャラはソウマのもの）
  const ADV_BY = {
    gou4: {
      lightBlock: { label: "張り手をガードさせた", move: "standLight", block: "stand", gap: 62, act: "nLight" },
      lowBlock: { label: "すね蹴りをガードさせた", move: "crouchLight", block: "crouch", gap: 62, act: "cLight" },
      mediumBlock: { label: "頭突きをガードさせた", move: "standMedium", block: "stand", gap: 66, act: "nMedium" },
      jumpBlock: { label: "ボディプレスをガードさせた", move: "airHeavy", block: "stand", gap: 175, act: "nHeavy", jump: 24 },
      lightHit: { label: "張り手を当てて止めた", move: "standLight", gap: 62, act: "nLight" },
      lowHit: { label: "すね蹴りを当てて止めた", move: "crouchLight", gap: 62, act: "cLight" },
      mediumHit: { label: "頭突きを当てて止めた", move: "standMedium", gap: 66, act: "nMedium" },
      heavyHit: { label: "大張り手を当てた", move: "standHeavy", gap: 90, act: "nHeavy" },
      rushHit: { label: "ぶちかまし・堅を当てた", move: "rushHeavy", gap: 100, act: "sfHeavy" },
      stompHit: { label: "四股踏み・小を当てた", move: "stompLight", gap: 110, act: "sbLight" },
    },
  };
  ADV_BY.genma4 = {
    lightBlock: { label: "闇爪をガードさせた", move: "standLight", block: "stand", gap: 60, act: "nLight" },
    lowBlock: { label: "影這いをガードさせた", move: "crouchLight", block: "crouch", gap: 60, act: "cLight" },
    mediumBlock: { label: "影手をガードさせた", move: "standMedium", block: "stand", gap: 80, act: "nMedium" },
    jumpBlock: { label: "落とし爪をガードさせた", move: "airHeavy", block: "stand", gap: 150, act: "nHeavy", jump: 24 },
    lightHit: { label: "闇爪を当てて止めた", move: "standLight", gap: 60, act: "nLight" },
    lowHit: { label: "影這いを当てて止めた", move: "crouchLight", gap: 60, act: "cLight" },
    mediumHit: { label: "影手を当てて止めた", move: "standMedium", gap: 80, act: "nMedium" },
    walkHit: { label: "影渡り・前を当てた", move: "walkLight", gap: 200, act: "sfLight" },
  };
  const advantagesOf = (char) => ADV_BY[char] || ADVANTAGES;
  const GAPS = [56, 72, 90, 112, 140, 175]; // 起き上がりのとき、どの距離で待つか

  // ---- 場面を作る ----
  function place(st, where, gap) {
    const [a, d] = st.fighters;
    const x = where === "corner" ? SF.constants.STAGE_WIDTH - SF.constants.STAGE_MARGIN - CHARACTERS[d.charId].width / 2 : 480;
    d.x = Math.round(x * S);
    a.x = Math.round((x - gap) * S);
    a.gauge = d.gauge = G.GAUGE_FULL;
  }
  function withEcho(st) {
    st.fighters[0].gauge = 3 * G.GAUGE_FULL;
    G.step(st, [B.SUPER3, 0]);
    const a = st.fighters[0];
    // ゴウの金剛は影ではなく、暗転が終わって動けるようになるまで
    for (let i = 0; i < 100 && !(a.echo && a.echo.now) && !(a.kongo > 0 && G.isFree(a) && st.superFreeze === 0); i++) G.step(st, [0, 0]);
  }
  // 起き上がり：ref＝相手が動けるようになるフレーム
  function wakeup({ chars, where, gap, echo }) {
    const st = G.createGame(1, chars, { intro: false, training: true });
    if (echo) withEcho(st);
    place(st, where, gap);
    const d = st.fighters[1];
    Object.assign(d, { pose: POSE.DOWN, downTimer: WAKE, downFrame: 1 });
    return { st, ref: WAKE, dist: gap };
  }
  // 自分の技のあと：ref＝自分が動けるようになるフレーム（0）
  function advantage({ chars, where, id }) {
    const s = advantagesOf(chars[0])[id];
    const st = G.createGame(1, chars, { intro: false, training: true });
    // 跳ぶ場面は、ジャンプの踏み切り（確認版の BATTLE.preJump）の分だけ遅らせて技を出す。
    // 踏み切りの間に相手がガードの向きへ下がるので、そのぶん近くから跳ぶ（1Fにつき5ピクセル）
    const pre = SF.characters.BATTLE.preJump || 0;
    place(st, where, s.jump ? s.gap - 5 * pre : s.gap);
    const steps = s.jump ? [{ t: 2, act: "jumpF" }, { t: s.jump + pre, act: s.act }] : [{ t: 2, act: s.act }];
    const [a, d] = st.fighters;
    let touched = false;
    for (let t = 0; t < 120; t++) {
      const guard = s.block ? B.RIGHT | (s.block === "crouch" ? B.DOWN : 0) : 0;
      G.step(st, [K.inputAt(steps, t, a), guard]);
      if (d.pose === POSE.HIT || d.pose === POSE.BLOCK) touched = true;
      if (touched && !a.move && a.landingTimer === 0 && G.isFree(a) && a.onGround && st.hitstop === 0) break;
    }
    if (!touched) throw new Error(`場面が作れない: ${id} ${where}`);
    // このあとの当たりを1発目から数える（始めの1発は、もう場面の一部）
    d.combo = d.comboDamage = 0;
    return { st, ref: 0, dist: Math.abs(a.x - d.x) / S, frames: d.stun };
  }

  // ---- 攻め方 ----
  // { id, label, steps: [{ at: ref から何フレーム目に押すか, act }], bait: 相手の空振りに反撃するだけ }
  const startupOf = (ch, act) => {
    const DIR = { s: "neutral", sf: "forward", sb: "back", sd: "down" };
    const sp = /^(s[fbd]?)(Light|Medium|Heavy)$/.exec(act);
    const m = sp ? ch.specials[DIR[sp[1]]] + sp[2] : { nLight: "standLight", nMedium: "standMedium", nHeavy: "standHeavy", cLight: "crouchLight", cMedium: "crouchMedium", cHeavy: "crouchHeavy", throw: "throw", super1: "super1" }[act];
    return ch.moves[m].startup;
  };
  const HITS = ["nLight", "nMedium", "nHeavy", "cLight", "cMedium", "cHeavy", "throw", "sbHeavy", "sbLight", "sfLight", "sLight", "super1"];
  // キャラごとに足すもの：ゴウは岩落とし（コマンド投げ）を重ねる・歩いて／ステップして出す
  const EXTRA = { gou4: { hits: ["sMedium"], walk: ["sLight", "sMedium"] } };
  function attacks(ch, oki, echo, charId) {
    const out = [];
    const add = (group, steps, extra = {}) => out.push({ group, steps, ...extra });
    // 重ねる・すぐ出す・少し遅らせて出す（投げ抜けや暴れを潰す）
    const extra = EXTRA[charId] || {};
    for (const act of [...HITS, ...(extra.hits || [])]) {
      const base = oki ? 1 - startupOf(ch, act) : 0;
      for (const k of oki ? [1, 5, 9, 14] : [0, 3, 6, 10, 14]) add(k > (oki ? 1 : 0) ? `late:${act}` : act, [{ at: base + k, act }]);
    }
    // 歩いて・ステップして投げる／下段
    for (const act of ["throw", "cLight", "nMedium", ...(extra.walk || [])]) {
      for (const n of [1, 2, 3]) {
        const steps = [];
        for (let i = 0; i < n; i++) steps.push({ at: (oki ? 1 : 0) + i * 6, act: "walk" });
        add(`walk:${act}`, [...steps, { at: (oki ? 1 : 0) + n * 6, act }]);
      }
      for (const at of oki ? [-20, -12, 0] : [0]) add(`dash:${act}`, [{ at, act: "dash" }, { at: at + 21, act }]);
    }
    // 飛び込み。土台は、起き上がりに重なる時間（ジャンプは約36フレーム）
    for (const j of oki ? [-34, -30, -26, -22] : [0]) {
      for (const h of [18, 22, 26]) {
        add("jump", [{ at: j, act: "jumpF" }, { at: j + h, act: "nHeavy" }]);
        for (const act of ["cLight", "throw"]) add(`jump:${act}`, [{ at: j, act: "jumpF" }, { at: j + h, act: "nHeavy" }, { at: j + (act === "throw" ? 58 : 52), act }]);
      }
      for (const act of ["cLight", "throw"]) for (const w of [39, 42]) add(`empty:${act}`, [{ at: j, act: "jumpF" }, { at: j + w, act }]);
      // 空渡りで裏へ回る
      for (const c of [8, 14, 20]) for (const act of ["nLight", "nHeavy"]) add(`cross:${act}`, [{ at: j, act: "jumpF" }, { at: j + c, act: "sfLight" }, { at: j + c + 15, act }]);
    }
    if (echo) {
      // 影と本人で、中段と下段を重ねる
      for (const j of oki ? [-26, -14, -6] : [0]) for (const d of [30, 36, 42]) {
        add("mix:sbHeavy", [{ at: j, act: "sbHeavy" }, { at: j + d + 18, act: "cLight" }]);
        add("mix:cLight", [{ at: j + 20, act: "cLight" }, { at: j + 34, act: "sbHeavy" }]);
      }
    }
    // 様子見：ガードを固めて、無敵技や投げの空振りに反撃する
    add("bait", [], { bait: true });
    add("shimmy", [{ at: oki ? 1 : 0, act: "back" }], { bait: true });
    return out;
  }

  // ---- 返し方 ----
  // act＝動けるようになった最初のフレームに出る入力、late＝動けるようになってから何フレーム目に出すか。残りの時間はガードする
  const DEFENCES = {
    guard: { label: "立ちガード", stand: true, react: true },
    guardLow: { label: "しゃがみガード", react: true },
    guardJump: { label: "跳びは立ち、着地したらしゃがみガード", fuzzy: true, react: true },
    jumpBack: { label: "後ろジャンプ", act: "jumpBack" },
    jumpFwd: { label: "前ジャンプ", act: "jumpF" },
    mash: { label: "弱で暴れる", act: "nLight" },
    throwBack: { label: "投げ・投げ抜け", act: "throw" },
    lateTech: { label: "少し遅れて投げ抜け", act: "throw", late: 6 },
    backdash: { label: "バックステップ", act: "backdash" },
    reversal: { label: "天衝掌・払（無敵）", act: "sdLight" },
    super1: { label: "重環掌（1ゲージ・無敵）", act: "super1", gauge: 1 },
  };
  // 動けるようになる1フレーム前から押しておく入力（先行入力として残る）。i＝動けるまでのフレーム
  function defenceInput(def, left, f) {
    const fwd = f.facing === 1 ? B.RIGHT : B.LEFT;
    const back = f.facing === 1 ? B.LEFT : B.RIGHT;
    if (def.act === "backdash") return left === 3 || left === 1 ? back : 0;
    if (left !== 1) return null;
    if (def.act === "jumpBack") return B.JUMP | back;
    return { jumpF: B.JUMP | fwd, nLight: B.LIGHT, throw: B.THROW, sdLight: B.SPECIAL | B.DOWN | B.LIGHT, super1: B.SUPER1 }[def.act];
  }

  const recovery = (f) => {
    const m = G.moveData(f);
    return m && m.recovery !== null && f.onGround ? m.startup - 1 + m.active + m.recovery - f.moveFrame : 0;
  };
  // 相手の隙が十分に長くて届くなら、反撃の入力。なければ 0
  function punish(f, opp, seenFor) {
    if (!f.onGround || f.landingTimer || opp.moveFrame < seenFor || !opp.move) return 0;
    const wait = f.stun;
    if (f.move || (f.stun > 0 && f.pose !== POSE.BLOCK) || wait > 1) return 0;
    const left = recovery(opp) - wait;
    const dist = Math.abs(f.x - opp.x) / S;
    const m = G.moveData(opp);
    if (opp.moveFrame < m.startup + m.active) return 0;
    if (left >= 9 && dist < 110) return B.MEDIUM;
    if (left >= 6 && dist < 88) return B.LIGHT;
    return 0;
  }

  // 1回戦わせる。sit＝場面、atk＝攻め方、def＝返し方、react＝遅い攻撃を見てから防ぐか、shift＝攻めのタイミングのずれ
  // 返り値 { by: 0＝攻めが当てた・1＝当てられた・-1＝どちらも当たらない, move, counter, chip }
  function duel(sit, atk, def, react, shift) {
    const st = K.cloneState(sit.st);
    const [a, d] = st.fighters;
    const steps = atk.steps.map((s) => ({ t: s.at + sit.ref + shift, act: s.act }));
    if (steps.length && steps[0].t < 0) return null;
    const lastStep = steps.length ? steps[steps.length - 1].t : sit.ref;
    const memo = {};
    let chip = 0; // 削ったダメージ − 削られたダメージ
    let acted = false; // 返し方の入力を出したか
    let freeAt = -1;
    let slow = 0; // 攻撃（やジャンプ）が見えているフレーム数
    let airFor = 0;
    let landed = 99;
    for (let t = 0; t < Math.max(lastStep, sit.ref) + 75; t++) {
      // --- 攻め ---
      let ai = K.inputAt(steps, t, a, memo);
      const aBack = a.facing === 1 ? B.LEFT : B.RIGHT;
      const busy = steps.some((s) => t >= s.t && t < s.t + (s.act === "walk" ? 6 : s.act === "back" ? 10 : s.act === "dash" ? 21 : 2));
      if (!busy && t > (atk.bait ? sit.ref : lastStep)) {
        ai |= t % 2 ? punish(a, d, PUNISH_SEE) : 0;
        if (!(ai & (B.LIGHT | B.MEDIUM))) ai |= a.onGround ? aBack | B.DOWN : a.x < d.x ? B.LEFT : B.RIGHT;
      }
      // --- 返し ---
      const frozen = st.hitstop > 0 || st.superFreeze > 0;
      const left = d.pose === POSE.DOWN ? d.downTimer : d.stun; // 動けるまでのフレーム
      const dBack = d.facing === 1 ? B.LEFT : B.RIGHT;
      let di = 0;
      if (left === 0 && freeAt < 0 && G.isFree(d)) freeAt = t;
      if (!acted && def.act && !frozen) {
        const n = def.late ? (freeAt >= 0 ? def.late - (t - freeAt) + 1 : 99) : left;
        const v = defenceInput(def, n === 0 && !def.late ? 1 : n, d);
        if (v) {
          di = v;
          if (n <= 1) acted = true;
        }
      }
      if (a.onGround) {
        landed += 1;
        airFor = 0;
      } else {
        landed = 0;
        airFor += 1;
      }
      const am = G.moveData(a);
      slow = am ? a.moveFrame : 0;
      if (!di && (acted || !def.act || def.late)) {
        let stand = !!def.stand || (!!def.fuzzy && !a.onGround);
        if (react) {
          if (am && slow >= REACT) stand = am.guard === "high" || am.guard === "air" ? true : am.guard === "low" ? false : stand;
          else if (!def.fuzzy && airFor >= REACT || (landed > 0 && landed < REACT - 6)) stand = true;
        }
        di = !d.onGround ? (d.x < a.x ? B.LEFT : B.RIGHT) : dBack | (stand ? 0 : B.DOWN);
        if (t % 2) {
          const p = punish(d, a, 0);
          if (p) di = p;
        }
      }
      const h0 = [a.health, d.health];
      G.step(st, [ai, di]);
      if (d.combo > 0) return { by: 0, move: d.pose === POSE.HIT || d.pose === POSE.LAUNCH || d.pose === POSE.AIR_HIT ? hitMove(a) : a.move, counter: st.effects.some((e) => e.counter && e.text) };
      if (a.combo > 0) return { by: 1, move: hitMove(d), counter: false };
      chip += Math.max(0, h0[1] - d.health) - Math.max(0, h0[0] - a.health);
    }
    return { by: -1, chip };
  }
  // 今当てた技。投げきった直後は move がもう消えている
  function hitMove(f) {
    if (f.move) return f.move;
    if (f.pose === POSE.THROW) return "throw";
    return f.echo && f.echo.now && f.echo.now.move ? f.echo.now.move : "shotLight";
  }

  // ---- 得点 ----
  const STARTER = { standLight: "light", crouchLight: "low", standMedium: "medium", crouchMedium: "lowMedium", standHeavy: "heavy", crouchHeavy: "sweep", feintHeavy: "overhead", airHeavy: "jumpin", airLight: "light", throw: "throw", grabLight: "grab", grabMedium: "grab", grabHeavy: "grab", stompHeavy: "stomp" };
  // 当てたあとに入るダメージ。values＝始動ごとのダメージ（gauge 本から）
  function worth(ch, r, values) {
    const s = r.counter && r.move === "standHeavy" ? "crumple" : STARTER[r.move];
    const m = ch.moves[r.move];
    return Math.max((s && values[s]) || 0, m ? m.damage : 0);
  }

  // 混ぜる割合を計算する。rows[i][j]＝攻め i が返し j に対して得る点
  function solve(rows, rounds = 6000) {
    const n = rows.length;
    const k = rows[0].length;
    const ra = new Float64Array(n);
    const rd = new Float64Array(k);
    const sa = new Float64Array(n);
    const sd = new Float64Array(k);
    const mix = (r) => {
      let sum = 0;
      for (const v of r) sum += Math.max(0, v);
      return Array.from(r, (v) => (sum > 0 ? Math.max(0, v) / sum : 1 / r.length));
    };
    for (let it = 1; it <= rounds; it++) {
      const p = mix(ra);
      const q = mix(rd);
      const ua = rows.map((row) => row.reduce((t, v, j) => t + v * q[j], 0));
      const ud = Array.from({ length: k }, (_, j) => -rows.reduce((t, row, i) => t + row[j] * p[i], 0));
      const va = ua.reduce((t, v, i) => t + v * p[i], 0);
      const vd = ud.reduce((t, v, j) => t + v * q[j], 0);
      // 新しい結果を重く見て、早く落ち着かせる
      for (let i = 0; i < n; i++) (ra[i] = Math.max(0, ra[i] + ua[i] - va)), (sa[i] += p[i] * it);
      for (let j = 0; j < k; j++) (rd[j] = Math.max(0, rd[j] + ud[j] - vd)), (sd[j] += q[j] * it);
    }
    const norm = (s) => {
      const t = s.reduce((x, y) => x + y, 0);
      return Array.from(s, (v) => v / t);
    };
    const p = norm(sa);
    const q = norm(sd);
    // 相手がいちばんよい返しをしても、これだけは取れる
    const floor = Math.min(...q.map((_, j) => rows.reduce((t, row, i) => t + row[j] * p[i], 0)));
    return { p, q, value: floor };
  }

  // 場面1つを調べて、攻めの混ぜ方と相手の返しの割合を返す
  //   values: { me: 始動ごとのダメージ, opp: 同じく相手 }、gauge: { me, opp }＝1ゲージ技を使えるか
  function study(sit, chars, values, gauge, echo = false) {
    const ch = CHARACTERS[chars[0]];
    const dch = CHARACTERS[chars[1]];
    const defs = Object.entries(DEFENCES).filter(([, d]) => !d.gauge || gauge.opp);
    const best = new Map(); // 同じ結果になる攻め方は1つにまとめる
    let runs = 0;
    for (const atk of attacks(ch, sit.ref > 0, echo, chars[0])) {
      if (!gauge.me && atk.steps.some((s) => s.act === "super1")) continue;
      const row = [];
      let ok = true;
      for (const [, def] of defs) {
        let sum = 0;
        let n = 0;
        // 押すのが1フレーム早い・遅い場合も混ぜて平均する（ぎりぎりのタイミングだけで成り立つものを選ばない）
        for (const shift of atk.steps.length ? [-1, 0, 1] : [0]) {
          if (sit.ref === 0 && shift < 0) continue;
          for (const react of def.react ? [false, true] : [false]) {
            const r = duel(sit, atk, def, react, shift);
            runs += 1;
            if (!r) {
              ok = false;
              break;
            }
            sum += r.by === 0 ? worth(ch, r, values.me) : r.by === 1 ? -worth(dch, r, values.opp) : r.chip;
            n += 1;
          }
          if (!ok) break;
        }
        if (!ok) break;
        row.push(sum / n);
      }
      if (!ok) continue;
      const key = row.map((v) => Math.round(v)).join();
      if (!best.has(key)) best.set(key, { atk, row });
    }
    // ほかの攻め方にすべての返しで負けているものは外す
    let list = [...best.values()];
    list = list.filter((x) => !list.some((y) => y !== x && y.row.every((v, j) => v >= x.row[j]) && y.row.some((v, j) => v > x.row[j])));
    const { p, q, value } = solve(list.map((x) => x.row));
    const plans = list
      .map((x, i) => ({ weight: Math.round(p[i] * 100), group: x.atk.group, steps: x.atk.steps, row: x.row.map(Math.round), bait: x.atk.bait || undefined }))
      .filter((x) => x.weight >= 3)
      .sort((x, y) => y.weight - x.weight);
    const answers = Object.fromEntries(defs.map(([id], j) => [id, Math.round(q[j] * 100)]).filter(([, w]) => w >= 3));
    return { value: Math.round(value), plans, answers, defs: defs.map(([id]) => id), runs };
  }

  SF.setplay = { ADVANTAGES, ADV_BY, advantagesOf, GAPS, DEFENCES, WAKE, wakeup, advantage, attacks, duel, solve, study };
})(globalThis);

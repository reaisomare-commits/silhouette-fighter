// コンボ探し：ゲームの計算をそのまま使い、「次に何を押すか」を大量に試して、本当につながる連続技を見つける。
//
// しくみ（ビームサーチ）：
//   1. 始動技（弱・投げ など）を当てたところから始める。
//   2. 攻撃が当たった瞬間・自分が動けるようになった瞬間ごとに、押せるもの（通常技・必殺技・ジャンプ・キャンセル・少し待つ…）を全部試す。
//   3. 相手が動けるようになった・倒れたものは終わり。残りから見込みのあるものだけを残して、2 をくり返す。
//   4. 見つかった手順を、相手がガード・しゃがみガード・ジャンプ・弱を連打していても同じ結果になるか確かめる（verify）。
//   5. ボタンを押すのが少しずれてもつながるか（何フレームの幅があるか）を測る（windows）。
//
// 手順（steps）は [{ t: 何フレーム目に押すか, act: 何を押すか }] の形。人が書いた「つながる技の表」は使っていないので、
// 技の数字を変えたら tools/find-combos.js で探し直すだけでよい。ゲームの画面では使わない。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const C = SF.constants;
  const S = C.SCALE;
  const { BUTTON: B } = SF.input;
  const G = SF.game;
  const { CHARACTERS, BATTLE } = SF.characters;
  const HALF = G.GAUGE_FULL / 2;

  // ---- 押すもの ----
  // dir：f＝前、b＝後ろ、d＝下、u＝上（ジャンプのキー）。向きは押した瞬間の自分の向きで決まる
  // hold：何フレーム押し続けるか（なければ1）。taps：前を2回押す
  const ACTS = {};
  const add = (id, label, dir, button, extra = {}) => (ACTS[id] = { id, label, dir, button, ...extra });
  const POWER = [["Light", "弱", B.LIGHT], ["Medium", "中", B.MEDIUM], ["Heavy", "強", B.HEAVY]];
  for (const [p, label, btn] of POWER) {
    add(`n${p}`, label, "", btn);
    add(`c${p}`, `しゃがみ${label}`, "d", btn);
    for (const [d, dl] of [["", ""], ["f", "前＋"], ["d", "下＋"], ["b", "後ろ＋"]]) add(`s${d}${p}`, `${dl}必殺技＋${label}`, d, B.SPECIAL | btn);
  }
  add("throw", "投げ", "", B.THROW);
  add("jumpF", "前ジャンプ", "f", B.JUMP);
  add("jumpN", "垂直ジャンプ", "", B.JUMP);
  add("dash", "ステップ", "f", 0, { taps: true });
  add("walk", "前に歩く", "f", 0, { hold: 6 });
  add("back", "後ろに歩く", "b", 0, { hold: 10 }); // セットプレイ探し（setplay.js）だけで使う
  add("super1", "1ゲージ技", "", B.SUPER1);
  add("super3", "3ゲージ技", "", B.SUPER3);
  // キャンセル：止まっている間、押した方向を入れ続ける
  for (const [d, dl] of [["", ""], ["f", "（前）"], ["b", "（後ろ）"], ["u", "（上）"], ["d", "（下）"], ["fu", "（前上）"], ["fd", "（前下）"]]) add(`x${d}`, `キャンセル${dl}`, d, B.CANCEL, { hold: SF.characters.BATTLE.cancel.freeze });

  // 浮遊（ゲンマ）：押したあと、次にジャンプ・キャンセル・「浮遊をやめる」を押すまで、空中にいる間ジャンプのキーを押し続ける（heldBy）
  add("float", "浮遊", "", 0, { float: "stay" });
  add("floatF", "浮遊（前へ）", "", 0, { float: "forward" });
  add("floatEnd", "浮遊をやめる", "", 0, { float: "end" });

  const GROUND = ["nLight", "nMedium", "nHeavy", "cLight", "cMedium", "cHeavy"];
  const SPECIAL = Object.keys(ACTS).filter((k) => /^s[fdb]?(Light|Medium|Heavy)$/.test(k));
  const AIR_CANCELS = ["x", "xf", "xb", "xu", "xd", "xfu", "xfd"];

  // act を押し始めて k フレーム目（0から）の入力。押し終わっていれば 0
  function inputOf(act, k, facing) {
    const a = ACTS[act];
    const fwd = facing === 1 ? B.RIGHT : B.LEFT;
    const back = facing === 1 ? B.LEFT : B.RIGHT;
    if (a.taps) return k === 0 || k === 2 ? fwd : 0;
    if (k >= (a.hold || 1)) return 0;
    let v = k === 0 ? a.button : 0;
    if (a.dir.includes("f")) v |= fwd;
    if (a.dir.includes("b")) v |= back;
    if (a.dir.includes("d")) v |= B.DOWN;
    if (a.dir.includes("u")) v |= B.JUMP;
    return v;
  }
  // 手順の t フレーム目までに始めた浮遊のために、押し続けているキー。pressing＝ほかの技を押している最中（方向で技が変わるので、前は入れない）
  function heldBy(steps, t, f, pressing) {
    if (f.onGround) return 0;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].t > t) continue;
      const a = ACTS[steps[i].act];
      if (a.button === B.JUMP || a.button === B.CANCEL || a.float === "end") return 0;
      if (a.float) return B.JUMP | (a.float === "forward" && !pressing ? (f.facing === 1 ? B.RIGHT : B.LEFT) : 0);
    }
    return 0;
  }
  const lengthOf = (act) => (ACTS[act].taps ? 3 : ACTS[act].hold || 1);

  // ---- 試合の状態のコピー（探す間に何十万回も使うので、必要な所だけ） ----
  //   中に入れ子で持っているもの（NESTED）は、1つずつコピーする。忘れると、枝分かれした先どうしで状態が混ざる（tools/search-check.js が確かめる）
  const NESTED = ["glide", "grab", "cancelling", "hold", "warpTo"];
  function cloneFighter(f) {
    const c = { ...f };
    for (const k of NESTED) if (f[k]) c[k] = { ...f[k] };
    if (f.cancelling && f.cancelling.undo) c.cancelling.undo = { ...f.cancelling.undo };
    if (f.gates) c.gates = { ...f.gates, queue: f.gates.queue.map((q) => ({ ...q })) };
    if (f.echo) c.echo = { ...f.echo, trail: f.echo.trail.map(cloneFighter), now: f.echo.now && cloneFighter(f.echo.now) };
    return c;
  }
  function cloneState(s) {
    const c = {
      ...s,
      rng: { ...s.rng },
      fighters: s.fighters.map(cloneFighter),
      projectiles: s.projectiles.map((p) => (p.homing ? { ...p, homing: { ...p.homing } } : { ...p })),
      effects: [], // 描画用なので要らない
      comboInfo: s.comboInfo.map((i) => i && { ...i }),
      round: { ...s.round, wins: s.round.wins.slice() },
    };
    if (s.training) Object.defineProperty(c, "training", { value: { wait: s.training.wait.slice() }, enumerable: false });
    return c;
  }

  // ---- 始動 ----
  // gap＝相手との距離（ピクセル）、steps＝始動の入力。def(i)＝相手の入力（当たるまで）、setup＝始める前の状態の直し
  const { POSE } = G;
  const airborne = (d) => Object.assign(d, { onGround: false, pose: POSE.JUMP, y: d.y - 110 * S, vy: 0 });
  const STARTERS = {
    light: { label: "弱", gap: 60, steps: [{ t: 2, act: "nLight" }] },
    low: { label: "しゃがみ弱（下段）", gap: 60, steps: [{ t: 2, act: "cLight" }] },
    medium: { label: "中", gap: 75, steps: [{ t: 2, act: "nMedium" }] },
    heavy: { label: "立ち強", gap: 85, steps: [{ t: 2, act: "nHeavy" }] },
    sweep: { label: "地回し（しゃがみ強）", gap: 80, steps: [{ t: 2, act: "cHeavy" }] },
    overhead: { label: "落雷踵（中段）", gap: 80, steps: [{ t: 2, act: "sbHeavy" }] },
    jumpin: { label: "飛び込み強", gap: 175, steps: [{ t: 2, act: "jumpF" }, { t: 24, act: "nHeavy" }] },
    throw: { label: "投げ", gap: 58, steps: [{ t: 2, act: "throw" }] },
    antiAir: { label: "天衝掌・払（対空）", gap: 45, steps: [{ t: 2, act: "sdLight" }], setup: airborne, def: (i) => (i === 2 ? B.LIGHT : 0) },
    crumple: { label: "立ち強カウンター", gap: 85, steps: [{ t: 2, act: "nHeavy" }], def: (i) => (i === 4 ? B.HEAVY : 0) },
    // 先の方で当たったとき（近くのものは届かない）と、しゃがみ中から
    lowMedium: { label: "しゃがみ中", gap: 75, steps: [{ t: 2, act: "cMedium" }] },
    mediumFar: { label: "中の先端", gap: 112, steps: [{ t: 2, act: "nMedium" }] },
    lowMediumFar: { label: "しゃがみ中の先端", gap: 118, steps: [{ t: 2, act: "cMedium" }] },
    heavyFar: { label: "立ち強の先端", gap: 124, steps: [{ t: 2, act: "nHeavy" }] },
    stab: { label: "踏雷肘・刻", gap: 100, steps: [{ t: 2, act: "sfLight" }] },
    launch: { label: "天衝掌・極", gap: 60, steps: [{ t: 2, act: "sdHeavy" }] },
    crumpleFar: { label: "立ち強カウンターの先端", gap: 138, steps: [{ t: 2, act: "nHeavy" }], def: (i) => (i === 4 ? B.HEAVY : 0) },
    any: { label: "大きな隙への反撃（始動は自由）", gap: 62, steps: [] },
  };
  // キャラごとの始動（ないキャラはソウマのもの）。ゴウには中段がなく、コマンド投げ・投げ対空・ガードできない踏みつけがある
  const BY_CHAR = {
    gou4: {
      light: { label: "張り手（弱）", gap: 62, steps: [{ t: 2, act: "nLight" }] },
      low: { label: "すね蹴り（しゃがみ弱・下段）", gap: 62, steps: [{ t: 2, act: "cLight" }] },
      medium: { label: "頭突き（中）", gap: 66, steps: [{ t: 2, act: "nMedium" }] },
      heavy: { label: "大張り手（立ち強）", gap: 90, steps: [{ t: 2, act: "nHeavy" }] },
      sweep: { label: "大足払い（しゃがみ強）", gap: 86, steps: [{ t: 2, act: "cHeavy" }] },
      jumpin: { label: "飛び込み強（ボディプレス）", gap: 175, steps: [{ t: 2, act: "jumpF" }, { t: 24, act: "nHeavy" }] },
      throw: { label: "ベアハッグ（投げ）", gap: 60, steps: [{ t: 2, act: "throw" }] },
      grab: { label: "岩落とし（コマンド投げ）", gap: 64, steps: [{ t: 2, act: "sMedium" }] },
      stomp: { label: "四股踏み・大（ガード不能）", gap: 90, steps: [{ t: 2, act: "sbHeavy" }] },
      rush: { label: "ぶちかまし・堅", gap: 100, steps: [{ t: 2, act: "sfHeavy" }] },
      stompLow: { label: "四股踏み・小", gap: 110, steps: [{ t: 2, act: "sbLight" }] },
      antiAir: { label: "つかみ上げ（投げ対空）", gap: 50, steps: [{ t: 2, act: "sdMedium" }], setup: airborne },
      crumple: { label: "立ち強カウンター", gap: 90, steps: [{ t: 2, act: "nHeavy" }], def: (i) => (i === 4 ? B.HEAVY : 0) },
      lowMedium: { label: "膝払い（しゃがみ中）", gap: 80, steps: [{ t: 2, act: "cMedium" }] },
      lowMediumFar: { label: "膝払いの先端", gap: 112, steps: [{ t: 2, act: "cMedium" }] },
      heavyFar: { label: "大張り手の先端", gap: 118, steps: [{ t: 2, act: "nHeavy" }] },
      any: { label: "大きな隙への反撃（始動は自由）", gap: 62, steps: [] },
    },
    // ゲンマ：影手・足元の門は遠くまで届く。闇柱・速は無敵のある対空、呪縛陣で縛ってから
    genma4: {
      light: { label: "闇爪（弱）", gap: 60, steps: [{ t: 2, act: "nLight" }] },
      low: { label: "影這い（しゃがみ弱・下段）", gap: 60, steps: [{ t: 2, act: "cLight" }] },
      medium: { label: "影手（中）", gap: 80, steps: [{ t: 2, act: "nMedium" }] },
      heavy: { label: "影の鎌（立ち強）", gap: 85, steps: [{ t: 2, act: "nHeavy" }] },
      sweep: { label: "闇溜まり（しゃがみ強）", gap: 85, steps: [{ t: 2, act: "cHeavy" }] },
      jumpin: { label: "飛び込み強（落とし爪）", gap: 175, steps: [{ t: 2, act: "jumpF" }, { t: 24, act: "nHeavy" }] },
      throw: { label: "闇引き（投げ）", gap: 58, steps: [{ t: 2, act: "throw" }] },
      antiAir: { label: "闇柱・速（対空）", gap: 45, steps: [{ t: 2, act: "sdLight" }], setup: airborne, def: (i) => (i === 2 ? B.LIGHT : 0) },
      trap: { label: "呪縛陣・近（縛り）", gap: 70, steps: [{ t: 2, act: "sbLight" }] },
      bind: { label: "闇柱・極（縛り）", gap: 60, steps: [{ t: 2, act: "sdHeavy" }] },
      crumple: { label: "影の鎌カウンター", gap: 85, steps: [{ t: 2, act: "nHeavy" }], def: (i) => (i === 4 ? B.HEAVY : 0) },
      lowMedium: { label: "足元の門（しゃがみ中）", gap: 80, steps: [{ t: 2, act: "cMedium" }] },
      mediumFar: { label: "影手の先端", gap: 112, steps: [{ t: 2, act: "nMedium" }] },
      lowMediumFar: { label: "足元の門の先端", gap: 128, steps: [{ t: 2, act: "cMedium" }] },
      heavyFar: { label: "影の鎌の先端", gap: 122, steps: [{ t: 2, act: "nHeavy" }] },
      any: { label: "大きな隙への反撃（始動は自由）", gap: 62, steps: [] },
    },
  };
  // 当てた技 → 始動の名前（ここにない技は、当てても続きがないものとする）。CPU（cpu-play.js）とセットプレイの得点（setplay.js）が使う
  const MOVE_STARTER = { standLight: "light", crouchLight: "low", standMedium: "medium", crouchMedium: "lowMedium", standHeavy: "heavy", crouchHeavy: "sweep", airHeavy: "jumpin", throw: "throw" };
  const MOVE_STARTER_BY = {
    soma: { feintHeavy: "overhead", riseLight: "antiAir", rushLight: "stab", riseHeavy: "launch" },
    gou4: { grabLight: "grab", grabMedium: "grab", grabHeavy: "grab", stompHeavy: "stomp", liftLight: "antiAir", liftMedium: "antiAir", liftHeavy: "antiAir", rushHeavy: "rush", stompLight: "stompLow" },
    genma4: { pillarLight: "antiAir", trapLight: "trap", pillarHeavy: "bind" },
  };
  // air＝当てる前に、相手が空中にいたか。対空の始動は空中の相手だけ、ほかの始動は地上の相手だけ
  function starterFor(charId, move, air) {
    const s = MOVE_STARTER[move] || (MOVE_STARTER_BY[charId] || {})[move];
    return s && (s === "antiAir") === !!air ? s : null;
  }

  // 相手の隙 left フレームに間に合って届く、いちばん強い反撃（立ち中・立ち弱）のボタン。なければ 0
  function punishButton(me, opp, left) {
    const { moves } = CHARACTERS[me.charId];
    const dist = Math.abs(me.x - opp.x) / S;
    for (const [name, button] of [["standMedium", B.MEDIUM], ["standLight", B.LIGHT]]) {
      const m = moves[name];
      // しゃがんだ相手の頭の上を通る技（ゴウのBなど）は使わない（ver 0.17.5）
      if (left > m.startup && dist < m.hitbox.x2 + CHARACTERS[opp.charId].width / 2 - 3 && m.hitbox.y1 < G.fighterHeight(opp)) return button;
    }
    return 0;
  }

  const startersOf = (char) => BY_CHAR[char] || STARTERS;
  const starterOf = (setup) => startersOf(setup.chars[0])[setup.starter];
  const PLACES = { mid: "画面中央", corner: "画面端" };

  // 3ゲージ技を出して、使える状態になるまで進める：影重ね（ソウマ）は影が付いたとき、金剛（ゴウ）・百鬼門（ゲンマ）は暗転が終わって動けるようになったとき
  function startSuper3(st) {
    const a = st.fighters[0];
    a.gauge = 3 * G.GAUGE_FULL;
    G.step(st, [B.SUPER3, 0]);
    const on = () => (a.echo ? !!a.echo.now : (a.kongo > 0 || !!a.gates) && G.isFree(a) && st.superFreeze === 0);
    for (let i = 0; i < 100 && !on(); i++) G.step(st, [0, 0]);
    if (!on()) throw new Error(`3ゲージ技が始まらない: ${a.charId}`);
  }

  const startGap = (setup) => setup.gap || starterOf(setup).gap; // 始めの距離
  function start(setup) {
    const { chars, starter, place, gauge, echo } = setup;
    const st = G.createGame(1, chars, { intro: false, training: true });
    const s = starterOf(setup);
    const [a, d] = st.fighters;
    if (echo) startSuper3(st);
    const x = place === "corner" ? C.STAGE_WIDTH - C.STAGE_MARGIN - CHARACTERS[chars[1]].width / 2 : 480;
    d.x = Math.round(x * S);
    a.x = Math.round((x - startGap(setup)) * S);
    a.gauge = gauge;
    if (s.setup) s.setup(d);
    return st;
  }

  const hittable = (d) => d.pose === POSE.HIT || d.pose === POSE.LAUNCH || d.pose === POSE.THROWN;
  // 今、押したものがすぐ出る状態か（考える時）
  const ready = (st, f) => st.hitstop === 0 && st.superFreeze === 0 && st.cancelFreeze === 0 && !f.cancelling && !f.gaugeAct && !f.buffer && f.landingTimer === 0 && G.isFree(f) && f.pose !== POSE.THROW;

  // 1フレーム進める。相手が動けるようになるのと同時に当たったもの（本当はガードできる）は "fake"
  function advance(st, input, defInput = 0) {
    const d = st.fighters[1];
    const before = d.combo;
    const loose = before > 0 && st.hitstop === 0 && st.superFreeze === 0 && st.cancelFreeze === 0 && ((d.pose === POSE.HIT && d.stun <= 1) || d.pose === POSE.AIR_HIT);
    G.step(st, [input, defInput]);
    if (d.combo > before) return before > 0 && loose ? "fake" : "hit";
    return "";
  }

  // この場面で試すもの
  //   spend: false ならゲージを使うものは試さない
  function choices(st, spend = true) {
    const [f, d] = st.fighters;
    const out = [];
    const free = ready(st, f);
    const can = (cost) => spend && f.gauge >= cost * G.GAUGE_FULL;
    const frozen = st.hitstop > 0;
    if (f.onGround) {
      if (free || (f.move && f.moveHit)) out.push(...GROUND, ...SPECIAL);
      if (free) out.push("jumpF", "jumpN", "dash", "walk");
      else if (f.move && CHARACTERS[f.charId].moves[f.move].jumpCancel) out.push("jumpF", "jumpN");
      if (can(1)) out.push("super1");
      if (can(3)) out.push("super3");
      if (can(BATTLE.cancel.cost) && (free || f.move || f.grab || f.pose === POSE.THROW)) out.push("x", "xf", "xb");
    } else {
      if (free || (f.move && f.moveHit)) out.push("nLight", "nMedium", "nHeavy", ...(f.airSpecialUsed ? [] : ["sLight", "sMedium", "sHeavy", "sfLight", "sfMedium", "sfHeavy", "sdLight", "sdMedium", "sdHeavy"]));
      if (can(BATTLE.cancel.cost) && (free || f.move)) out.push(...AIR_CANCELS);
      if (CHARACTERS[f.charId].float) {
        if (f.floating) out.push("floatEnd");
        else if (f.floatLeft > 0 && f.vy >= -2 * S && f.pose !== POSE.LAUNCH) out.push("float", "floatF"); // 頂上の少し前から
      }
    }
    if (d.pose !== POSE.THROWN || f.grab) out.push("wait2", "wait5", ...(frozen ? [] : ["wait12"]));
    return out;
  }

  // 人が押せる手順だけを探すとき（margin）：1〜2フレーム押すのが早くても遅くても、同じだけ当たるものだけを残し、真ん中で押したことにする
  function expandSafe(node, act, margin) {
    if (!margin || act.startsWith("wait") || node.st.hitstop > margin) return expand(node, act);
    const n = { ...node, st: cloneState(node.st) };
    let mid = null;
    let hits = -1;
    for (let k = 0; k <= margin; k++) {
      const m = expand(n, act);
      if (!m) return null;
      const h = m.st.fighters[1].combo;
      if (hits >= 0 && h !== hits) return null;
      hits = h;
      if (k === margin >> 1) mid = m;
      if (k < margin && (advance(n.st, 0) || !hittable(n.st.fighters[1]))) return null;
      n.t += 1;
    }
    return mid;
  }

  // 1つ試す：押してから、次に考える時（当たった・動けるようになった）まで進める。続きがなければ null
  function expand(node, act) {
    const st = cloneState(node.st);
    const [f, d] = st.fighters;
    const facing = f.facing;
    let t = node.t;
    // 浮遊のために押し続けているキー
    const held = (pressing) => heldBy(node.steps, t, f, pressing);
    if (act.startsWith("wait")) {
      let n = Number(act.slice(4)) + st.hitstop;
      for (; n > 0; n--) {
        const r = advance(st, held(false));
        t += 1;
        if (r === "fake" || !hittable(d)) return null;
        if (r === "hit") break;
      }
      return { ...node, st, t, waited: node.waited + 1 };
    }
    const steps = [...node.steps, { t, act }];
    if (ACTS[act].float) {
      // 浮遊：押し方を変えて1フレーム進めるだけ。続きは次に考える
      const r = advance(st, heldBy(steps, t, f, false));
      return r === "fake" || !hittable(d) ? null : { ...node, st, t: t + 1, steps, waited: 0 };
    }
    const len = lengthOf(act);
    const { button } = ACTS[act];
    const cost = button === B.CANCEL ? BATTLE.cancel.cost : button === B.SUPER1 ? 1 : button === B.SUPER3 ? 3 : 0;
    let hit = false;
    let acted = false; // 押したものが本当に出たか（キャンセル・ゲージ技はゲージを払ったか、攻撃は新しい技が始まったか）
    for (let k = 0; k < 90; k++) {
      const was = [f.move, f.moveFrame, f.gauge, f.x];
      const r = advance(st, inputOf(act, k, facing) | heldBy(steps, t, f, k < len));
      t += 1;
      if (r === "fake") return null;
      if (cost) acted = acted || was[2] - f.gauge >= (cost - 0.3) * G.GAUGE_FULL;
      else if (button && button !== B.JUMP) acted = acted || !!f.grab || (!!f.move && (f.move !== was[0] || f.moveFrame < was[1]));
      else acted = acted || !!f.action || !f.onGround || (act === "walk" && f.x !== was[3]);
      if (r === "hit") {
        hit = true;
        break;
      }
      if (d.combo > 0 && !hittable(d)) return null;
      if (k >= len - 1 && k > 0 && ready(st, f)) break;
    }
    // 出なかったもの（ゲージが足りない・まだ動けない）は手順に入れない。まだ先行入力に残っているうちに前の弾などが当たったなら、これから出る
    if (!acted && !(hit && (f.buffer || f.gaugeAct || f.cancelling))) return null;
    if (d.combo === 0) return null;
    return { st, t, steps, waited: 0 };
  }

  // 同じような場面は1つにまとめるための名前
  function keyOf(node) {
    const [f, d] = node.st.fighters;
    const r = (v, n) => Math.round(v / n);
    return [f.move, f.moveFrame, f.moveHit ? 1 : 0, r(f.x, 200), r(f.y, 200), r(f.vx, 50), r(f.vy, 50), f.chainLights, f.airLights, f.airSpecialUsed ? 1 : 0, f.airAttackUsed ? 1 : 0, r(f.reuseCool, 5), r(f.cancelCool, 5), f.cancelCombo ? 1 : 0, f.floating ? 1 : 0, r(f.floatLeft, 5), r(f.gauge, 500), f.echo ? 1 : 0, f.buffer, d.hold ? r(d.hold.left, 3) : 0, d.pose, d.stun, r(d.x, 200), r(d.y, 200), r(d.vy, 50), d.juggle, d.juggleTime, d.tumbles, d.combo, d.scaleDown, node.st.hitstop, ...node.st.projectiles.map((p) => `${p.move}:${r(p.x, 1000)}:${r(p.y, 1000)}:${p.hitsLeft}`)].join();
  }

  const rateNext = (d) => G.comboRate(d.combo + 1, d.scaleDown);

  // 手順を、技の並びだけの名前にする（待ち時間のちがいをまとめる）
  const nameOf = (steps) => steps.map((s) => s.act).join(" ");

  // setup＝{ chars, starter, place, gauge, echo（影重ね中か） }。limit＝1回に残す数。返り値はダメージの大きい順の候補（まだ確かめていない）
  //   spend: false＝ゲージを使わない。margin: 2＝人が押せる手順だけ（expandSafe）
  //   by: "hits" ならダメージではなく当たった数の多い順に探す（永久コンボ探し）
  function search(setup, { limit = 300, depth = 60, maxHits = 40, keep = 400, by = "damage", spend = true, margin = 0 } = {}) {
    const first = starterOf(setup);
    const st = start(setup);
    const found = new Map(); // 技の並び → いちばんよいもの
    let nodes = [];
    let tried = 0;
    let t = 0;
    let ongoing = 0; // maxHits まで続いてしまったもの
    const note = (n) => {
      const [f, d] = n.st.fighters;
      const name = nameOf(n.steps);
      const old = found.get(name);
      const row = { damage: d.comboDamage, hits: d.combo, steps: n.steps, spent: 0, gaugeEnd: f.gauge, end: n.t };
      if (!old || row.damage > old.damage) found.set(name, row);
    };
    if (first.steps.length) {
      // 始動が当たるまで進める
      let hit = false;
      for (; t < 60 && !hit; t++) hit = advance(st, starterInput(setup, st, t), first.def ? first.def(t) : 0) === "hit" || st.fighters[1].pose === POSE.THROWN;
      if (!hit) throw new Error(`始動が当たらない: ${setup.starter}`);
      nodes = [{ st, t, steps: first.steps, waited: 0 }];
      if (st.fighters[1].combo) note(nodes[0]);
    } else {
      G.step(st, [0, 0]);
      const root = { st, t: 1, steps: [], waited: 0 };
      for (const a of [...GROUND, ...SPECIAL, ...(setup.gauge >= G.GAUGE_FULL ? ["super1"] : [])]) {
        const n = expand(root, a);
        if (n && n.st.fighters[1].combo) nodes.push(n), note(n);
      }
    }
    const seen = new Set();
    for (let i = 0; i < depth && nodes.length; i++) {
      const buckets = new Map();
      for (const n of nodes)
        for (const a of choices(n.st, spend)) {
          if (a.startsWith("wait") && n.waited >= 6) continue;
          const m = expandSafe(n, a, margin);
          tried += 1;
          if (!m) continue;
          const [f, d] = m.st.fighters;
          if (d.combo > n.st.fighters[1].combo) {
            note(m);
            if (d.combo >= maxHits) {
              ongoing += 1;
              continue;
            }
          }
          const k = keyOf(m);
          if (seen.has(k)) continue;
          seen.add(k);
          m.score = by === "hits" ? d.combo * 1000 + d.comboDamage : d.comboDamage + rateNext(d) * 1.2;
          const b = [Math.floor(f.gauge / (BATTLE.cancel.cost * G.GAUGE_FULL)), f.floating ? 1 : 0, d.pose, f.onGround ? 1 : 0, d.tumbles > 1 ? 1 : 0, f.echo ? 1 : 0].join();
          if (!buckets.has(b)) buckets.set(b, []);
          buckets.get(b).push(m);
        }
      // 場面の種類（ゲージの残り・相手が浮いているか など）ごとに、よいものから同じ数ずつ残す
      const lists = [...buckets.values()].map((l) => l.sort((x, y) => y.score - x.score));
      nodes = [];
      for (let r = 0; nodes.length < limit && lists.some((l) => r < l.length); r++) for (const l of lists) if (r < l.length && nodes.length < limit) nodes.push(l[r]);
    }
    const sorted = [...found.values()].sort((x, y) => (by === "hits" ? y.hits - x.hits : 0) || y.damage - x.damage);
    // 全体の上位と、入力の数ごとの上位（短くて簡単なものも残るように）
    const per = {};
    const list = sorted.filter((x, i) => {
      per[x.steps.length] = (per[x.steps.length] || 0) + 1;
      return i < keep || per[x.steps.length] <= 20;
    });
    return { list, tried, ongoing };
  }

  function starterInput(setup, st, t) {
    return inputAt(starterOf(setup).steps, t, st.fighters[0]);
  }
  // 手順の t フレーム目の入力。向きは押し始めた時のもの
  function inputAt(steps, t, f, memo) {
    let v = 0;
    for (let i = 0; i < steps.length; i++) {
      const k = t - steps[i].t;
      if (k < 0 || k >= lengthOf(steps[i].act)) continue;
      // 押している途中で次を押したら、前のものは離す
      if (steps[i + 1] && t >= steps[i + 1].t) continue;
      if (memo && k === 0) memo[i] = f.facing;
      v |= inputOf(steps[i].act, k, (memo && memo[i]) || f.facing);
    }
    // 技を押している最中（1フレームでも）は、浮遊の前は入れない
    const pressing = steps.some((s) => t >= s.t && t < s.t + lengthOf(s.act) && !ACTS[s.act].float);
    return v | heldBy(steps, t, f, pressing);
  }

  // ---- 確かめる ----
  // 相手が、動けるようになったらすぐすること
  const DEFENCES = {
    guard: (i, st) => (st.fighters[1].facing === 1 ? B.LEFT : B.RIGHT),
    guardLow: (i, st) => (st.fighters[1].facing === 1 ? B.LEFT : B.RIGHT) | B.DOWN,
    jump: (i) => (i % 2 ? B.JUMP : 0),
    mash: (i) => (i % 3 === 0 ? B.LIGHT : 0),
  };

  // 手順どおりに押して、連続技の結果を返す。watch(st, t) は毎フレーム呼ぶ（動画用）
  function replay(setup, steps, { defence = null, after = 90, watch = null } = {}) {
    const st = start(setup);
    const s = starterOf(setup);
    const d = st.fighters[1];
    const best = { hits: 0, damage: 0, spent: 0, gaugeEnd: 0, fake: false, moves: [], x: 0, dx: 0 };
    const memo = {};
    let begun = false;
    const last = steps.length ? steps[steps.length - 1].t : 0;
    let lastMove = "";
    for (let t = 0; t < last + after; t++) {
      const f = st.fighters[0];
      const g = f.gauge;
      const dIn = !begun ? (s.def ? s.def(t) : 0) : defence ? DEFENCES[defence](t, st) : 0;
      const r = advance(st, inputAt(steps, t, f, memo), dIn);
      if (f.gauge < g) best.spent += Math.round((g - f.gauge) / HALF) / 2;
      if (r === "fake") best.fake = true;
      if (d.combo > 0 || d.pose === POSE.THROWN) begun = true;
      const key = f.move ? `${f.move}` : f.cancelling ? "cancel" : "";
      if (key && (key !== lastMove || (f.move && f.moveFrame === 1 && r === "" && st.hitstop === 0))) best.moves.push(key);
      lastMove = key;
      if (d.combo > best.hits) {
        best.hits = d.combo;
        best.damage = d.comboDamage;
      }
      best.gaugeEnd = f.gauge;
      if (watch) watch(st, t);
      if (begun && best.hits && !hittable(d) && !watch) break;
    }
    best.x = d.x / S;
    best.dx = Math.abs(d.x - st.fighters[0].x) / S;
    return best;
  }

  // 相手が何をしていても同じダメージになるか
  function verify(setup, row) {
    const base = replay(setup, row.steps);
    if (base.fake || base.damage !== row.damage || base.hits !== row.hits) return null;
    for (const k of Object.keys(DEFENCES)) {
      const r = replay(setup, row.steps, { defence: k });
      if (r.fake || r.damage !== row.damage || r.hits !== row.hits) return null;
    }
    return { ...row, spent: base.spent, gaugeEnd: base.gaugeEnd, moves: base.moves };
  }

  // なくても結果が変わらない入力を取りのぞく
  function trim(setup, row) {
    let steps = row.steps;
    const from = starterOf(setup).steps.length || 1;
    for (let i = steps.length - 1; i >= from; i--) {
      const less = steps.filter((_, j) => j !== i);
      const r = replay(setup, less, { defence: "guardLow" });
      if (!r.fake && r.damage >= row.damage && r.hits >= row.hits) steps = less;
    }
    return { ...row, steps };
  }

  // それぞれの入力を何フレームずらしてもつながるか（同じ数だけ当たるか）。小さいほど難しい
  function windows(setup, row, span = 6) {
    const from = starterOf(setup).steps.length || 1;
    const ok = (steps) => {
      const r = replay(setup, steps, { defence: "guardLow" });
      return !r.fake && r.hits >= row.hits && r.damage >= row.damage * 0.97;
    };
    return row.steps.map((s, i) => {
      if (i < from) return null;
      const test = (d) => {
        const one = row.steps.map((x, j) => (j === i ? { ...x, t: x.t + d } : x));
        const prev = row.steps[i - 1].t;
        const next = row.steps[i + 1];
        if (one[i].t <= prev) return false;
        // この入力だけがずれた場合と、このあと全部が同じだけずれた場合のどちらかで、つながればよい
        return ((!next || one[i].t < next.t) && ok(one)) || ok(row.steps.map((x, j) => (j >= i ? { ...x, t: x.t + d } : x)));
      };
      let n = 1;
      for (let d = 1; d <= span && test(d); d++) n += 1;
      for (let d = -1; d >= -span && test(d); d--) n += 1;
      return n;
    });
  }

  // 手順を技の名前で書く（例：弱・中・天衝掌・極・前ジャンプ・空衝掌・極）。
  // 同じボタンでも空中か地上かで出る技が変わるので、押したあとに本当に出た技を見て決める
  function names(setup, steps) {
    const ch = CHARACTERS[setup.chars[0]];
    const started = []; // 出た技 [何フレーム目か, 技の名前]
    let last = ["", 0];
    replay(setup, steps, {
      watch: (st, t) => {
        const f = st.fighters[0];
        if (f.move && (f.move !== last[0] || f.moveFrame < last[1])) started.push([t, f.move]);
        last = [f.move, f.moveFrame];
      },
    });
    return steps.map((s) => {
      const m = /^(n|c|s)([fdb]?)(Light|Medium|Heavy)$/.exec(s.act);
      if (!m) return ch.moves[s.act] ? ch.moves[s.act].name : ACTS[s.act].label;
      const type = m[1] === "s" && ch.specials[{ "": "neutral", f: "forward", d: "down", b: "back" }[m[2]]];
      const [ground, air] = type ? [type, ch.airSpecials[type]] : [m[1] === "c" ? "crouch" : "stand", "air"];
      const out = started.find(([t, name]) => t >= s.t && (name === ground + m[3] || name === air + m[3]));
      const inAir = !!out && out[1] === air + m[3];
      if (type) return ch.moves[(inAir ? air : ground) + m[3]].name;
      return inAir ? `空中${ACTS[`n${m[3]}`].label}` : ACTS[s.act].label;
    });
  }

  // 手順を、CPU がなぞれる形にする：始動が当たったフレームを0として [何フレーム目, 押すもの, その時までに当たっているはずの数] の並び
  //   risk・wait：反撃されやすい必殺技が始めて出るところ（risk 番目）から先を、まとめて何フレーム遅らせてもつながるか（wait）。
  //     CPU は「当たった」と見えるまで、この長さだけ待ってから必殺技を出せる
  //   reach：始動が当たったときの距離（ピクセル）が、これより遠いとつながらない
  //   land：飛び込みのとき、当たってから着地するまでのフレーム（CPU は自分の着地に合わせて、その先をずらす）
  function compile(setup, steps) {
    const from = starterOf(setup).steps.length;
    const run = (list, gap) => {
      const r = { hit: -1, dist: 0, land: -1, count: [] };
      r.hits = replay({ ...setup, gap }, list, {
        watch: (st, t) => {
          const [a, d] = st.fighters;
          r.count[t + 1] = d.combo;
          if (r.hit < 0 && d.combo > 0) (r.hit = t + 1), (r.dist = Math.abs(a.x - d.x) / S);
          if (r.hit >= 0 && r.land < 0 && a.onGround) r.land = t + 1 - r.hit;
        },
      }).hits;
      return r;
    };
    const base = run(steps);
    const at = steps.findIndex((s, i) => i >= from && /^(s|super)/.test(s.act));
    let wait = 0;
    if (at >= 0) while (wait < 20 && run(steps.map((s, i) => (i >= at ? { t: s.t + wait + 1, act: s.act } : s))).hits >= base.hits) wait += 1;
    let reach = base.dist;
    // 遠くから届く技（ゲンマの影渡り・呪縛陣など）は、どこまで離れても入ることがあるので、画面の幅で打ち切る
    for (let gap = startGap(setup) + 4; gap < C.STAGE_WIDTH; gap += 4) {
      const r = run(steps, gap);
      if (r.hits < base.hits) break;
      reach = Math.max(reach, r.dist);
    }
    return {
      risk: at < 0 ? -1 : at - from,
      wait,
      reach: Math.round(reach),
      // 着地する前に押すもの（浮遊・空中の技）があるときは、着地に合わせてずらせないので付けない
      ...(setup.starter === "jumpin" && steps.slice(from).every((x) => x.t - base.hit >= base.land) ? { land: base.land } : {}),
      steps: steps.slice(from).map((s) => [Math.max(0, s.t - base.hit), s.act, base.count[s.t] || 0]),
    };
  }

  SF.combo = { ACTS, starterFor, punishButton, startSuper3, search, expand, choices, STARTERS, BY_CHAR, startersOf, starterOf, PLACES, DEFENCES, replay, verify, trim, windows, names, start, cloneState, compile, inputOf, lengthOf, inputAt, nameOf };
})(globalThis);

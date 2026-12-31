// ゲームの計算部分。画面やキーボードには一切さわらない。
// 「今の状態」と「両プレイヤーの入力」を受け取り、状態を1フレーム進めるだけ。
// そのため画面なしでも高速に試合を進められる（自動対戦・学習CPU用）。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const C = SF.constants;
  const { BUTTON, isDown, justPressed } = SF.input;
  const { CHARACTERS, DOUBLE_TAP_WINDOW, BATTLE } = SF.characters;

  const S = C.SCALE;

  // キャラの表（ピクセル）を、計算で使う整数（×100）に直す
  function toStats(id) {
    const c = CHARACTERS[id];
    if (!c) throw new Error(`知らないキャラ: ${id}`);
    const px = (v) => Math.round(v * S);
    return {
      width: c.width,
      height: c.height,
      crouchHeight: c.crouchHeight,
      walkForward: px(c.walkForward),
      walkBack: px(c.walkBack),
      jumpVelocity: px(c.jumpVelocity),
      jumpForward: px(c.jumpForward),
      gravity: px(c.gravity),
      landingLag: c.landingLag,
      forwardDash: { ...c.forwardDash, speed: px(c.forwardDash.speed || 0), distance: px(c.forwardDash.distance || 0) },
      backDash: { ...c.backDash, speed: px(c.backDash.speed || 0), distance: px(c.backDash.distance || 0) },
      float: c.float ? { ...c.float, speed: px(c.float.speed) } : null,
    };
  }

  // キャラの今の様子。描画やCPUが「何をしているか」を知るのに使う
  const POSE = Object.freeze({
    STAND: "stand", // 立っている
    WALK_FORWARD: "walkForward", // 前に歩いている
    GUARD_STAND: "guardStand", // 立ちガード（下がりながら構えている）
    CROUCH: "crouch", // しゃがんでいる
    GUARD_CROUCH: "guardCrouch", // しゃがみガード
    JUMP: "jump", // 空中
    LANDING: "landing", // 着地して動けない
    STEP: "step", // ステップで踏み込んでいる（カゲツ）
    RUN: "run", // ダッシュで走っている（リン）
    BACKSTEP: "backstep", // バックステップで下がっている
    WARP: "warp", // ワープで消えている（ゲンマ。攻撃も投げも当たらない）
    DASH_RECOVERY: "dashRecovery", // ステップ・ダッシュ・バックステップの止まり際（動けない）
    ATTACK: "attack", // 技を出している（どの技かは move）
    HIT: "hit", // 攻撃を受けてのけぞっている
    BLOCK: "block", // ガードで攻撃を受け止めている
    AIR_HIT: "airHit", // 空中で攻撃を受けて、立ったまま落ちている（攻撃は当たらない。着地したら動ける）
    LAUNCH: "launch", // 空中で攻撃を受けて落ちている（攻撃は当たらない）
    DOWN: "down", // 倒れている（攻撃は当たらない）
    THROW: "throw", // 相手を掴んでいる・投げている
    THROWN: "thrown", // 掴まれている（攻撃は当たらない。U＋Iで投げ抜け）
    TECH: "tech", // 投げ抜けして離れたところ（動けない）
    SHADOW: "shadow", // 影潜り（カゲ）：地面の影に潜っている。潜り始めの少しあとから無敵
  });

  // 通常技（地上のU・I）か。必殺技キャンセル・連続技ができるのはこれだけ
  const GROUND_NORMALS = ["standLight", "standMedium", "standHeavy", "crouchLight", "crouchMedium", "crouchHeavy"];
  const isCrouchNormal = (name) => name === "crouchLight" || name === "crouchMedium" || name === "crouchHeavy";
  // 4ボタンのキャラ（必殺技ボタンを押しながら弱・中・強で必殺技）。先行入力には技の名前をそのまま覚える
  const fourButtons = (f) => CHARACTERS[f.charId].buttons === 4;
  //   名前は 種類（キャラの specials。方向で決まる）＋強さ
  const SPECIALS4 = [...new Set(Object.values(CHARACTERS).flatMap((c) => Object.values(c.specials || {})))].flatMap((t) => [`${t}Light`, `${t}Medium`, `${t}Heavy`]);
  // 通常技の強さ（0＝弱、1＝中、2＝強）。4ボタンのキャラは、弱い方から強い方へつなげられる
  const STRENGTHS = ["light", "medium", "heavy"];
  const strengthOf = (name) => (/Light$/.test(name) ? 0 : /Medium$/.test(name) ? 1 : 2);
  const normalName = (prefix, buffer) => prefix + buffer[0].toUpperCase() + buffer.slice(1);
  const isLightMove = (name) => name === "standLight" || name === "crouchLight";
  // 空中で出す技（1回のジャンプで1回だけ）
  const isAirMove = (name) => name.startsWith("air");

  // ラウンドの進み具合
  const PHASE = Object.freeze({
    INTRO: "intro", // 「ラウンド1」「ファイト！」の表示中（動けない）
    FIGHT: "fight", // 戦っている
    ROUND_END: "roundEnd", // KO・時間切れの表示中
    MATCH_END: "matchEnd", // 試合が終わった
  });

  function createFighter(charId, x, facing) {
    return {
      charId,
      x: x * S, // 足元の中心
      y: C.GROUND_Y * S, // 足元の高さ
      vx: 0,
      vy: 0,
      pushVx: 0, // 攻撃で押し返されている速さ（少しずつ弱まる）
      facing, // 1 = 右向き、-1 = 左向き
      onGround: true,
      crouching: false, // しゃがんだ体の高さか
      pose: POSE.STAND,
      health: CHARACTERS[charId].health,
      landingTimer: 0, // 着地硬直の残りフレーム
      action: null, // ステップなど、途中で止められない動きの最中ならその種類（POSE と同じ名前）
      backstepRecovery: false, // 止まり際がバックステップのものか（攻撃を受けるとダメージが増える）
      punishedGrab: false,
      throwPressAge: 99, // U＋Iを押してから何フレームたったか（掴まれる少し前に押していても投げ抜けになる）
      bufferDown: false, // 先行入力を押したときに下を押していたか（4ボタンのキャラ。技が出る前に下を離しても、しゃがみ技になる）
      bufferAge: 0, // 先行入力を覚えてから何フレームたったか
      charging: false, // ためる技（リンの突進拳）で、ボタンを押し続けてためている最中か
      chargeFrames: 0, // ためたフレーム数（長いほど遠くまで進む） // バックステップの止まり際に掴まれたか（投げのダメージが増える）
      actionTimer: 0, // その動きの残りフレーム（ダッシュは走ったフレーム数）
      move: null, // 出している技の名前（moves の中の名前）
      moveFrame: 0, // 技を出してから何フレーム目か（押したフレームが1）
      moveHit: false, // この技がもう当たった（ガードされた）か。1回の技で1回だけ当たる
      moveRising: false, // 今の技を昇りで出したか（昇りJAのガード硬直の上限 BATTLE.riseLightStun に使う）
      airSpecialUsed: false, // このジャンプで空中の必殺技を出したか（4ボタンのキャラ）
      moveLanded: false, // この技がガードされずに当たったか（ジャンプで追いかけられるかの判定に使う）
      airLights: 0, // このジャンプで空中の弱を何発出したか（4ボタンのキャラ）
      holdX: 0, // 押している左右（1＝右、-1＝左）。空中ガードの判定に使う
      juggleTime: 0, // 浮いている間に、あと何フレーム攻撃が当たるか（ダウンする技を受けたあとは短い）
      scaleDown: 0, // 今受けている連続技で、投げとキャンセルの分だけ余分に下がるダメージの割合（%）
      tumbles: 0, // 今の連続技で、ダウンする技を受けて何回はねた・浮いたか
      slowFall: false, // ゆっくり落ちているか
      bounceVx: 0, // はね返ったあとの横の速さ
      bounce: 0, // 地面に着いたとき、あと何回はね返るか
      downCut: 0, // 次に倒れたときのダウンの時間を減らすフレーム（はねていた時間の分。マイナスなら増える）
      strongPress: 99, // 中か強（必殺技を除く）を最後に押してからのフレーム
      strongAge: 99, // 今押している中・強より前に、中か強を押してからのフレーム
      throwBack: false, // 今の投げが後ろ投げか
      cancelCool: 0, // 次のキャンセルを使えるまでのフレーム
      reuseCool: 0, // 空中の飛び道具（ソウマの空環気）を次に出せるまでのフレーム（技の reuse）
      juggle: 0, // カウンターで浮かされて、落ちるまでにあと何発当たるか
      glide: null, // 運ばれている・位置が入れ替わっている途中 { t, from, to }
      guardPaid: false, // 今のゲージガードの、始めの分のゲージを払ったか
      guardPaidNow: false, // このフレームにゲージガードの分を払ったか（払って0になっても、そのフレームは成り立つ）
      guardShort: false, // このフレーム、ゲージガードの始めの分が足りなかったか（ゲージガードにならない）
      holdAway: false, // このフレームで相手と反対を押しているか（空中のゲージガードの判定に使う）
      airSpecialBeaten: false, // 空中の必殺技の無敵が、相手の対空無敵の技に負けているか
      holdSpecial: false, // このフレームで必殺技ボタンを押しているか（ゲージガードの判定に使う）
      burstLocked: false, // 相手がゲージ技を出しているので、バーストを出せないか
      gaugeAct: null, // 押したキャンセル・バースト（"cancel"・"burst"）。止まっている間に押したら、動き出したときに出る
      cancelling: null, // キャンセルで止まっている間に押した方向 { x: 1＝右・-1＝左, y: 1＝下・-1＝上 }
      cancelCombo: false, // 今の連続技でキャンセルを使ったか（ゲージが溜まりにくくなる）
      inertia: 0, // キャンセルでついた勢い（地上で滑る速さ。少しずつ弱まる）
      moveChained: false, // 今の技が、前の技からのつなぎで出たか
      hitIndex: 0, // 何回も当たる技（ゲージ技）の、今が何発目か（0から）
      superRate: 0, // 今のゲージ技のダメージの割合（%。1発目で決めて、最後まで同じ）
      airAttackUsed: false, // このジャンプで空中攻撃を出したか
      floatLeft: 0, // このジャンプであと何フレーム浮けるか（浮遊できるキャラだけ）
      floating: false, // 浮いて止まっている最中か
      warpDir: 0, // ワープの向き（1＝前、-1＝後ろ）
      stun: 0, // のけぞり・ガード硬直の残りフレーム
      downTimer: 0, // ダウンの残りフレーム
      downFrame: 0, // 倒れてから何フレームたったか（倒れる・バウンド・起き上がりの動きを描くため）
      buffer: null, // 先行入力：動けない間に最後に押したボタン（"light"・"heavy"・"special"・"throw"・"jump" など）。動けるようになった最初のフレームで出る
      lightAge: 99, // Uを押してから何フレームたったか（U＋Iの同時押し判定用）
      heavyAge: 99, // Iを押してから何フレームたったか
      mediumAge: 99, // 中を押してから何フレームたったか（4ボタンのキャラ）
      chainLights: 0, // 今の連続技で弱攻撃を何回出したか
      combo: 0, // 今受けている連続技の何発目まで当たったか（コンボ補正用）
      comboDamage: 0, // 今受けている連続技の合計ダメージ
      grab: null, // 相手を掴んでいる間 { timer: 掴んでから何フレームか }
      techInput: false, // 掴まれている間にU＋Iを押したか
      tapForward: 0, // 前を1回押してからの受付の残りフレーム（2回押し判定用）
      tapBack: 0, // 後ろを1回押してからの受付の残りフレーム
      holdBack: false, // このフレームで後ろを押しているか（ガードの判定に使う）
      holdDown: false, // このフレームで下を押しているか
      pinned: false, // 影縫い中か（相手の技の影縫い範囲に体が入っている）
      prevInput: 0,
      gauge: 0, // ゲージ（100倍の整数。満タンは BATTLE.gauge.max × 100）。次のラウンドに持ち越す
      specialAge: 99, // Oを押してから何フレームたったか（I＋Oの同時押し判定用）
      buffTimer: 0, // ゲージ技で強くなっている残りフレーム（リンの練気：すべての攻撃がキャンセルできる）
      passive: 0, // 消極的な動き（前に出ない・飛び道具しか撃たない）が続いているフレーム数
      advance: 0, // このラウンドで自分から前に進んだ距離から、自分から下がった距離を引いたもの（100倍の整数）
      advanceBest: 0, // advance のこのラウンドの一番大きい値（積極的ボーナスの基準。これを更新したときだけゲージが増える）
      passiveBase: 0, // 消極的ペナルティの基準。advance がここから BATTLE.passive.advance 以上増えたら数え直し
      lastX: null, // 前のフレームの位置（自分から動いた距離を数えるため）
      lastToward: 0, // 前のフレームで相手がどちら側にいたか（1＝右、-1＝左）
      superGuardable: true, // 今出しているゲージ技を、相手がガードできるか（暗転する前からガードを押していたか）
      superJumped: false, // 今出している大地落としの暗転より前に、相手がジャンプを押していたか（ガード硬直中の先行入力も含む）
      superCatch: false, // 今出しているゲージ技（ゴウの大地落とし）が、暗転のあとで跳んだりよけたりした相手も掴むか（暗転したとき地上にいたか）
      armorUsed: false, // 今の技の踏ん張り（ゴウの大張り手）で、もう攻撃を受け止めたか（1回の技で1発だけ）
      head: null, // 外れている頭（ムクロ）。付いているときは null。{ state, x, y, vx, vy, timer, travel, dir, hit, stopX, queued }
      dive: null, // 影潜りの最中（カゲ）。{ t: 潜ってからのフレーム, release: null・"attack"（朧月で出る）・"exit"（攻撃せずに出る） }
      dizzy: false, // 立ち眩み中か（カゲの影縛りを受けた。描画用）
      guardKind: null, // 最後に防いだ下段・中段（"low"・"high"）と、防いでからのフレーム
      guardAge: 99,
      echo: null, // 影重ね（ソウマの3ゲージ技）。付いていないときは null
      kongo: 0, // 金剛（ゴウの3ゲージ技）の残りフレーム
      gates: null, // 百鬼門（ゲンマの3ゲージ技）。{ timer: 残りフレーム, next: 次の門までのフレーム, queue: 開いた門 [{ x, y, t: 球が出るまで }] }
      hold: null, // 闇柱・極（ゲンマ）で縛られて浮いている間 { left: 残りフレーム, rise, slam }
      warpTo: null, // 技の途中で現れる行き先（ゲンマの影渡りなど）{ x, y, facing }
      freeFor: 99, // のけぞり・ガード硬直・ダウンが終わってから何フレームか（投げ抜けできない投げから守る）
      clone: null, // 分身（カゲのゲージ技）。いないときは null
      swapCool: 0, // 分身と入れ替えたあと、次に入れ替えられるまでの残りフレーム
    };
  }

  const START_X = [C.STAGE_WIDTH * 0.3, C.STAGE_WIDTH * 0.7];

  // 新しい試合の状態を作る。chars は [左のキャラ, 右のキャラ]
  // options.intro = false にすると、ラウンド開始の表示を飛ばしてすぐ戦える（確認用）
  function createGame(seed = 1, chars = ["kagetsu", "rin"], options = {}) {
    const state = {
      frame: 0,
      rng: SF.rng.createRng(seed),
      chars: chars.slice(),
      fighters: [],
      hitstop: 0, // 当たった瞬間に止まっている残りフレーム
      superFreeze: 0, // ゲージ技を出した瞬間の、画面が止まっている（暗転）残りフレーム
      cancelFreeze: 0, // キャンセルで画面が止まっている残りフレーム
      superOwner: -1, // 暗転させたのはどちらか（0か1。描画用）
      effects: [], // 当たった火花など（描画用）
      projectiles: [], // 飛んでいる飛び道具
      comboInfo: [null, null], // 連続技の表示（描画用）。[左のキャラが当てている連続技, 右]
      round: {
        number: 1,
        wins: [0, 0],
        timer: BATTLE.roundSeconds * C.FPS, // 残り時間（フレーム）
        phase: PHASE.INTRO,
        phaseTimer: BATTLE.introFrames,
        winner: null, // このラウンドの勝者（0, 1, "draw"）
        reason: null, // "ko" か "time"
        matchWinner: null, // 試合の勝者（0, 1, "draw"）
      },
    };
    resetFighters(state);
    if (options.record) {
      Object.defineProperty(state, "log", { value: { moves: [{}, {}] }, enumerable: false });
    }
    // options.training = true：トレーニング。時間が減らず、KOにならず（体力は1で止まる）、
    // 連続技が途切れて少したつと体力が満タンに戻る（training は描画や記録には使わない、試合の決まりだけの印）
    if (options.training) {
      Object.defineProperty(state, "training", { value: { wait: [0, 0] }, enumerable: false });
    }
    if (options.intro === false) {
      state.round.phase = PHASE.FIGHT;
      state.round.phaseTimer = 0;
    }
    return state;
  }

  function resetFighters(state) {
    const gauges = state.fighters.map((f) => f.gauge); // ゲージは次のラウンドに持ち越す
    state.fighters = [
      createFighter(state.chars[0], START_X[0], 1),
      createFighter(state.chars[1], START_X[1], -1),
    ];
    state.fighters.forEach((f, i) => (f.gauge = gauges[i] || 0));
    state.hitstop = 0;
    state.superFreeze = 0;
    state.cancelFreeze = 0;
    state.superOwner = -1;
    state.effects = [];
    state.projectiles = [];
    state.comboInfo = [null, null];
  }

  function moveData(f) {
    return f.move ? CHARACTERS[f.charId].moves[f.move] : null;
  }

  // 技の全体の長さ（地上技だけ）
  function moveTotal(m) {
    return m.startup - 1 + m.active + m.recovery;
  }

  // 今この技が「当たる時間」か
  function isActive(f) {
    const m = moveData(f);
    if (!m) return false;
    return f.moveFrame >= m.startup && f.moveFrame < m.startup + m.active;
  }

  // 自分で動ける状態か（技・のけぞり・ダウン・ステップなどの最中でない）
  function isFree(f) {
    return (
      !f.move &&
      f.stun === 0 &&
      f.pose !== POSE.DOWN &&
      f.pose !== POSE.LAUNCH &&
      f.pose !== POSE.AIR_HIT &&
      f.pose !== POSE.THROWN &&
      !f.action &&
      !(f.preJump > 0)
    );
  }

  // 自動対戦の記録（options.record で作った試合だけ）。技ごとに 使った回数・当たった・ガードされた・投げ抜けされた・与えたダメージ を数える。
  // 記録は state.log に入れるが、試合の再現の確認（hashState）には入らないよう、見えない形で持つ
  function record(state, f, name, field, amount = 1) {
    const log = state.log;
    if (!log || !name) return;
    const side = log.moves[sideOf(state, f)];
    const row = side[name] || (side[name] = { uses: 0, hits: 0, blocks: 0, techs: 0, damage: 0 });
    row[field] += amount;
  }

  // そのキャラが左右どちらか（0か1）。分身（カゲ）は、本人の側
  function sideOf(state, f) {
    return f.cloneOf !== undefined ? f.cloneOf : state.fighters.indexOf(f);
  }

  // chain＝連続技（通常技や必殺技からのつなぎ）として出したか
  function startMove(state, f, name, chain = false) {
    f.stepCancelMove = null;
    record(state, f, name, "uses");
    f.move = name;
    f.moveFrame = 1;
    f.moveHit = false;
    f.moveLanded = false;
    f.pose = POSE.ATTACK;
    f.buffer = null;
    f.charging = !!CHARACTERS[f.charId].moves[name].charge;
    f.chargeFrames = 0;
    f.armorUsed = false;
    f.moveChained = chain;
    f.hitIndex = 0;
    if (isAirMove(name)) f.airAttackUsed = true;
    if (name === "airLight") f.airLights += 1;
    f.moveRising = !f.onGround && f.vy < 0; // 昇りで出した技か（当たったときではなく、押したときで決める）
    const am = CHARACTERS[f.charId].moves[name];
    if (am.stall || am.fly) {
      // 空中の必殺技は、出る前にふわっと止まる
      f.vy = 0;
      if (am.stall !== "drift") f.vx = 0;
    }
    if (!chain) f.chainLights = 0;
    if (isLightMove(name)) f.chainLights += 1;
  }

  // ゲージ：100倍の整数で持つ。満タンでゲージ技を出せる
  const GAUGE_FULL = BATTLE.gauge.max * 100;
  // ゲージの最大（4ボタンのキャラは3本）と、溜まる量の表
  const gaugeMax = (f) => (fourButtons(f) ? GAUGE_FULL * BATTLE.gauge4.bars : GAUGE_FULL);
  const gaugeRule = (f) => (fourButtons(f) ? BATTLE.gauge4 : BATTLE.gauge);
  function gaugeFull(f) {
    return f.gauge >= gaugeMax(f);
  }
  // n 本分のゲージがあるか
  const hasBars = (f, n) => f.gauge >= n * GAUGE_FULL;
  function addGauge(f, amount) {
    f.gauge = Math.min(gaugeMax(f), f.gauge + Math.max(0, Math.floor(amount)));
  }
  // 攻めた側のゲージ。キャンセルを使った連続技の間は溜まりにくい。ゲージ技では溜まらない
  function addAttackGauge(att, amount, name) {
    const m = CHARACTERS[att.charId].moves[name];
    if (name === "super" || (m && (m.kind === "super" || m.super))) return;
    const rate = Math.min(att.cancelCombo ? BATTLE.gauge4.cancelledRate : 100, att.echo ? BATTLE.echo.gaugeRate : 100, att.kongo > 0 ? BATTLE.kongo.gaugeRate : 100, att.gates ? BATTLE.hyakki.gaugeRate : 100);
    addGauge(att, (amount * rate) / 100);
  }
  // 体力が減ったときのゲージ。maxHealth はその体力の持ち主の最大体力（体力の割合で溜まるので、体力の少ないキャラも同じだけ溜まる）
  function gaugeForDamage(state, att, def, dmg, name) {
    const maxHealth = CHARACTERS[def.charId].health;
    addAttackGauge(att, (dmg * gaugeRule(att).dealt * 100) / maxHealth, name);
    addGauge(def, (dmg * gaugeRule(def).taken * 100) / maxHealth);
  }

  // ---- 4ボタンのキャラのゲージの使い道 ----
  const SUPERS4 = ["super1", "super3"];
  const HURT_POSES = new Set([POSE.HIT, POSE.LAUNCH, POSE.AIR_HIT, POSE.DOWN]);

  // ゲージ技を出す。ゲージが足りなければ出ない（false）
  function startSuper4(state, f, name, chain = false) {
    const m = CHARACTERS[f.charId].moves[name];
    f.buffer = null;
    if (!hasBars(f, m.cost)) return false;
    f.gauge -= m.cost * GAUGE_FULL;
    f.crouching = false;
    f.vx = 0;
    f.superRate = 0;
    if (m.echo) startEcho(state, f, name);
    else if (m.kongo) startKongo(state, f, name);
    else if (m.gates) startGates(state, f, name);
    else startMove(state, f, name, chain);
    // 大地落とし（ゴウの1G）：暗転より前に押したジャンプ（ガード硬直中の先行入力）は、硬直が解けたあとの踏み切りも掴めない。
    // 同じフレームに押したものは数えない（2Pが出したときは、1Pのこのフレームの入力がもう入っている）
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    f.superJumped = BATTLE.preFreezeJumpDodge && !!m.hitstunGrab && opp.buffer === "jump" && (f === state.fighters[0] || opp.bufferAge > 0);
    state.superFreeze = m.freeze;
    state.superOwner = state.fighters.indexOf(f);
    state.effects.push({ kind: "superName", owner: state.superOwner, text: m.name, life: m.freeze + 30 });
    return true;
  }
  // ---- 影重ね（ソウマの3ゲージ技）：少し遅れて同じ動きをする影 ----
  //   f.echo = { timer: 残りフレーム, trail: これから影がなぞる自分の姿, now: 今の影（まだなければ null）, seq: 技の番号, hit: 影がもう当てた技 }
  function startEcho(state, f, name) {
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    record(state, f, name, "uses");
    f.move = null;
    f.action = null;
    f.pose = POSE.STAND;
    f.chainLights = 0;
    // 続けて出したときは、時間だけ元に戻す
    f.echo = { timer: BATTLE.echo.frames, trail: f.echo ? f.echo.trail : [], now: f.echo ? f.echo.now : null, seq: f.echo ? f.echo.seq : 0, hit: f.echo ? f.echo.hit : "", lastMove: null, lastFrame: 0 };
    if (opp.pose === POSE.LAUNCH && opp.combo > 0) {
      opp.juggle = Math.max(1, opp.juggle);
      opp.juggleTime = Math.max(opp.juggleTime, BATTLE.tumble.cancelTime);
    }
  }
  function updateEcho(state, f) {
    const e = f.echo;
    if (!e) return;
    e.timer -= 1;
    if (e.timer <= 0) {
      if (e.now) state.effects.push({ kind: "smoke", x: e.now.x / S, y: e.now.y / S - fighterHeight(e.now) / 2, owner: state.fighters.indexOf(f), life: 20 });
      f.echo = null;
      return;
    }
    if (f.move && (f.move !== e.lastMove || f.moveFrame < e.lastFrame)) e.seq += 1;
    e.lastMove = f.move;
    e.lastFrame = f.moveFrame;
    e.trail.push({ ...f, echo: null, clone: null, grab: null, glide: null, echoKey: `${e.seq}:${f.hitIndex}`, cloneOf: state.fighters.indexOf(f) });
    if (e.trail.length <= BATTLE.echo.delay) return;
    const c = (e.now = e.trail.shift());
    // 本人がやられている・防いでいる間は、影は攻撃しない。1つの技は1回だけ当たる
    const stopped = HURT_POSES.has(f.pose) || f.pose === POSE.BLOCK || f.pose === POSE.THROWN || f.pose === POSE.TECH;
    c.moveHit = stopped || e.hit === c.echoKey;
    const m = moveData(c);
    if (!stopped && m && m.projectile && c.moveFrame === m.startup && !state.projectiles.some((p) => p.clone && p.owner === c.cloneOf)) spawnProjectile(state, c, m);
  }
  // ---- 金剛（ゴウの3ゲージ技）：しばらく投げが強くなる。構えはなく、暗転が終わればすぐ動ける ----
  function startKongo(state, f, name) {
    record(state, f, name, "uses");
    f.move = null;
    f.action = null;
    f.pose = POSE.STAND;
    f.chainLights = 0;
    f.kongo = BATTLE.kongo.frames;
  }
  // ---- 百鬼門（ゲンマの3ゲージ技）：しばらく、画面のあちこちに門が開いて球が出る。構えはなく、暗転が終わればすぐ動ける ----
  function startGates(state, f, name) {
    record(state, f, name, "uses");
    f.move = null;
    f.action = null;
    f.pose = POSE.STAND;
    f.chainLights = 0;
    f.gates = { timer: BATTLE.hyakki.frames, next: 0, queue: [] };
  }
  // 門を開き、時間が来た門から相手へ向かって球を出す。ゲンマがのけぞり・ダウン・掴まれ中でも止まらない
  function updateGates(state, f) {
    const g = f.gates;
    if (!g) return;
    const H = BATTLE.hyakki;
    const side = state.fighters.indexOf(f);
    const opp = state.fighters[1 - side];
    const mirror = side === 1 && state.fighters[0].charId === f.charId;
    for (const q of g.queue) {
      q.t -= 1;
      if (q.t > 0) continue;
      const tx = opp.x;
      const ty = opp.y - Math.round((fighterHeight(opp) / 2) * S);
      const len = Math.hypot(tx - q.x, ty - q.y) || 1;
      const pr = CHARACTERS[f.charId].moves.gateOrb.projectile;
      const vx = Math.round(((tx - q.x) / len) * pr.speed * S);
      const vy = Math.round(((ty - q.y) / len) * pr.speed * S);
      state.projectiles.push({ owner: side, clone: false, move: "gateOrb", x: q.x, y: q.y, hitsLeft: 1, cooldown: 0, strong: false, vx, vy, homing: null, speed: pr.speed * S, turning: false, turned: false, vanishOnHit: false, facing: Math.sign(vx) || f.facing, w: pr.width, h: pr.height, age: 0, gate: true });
    }
    g.queue = g.queue.filter((q) => q.t > 0);
    if (g.timer > 0) {
      g.timer -= 1;
      g.next -= 1;
      if (g.next <= 0) {
        g.next = H.every;
        const x = (H.margin + SF.rng.nextInt(state.rng, C.STAGE_WIDTH - 2 * H.margin)) * S;
        const y = (C.GROUND_Y - H.low - SF.rng.nextInt(state.rng, H.high - H.low)) * S;
        g.queue.push({ x, y, t: H.delay });
        state.effects.push({ kind: "portal", charId: f.charId, mirror, x: x / S, y: y / S, h: 44, life: H.delay + 8 });
      }
    }
    if (g.timer <= 0 && g.queue.length === 0) f.gates = null;
  }
  const isEcho = (f) => f.cloneOf !== undefined && fourButtons(f);
  // 影の当たる範囲。浮いている相手を追撃できるように、上へ少し広い
  function echoBox(c, def) {
    const box = hitbox(c);
    return box && def.pose === POSE.LAUNCH ? { ...box, top: box.top - BATTLE.echo.lift } : box;
  }
  // 相手がバーストを出せないか：ゲージ技を出している間と、影が付いている間
  const locksBurst = (f) => SUPERS4.includes(f.move) || !!f.echo || f.kongo > 0 || !!f.gates;

  // 今の技からゲージ技へつなげられるか：当たった（ガードされた）通常技・必殺技から。3ゲージ技は1ゲージ技からも。
  // 相手がもう攻撃の当たらない状態（ダウンなど）なら、つなげない
  function superCancelable(f, opp) {
    const m = moveData(f);
    if (!m || !f.moveHit || m.noCancel) return false;
    if (!(GROUND_NORMALS.includes(f.move) || m.kind === "special" || (f.move === "super1" && f.buffer === "super3"))) return false;
    return opp.pose === POSE.HIT || opp.pose === POSE.BLOCK || (opp.pose === POSE.LAUNCH && !!hurtbox(opp));
  }

  // キャンセルできる状態か：攻撃（空振りも）・ステップ・ジャンプ・着地・投げたあと・何もしていないとき。やられ中・ガード硬直・掴んでいる間はできない。
  // 使ったすぐあとも、次の攻撃が当たるまでは少しの間できない（連打で続けて出てしまわないように）
  function canCancel(f) {
    if (!fourButtons(f) || !hasBars(f, BATTLE.cancel.cost)) return false;
    return !f.grab && f.move !== "burst" && !BUSY_POSES.has(f.pose) && (f.cancelCool <= 0 || (!!f.move && f.moveHit));
  }
  // キャンセル：その場で止まり、画面が少し止まる。勢いは止まっている間に押した方向で決まる（finishCancel）
  function startCancel(state, f) {
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    const super3 = f.onGround && (!f.move || (!f.moveHit && f.moveFrame <= BATTLE.throwInputWindow + 1) || superCancelable(f, opp));
    f.gauge -= BATTLE.cancel.cost * GAUGE_FULL;
    record(state, f, "cancel", "uses");
    // すぐ必殺技も押されて3ゲージ技に変わったとき、RCの効き目を元に戻すために覚えておく
    const undo = { cancelCombo: f.cancelCombo, holdRc: opp.hold ? !!opp.hold.rc : null, juggle: opp.juggle, juggleTime: opp.juggleTime };
    if (opp.combo > 0) {
      f.cancelCombo = true;
      opp.scaleDown += BATTLE.cancelScale;
      if (opp.hold) opp.hold.rc = true; // 縛っている間にRCを使ったら、次の闇柱・極で縛り直せる（BATTLE.holdOnce）
      // 空中でやられている相手には、あと1発は当たるようにする
      if (opp.pose === POSE.LAUNCH) {
        opp.juggle = Math.max(1, opp.juggle);
        opp.juggleTime = Math.max(opp.juggleTime, BATTLE.tumble.cancelTime);
      }
    }
    f.move = null;
    f.action = null;
    f.stun = 0;
    f.landingTimer = 0;
    f.glide = null;
    f.pushVx = 0;
    f.crouching = false;
    f.airAttackUsed = false;
    f.airSpecialUsed = false;
    f.airLights = 0;
    f.pose = f.onGround ? POSE.STAND : POSE.JUMP;
    f.facing = Math.sign(opp.x - f.x) || f.facing;
    f.preJump = 0; // 踏み切りの途中でRCしたら、そのジャンプはやめる
    f.cancelling = { x: 0, y: 0, super3, undo }; // super3＝このあとすぐ必殺技も押されたら、3ゲージ技に変えられるか
    f.cancelCool = BATTLE.cancel.cool;
    state.cancelFreeze = BATTLE.cancel.freeze;
    state.effects.push({ kind: "cancel", owner: state.fighters.indexOf(f), x: f.x / S, y: f.y / S - 80, life: 34, max: 34 });
  }
  // 止まっている間に押した方向を覚える（最後に押していた向き）
  function aimCancel(f, input) {
    const x = (isDown(input, BUTTON.RIGHT) ? 1 : 0) - (isDown(input, BUTTON.LEFT) ? 1 : 0);
    if (x) f.cancelling.x = x;
    if (isDown(input, BUTTON.DOWN)) f.cancelling.y = 1;
    else if (isDown(input, BUTTON.JUMP)) f.cancelling.y = -1;
  }
  // 停止が終わった：押した方向に勢いをつける。地上は滑り、空中は左右・上・急降下
  function finishCancel(f) {
    const { x, y } = f.cancelling;
    const c = BATTLE.cancel;
    f.cancelling = null;
    if (f.onGround) {
      f.vx = 0;
      f.inertia = x * c.slide * S;
      return;
    }
    if (f.buffer === "jump") f.buffer = null; // 上へ勢いをつけるために押したジャンプは、着地後のジャンプにしない
    f.vx = x ? x * c.airForward * S : 0;
    f.vy = y > 0 ? c.airDown * S : y < 0 ? -c.airUp * S : -3 * S;
  }

  // バースト：やられている間・掴まれている間・ダウン中に出せる（相手がゲージ技を出している間・体力0は出せない）
  function canBurst(f) {
    return !f.burstLocked && fourButtons(f) && f.health > 0 && (HURT_POSES.has(f.pose) || f.pose === POSE.THROWN) && hasBars(f, CHARACTERS[f.charId].moves.burst.cost);
  }
  function startBurst(state, f) {
    f.gauge -= CHARACTERS[f.charId].moves.burst.cost * GAUGE_FULL;
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    if (f.pose === POSE.THROWN && opp.grab) {
      // 掴んでいた手をほどく。投げようとした側には、少しだけ動けない時間が残る（そのあとガードは間に合う）
      releaseGrab(state, opp);
      opp.move = null;
      opp.pose = POSE.THROW;
      opp.stun = BATTLE.throwBroken;
      f.techInput = false;
    }
    for (const k of ["stun", "juggle", "downTimer", "downFrame", "vx", "vy", "pushVx", "inertia", "landingTimer"]) f[k] = 0;
    f.dizzy = false;
    f.glide = null;
    f.crouching = false;
    // 闇柱・極の縛り・はね返り・ゆっくり落ちる状態も解く（残すと重力が効かず浮いたままになる）
    f.hold = null;
    f.bounce = 0;
    f.slowFall = false;
    f.juggleTime = 0;
    f.downCut = 0;
    startMove(state, f, "burst");
    // 気をためる輪（ガードする側への合図）。破裂の光は当たる時間の始めに出す
    state.effects.push({ kind: "cancel", owner: state.fighters.indexOf(f), x: f.x / S, y: f.y / S - 80, life: 20, max: 20 });
  }
  // バーストの無敵中か（当たる時間が終わるまで。そのあとの隙には攻撃が当たる）
  function burstInvincible(f) {
    return f.move === "burst" && f.moveFrame <= moveData(f).invincible;
  }
  // バーストに当たった相手を吹き飛ばす（ダメージなし）。相手の飛び道具も消す。
  // ガードされたら、相手はその場で少し固まるだけ（押し返さない）。ゲージ技を出している相手には効かない
  function checkBurst(state) {
    state.fighters.forEach((f, i) => {
      if (f.move !== "burst" || f.moveHit || !isActive(f)) return;
      const m = moveData(f);
      const opp = state.fighters[1 - i];
      const box = boxAt(f, m.area);
      // 相手の飛び道具は、バーストの範囲に入っているものだけ消す
      for (const p of state.projectiles) if (p.owner === 1 - i && !p.dead && projectileIn(p, box)) p.dead = true;
      const body = hurtbox(opp);
      if (locksBurst(opp)) return;
      if (!body || !overlap(box, body)) return;
      const dir = Math.sign(opp.x - f.x) || f.facing;
      f.moveHit = true;
      if (canBlock(opp, m, f)) {
        record(state, f, "burst", "blocks");
        opp.pose = POSE.BLOCK;
        opp.crouching = opp.onGround && opp.holdDown;
        opp.stun = m.blockStun;
        opp.vx = 0;
        opp.pushVx = 0;
        state.hitstop = Math.max(state.hitstop, BATTLE.hitstop4.blockSpecial);
        state.effects.push({ kind: "block", x: (f.x + opp.x) / 2 / S, y: opp.y / S - 90, life: 12 });
        return;
      }
      record(state, f, "burst", "hits");
      for (const k of ["stun", "juggle", "landingTimer", "pushVx", "inertia"]) opp[k] = 0;
      opp.move = null;
      opp.action = null;
      opp.dive = null;
      opp.glide = null;
      opp.buffer = null;
      opp.crouching = false;
      opp.onGround = false;
      opp.pose = POSE.AIR_HIT;
      opp.vx = dir * m.blow.forward * S;
      opp.vy = -m.blow.up * S;
      state.hitstop = Math.max(state.hitstop, 12);
    });
  }

  // ゲージガードをしているか：必殺技ボタンを押したまま、ガードの構え・ガード硬直にいる間（ゲージがあるときだけ）
  function gaugeGuarding(f) {
    if (!fourButtons(f) || !f.holdSpecial || f.guardShort || (f.gauge <= 0 && !f.guardPaidNow)) return false;
    // 空中（BATTLE.gaugeGuard.air）：動ける状態で、相手と反対を押している間が構え
    if (BATTLE.gaugeGuard.air && !f.onGround && f.pose === POSE.JUMP && isFree(f) && f.holdAway) return true;
    return f.pose === POSE.BLOCK || f.pose === POSE.GUARD_STAND || f.pose === POSE.GUARD_CROUCH;
  }

  // ゲージ技を出す：ゲージを全部使い、画面を少し止める（暗転）。相手の足元に出る技は、ここで場所を決める
  function startSuper(state, f, chain = false) {
    const i = state.fighters.indexOf(f);
    const opp = state.fighters[1 - i];
    f.gauge -= GAUGE_FULL;
    const m = CHARACTERS[f.charId].moves.super;
    state.superFreeze = BATTLE.superFreeze;
    state.superOwner = i;
    state.effects.push({ kind: "superName", owner: i, text: m.name, life: BATTLE.superFreeze + 30 });
    if (m.headSuper) {
      startHeadSuper(state, f, opp, m, chain);
      return;
    }
    if (m.buff) {
      // 強くなる技（リンの練気）：構えはなく、暗転が終わったらすぐ動ける。出しかけの技やためも取り消す
      record(state, f, "super", "uses");
      f.buffTimer = m.buff.frames;
      f.move = null;
      f.buffer = null;
      f.charging = false;
      f.chargeFrames = 0;
      f.pose = f.onGround ? (f.crouching ? POSE.CROUCH : POSE.STAND) : POSE.JUMP;
      return;
    }
    f.crouching = false;
    f.vx = 0;
    if (m.clone) spawnClone(state, f, opp);
    startMove(state, f, "super", chain);
    // 暗転する前からガード（後ろ）を押していないと、ガードできない技（カゲツの月影斬）
    f.superGuardable = !m.guardBeforeFreeze || opp.holdBack;
    // 暗転したときに地上にいた相手は、そのあと跳んでもよけても掴む技（ゴウの大地落とし）。暗転する前から跳んでいれば避けられる
    f.superCatch = !!m.catchAfterFreeze && opp.onGround && opp.action !== POSE.BACKSTEP && opp.action !== POSE.WARP;
  }

  // 自分から動いているとみなす様子（歩く・走る・ステップ・バックステップ・ワープ・その止まり際・ジャンプ）。
  // 攻撃を受けて押された、ガードで下がった、相手に押された、などは数えない
  const SELF_MOVE_POSES = new Set([POSE.WALK_FORWARD, POSE.GUARD_STAND, POSE.RUN, POSE.STEP, POSE.BACKSTEP, POSE.WARP, POSE.DASH_RECOVERY, POSE.JUMP, POSE.SHADOW]);
  const BUSY_POSES = new Set([POSE.BLOCK, POSE.HIT, POSE.DOWN, POSE.LAUNCH, POSE.AIR_HIT, POSE.THROWN, POSE.TECH]);

  // 消極的な動きのペナルティと、積極的な動きのボーナス。
  // どちらも「自分から前に進んだ距離 − 自分から下がった距離」（advance）で決める。前後に行ったり来たりしても advance は増えない。
  //   ペナルティ：advance が基準から BATTLE.passive.advance ピクセル以上増えるか、飛び道具でない攻撃をすると数え直し。
  //     下がっても基準は下がらないので、下がってから戻っただけでは数え直しにならない（大きく下がったときは、基準を BATTLE.passive.back ピクセル前まで下げる）
  //   ボーナス：advance がこのラウンドの一番大きい値を BATTLE.aggressive.distance ピクセル更新するたびにゲージが gain 増える
  function updatePassive(state, f, opp) {
    const P = BATTLE.passive;
    const A = BATTLE.aggressive;
    const toward = f.lastToward || f.facing;
    if (f.lastX === null) f.lastX = f.x;
    const dx = (f.x - f.lastX) * toward; // 相手に向かって動いた距離（このフレーム）
    f.lastX = f.x;
    f.lastToward = Math.sign(opp.x - f.x) || toward;
    const busy = f.stun > 0 || !!f.grab || BUSY_POSES.has(f.pose);
    // 空中は攻撃中でもジャンプの動きを数える。地上で技を出している間（突進や押し返し）は数えない
    if (!busy && (SELF_MOVE_POSES.has(f.pose) || f.action === POSE.WARP || !f.onGround)) f.advance += dx;

    // 積極的ボーナス：前に進んだ記録を更新した分だけゲージが増える
    const unit = A.distance * S;
    while (f.advance >= f.advanceBest + unit) {
      f.advanceBest += unit;
      addGauge(f, (fourButtons(f) ? BATTLE.gauge4.gain : A.gain) * 100);
    }

    // 消極的ペナルティ
    // 下がっても基準はすぐには下がらない（戻っただけでは数え直しにならない）。ただし back ピクセルより大きく下がった分は基準も下げる
    if (f.advance < f.passiveBase - P.back * S) f.passiveBase = f.advance + P.back * S;
    let progressed = f.advance - f.passiveBase >= P.advance * S;
    if (progressed) f.passiveBase = f.advance;
    // 相手に体がくっついて前に歩いている（押している）ときは、進めなくても前に出ているとみなす
    const gap = Math.abs(opp.x - f.x) / S - (CHARACTERS[f.charId].width + CHARACTERS[opp.charId].width) / 2;
    if (f.pose === POSE.WALK_FORWARD && gap <= P.closeGap) progressed = true;
    const m = moveData(f);
    const engaging = m && !m.projectile; // 飛び道具でない攻撃（投げ・ゲージ技も）
    if (progressed || engaging || f.buffTimer > 0) {
      f.passive = 0;
      if (engaging || f.buffTimer > 0) f.passiveBase = f.advance;
      return;
    }
    if (busy) return;
    f.passive += 1;
    if (f.passive >= P.frames && (f.passive - P.frames) % P.every === 0) {
      f.gauge = Math.max(0, f.gauge - P.drain * 100);
      state.effects.push({ kind: "text", text: "消極的！ゲージ減少", x: f.x / S, y: f.y / S - fighterHeight(f) - 30, life: 45 });
    }
  }

  // ゲージ技の出だしの無敵中か（攻撃も投げも飛び道具も当たらない）
  function superInvincible(f) {
    if (f.move !== "super") return false;
    const m = moveData(f);
    return !!m.invincible && f.moveFrame <= m.invincible;
  }

  // 影から飛び出す技（カゲの朧月）・切り返しの技（ソウマの天衝掌・極）の出だしの無敵中か
  function emergeInvincible(f) {
    const m = moveData(f);
    return !!(m && m.emergeInvincible && f.moveFrame <= m.emergeInvincible && !f.airSpecialBeaten);
  }

  // 空中で出す必殺技か（4ボタンのキャラ。空中から撃つ球・突進・空中の対空も）
  function isAirSpecial(charId, name) {
    return !!name && isAirMove(name) && CHARACTERS[charId].buttons === 4 && CHARACTERS[charId].moves[name].kind === "special";
  }
  // 地上の対空無敵の技（天衝掌・つかみ上げ・闇柱）を出していて、当たる時間が終わっていないか（BATTLE.antiAirBeats）
  function beatsAirSpecials(f) {
    const m = moveData(f);
    return BATTLE.antiAirBeats && fourButtons(f) && !!m && !m.super && m.kind !== "super" && !isAirMove(f.move) && !!(m.airInvincible || m.emergeInvincible) && f.moveFrame < m.startup + m.active;
  }

  // 影潜り（カゲ）で無敵になっているか（潜り始めの少しあとから、出るまで）
  function diveInvincible(f) {
    if (f.action !== POSE.SHADOW || !f.dive) return false;
    return f.dive.t >= CHARACTERS[f.charId].shadowDive.invincibleFrom;
  }

  // 最大までためた技（リンの突進拳）を出しているか。ためている間に最大になったときから、技が終わるまで
  function fullCharge(f) {
    const m = moveData(f);
    return !!(m && m.charge && m.charge.full && f.chargeFrames >= m.charge.max);
  }

  // 飛び道具が当たらない状態か：最大までためた突進拳（リン）、踏み込みの出だし・大地落としの出だし（ゴウ）
  function projectileImmune(f) {
    if (fullCharge(f) && moveData(f).charge.full.projectileInvincible) return true;
    const fd = CHARACTERS[f.charId].forwardDash;
    if (f.action === POSE.STEP && fd.projectileInvincible && fd.frames - f.actionTimer < fd.projectileInvincible) return true;
    const m = moveData(f);
    return !!(m && m.projectileInvincible && f.moveFrame <= m.projectileInvincible);
  }

  // 踏ん張り（ゴウの大張り手）で、攻撃を受け止められる時間か。1回の技で1発だけ
  function armorActive(f) {
    const m = moveData(f);
    // 金剛中のジャンプ：1回のジャンプで1発だけ踏ん張る（空中にいる間ずっと。技を出していなくても）
    if (f.kongo > 0 && BATTLE.kongo.jumpArmor && !f.onGround && !f.jumpArmorUsed && (f.pose === POSE.JUMP || (f.move && moveData(f).recovery === null))) return true;
    const a = m && (m.armor || (m.kongoArmor && f.kongo > 0 && BATTLE.kongo.reach > 0 ? { from: 1, to: m.startup - 2 } : null));
    return !!(a && !f.armorUsed && f.moveFrame >= a.from && f.moveFrame <= a.to);
  }

  // 空中の相手の攻撃が当たらない時間か（ゴウのつかみ上げの出だし）
  function airInvincible(f) {
    const m = moveData(f);
    return !!(m && m.airInvincible && f.moveFrame <= m.airInvincible);
  }

  // 投げ抜けできない投げ（ゴウの岩落とし・つかみ上げ・大地落とし）で掴んでいる最中か。投げ終わるまで攻撃も当たらない
  function holdingSlam(f) {
    return !!(f.grab && CHARACTERS[f.charId].moves[f.grab.move].noTech);
  }

  // 自分の飛び道具がまだ画面にあるか（飛刃は画面に1つまで）。分身（カゲ）の飛び道具は数えない
  function hasProjectile(state, f) {
    return state.projectiles.some((p) => p.owner === state.fighters.indexOf(f) && !p.clone && !p.trap && !p.gate); // 罠（呪縛陣）と百鬼門の球は数えない
  }

  // Oで出る必殺技の名前。しゃがみながらなら S+O の技。出せないときは null
  function specialName(state, f, down) {
    if (f.head) return headSpecialName(f, down);
    const name = down ? "crouchSpecial" : "special";
    const m = CHARACTERS[f.charId].moves[name];
    if (!m) return null;
    if (m.projectile && hasProjectile(state, f)) return null;
    return name;
  }

  // 当たった（ガードされた）地上の通常技から、今の先行入力で出せる技（キャンセル・連続技）。なければ null
  //   ・U・I → 必殺技（O / S+O）
  //   ・U → I（リンは U → U → I も）
  function cancelTarget(state, f, down) {
    if (cancelAllActive(f)) return buffCancelTarget(state, f, down);
    // 空振りでもキャンセルできる技（ゴウの張り手・すね蹴り → 四股踏み）。出したあと（発生してから）ならいつでも
    const wc = whiffCancelTo(f, f.move, down);
    if (wc && f.moveFrame >= moveData(f).startup) return wc;
    if (!f.moveHit || !GROUND_NORMALS.includes(f.move)) return null;
    if (moveData(f).noCancel) return null;
    const b = f.buffer;
    if (b === "super" && CHARACTERS[f.charId].moves.super) return "super";
    if (b === "special") return specialName(state, f, down);
    if (fourButtons(f)) return cancelTarget4(state, f, f.bufferDown);
    if (!isLightMove(f.move)) return null;
    if (b === "heavy") return variantMove(f, down ? "crouchHeavy" : "standHeavy");
    if (b === "light" && f.chainLights < CHARACTERS[f.charId].lightChainMax) {
      return down ? "crouchLight" : "standLight";
    }
    return null;
  }

  // 4ボタンのキャラのつなぎ：弱 → 中 → 強 の順に強い方へ（弱は lightChainMax 回まで）、または必殺技へ（noCancel の技からはどちらも出せない）
  function cancelTarget4(state, f, down) {
    const b = f.buffer;
    if (SPECIALS4.includes(b)) return special4(state, f, b);
    const want = STRENGTHS.indexOf(b);
    if (want < 0) return null;
    const now = strengthOf(f.move);
    if (want > now || (want === 0 && now === 0 && f.chainLights < CHARACTERS[f.charId].lightChainMax)) return normalName(down ? "crouch" : "stand", b);
    return null;
  }
  // 4ボタンのキャラの必殺技。飛び道具がもう画面にあれば出せない（null）
  //   reuse の付いた技（ソウマの空環気）は、前に撃ってから reuse フレームたつまで出せない（null）
  function special4(state, f, name) {
    const m = CHARACTERS[f.charId].moves[name];
    return !m || (m.projectile && !m.projectile.trap && hasProjectile(state, f)) || (m.reuse && f.reuseCool > 0) ? null : name;
  }

  // 空中で必殺技を押したときに出る技の名前。1回のジャンプで1回だけ。飛び道具がもう画面にあれば出せない（null）
  function airSpecial4(state, f, buffer) {
    if (f.airSpecialUsed) return null;
    const [, type, power] = /^(.+)(Light|Medium|Heavy)$/.exec(buffer);
    const map = CHARACTERS[f.charId].airSpecials;
    return map && map[type] ? special4(state, f, map[type] + power) : null;
  }
  // 空中のつなぎ（4ボタンのキャラ）：弱 → 弱（airChain 発まで）・中・強。弱・中 → 空中の必殺技
  function airCancel4(state, f) {
    if (!fourButtons(f) || !f.moveHit) return null;
    if (f.move !== "airLight" && f.move !== "airMedium") return null;
    if (SPECIALS4.includes(f.buffer)) {
      // 攻撃しない移動（ゲンマの空渡り・影落とし）へは、当てた空中攻撃からつながない（消えて出直す連続技をくり返せないように）
      const next = airSpecial4(state, f, f.buffer);
      const nm = next && CHARACTERS[f.charId].moves[next];
      return nm && nm.teleport && !nm.hitbox ? null : next;
    }
    if (f.move !== "airLight") return null;
    if (f.buffer === "light") return f.airLights < moveData(f).airChain ? "airLight" : null;
    return f.buffer === "medium" ? "airMedium" : f.buffer === "heavy" ? "airHeavy" : null;
  }
  // 空中の必殺技で、重力を受けずに止まっている・真横に進んでいる間か
  function hovering(f) {
    const m = moveData(f);
    if (!m || f.onGround) return false;
    if (f.move === "burst") return true;
    return (!!m.stall && f.moveFrame < m.startup) || (!!m.fly && f.moveFrame <= m.fly.to);
  }

  // 空振りキャンセル：from（技の名前か "step"）の最中に、今の先行入力で出せる技。なければ null
  function whiffCancelTo(f, from, down) {
    const wc = CHARACTERS[f.charId].whiffCancel;
    if (!wc || !wc.from.includes(from)) return null;
    const want = { crouchHeavy: down && f.buffer === "heavy", standHeavy: !down && f.buffer === "heavy", crouchLight: down && f.buffer === "light" }[wc.to];
    return want ? wc.to : null;
  }

  // ゲージ技で強くなっている間（リンの練気）：すべての攻撃が、当たるかガードされたら別の攻撃でキャンセルできる
  function cancelAllActive(f) {
    if (f.buffTimer <= 0) return false;
    const sup = CHARACTERS[f.charId].moves.super;
    return !!(sup && sup.buff && sup.buff.cancelAll);
  }
  // 強くなっている間のキャンセル先。投げとゲージ技からはキャンセルしない
  function buffCancelTarget(state, f, down) {
    if (!f.moveHit || f.move === "throw" || f.move === "super") return null;
    const b = f.buffer;
    if (b === "super" && CHARACTERS[f.charId].moves.super) return "super";
    if (b === "special") return specialName(state, f, down);
    if (b === "heavy") return down ? "crouchHeavy" : "standHeavy";
    if (b === "light") return down ? "crouchLight" : "standLight";
    return null;
  }

  // 押した瞬間のボタンと方向キーの2回押しを先行入力として覚える。前に覚えていたものは上書き（最後の入力を優先）。
  // 攻撃を覚えたあとに左右の移動キーを押したら、その攻撃は取り消す（移動が最後の入力なので、動けるようになったら移動する）。
  // 同じフレームに2つ押したときは 投げ（U＋I） ＞ 必殺技 ＞ 強攻撃 ＞ 弱攻撃 ＞ ジャンプ ＞ ステップ・ダッシュ・バックステップ の順
  function registerPresses(f, input) {
    // 「前」と「後ろ」は押した時点の向きで決める
    const forwardBtn = f.facing === 1 ? BUTTON.RIGHT : BUTTON.LEFT;
    const backBtn = f.facing === 1 ? BUTTON.LEFT : BUTTON.RIGHT;
    // 方向キーの2回押しを見張る。押した瞬間に受付中なら2回押し成立
    if (f.tapForward > 0) f.tapForward -= 1;
    if (f.tapBack > 0) f.tapBack -= 1;
    if (f.lightAge < 99) f.lightAge += 1;
    if (f.throwPressAge < 99) f.throwPressAge += 1;
    if (f.bufferAge < 99) f.bufferAge += 1;
    // ダウン中の先行入力は BATTLE.bufferLimit フレームで消える（ずっと前に押した攻撃が、起き上がりで出ないように）。
    //   連続技の途中（ヒットストップ・硬直の間）の先行入力は今までどおり
    if (f.buffer && BATTLE.bufferLimit > 0 && f.pose === POSE.DOWN && f.bufferAge > BATTLE.bufferLimit) f.buffer = null;
    const oldBuffer = f.buffer;
    if (f.heavyAge < 99) f.heavyAge += 1;
    if (f.mediumAge < 99) f.mediumAge += 1;
    if (f.specialAge < 99) f.specialAge += 1;
    let dash = null;
    if (justPressed(input, f.prevInput, forwardBtn)) {
      if (f.tapForward > 0) dash = "dashForward";
      f.tapForward = dash ? 0 : DOUBLE_TAP_WINDOW;
      f.tapBack = 0;
    }
    if (justPressed(input, f.prevInput, backBtn)) {
      if (f.tapBack > 0) dash = "dashBack";
      f.tapBack = dash === "dashBack" ? 0 : DOUBLE_TAP_WINDOW;
      f.tapForward = 0;
    }
    const light = justPressed(input, f.prevInput, BUTTON.LIGHT);
    const heavy = justPressed(input, f.prevInput, BUTTON.HEAVY);
    const medium = justPressed(input, f.prevInput, BUTTON.MEDIUM);
    const special = justPressed(input, f.prevInput, BUTTON.SPECIAL);
    if (light) f.lightAge = 0;
    // 中か強（必殺技を除く）を、今の押しの前にいつ押したか（連打しているかどうかを見る）
    if (f.strongAge < 99) f.strongAge += 1;
    if (f.strongPress < 99) f.strongPress += 1;
    if (heavy || medium) {
      if (f.strongPress > BATTLE.throwInputWindow) f.strongAge = Math.min(f.strongAge, f.strongPress);
      f.strongPress = isDown(input, BUTTON.SPECIAL) ? 99 : 0;
    }
    if (heavy) f.heavyAge = 0;
    if (medium) f.mediumAge = 0;
    if (special) f.specialAge = 0;
    // UとIを（ほぼ）同時に押したら投げ。少しずれても THROW_INPUT_WINDOW フレーム以内なら同時押し
    // 攻撃ボタンのあとに左右の移動キーを押したら、覚えていた攻撃は取り消す（移動が最後の入力）。
    // ただし投げは取り消さない。ほぼ同時（THROW_INPUT_WINDOW フレーム以内）に押した方向キーでも取り消さない
    const moved = justPressed(input, f.prevInput, forwardBtn) || justPressed(input, f.prevInput, backBtn);
    if (moved && (["light", "medium", "heavy", "special"].includes(f.buffer) || SPECIALS4.includes(f.buffer)) && f.bufferAge > BATTLE.throwInputWindow) f.buffer = null;
    const win = BATTLE.throwInputWindow;
    const both = (light && f.heavyAge <= win) || (heavy && f.lightAge <= win);
    // IとOを（ほぼ）同時に押したらゲージ技。ゲージが満タンでないときは、ふつうに強攻撃・必殺技として扱う
    //   分身（カゲ）がいる間は、ゲージがなくても I＋O で入れ替え
    const superPress = (gaugeFull(f) || !!f.clone) && CHARACTERS[f.charId].moves.super && ((heavy && f.specialAge <= win) || (special && f.heavyAge <= win));
    const gaugeAct = fourButtons(f) ? gaugePress4(f, input, { light, medium, heavy, special }) : null;
    if (gaugeAct === "none") {
      // 同時押しとして受け取ったが、今は何も出ない
    } else if (gaugeAct === "burst" || gaugeAct === "cancel") {
      // すぐに出す（当たった瞬間に止まっている間なら、動き出したとき）。このあとに押したボタンは別に覚える
      f.gaugeAct = gaugeAct;
      f.buffer = null;
    } else if (gaugeAct) {
      f.buffer = gaugeAct;
    } else if (fourButtons(f)) {
      const attack = pressed4(f, input, { light, medium, heavy, special });
      if (attack) {
        f.buffer = attack;
        f.bufferDown = isDown(input, BUTTON.DOWN);
      }
      else if (justPressed(input, f.prevInput, BUTTON.JUMP)) f.buffer = "jump";
      else if (dash) f.buffer = dash;
    } else if (superPress) {
      f.buffer = "super";
      f.heavyAge = 99;
      f.specialAge = 99;
    } else if (both) {
      f.buffer = "throw";
      f.throwPressAge = 0;
      f.lightAge = 99;
      f.heavyAge = 99;
    } else if (special) f.buffer = "special";
    else if (heavy) f.buffer = "heavy";
    else if (light) f.buffer = "light";
    else if (justPressed(input, f.prevInput, BUTTON.JUMP)) f.buffer = "jump";
    else if (dash) f.buffer = dash;
    if (f.buffer !== oldBuffer) f.bufferAge = 0;
  }

  // 1つのキーに割り当てた操作のうち、必殺技＋弱・中・強とゲージガードを、もとの同時押しに直す
  function expandInput(f, opp, input) {
    if (!fourButtons(f)) return input;
    for (const k of ["LIGHT", "MEDIUM", "HEAVY"]) if (isDown(input, BUTTON[`SPECIAL_${k}`])) input |= BUTTON.SPECIAL | BUTTON[k];
    if (isDown(input, BUTTON.GAUGE_GUARD)) {
      const away = f.onGround ? -f.facing : Math.sign(f.x - opp.x) || -f.facing;
      input = (input & ~(BUTTON.LEFT | BUTTON.RIGHT)) | BUTTON.SPECIAL | (away > 0 ? BUTTON.RIGHT : BUTTON.LEFT);
    }
    return input;
  }

  // 同時押しの操作（4ボタンのキャラ）："burst"・"cancel"・"super1"・"super3"・"throw"。
  //   弱＋中＋強（やられ中）＝バースト、必殺技＋中＋強＝3ゲージ技、必殺技＋弱＋中＝1ゲージ技、中＋強＝キャンセル。1つのキーに割り当てたボタンでも同じ
  //   "none"＝同時押しとして受け取ったが何も出ない（中＋強や弱＋中＋強を連打しても、ふつうの攻撃が暴発しないように）。null＝同時押しではない
  function gaugePress4(f, input, p) {
    const tap = (b) => justPressed(input, f.prevInput, b);
    const keys = { throw: tap(BUTTON.THROW), cancel: tap(BUTTON.CANCEL), burst: tap(BUTTON.BURST), super1: tap(BUTTON.SUPER1), super3: tap(BUTTON.SUPER3) };
    const oneKey = Object.keys(keys).find((k) => keys[k]);
    if (!(p.light || p.medium || p.heavy || p.special || oneKey)) return null;
    if (keys.throw) {
      f.throwPressAge = 0;
      return "throw";
    }
    // 弱＋中は投げとして受け取ったあとかもしれないので、投げを押した時間も見る
    const light = Math.min(f.lightAge, f.throwPressAge);
    const medium = Math.min(f.mediumAge, f.throwPressAge);
    const win = BATTLE.throwInputWindow;
    const used = () => (f.lightAge = f.mediumAge = f.heavyAge = f.throwPressAge = 99);
    const three = Math.max(light, medium, f.heavyAge) <= BATTLE.burstWindow;
    if ((HURT_POSES.has(f.pose) || f.pose === POSE.THROWN) && (keys.burst || three)) {
      used();
      return canBurst(f) ? "burst" : "none";
    }
    if (keys.super1 || keys.super3) {
      const name = keys.super3 ? "super3" : "super1";
      return f.onGround && hasBars(f, CHARACTERS[f.charId].moves[name].cost) ? name : "none";
    }
    if (isDown(input, BUTTON.SPECIAL) && !keys.cancel) {
      if (!f.onGround) return null;
      const act = Math.max(medium, f.heavyAge) <= win && hasBars(f, 3) ? "super3" : Math.max(light, medium) <= win && hasBars(f, 1) ? "super1" : null;
      if (act) used();
      return act;
    }
    // 中と強を別々に連打していて、たまたま近いフレームになったものは数えない（両方を押さえていて、その直前に中も強も押していないときだけ）。
    // キャンセルしたすぐあとは、逆に広めに見て、連打のずれで技が出ないようにする
    const clean = isDown(input, BUTTON.MEDIUM) && isDown(input, BUTTON.HEAVY) && f.strongAge > BATTLE.cancel.apart;
    const pair = f.cancelCool > 0 ? Math.max(f.mediumAge, f.heavyAge) <= BATTLE.burstWindow : Math.max(f.mediumAge, f.heavyAge) <= win && clean;
    if (!(keys.cancel || keys.burst || pair || three)) return null;
    used();
    if (!three && !keys.burst && (canCancel(f) || (f.grab && hasBars(f, BATTLE.cancel.cost)))) return "cancel";
    if (f.cancelCool > 0) f.cancelCool = Math.max(f.cancelCool, BATTLE.cancel.mash); // 連打している間は出ないまま
    // 少しずれて押したせいで覚えた・出かけた攻撃は、出なかったことにする
    if (["medium", "heavy", "throw"].includes(f.buffer)) f.buffer = null;
    if (f.move && !f.moveChained && !f.moveHit && !f.grab && /^(throw|(stand|crouch|air)(Medium|Heavy))$/.test(f.move) && f.moveFrame <= BATTLE.burstWindow + 1) {
      if (!f.onGround) f.airAttackUsed = false;
      f.move = null;
      f.pose = !f.onGround ? POSE.JUMP : f.crouching ? POSE.CROUCH : POSE.STAND;
    }
    return "none";
  }

  // 4ボタンのキャラが、このフレームに押した攻撃（先行入力に覚える名前）。押していなければ null
  //   必殺技ボタンを押しながら（または弱・中・強のすぐあとに必殺技ボタン）＝必殺技（種類は方向で決まる） ＞ 弱＋中＝投げ ＞ 強 ＞ 中 ＞ 弱。
  //   必殺技ボタンだけでは何も出ない
  function pressed4(f, input, p) {
    const win = BATTLE.throwInputWindow;
    const holding = isDown(input, BUTTON.SPECIAL);
    const heavy = p.heavy || (p.special && f.heavyAge <= win);
    const medium = p.medium || (p.special && f.mediumAge <= win);
    const light = p.light || (p.special && f.lightAge <= win);
    if (holding && (heavy || medium || light)) {
      // 押している方向で種類が決まる。下（斜め下も）＞ 前・後ろ ＞ 方向なし
      const x = (isDown(input, BUTTON.RIGHT) ? 1 : 0) - (isDown(input, BUTTON.LEFT) ? 1 : 0);
      const dir = isDown(input, BUTTON.DOWN) ? "down" : x === 0 ? "neutral" : x === f.facing ? "forward" : "back";
      return CHARACTERS[f.charId].specials[dir] + (heavy ? "Heavy" : medium ? "Medium" : "Light");
    }
    if ((p.light && f.mediumAge <= win) || (p.medium && f.lightAge <= win)) {
      f.throwPressAge = 0;
      f.lightAge = 99;
      f.mediumAge = 99;
      f.strongPress = 99; // 投げのために押した中は、連打に数えない（すぐあとの中＋強でキャンセルできるように）
      return "throw";
    }
    return p.heavy ? "heavy" : p.medium ? "medium" : p.light ? "light" : null;
  }

  function updateFighter(state, f, input) {
    const st = toStats(f.charId);
    // 頭が外れている体（ムクロ）は少し速く歩ける
    const hl = f.head && CHARACTERS[f.charId].headless;
    if (hl) {
      st.walkForward = Math.round(hl.walkForward * S);
      st.walkBack = Math.round(hl.walkBack * S);
    }
    // 「前」と「後ろ」は向きで決まる。後ろ＝相手と反対の方向
    const forwardBtn = f.facing === 1 ? BUTTON.RIGHT : BUTTON.LEFT;
    const backBtn = f.facing === 1 ? BUTTON.LEFT : BUTTON.RIGHT;
    const holdForward = isDown(input, forwardBtn);
    const holdBack = isDown(input, backBtn);
    // 左右を同時に押したときはどちらも押していない扱い
    const forward = holdForward && !holdBack;
    const back = holdBack && !holdForward;
    const down = isDown(input, BUTTON.DOWN);
    f.holdBack = back;
    f.holdX = holdForward === holdBack ? 0 : holdForward ? f.facing : -f.facing;
    f.holdDown = down;
    const foe = state.fighters[1 - state.fighters.indexOf(f)];
    f.holdAway = f.holdX !== 0 && f.holdX === (Math.sign(f.x - foe.x) || -f.facing); // 相手と反対を押しているか（空中のゲージガード）

    // 攻撃・ジャンプ・2回押しは先行入力として覚える（動けるならこのフレームですぐ出る）
    registerPresses(f, input);
    f.holdSpecial = isDown(input, BUTTON.SPECIAL);
    if (f.gaugeAct) {
      const act = f.gaugeAct;
      if (act !== "cancel" || !f.grab) f.gaugeAct = null; // 掴んでいる間に押したキャンセルは、投げきった瞬間に出す
      f.burstLocked = locksBurst(state.fighters[1 - state.fighters.indexOf(f)]);
      if (act === "cancel" ? canCancel(f) : canBurst(f)) {
        if (act === "cancel") startCancel(state, f);
        else startBurst(state, f);
        f.prevInput = input;
        return;
      }
    }
    if (f.move && f.moveHit) f.cancelCool = 0;
    else if (f.cancelCool > 0) f.cancelCool -= 1;
    if (f.reuseCool > 0) f.reuseCool -= 1;
    if (f.pose === POSE.LAUNCH && f.juggleTime > 0) f.juggleTime -= 1;
    if (f.guardAge < 99) f.guardAge += 1;
    if (f.buffTimer > 0) f.buffTimer -= 1;
    if (f.swapCool > 0) f.swapCool -= 1;
    // 分身（カゲ）がいる間の I＋O は入れ替え。ガード中・攻撃を受けている間・投げている間はできない（入力は捨てる）
    if (f.buffer === "super" && f.clone) {
      f.buffer = null;
      if (f.swapCool === 0 && f.stun === 0 && !f.grab && !BUSY_POSES.has(f.pose) && f.pose !== POSE.THROW) swapClone(state, f);
    }
    // 頭から出るゲージ技（ムクロの大口）は、頭が離れていれば、本人が攻撃を受けている間も倒れている間も出せる
    if (f.buffer === "super" && headSuperReady(f)) {
      f.buffer = null;
      startSuper(state, f, !!f.move);
    }
    // 頭が離れているときの O・S＋O（噛みつき・跳ね戻り）は頭だけが動く。本人は止まらず、隙もない（完全に別に動く）。
    //   本人がのけぞり・ガード・ダウン・掴まれ中でなければ、本人の技の最中や空中でも出せる。
    //   のけぞり・ガード・ダウン・掴まれ中に押した O は捨てる（動けるようになってから出たりしない）。
    //   動けるうちに命じた頭の動きは、そのあと本人が攻撃を受けても止まらない
    if (f.buffer === "special" && f.head && (f.stun > 0 || f.grab || BUSY_POSES.has(f.pose))) f.buffer = null;
    if (f.buffer === "special" && headCommandReady(f)) {
      f.buffer = null;
      const name = headSpecialName(f, down);
      if (name) {
        record(state, f, name, "uses");
        startHeadMove(state, f, CHARACTERS[f.charId].moves[name]);
      }
    }
    const wantAttack = ["light", "medium", "heavy", "special", "throw", "super", ...SUPERS4].includes(f.buffer) || SPECIALS4.includes(f.buffer) ? f.buffer : null;
    const wantJump = f.buffer === "jump";
    const doubleForward = f.buffer === "dashForward";
    const doubleBack = f.buffer === "dashBack";

    // 起き上がり（ver 0.17.0 の調整）：BATTLE.wakeupAct なら、起き上がったフレームにそのまま動ける（技・ジャンプ・ステップが1フレーム目から出る）。
    // 前は、起き上がったフレームは立つだけで、動けるのは次のフレームからだった
    if (BATTLE.wakeupAct && f.pose === POSE.DOWN && f.health > 0 && f.downTimer <= 1) {
      f.downFrame += 1;
      f.downTimer = 0;
      f.vx = 0;
      f.crouching = false;
      f.pose = POSE.STAND;
      f.combo = 0;
      f.comboDamage = 0;
      f.tumbles = 0;
      f.scaleDown = 0;
      f.wokeAt = state.frame; // 起き上がったフレーム（罠の調整案で使う）
    }

    // 踏み切りの間に攻撃を受けた・掴まれた・ゲージ技などで止められたら、ジャンプは出ない
    if (f.preJump > 0 && (f.stun > 0 || f.move || f.action || f.grab || f.cancelling || f.pose !== POSE.STAND)) f.preJump = 0;

    if (f.move === "burst") {
      // バースト：その場で光る。空中なら終わるまで浮いている
      f.vx = 0;
      f.vy = 0;
      f.moveFrame += 1;
      if (f.moveFrame === moveData(f).startup) state.effects.push({ kind: "burst", x: f.x / S, y: f.y / S - 80, life: 34, max: 34 });
      if (f.moveFrame > moveTotal(moveData(f))) {
        f.move = null;
        f.pose = f.onGround ? POSE.STAND : POSE.JUMP;
      }
    } else if (f.pose === POSE.THROWN) {
      // 掴まれている。U＋Iを押したら投げ抜け（決まるのは投げの処理で）
      f.vx = 0;
      if (f.buffer === "throw") f.techInput = true;
      f.buffer = null;
    } else if (f.grab) {
      // 相手を掴んでいる。投げの処理が終わるまで動けない
      f.vx = 0;
    } else if (f.pose === POSE.LAUNCH || f.pose === POSE.AIR_HIT) {
      // 空中で攻撃を受けて落ちている。着地したらダウン（下の着地の処理で）
      // 闇柱・極（ゲンマ）で縛られている間は、少しずつ浮いて止まり、時間が来たら地面へ叩き落とされる
      if (f.hold) {
        f.hold.left -= 1;
        f.vx = 0;
        f.vy = f.hold.left > 0 ? -f.hold.rise : f.hold.slam;
        if (f.hold.left <= 0) f.hold = null;
      }
    } else if (f.pose === POSE.DOWN) {
      f.vx = 0;
      f.crouching = false;
      f.downFrame += 1;
      // 体力0なら起き上がらない
      if (f.health > 0) f.downTimer -= 1;
      if (f.downTimer <= 0) {
        f.downTimer = 0;
        f.pose = POSE.STAND;
        // 起き上がった瞬間に重ねられた攻撃は、前の連続技の続きにしない
        f.combo = 0;
        f.comboDamage = 0;
        f.tumbles = 0;
        f.scaleDown = 0;
      }
    } else if (f.stun > 0 && !f.onGround) {
      // 空中ガードの硬直。落ちながら動けない
      f.stun -= 1;
      if (f.stun === 0) f.pose = POSE.JUMP;
    } else if (f.stun > 0) {
      // のけぞり・ガード硬直（投げのあと・投げ抜けのあとも）。動けない
      f.stun -= 1;
      f.vx = 0;
      if (f.stun === 0) {
        // ガード硬直が解けたフレームも、後ろを押していれば構えを続ける（ちょうどここに次の攻撃が来ても、ゲージガードが外れないように）
        if (f.pose === POSE.BLOCK && f.holdBack) f.pose = f.crouching ? POSE.GUARD_CROUCH : POSE.GUARD_STAND;
        else f.pose = f.crouching ? POSE.CROUCH : POSE.STAND;
        f.dizzy = false;
      }
    } else if (f.onGround && f.buffer === "super" && f.move && f.move !== "super") {
      // ゲージ技は、どんな技の途中でも（当たっていなくても、硬直中でも）キャンセルして出せる。
      // IかOを押した直後にもう片方を押したとき（出かけた技がまだ当たっていない）は、出かけた技は出なかったことにする
      if (!f.moveHit && f.moveFrame <= BATTLE.throwInputWindow + 1) record(state, f, f.move, "uses", -1);
      startSuper(state, f, true);
    } else if (f.onGround && f.move && SUPERS4.includes(f.buffer) && ((!f.moveHit && f.moveFrame <= BATTLE.throwInputWindow + 1 && moveData(f).kind !== "super") || superCancelable(f, state.fighters[1 - state.fighters.indexOf(f)]))) {
      // ゲージ技：当たった技からつなげる。ボタンが少しずれて出かけた技は、出なかったことにする
      if (!f.moveHit) record(state, f, f.move, "uses", -1);
      startSuper4(state, f, f.buffer, f.moveHit);
    } else if (f.onGround && f.move && f.charging && isDown(input, BUTTON.SPECIAL) && f.chargeFrames < moveData(f).charge.max) {
      // ためる技：ボタンを押している間は、出る前の構えのまま止まってためる（離したら出る）
      f.chargeFrames += 1;
      f.vx = 0;
    } else if (f.onGround && f.move) {
      f.charging = false;
      // 地上の技の最中。最後まで出しきるまで動けない。
      // ただし通常技が当たった（ガードされた）あとは、必殺技や次の通常技につなげられる
      const m = moveData(f);
      f.vx = 0;
      const next = cancelTarget(state, f, down);
      if (m.jumpCancel && f.moveLanded && wantJump) {
        // 浮かせた相手を、ジャンプで追いかける（空中コンボ）
        f.buffer = null;
        f.jumpArmorUsed = false;
        f.move = null;
        f.onGround = false;
        f.crouching = false;
        f.vy = -st.jumpVelocity;
        f.vx = f.facing * (forward ? st.jumpForward : Math.round(3.6 * S));
        f.pose = POSE.JUMP;
      } else if (next === "super") {
        startSuper(state, f, true);
      } else if (next) {
        f.crouching = isCrouchNormal(next);
        startSpecialMove(state, f, next, true);
      } else if (
        f.buffer === "throw" &&
        GROUND_NORMALS.includes(f.move) &&
        !f.moveHit &&
        f.moveFrame <= BATTLE.throwInputWindow + 1
      ) {
        // UかIを押した直後にもう片方を押したら、出かけた技を投げに変える（押し始めから数える）
        record(state, f, f.move, "uses", -1); // 出かけた技は出なかったことにして、投げを数える
        record(state, f, "throw", "uses");
        f.move = "throw";
        f.throwBack = f.holdBack;
        f.buffer = null;
        f.crouching = false;
        f.moveFrame += 1;
      } else if (SPECIALS4.includes(f.buffer) && GROUND_NORMALS.includes(f.move) && !f.moveHit && f.moveFrame <= BATTLE.throwInputWindow + 1 && special4(state, f, f.buffer)) {
        // 弱・中・強を押した直後に必殺技ボタンを押したら、出かけた通常技を必殺技に変える
        record(state, f, f.move, "uses", -1);
        f.crouching = false;
        startMove(state, f, f.buffer);
      } else if (f.moveFrame >= moveTotal(m)) {
        f.move = null;
        f.pose = f.crouching ? POSE.CROUCH : POSE.STAND;
        groundControl();
      } else {
        f.moveFrame += 1;
        // 何回も当たる技（ゲージ技）：次の攻撃が当たるようになる
        const nextHit = m.hits ? m.hits.findIndex((h) => h.at === f.moveFrame) : -1;
        if (nextHit > 0) {
          f.hitIndex = nextHit;
          f.moveHit = false;
        }
        if (m.projectile && f.moveFrame === m.startup) spawnProjectile(state, f, m);
        updateTeleport(state, f, m);
        // 頭の技（ムクロ）：発生のフレームに頭が動き出す
        if (f.moveFrame === m.startup) startHeadMove(state, f, m);
        // 地面を揺らす技：当たる時間の始めに、地面を伝う衝撃を出す（見た目だけ）
        if (m.shockwave && f.moveFrame === m.startup) state.effects.push({ kind: "quake", x: f.x / S, owner: state.fighters.indexOf(f), facing: f.facing, back: SF.constants.STAGE_WIDTH, reach: SF.constants.STAGE_WIDTH, life: 30, max: 30 });
      }
      // 前に突っ込む技
      const cur = moveData(f);
      if (cur && cur.lunge && f.moveFrame >= cur.lunge.from && f.moveFrame <= cur.lunge.to) {
        // ためた分だけ速く進む（＝遠くまで届く）
        const speed = cur.lunge.speed + (cur.charge && f.move === "special" ? f.chargeFrames * cur.charge.speedPerFrame : 0);
        f.vx = f.facing * Math.trunc(speed * S);
      }
      // 出だしに下がる技
      if (cur && cur.retreat && f.moveFrame >= cur.retreat.from && f.moveFrame <= cur.retreat.to) f.vx = -f.facing * Math.trunc(cur.retreat.speed * S);
    } else if (f.onGround && f.action === POSE.SHADOW) {
      // 影潜り（カゲ）の最中
      updateDive(state, f, input);
    } else if (f.onGround && f.action === POSE.STEP && whiffCancelTo(f, "step", down)) {
      // 踏み込みの最中から出せる技（ゴウの四股踏み）
      const next = whiffCancelTo(f, "step", down);
      f.action = null;
      f.vx = 0;
      f.crouching = next === "crouchLight" || next === "crouchHeavy";
      startMove(state, f, next, true);
    } else if (f.onGround && stepCancelReady(f) && (wantAttack || wantJump || back || down || (f.buffer && !doubleForward))) {
      // 踏み込み（ゴウ）は、出だしから止まり際の終わりまで、いつでもほかの行動でキャンセルできる（踏み込みをもう一度は不可）。
      // ここから出した技が連続技の1発目なら、補正 forwardDash.cancelScale %から始まる（金剛中はなし）
      f.action = null;
      f.vx = 0;
      f.pose = POSE.STAND;
      f.stepRecovery = false;
      groundControl();
      f.stepCancelMove = f.move || null;
    } else if (f.onGround && f.action) {
      // ステップ・ダッシュ・バックステップの最中
      updateAction(f, st, { forward, back, down, jump: wantJump });
    } else if (f.onGround && f.preJump > 0) {
      // 踏み切りの最中（ver 0.17.0 の調整）。終わったら跳ぶ
      f.vx = 0;
      f.preJump -= 1;
      if (f.preJump === 0) takeOff(f, st, f.preJumpVx);
    } else if (f.onGround) {
      groundControl();
    } else if (f.buffer === "super" && CHARACTERS[f.charId].moves.super && CHARACTERS[f.charId].moves.super.buff) {
      // 強くなるゲージ技（リンの練気）は空中でも出せる（空中攻撃の途中でもキャンセルして）
      startSuper(state, f, true);
    } else if (f.move && cancelAllActive(f) && f.moveHit && (f.buffer === "light" || f.buffer === "heavy") && f.move !== "airSpecial") {
      // 強くなっている間（リンの練気）は、空中攻撃も当たるかガードされたら別の空中攻撃でキャンセルできる
      startMove(state, f, f.buffer === "light" ? "airLight" : "airHeavy", true);
    } else if (f.move && airCancel4(state, f)) {
      const next = airCancel4(state, f);
      startMove(state, f, next, true);
      if (CHARACTERS[f.charId].moves[next].kind === "special") f.airSpecialUsed = true;
    } else if (f.move) {
      // 空中攻撃の最中。着地するまで何もできない
      f.moveFrame += 1;
      const m = moveData(f);
      if (m.projectile && f.moveFrame === m.startup) spawnProjectile(state, f, m);
      updateTeleport(state, f, m);
      // 斜め下へ飛び込む技（カゲの影落ち）：発生から着地まで、同じ向き・同じ速さで進む
      if (m.dive && f.moveFrame >= m.startup) {
        f.vx = f.facing * Math.round(m.dive.forward * S);
        f.vy = Math.round(m.dive.fall * S);
      }
      if (m.fly && f.moveFrame >= m.fly.from && f.moveFrame <= m.fly.to) f.vx = f.facing * m.fly.speed * S;
      else if (m.fly && f.moveFrame === m.fly.to + 1) f.vx = f.facing * 2 * S;
      if (m.lift && f.moveFrame === m.startup) {
        f.vy = -Math.round(m.lift.up * S);
        f.vx = Math.round(f.facing * m.lift.forward * S);
      }
      if (m.airTotal && f.moveFrame >= m.airTotal) {
        // 空渡り：空中で終わり、相手の方を向いて、また空中攻撃やガードができる
        f.move = null;
        f.pose = POSE.JUMP;
        f.airAttackUsed = false;
        const opp = state.fighters[1 - state.fighters.indexOf(f)];
        f.facing = Math.sign(opp.x - f.x) || f.facing;
      }
      // 浮いている間（ゲンマ）は、空中の技が当たる時間のあと少しで終わり、また空中の技を出せる（何度でも）
      const fl = CHARACTERS[f.charId].float;
      if (f.move && f.floating && fl && fl.recover !== undefined && m.recovery === null && !m.teleport && !m.dive && f.moveFrame >= m.startup + Math.max(1, m.active) + fl.recover) {
        f.move = null;
        f.pose = POSE.JUMP;
        f.airAttackUsed = false;
        f.airSpecialUsed = false;
        f.airLights = 0;
      }
    } else if (wantAttack === "special" && down && !f.airAttackUsed && CHARACTERS[f.charId].moves.airCrouchSpecial) {
      // 空中の S＋O（カゲの影落ち）。空中攻撃と合わせて1回のジャンプで1回
      f.buffer = null;
      startMove(state, f, "airCrouchSpecial");
    } else if (SPECIALS4.includes(wantAttack)) {
      // 4ボタンのキャラの空中の必殺技。出せないとき（もう出した・飛び道具がある）は入力を捨てる
      const name = airSpecial4(state, f, wantAttack);
      f.buffer = null;
      if (name) {
        startMove(state, f, name);
        f.airSpecialUsed = true;
      }
    } else if (SUPERS4.includes(wantAttack)) {
      // ゲージ技は地上だけ。着地したら出る
    } else if (fourButtons(f) && wantAttack && !f.airAttackUsed) {
      startMove(state, f, normalName("air", wantAttack === "throw" ? "medium" : wantAttack)); // 空中で弱＋中は中攻撃になる
    } else if ((wantAttack === "light" || wantAttack === "heavy" || wantAttack === "throw") && !f.airAttackUsed) {
      // 空中攻撃は1回のジャンプで1回だけ（空中でU＋Iは強攻撃になる）
      startMove(state, f, wantAttack === "light" ? "airLight" : "airHeavy");
    } else if (wantAttack === "special" && !f.airAttackUsed && CHARACTERS[f.charId].moves.airSpecial) {
      // 空中の必殺技（ゲンマの異空間弾）。空中攻撃と合わせて1回のジャンプで1回。飛び道具がもう画面にあれば出ない（入力は捨てる）
      f.buffer = null;
      if (!hasProjectile(state, f)) startMove(state, f, "airSpecial");
    }

    // 浮遊：頂上を過ぎてからジャンプのキーを押し続けている間は、落ちずに浮く。離したらもう浮けない
    if (!f.onGround && st.float && f.pose !== POSE.LAUNCH) {
      const hold = isDown(input, BUTTON.JUMP);
      if (f.floating && (!hold || f.floatLeft <= 0)) {
        f.floating = false;
        f.floatLeft = 0;
      } else if (!f.floating && hold && f.floatLeft > 0 && f.vy >= 0) {
        f.floating = true;
        f.vy = 0;
      }
      if (f.floating) {
        f.floatLeft -= 1;
        // 浮いている間は左右のキーで自由に動ける（離すとその場で止まる）。浮遊をやめたら、そのときの横の速さのまま落ちる
        f.vx = forward ? f.facing * st.float.speed : back ? -f.facing * st.float.speed : 0;
        if (f.buffer === "jump") f.buffer = null; // 浮くために押したジャンプは、着地後のジャンプにしない
      }
    } else {
      f.floating = false;
    }

    // 地上で自由に動けるときの操作
    function groundControl() {
      if (f.landingTimer > 0) {
        // 着地硬直中は何もできない
        f.landingTimer -= 1;
        f.vx = 0;
        f.pose = POSE.LANDING;
      } else if (wantJump) {
        // ジャンプは押した瞬間だけ（押しっぱなしで連続ジャンプしない）
        // 方向キーを押していれば斜めに跳ぶ
        f.buffer = null;
        f.crouching = false;
        startJump(f, st, forward ? f.facing * st.jumpForward : back ? -f.facing * st.jumpForward : 0);
      } else if (SUPERS4.includes(wantAttack)) {
        startSuper4(state, f, wantAttack);
      } else if (wantAttack === "super") {
        startSuper(state, f);
      } else if (wantAttack === "throw") {
        f.vx = 0;
        f.crouching = false;
        startMove(state, f, "throw");
        f.throwBack = f.holdBack; // 後ろを押しながらなら後ろ投げ（4ボタンのキャラ）
      } else if (SPECIALS4.includes(wantAttack)) {
        const name = special4(state, f, wantAttack);
        f.vx = 0;
        f.buffer = null;
        if (name) {
          f.crouching = false;
          startMove(state, f, name);
        } else {
          f.crouching = down;
          f.pose = down ? POSE.CROUCH : POSE.STAND;
        }
      } else if (wantAttack === "special") {
        // しゃがみながら O で S+O の技。飛刃がもう画面にあるときは出ない（入力は捨てる）
        const name = specialName(state, f, down);
        f.vx = 0;
        f.buffer = null;
        if (name) {
          f.crouching = false;
          startSpecialMove(state, f, name);
        } else {
          f.crouching = down;
          f.pose = down ? POSE.CROUCH : POSE.STAND;
        }
      } else if (wantAttack) {
        // しゃがみながら押すとしゃがみ技
        f.vx = 0;
        const low = fourButtons(f) ? f.bufferDown : down;
        f.crouching = low;
        const name = variantMove(f, normalName(low ? "crouch" : "stand", wantAttack));
        startMove(state, f, name);
      } else if ((doubleForward || doubleBack) && down) {
        // しゃがんでいるときはステップ類は出ない（覚えていた入力は捨てる）
        f.buffer = null;
        f.vx = 0;
        f.crouching = true;
        f.pose = back ? POSE.GUARD_CROUCH : POSE.CROUCH;
      } else if (doubleForward) {
        f.buffer = null;
        f.crouching = false;
        if (st.forwardDash.type === "warp") startWarp(f, st.forwardDash, 1);
        else startAction(f, st.forwardDash.type === "run" ? POSE.RUN : POSE.STEP, st);
      } else if (doubleBack) {
        f.buffer = null;
        f.crouching = false;
        if (st.backDash.type === "warp") startWarp(f, st.backDash, -1);
        else startAction(f, POSE.BACKSTEP, st);
      } else if (down) {
        // しゃがみ中は歩けない。後ろを押していればしゃがみガード
        f.vx = 0;
        f.crouching = true;
        f.pose = back ? POSE.GUARD_CROUCH : POSE.CROUCH;
      } else if (forward) {
        f.crouching = false;
        f.vx = f.facing * st.walkForward;
        f.pose = POSE.WALK_FORWARD;
      } else if (back) {
        // 後ろに歩く＝立ちガードの構え。影縫い中は下がらずその場で構える
        f.crouching = false;
        f.vx = f.pinned ? 0 : -f.facing * st.walkBack;
        f.pose = POSE.GUARD_STAND;
      } else {
        f.crouching = false;
        f.vx = 0;
        f.pose = POSE.STAND;
      }
    }

    // 空中では横の速さはそのまま、重力で落ちる。浮いている間は落ちず、横の速さも遅くなる
    // 斜め下へ飛び込んでいる間（カゲの影落ち）は重力を受けない
    if (!f.onGround && !f.floating && !diving(f) && !hovering(f) && !f.hold) {
      f.vy += f.slowFall && f.pose === POSE.LAUNCH ? BATTLE.tumble.slowGravity * S : st.gravity;
    }

    f.x += f.vx + f.pushVx + f.inertia;
    f.inertia = Math.trunc((f.inertia * 9) / 10);
    f.y += f.vy;
    // ゲージガード：始めに start、そのあとは毎フレーム drain 減る。硬直の切れ目や着地では「続き」とみなし、start を取り直さない
    if (!f.holdSpecial || f.move || f.gauge <= 0 || (f.pose !== POSE.BLOCK && !f.holdBack && !f.holdAway)) f.guardPaid = false;
    f.guardPaidNow = false;
    f.guardShort = false;
    if (gaugeGuarding(f)) {
      if (!f.guardPaid && f.gauge < BATTLE.gaugeGuard.start) {
        // 始めの分も払えない：ゲージガードにならず、ゲージも減らない（ふつうのガードになる）
        f.guardShort = true;
      } else {
        f.gauge = Math.max(0, f.gauge - BATTLE.gaugeGuard.drain - (f.guardPaid ? 0 : BATTLE.gaugeGuard.start));
        f.guardPaid = true;
        f.guardPaidNow = true; // 払ってゲージが0になっても、このフレームはゲージガードが成り立つ
      }
    }
    // 押し返しは毎フレーム弱まる
    f.pushVx = Math.trunc((f.pushVx * 4) / 5);

    // 着地
    if (!f.onGround && f.y >= C.GROUND_Y * S) {
      f.y = C.GROUND_Y * S;
      f.vx = 0;
      f.vy = 0;
      f.onGround = true;
      f.airAttackUsed = false;
      f.airLights = 0;
      f.airSpecialUsed = false;
      f.floating = false;
      f.floatLeft = 0;
      if (f.pose !== POSE.LAUNCH && f.pose !== POSE.AIR_HIT) f.hold = null; // 念のため：縛りは浮いている間だけ
      if (f.pose === POSE.LAUNCH && f.bounce > 0) {
        // 地面ではね返る
        f.bounce -= 1;
        f.onGround = false;
        f.vy = -BATTLE.tumble.bounceUp * S;
        f.vx = f.bounceVx;
        state.effects.push({ kind: "dust", x: f.x / S, y: C.GROUND_Y, life: 18, max: 18 });
      } else if (f.pose === POSE.LAUNCH) {
        knockDown(f);
      } else if (f.pose === POSE.AIR_HIT) {
        // 立ったまま着地。すぐ動ける（ガードもできる）
        f.pose = POSE.STAND;
      } else if (f.pose === POSE.BLOCK) {
        // 空中ガードの硬直が残っていれば、そのまま立ちガードの硬直になる
      } else {
        // 空中攻撃も着地で終わる。着地の硬直が長い技（カゲの影落ち）はその長さ
        const lm = moveData(f);
        f.move = null;
        f.landingTimer = lm && lm.landingLag ? lm.landingLag : st.landingLag;
        f.pose = POSE.LANDING;
      }
    }

    clampToStage(f);
    f.prevInput = input;
  }

  // ステップ・ダッシュ・バックステップを始める
  // ジャンプを始める。BATTLE.preJump（ver 0.17.0 の調整）が1以上なら、まずそのフレーム数だけ地上で立ったまま踏み切る（踏み切り）。
  // 踏み切りの間は地上の立ち状態なので、地上の攻撃・罠が当たる（投げは掴まれない。BATTLE.preJumpDodge・preJumpThrowDodge）。ガードや別の行動はできない
  function startJump(f, st, vx) {
    if (BATTLE.preJump > 0) {
      f.preJump = BATTLE.preJump;
      f.preJumpVx = vx;
      f.vx = 0;
      f.pose = POSE.STAND;
      return;
    }
    takeOff(f, st, vx);
  }
  function takeOff(f, st, vx) {
    f.preJump = 0;
    f.jumpArmorUsed = false;
    f.onGround = false;
    f.crouching = false;
    f.vy = -st.jumpVelocity;
    f.vx = vx;
    f.pose = POSE.JUMP;
    f.floatLeft = st.float ? st.float.frames : 0;
  }

  function startAction(f, action, st) {
    f.action = action;
    f.pose = action;
    if (action === POSE.STEP) {
      f.actionTimer = st.forwardDash.frames;
      // 金剛（ゴウの3ゲージ技）の間は、踏み込みが速く・遠くなる
      f.vx = Math.round((f.facing * st.forwardDash.speed * (f.kongo > 0 ? BATTLE.kongo.stepSpeed : 100)) / 100);
    } else if (action === POSE.RUN) {
      f.actionTimer = 0; // 走ったフレーム数を数える
      f.vx = f.facing * st.forwardDash.speed;
    } else if (action === POSE.BACKSTEP) {
      f.actionTimer = st.backDash.frames;
      f.vx = -f.facing * st.backDash.speed;
    }
  }

  // ワープを始める：その場で消える。dir は 1＝前、-1＝後ろ
  function startWarp(f, dash, dir) {
    f.action = POSE.WARP;
    f.pose = POSE.WARP;
    f.actionTimer = dash.frames;
    f.warpDir = dir;
    f.vx = 0;
  }

  // 止まり際（動けない時間）に入る
  function startRecovery(f, frames, keepSpeed, backstep = false) {
    f.backstepRecovery = backstep;
    f.stepRecovery = f.action === POSE.STEP;
    f.action = POSE.DASH_RECOVERY;
    f.pose = POSE.DASH_RECOVERY;
    f.actionTimer = frames;
    if (!keepSpeed) f.vx = 0;
  }

  // ステップ・ダッシュ・バックステップを1フレーム進める。
  // 途中でガードや向きの切り替えはできない（ダッシュ中のジャンプだけはできる）
  function updateAction(f, st, { forward, back, down, jump }) {
    // 這い寄り（ムクロ）：進んでいる間に後ろを押すと、その場で止まってガードになる
    if (f.action === POSE.STEP && st.forwardDash.guardCancel && back) {
      f.action = null;
      f.vx = 0;
      f.crouching = down;
      f.pose = down ? POSE.GUARD_CROUCH : POSE.GUARD_STAND;
      return;
    }
    if (f.action === POSE.WARP) {
      // 消えている間は動かない。時間が来たら distance だけ先（後ろ）に現れる。相手の体は通り抜ける
      f.vx = 0;
      f.actionTimer -= 1;
      if (f.actionTimer <= 0) {
        const back = f.warpDir < 0;
        const dash = back ? st.backDash : st.forwardDash;
        f.x += f.facing * f.warpDir * dash.distance;
        clampToStage(f);
        startRecovery(f, dash.recovery, false, back);
      }
      return;
    }
    if (f.action === POSE.STEP || f.action === POSE.BACKSTEP) {
      f.actionTimer -= 1;
      if (f.actionTimer <= 0) {
        const back = f.action === POSE.BACKSTEP;
        startRecovery(f, back ? st.backDash.recovery : st.forwardDash.recovery, false, back);
      }
    } else if (f.action === POSE.RUN) {
      f.actionTimer += 1;
      const canStop = f.actionTimer >= st.forwardDash.minFrames;
      if (jump) {
        // 走りながら前ジャンプ
        f.buffer = null;
        f.action = null;
        startJump(f, st, f.facing * st.jumpForward);
      } else if (canStop && (!forward || down)) {
        // 前を離したらブレーキをかけながら止まる
        startRecovery(f, st.forwardDash.recovery, true);
      }
    } else if (f.action === POSE.DASH_RECOVERY) {
      f.actionTimer -= 1;
      // ダッシュのブレーキは少しずつ遅くなる。ステップの止まり際はその場で止まっている
      f.vx = f.vx === 0 ? 0 : Math.trunc((f.vx * f.actionTimer) / (f.actionTimer + 1));
      if (f.actionTimer <= 0) {
        f.action = null;
        f.vx = 0;
        f.pose = POSE.STAND;
        f.warpDir = 0;
      }
    }
  }

  // 画面の外に出ない
  function stageLimits(f) {
    const half = CHARACTERS[f.charId].width / 2;
    return {
      min: (C.STAGE_MARGIN + half) * S,
      max: (C.STAGE_WIDTH - C.STAGE_MARGIN - half) * S,
    };
  }
  function clampToStage(f) {
    const { min, max } = stageLimits(f);
    if (f.x < min) f.x = min;
    if (f.x > max) f.x = max;
  }

  // 描画用・判定用に体の高さを返す（ピクセル）
  const DOWN_HEIGHT = 34;
  function fighterHeight(f) {
    const c = CHARACTERS[f.charId];
    if (f.pose === POSE.DOWN) return DOWN_HEIGHT;
    // 四股踏み（しゃがみ強だが、足を振り上げて立っている）は立っている高さ
    if (f.move && c.moves[f.move] && c.moves[f.move].shockwave) return c.height;
    // 姿勢の低い技（ソウマの退き払い）は、立って出してもしゃがみの高さ
    if (f.move && c.moves[f.move] && c.moves[f.move].low) return c.crouchHeight;
    // 頭が外れている体（ムクロ）は頭の分だけ背が低い
    const body = f.head && c.headless ? c.headless : c;
    return f.crouching ? body.crouchHeight : body.height;
  }

  // やられる範囲（体）。ピクセルの四角 { left, right, top, bottom }。攻撃が当たらない状態なら null
  // バックステップの初めの何フレームかは無敵（攻撃も投げも当たらない）
  function backstepInvincible(f) {
    const bd = CHARACTERS[f.charId].backDash;
    return f.action === POSE.BACKSTEP && bd.frames - f.actionTimer < (bd.invincible || 0);
  }

  // バックステップの止まり際（隙）か。ここで攻撃や投げを受けるとダメージが増える
  function backstepPunishable(f) {
    return f.action === POSE.DASH_RECOVERY && f.backstepRecovery;
  }

  // 前ステップの出だしの無敵中か（ゴウの踏み込み。攻撃も投げも当たらない）。金剛中は止まり際の終わりまで無敵
  function stepInvincible(f) {
    const fd = CHARACTERS[f.charId].forwardDash;
    if (f.kongo > 0 && fd.invincible && (f.action === POSE.STEP || (f.action === POSE.DASH_RECOVERY && f.stepRecovery))) return true;
    return f.action === POSE.STEP && !!fd.invincible && fd.frames - f.actionTimer < fd.invincible;
  }

  // 踏み込みを、いつでもほかの行動でキャンセルできる時間か（ゴウ：forwardDash.cancelAny）
  function stepCancelReady(f) {
    const fd = CHARACTERS[f.charId].forwardDash;
    return !!(fd && fd.cancelAny) && (f.action === POSE.STEP || (f.action === POSE.DASH_RECOVERY && f.stepRecovery));
  }

  // 引き技で退いている最中か
  function retreating(f) {
    const m = moveData(f);
    return !!(m && m.retreat && f.moveFrame <= m.retreat.to);
  }

  function hurtbox(f) {
    if (f.pose === POSE.DOWN || f.pose === POSE.AIR_HIT || f.pose === POSE.THROWN) return null;
    // 闇柱・極に縛られている間は、叩きつけられるまで何も当たらない（ver 0.17.0 の調整 BATTLE.holdFollowUp なら当たる。当たると縛りが解けて落ちる）
    if (f.hold) {
      if (!BATTLE.holdFollowUp) return null;
    } else if (f.pose === POSE.LAUNCH && (f.juggle <= 0 || f.juggleTime <= 0)) return null;
    if (burstInvincible(f)) return null;
    if (backstepInvincible(f) || stepInvincible(f) || f.action === POSE.WARP || vanished(f) || superInvincible(f) || holdingSlam(f) || diveInvincible(f) || emergeInvincible(f)) return null;
    const w = CHARACTERS[f.charId].width;
    const x = f.x / S;
    const y = f.y / S;
    // 浮いている間は、やられる範囲の下側が小さくなる（ゲンマ）
    const cut = f.floating ? CHARACTERS[f.charId].float.hurtCut || 0 : 0;
    // 引き技で退いている間は、体の後ろ半分だけ（ソウマ）
    if (retreating(f)) {
      const [front, rear] = [x - f.facing * 2, x - (f.facing * w) / 2];
      return { left: Math.min(front, rear), right: Math.max(front, rear), top: y - fighterHeight(f) + 14, bottom: y };
    }
    return { left: x - w / 2, right: x + w / 2, top: y - fighterHeight(f), bottom: y - cut };
  }

  // 技を出している間の、伸ばした手足・刀のやられる範囲（hurtExtend があればその範囲、なければ当たる範囲）。
  // 当たる時間はその範囲まで、発生前と硬直中は前への長さが半分になる。投げや飛び道具を撃つ技にもある
  function limbHurtbox(f) {
    const m = moveData(f);
    const ext = m && (m.hurtExtend || m.hitbox);
    if (!ext || !hurtbox(f) || retreating(f)) return null;
    // 掴んでいる間・投げきったあとは伸ばさない
    if (f.grab) return null;
    const full = isActive(f);
    const half = { ...ext, x2: full ? ext.x2 : (ext.x1 + ext.x2) / 2 };
    return boxAt(f, half);
  }

  // 空中でやられて落ちている間の体の範囲（何回も当たる飛び道具だけが使う）
  function launchBox(f) {
    const w = CHARACTERS[f.charId].width;
    const x = f.x / S;
    const y = f.y / S;
    return { left: x - w / 2, right: x + w / 2, top: y - fighterHeight(f), bottom: y };
  }

  // やられる範囲をすべて（体と、伸ばした手足）
  function hurtboxes(f) {
    return [hurtbox(f), limbHurtbox(f)].filter(Boolean);
  }

  // box がどれかのやられる範囲に当たっていたら、その範囲を返す
  function touching(box, f) {
    return hurtboxes(f).find((b) => overlap(box, b)) || null;
  }

  // 同時に当たったときの強さ。強い方だけが当たり、同じなら相打ち（投げ＜弱＜強・必殺技）
  function hitRank(name) {
    if (name === "throw") return 0;
    if (SUPERS4.includes(name)) return 3;
    if (name === "standLight" || name === "crouchLight" || name === "airLight") return 1;
    if (name === "standMedium" || name === "crouchMedium" || name === "airMedium") return 1.5;
    return 2;
  }

  // 当たる範囲（技の先）。当たる時間でなければ null
  function boxAt(f, h) {
    const x = f.x / S;
    const y = f.y / S;
    const a = x + h.x1 * f.facing;
    const b = x + h.x2 * f.facing;
    return { left: Math.min(a, b), right: Math.max(a, b), top: y - h.y2, bottom: y - h.y1 };
  }
  function hitbox(f) {
    if (!isActive(f) || f.moveHit) return null;
    const m = moveData(f);
    if (!m.hitbox || m.kind === "throw") return null;
    // 地面を揺らす技（ゴウの四股踏み）：画面の端から端まで、地面から hitbox の高さまで
    if (m.shockwave) {
      const y = f.y / S;
      return { left: 0, right: SF.constants.STAGE_WIDTH, top: y - m.hitbox.y2, bottom: y - m.hitbox.y1 };
    }
    return boxAt(f, m.hitbox);
  }

  // 掴める範囲（投げ）。掴める時間でなければ null
  function grabBox(f) {
    if (!isActive(f) || f.moveHit) return null;
    const m = moveData(f);
    if (m.kind !== "throw") return null;
    // 金剛の間は、掴める距離が伸びる
    return boxAt(f, f.kongo > 0 ? { ...m.hitbox, x2: m.hitbox.x2 + BATTLE.kongo.reach } : m.hitbox);
  }

  // 飛び道具が範囲 box に入っているか（バーストで消すとき）
  function projectileIn(p, box) {
    return overlap(projectileBox(p), box);
  }

  // 飛び道具の当たる範囲
  function projectileBox(p) {
    const x = p.x / S;
    const y = p.y / S;
    return { left: x - p.w / 2, right: x + p.w / 2, top: y - p.h / 2, bottom: y + p.h / 2 };
  }

  function spawnProjectile(state, f, m) {
    const pr = m.projectile;
    // reuse の付いた技は、実際に撃てたときから数える（発生前に潰されたら、次をすぐ出せる）。
    //   出し始めから数えたときと同じ間隔になるように、発生までの分を引く
    if (m.reuse) f.reuseCool = m.reuse - (m.startup - 1);
    // 罠（呪縛陣）は1つまで。新しく置いたら古い方は消える
    if (pr.trap) state.projectiles = state.projectiles.filter((p) => !(p.trap && p.owner === sideOf(state, f)));
    state.projectiles.push({
      owner: sideOf(state, f),
      clone: f.cloneOf !== undefined, // 分身（カゲ）が撃った飛び道具（ダメージ半分）
      move: f.move,
      x: f.x + f.facing * pr.spawnX * S,
      y: f.y - pr.y * S,
      // 何回も当たる飛び道具（冥府球）：残りの当たる回数と、次に当たれるまでのフレーム。相手の飛び道具とぶつかっても消えない
      hitsLeft: pr.multi ? pr.multi.hits : 1,
      cooldown: 0,
      strong: !!pr.multi,
      vx: f.facing * pr.speed * S,
      vy: (pr.fall || 0) * S, // 斜め下に飛ぶ飛び道具（空中の異空間弾）は下へも進む
      homing: pr.homing ? { turn: Math.round(pr.homing.turn * S), max: Math.round(pr.homing.max * S), turnBack: Math.round((pr.homing.turnBack || 0) * S), turnBackFrames: pr.homing.turnBackFrames || 0 } : null,
      speed: pr.speed * S,
      turning: false, // 内側の相手に向かって向きを変えている途中か（ゲンマの異空間弾）
      turned: false, // もう向きを変えたか（1回だけ）
      vanishOnHit: !!pr.vanishOnHit, // 撃った側が攻撃を受けたら消えるか
      facing: f.facing,
      w: pr.width,
      h: pr.height,
      age: 0,
      ...(pr.trap ? { trap: true, life: pr.life } : {}),
    });
    // 異空間の門から出る飛び道具（ゲンマ）は、出た所に門の絵を少し残す（描画用）
    if (pr.portal) {
      const i = sideOf(state, f);
      const mirror = i === 1 && state.fighters[0].charId === f.charId;
      state.effects.push({ kind: "portal", charId: f.charId, mirror, x: (f.x + f.facing * pr.spawnX * S) / S, y: (f.y - pr.y * S) / S, h: pr.height, life: 16 });
    }
  }

  // ---- ムクロの頭（本体とは別に動く2体目） ----
  //   頭の様子（head.state）：
  //     roll＝転がっている（頭転がし）、rest＝地面に置いてある、bite＝噛みつきで飛んでいる、hop＝跳ね戻りで跳ねている（無敵）、
  //     recover＝噛みつき・跳ね戻りのあと動けない、stunned＝攻撃を受けて転がって動けない、super＝ゲージ技（大口）の飛び道具になっている
  //   頭が攻撃を受けるのは rest と recover のときだけ。ムクロ本人が rest・recover・stunned の頭に重なると拾う（体に戻る）
  const headSpec = (f) => CHARACTERS[f.charId].head;
  // 離れた頭が攻撃を受ける状態（転がっている間と大口の間は受けない）
  const HEAD_HITTABLE = ["rest", "recover", "bite", "hop"];
  const HEAD_PICKABLE = ["rest", "recover", "stunned"];

  // 頭が外れているときに変わる技（ムクロの I は振り下ろし）
  function variantMove(f, name) {
    if (f.head && name === "standHeavy" && CHARACTERS[f.charId].moves.headlessHeavy) return "headlessHeavy";
    return name;
  }

  // 頭が外れているときの O・S＋O：噛みつき・跳ね戻り。頭が地面に置いてあるときだけ出せる。
  // 頭が転がっている最中に O を押したら、止まった瞬間に噛みつく（先行入力）
  function headSpecialName(f, down) {
    const h = f.head;
    if (h.state === "rest") return down ? "headHop" : "headBite";
    if (h.state === "roll" && !down) h.queued = "bite";
    return null;
  }

  // 頭に噛みつき・跳ね戻りを命じられるか（頭が置いてあるか転がっていて、本人が攻撃を受けていない）
  function headCommandReady(f) {
    const h = f.head;
    if (!h || (h.state !== "rest" && h.state !== "roll")) return false;
    return f.stun === 0 && !f.grab && !BUSY_POSES.has(f.pose);
  }

  // 頭から出すゲージ技を、本人の様子に関係なく出せるか（頭が離れていて、攻撃を受けて転がっていない）
  function headSuperReady(f) {
    const sup = CHARACTERS[f.charId].moves.super;
    return !!(sup && sup.headSuper && f.head && f.head.state !== "stunned" && f.head.state !== "super" && gaugeFull(f));
  }

  function restY() {
    return C.GROUND_Y * S;
  }
  // 頭の位置（足元＝地面に置いたときの下の端）から、ピクセルの四角を作る
  function headRect(h, size) {
    const x = h.x / S;
    const y = h.y / S;
    return { left: x - size / 2, right: x + size / 2, top: y - size, bottom: y };
  }
  // 頭のやられる範囲。攻撃が当たらないときは null
  function headHurtbox(f) {
    if (!f.head || !HEAD_HITTABLE.includes(f.head.state)) return null;
    const hs = headSpec(f);
    return headRect(f.head, hs.hurtSize || hs.size);
  }
  // 頭の当たる範囲。当たらないときは null
  function headHitbox(f) {
    const h = f.head;
    if (!h || h.hit) return null;
    const hs = headSpec(f);
    if (h.state === "roll") return headRect(h, hs.size);
    if (h.state === "bite") return headRect(h, hs.biteSize);
    if (h.state === "hop") {
      // 跳ねながら上へ噛みつく：頭の上に長い
      const r = headRect(h, hs.hopSize);
      return { ...r, top: r.top - hs.hopReach };
    }
    return null;
  }
  function headLimits(f) {
    const half = headSpec(f).size / 2;
    return { min: (C.STAGE_MARGIN + half) * S, max: (C.STAGE_WIDTH - C.STAGE_MARGIN - half) * S };
  }
  function newHead(f, state, x) {
    return { state, x, y: restY(), vx: 0, vy: 0, timer: 0, travel: 0, dir: f.facing, hit: false, stopX: null, queued: null };
  }

  // 体の技の発生のフレームに、頭を動かす
  function startHeadMove(state, f, m) {
    const hs = headSpec(f);
    if (!hs) return;
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    if (m.headRoll && !f.head) {
      // 頭転がし：体の前の地面に頭を置いて、前へ転がす
      f.head = newHead(f, "roll", f.x + f.facing * (CHARACTERS[f.charId].width / 2 + hs.size / 2) * S);
      f.head.vx = f.facing * hs.rollSpeed * S;
    } else if (m.headBite && f.head && f.head.state === "rest") {
      startBite(f, opp);
    } else if (m.headHop && f.head && f.head.state === "rest") {
      // 跳ね戻り：上へ跳ねながらムクロの方へ寄る（跳んでいる時間で hopDistance だけ進む）
      const h = f.head;
      const g = toStats(f.charId).gravity;
      const air = Math.max(1, Math.round((2 * hs.hopVelocity * S) / g));
      const toward = Math.sign(f.x - h.x);
      h.state = "hop";
      h.hit = false;
      h.vy = -hs.hopVelocity * S;
      h.vx = toward * Math.round((hs.hopDistance * S) / air);
      h.dir = toward || f.facing;
    }
  }

  // 噛みつき：今いる所から、相手の体の真ん中へまっすぐ飛ぶ
  function startBite(f, opp) {
    const hs = headSpec(f);
    const h = f.head;
    const tx = opp.x;
    const ty = opp.y - Math.round((fighterHeight(opp) / 2 - hs.biteSize / 2) * S);
    const dx = tx - h.x;
    const dy = ty - h.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    h.state = "bite";
    h.hit = false;
    h.travel = 0;
    h.queued = null;
    h.vx = Math.round((dx / len) * hs.biteSpeed * S);
    h.vy = Math.round((dy / len) * hs.biteSpeed * S);
    h.dir = Math.sign(dx) || f.facing;
  }

  // 頭のゲージ技（ムクロの大口）：頭（付いていれば体の前）から、大きな口の飛び道具を相手に向かって出す
  function startHeadSuper(state, f, opp, m, chain) {
    const i = state.fighters.indexOf(f);
    const pr = m.projectile;
    const fromBody = !f.head;
    const x = fromBody ? f.x + f.facing * 40 * S : f.head.x;
    const dir = Math.sign(opp.x - x) || f.facing;
    f.head = newHead(f, "super", x);
    f.head.dir = dir;
    // 頭がムクロ本人の方へ向かって進むとき（相手の向こう側から出したとき）は、噛み終わったら頭が体に戻る
    f.head.toBody = !fromBody && Math.sign(f.x - x) === dir;
    state.projectiles.push({
      owner: i,
      move: "super",
      x,
      y: (C.GROUND_Y - pr.height / 2) * S,
      hitsLeft: pr.multi.hits,
      cooldown: 0,
      strong: true,
      vx: dir * pr.speed * S,
      vy: 0,
      homing: null,
      speed: pr.speed * S,
      turning: false,
      turned: false,
      vanishOnHit: false,
      facing: dir,
      w: pr.width,
      h: pr.height,
      age: 0,
      headSuper: true,
    });
    // 体：のけぞり・ガード硬直はその場で終わる。倒れている・掴まれている・空中のときは体はそのまま（頭だけで出す）
    if (f.stun > 0 && (f.pose === POSE.HIT || f.pose === POSE.BLOCK)) {
      f.stun = 0;
      f.pose = POSE.STAND;
    }
    const bodyFree = f.onGround && f.stun === 0 && f.pose !== POSE.DOWN && f.pose !== POSE.THROWN && f.pose !== POSE.LAUNCH && !f.grab;
    if (bodyFree) {
      f.crouching = false;
      f.vx = 0;
      f.action = null;
      startMove(state, f, "super", chain);
    } else {
      record(state, f, "super", "uses");
    }
  }

  // 頭を1フレーム進める
  function updateHead(state, f) {
    const h = f.head;
    if (!h) return;
    const hs = headSpec(f);
    const g = toStats(f.charId).gravity;
    const lim = headLimits(f);
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    const fall = () => {
      if (h.y < restY()) {
        h.vy += g;
        h.y = Math.min(restY(), h.y + h.vy);
      }
      if (h.y >= restY()) {
        h.y = restY();
        h.vy = 0;
      }
    };
    if (h.state === "roll") {
      h.x += h.vx;
      h.travel += Math.abs(h.vx);
      let stop = h.travel >= hs.rollDistance * S;
      // 当たった（ガードされた）あとは、相手の背中の後ろで止まる
      if (h.stopX !== null && (h.x - h.stopX) * Math.sign(h.vx) >= 0) {
        h.x = h.stopX;
        stop = true;
      }
      if (h.x <= lim.min || h.x >= lim.max) {
        h.x = Math.max(lim.min, Math.min(lim.max, h.x));
        stop = true;
      }
      if (stop) {
        h.state = "rest";
        h.vx = 0;
        h.hit = false;
        if (h.queued === "bite") startBite(f, opp);
      }
    } else if (h.state === "bite") {
      h.x += h.vx;
      h.y = Math.min(restY(), h.y + h.vy);
      h.travel += Math.hypot(h.vx, h.vy);
      if (h.travel >= hs.biteRange * S || h.x <= lim.min || h.x >= lim.max) endHeadAttack(h, hs.biteRecover);
    } else if (h.state === "hop") {
      // 体の真上を越えたら横には進まない
      if (h.vx && Math.sign(f.x - h.x) !== Math.sign(h.vx)) h.vx = 0;
      h.x += h.vx;
      h.vy += g;
      h.y += h.vy;
      if (h.y >= restY()) {
        h.y = restY();
        h.vy = 0;
        h.vx = 0;
        h.state = "recover";
        h.timer = hs.hopRecover;
        h.hit = false;
      }
    } else if (h.state === "recover" || h.state === "stunned") {
      h.x += h.vx;
      h.vx = Math.trunc((h.vx * 4) / 5);
      fall();
      h.timer -= 1;
      if (h.timer <= 0) {
        h.state = "rest";
        h.vx = 0;
      }
    } else if (h.state === "rest") {
      fall();
    } else if (h.state === "super") {
      const p = state.projectiles.find((q) => q.headSuper && q.owner === state.fighters.indexOf(f));
      // ムクロ本人の方へ進む大口が本人に着いたら、そこで終わる
      const reached = p && h.toBody && (f.x - p.x) * p.vx <= 0;
      if (p && !reached && p.x > lim.min && p.x < lim.max) {
        h.x = p.x;
      } else if (h.toBody) {
        // 噛み終わったら、頭はムクロ本人の体に戻る
        if (p) p.dead = true;
        f.head = null;
        state.effects.push({ kind: "block", x: f.x / S, y: f.y / S - fighterHeight(f), life: 10 });
        return;
      } else {
        // 噛みつき終わった（画面の端に着いた）ら、その場に落ちて少し動けない
        if (p) p.dead = true;
        h.x = Math.max(lim.min, Math.min(lim.max, p ? p.x : h.x));
        h.y = restY();
        h.state = "recover";
        h.timer = hs.biteRecover;
      }
    }
    h.x = Math.max(lim.min, Math.min(lim.max, h.x));
    // 拾う：ムクロ本人が、地面にある頭に重なったら体に戻る
    if (HEAD_PICKABLE.includes(h.state) && h.y >= restY() - 10 * S && f.pose !== POSE.THROWN && f.y >= (C.GROUND_Y - 40) * S) {
      const reach = (CHARACTERS[f.charId].width / 2 + hs.pickup) * S;
      if (Math.abs(f.x - h.x) <= reach) {
        f.head = null;
        state.effects.push({ kind: "block", x: f.x / S, y: f.y / S - fighterHeight(f), life: 10 });
      }
    }
  }

  // 噛みつき・跳ね戻りが終わったら、その場に落ちて少し動けない
  function endHeadAttack(h, recover) {
    h.state = "recover";
    h.timer = recover;
    h.vx = 0;
    h.vy = 0;
    h.hit = false;
  }

  // 頭の攻撃が当たった（ガードされた）。硬直差はムクロ本人が動けるようになったときから数える
  //   wait＝これより短くしない（頭転がしは、頭が相手の背中の後ろで止まるまでのフレーム数から数える）
  function applyHeadHit(state, att, def, name, box, body, wait = 0) {
    const m0 = CHARACTERS[att.charId].moves[name];
    const bodyLeft = Math.max(wait, att.move === name ? Math.max(0, moveTotal(m0) - att.moveFrame) : 0);
    const m = { ...m0, startup: 1, active: 1, recovery: bodyLeft, projectile: {} };
    const proj = { move: name, hitsLeft: 1, vx: 0 };
    applyHit(state, att, def, m, box, body, proj, name);
  }

  // 頭の攻撃と、頭への攻撃を調べる（体どうしの当たりのあと）
  function checkHeadHits(state) {
    for (let i = 0; i < 2; i++) {
      const att = state.fighters[i];
      const def = state.fighters[1 - i];
      const h = att.head;
      if (!h) continue;
      const hs = headSpec(att);
      // 頭の攻撃
      const box = headHitbox(att);
      const body = box && touching(box, def);
      if (body) {
        const name = h.state === "roll" ? "special" : h.state === "bite" ? "headBite" : "headHop";
        h.hit = true;
        let wait = 0;
        if (h.state === "roll") {
          // 頭転がしは止まらずに相手の足の下をすり抜け（速く転がる）、背中の後ろで止まる。
          // 相手ののけぞり・ガード硬直は、頭が止まってから数える（止まった頭からすぐ噛みつけば、続けてガードさせられる）
          const dir = Math.sign(h.vx) || att.facing;
          const lim = headLimits(att);
          const stop = def.x + dir * (CHARACTERS[def.charId].width / 2 + hs.behind + hs.size / 2) * S;
          h.stopX = Math.max(lim.min, Math.min(lim.max, stop));
          h.vx = dir * hs.rollSpeed * hs.passBoost * S;
          wait = Math.ceil(Math.abs(h.stopX - h.x) / Math.abs(h.vx));
        }
        applyHeadHit(state, att, def, name, box, body, wait);
        if (h.state === "bite") endHeadAttack(h, hs.biteRecover);
      }
      // 相手の攻撃・飛び道具が頭に当たったら、頭は転がって動けなくなる
      const hb = headHurtbox(att);
      if (!hb) continue;
      const strike = hitbox(def);
      let hitBy = strike && overlap(strike, hb) ? { x: def.x } : null;
      if (hitBy) def.moveHit = true;
      if (!hitBy) {
        const p = state.projectiles.find((q) => q.owner === 1 - i && !q.dead && overlap(projectileBox(q), hb));
        if (p) {
          if (!p.strong) p.dead = true;
          hitBy = { x: p.x - p.vx };
        }
      }
      if (hitBy) {
        const dir = Math.sign(h.x - hitBy.x) || -att.facing;
        h.state = "stunned";
        h.timer = hs.stunFrames;
        h.queued = null;
        h.vx = Math.round((dir * hs.knockback * S) / 5);
        state.hitstop = Math.max(state.hitstop, BATTLE.hitstopBlock);
        state.effects.push({ kind: "hit", x: h.x / S, y: h.y / S - hs.size / 2, life: 14 });
        state.effects.push({ kind: "text", text: "頭が転がった！", x: h.x / S, y: h.y / S - 70, life: 45 });
      }
    }
  }


  // ---- カゲ（影潜り・分身） ----

  // 必殺技を出す。S＋O の技が影潜り（カゲ）なら、技ではなく潜り始める
  function startSpecialMove(state, f, name, chain = false) {
    if (name === "crouchSpecial" && CHARACTERS[f.charId].shadowDive) startDive(f);
    else startMove(state, f, name, chain);
  }

  // 影潜りを始める：地面の影に潜る（潜り始めの少しあとから無敵）
  function startDive(f) {
    f.move = null;
    f.buffer = null;
    f.charging = false;
    f.action = POSE.SHADOW;
    f.pose = POSE.SHADOW;
    f.dive = { t: 0, release: null };
    f.vx = 0;
    f.crouching = true;
  }

  // 影潜りを1フレーム進める。
  //   O を離したら朧月で飛び出し、S を離したら攻撃せずに出る（潜り始めの間に離したら、潜り終わってから）。
  //   潜っている間は左右のキーで動ける（相手もすり抜ける）。長く潜りすぎたら自動で朧月
  function updateDive(state, f, input) {
    const sd = CHARACTERS[f.charId].shadowDive;
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    const d = f.dive;
    d.t += 1;
    if (f.buffer !== "super") f.buffer = null; // 潜っている間に押した攻撃は出さない
    if (!d.release) {
      if (!isDown(input, BUTTON.SPECIAL)) d.release = "attack";
      else if (!isDown(input, BUTTON.DOWN)) d.release = "exit";
      else if (d.t >= sd.sink + sd.maxFrames) d.release = "attack";
    }
    if (d.t < sd.sink) {
      f.vx = 0;
      return;
    }
    if (d.release) {
      // 出るときは相手の方を向く
      f.facing = Math.sign(opp.x - f.x) || f.facing;
      f.action = null;
      f.dive = null;
      f.crouching = false;
      if (d.release === "attack") startMove(state, f, "crouchSpecial");
      else startRecovery(f, sd.emerge, false);
      return;
    }
    const right = isDown(input, BUTTON.RIGHT);
    const left = isDown(input, BUTTON.LEFT);
    const dir = right && !left ? 1 : left && !right ? -1 : 0;
    f.vx = dir * Math.round(sd.speed * S);
    f.facing = Math.sign(opp.x - f.x) || f.facing;
  }

  // ---- 技の途中で消えて、別の場所に現れる（ゲンマの影渡り・空渡り・影落とし） ----
  // 消えている最中か（行き先を決めた次のフレームから、現れるフレームまで。攻撃も投げも当たらない）
  function vanished(f) {
    const m = moveData(f);
    return !!(m && m.teleport && f.moveFrame > m.teleport.mark && f.moveFrame <= m.teleport.at);
  }
  // 現れる場所。高すぎる所には現れない（地面から TELEPORT_TOP ピクセルまで）
  const TELEPORT_TOP = 330;
  function teleportTarget(state, f, t) {
    const opp = state.fighters[1 - state.fighters.indexOf(f)];
    const dir = Math.sign(opp.x - f.x) || f.facing;
    const gap = ((CHARACTERS[f.charId].width + CHARACTERS[opp.charId].width) / 2 + 6) * S;
    const ground = C.GROUND_Y * S;
    const top = ground - TELEPORT_TOP * S;
    let { x, y, facing } = f;
    if (t.to === "front") [x, y, facing] = [opp.x - dir * gap, ground, dir];
    else if (t.to === "back") [x, y, facing] = [opp.x + dir * gap, ground, -dir];
    else if (t.to === "above") [x, y, facing] = [opp.x, Math.max(top, opp.y - (fighterHeight(opp) + 50) * S), dir];
    else if (t.to === "airForward") x = f.x + f.facing * 170 * S;
    else if (t.to === "airUp") y = Math.max(top, f.y - 110 * S);
    else if (t.to === "ground") [x, y] = [f.x + f.facing * (t.dx || 0) * S, ground];
    const lim = stageLimits(f);
    return { x: Math.max(lim.min, Math.min(lim.max, x)), y, facing };
  }
  // mark フレーム目に行き先を決めて門を見せ、at フレーム目にそこへ現れる
  function updateTeleport(state, f, m) {
    const t = m.teleport;
    if (!t) return;
    const side = state.fighters.indexOf(f);
    const mirror = side === 1 && state.fighters[0].charId === f.charId;
    if (f.moveFrame === t.mark) {
      f.warpTo = teleportTarget(state, f, t);
      state.effects.push({ kind: "portal", charId: f.charId, mirror, x: f.x / S, y: f.y / S - 80, h: 150, life: 10 });
      state.effects.push({ kind: "portal", charId: f.charId, mirror, x: f.warpTo.x / S, y: f.warpTo.y / S - 80, h: 150, life: t.at - t.mark + 6 });
    }
    if (f.moveFrame !== t.at || !f.warpTo) return;
    const to = f.warpTo;
    f.warpTo = null;
    f.x = to.x;
    f.y = to.y;
    f.facing = to.facing;
    f.vx = 0;
    f.vy = 0;
    f.pushVx = 0;
    f.inertia = 0;
    if (to.y < C.GROUND_Y * S) {
      f.onGround = false;
      f.crouching = false;
    } else if (!f.onGround) {
      // 空中から地面に現れた（影落とし）：技は終わり、着地の硬直
      f.onGround = true;
      f.move = null;
      f.landingTimer = m.landingLag || 0;
      f.pose = POSE.LANDING;
      f.airAttackUsed = false;
      f.airLights = 0;
      f.airSpecialUsed = false;
      f.floating = false;
      f.floatLeft = 0;
    }
  }

  // 斜め下へ飛び込んでいる最中か（カゲの影落ち。重力を受けない）
  function diving(f) {
    const m = moveData(f);
    return !!(m && m.dive && f.moveFrame >= m.startup && !f.onGround);
  }

  // 分身を出す：相手を挟んで反対側（今の影と相手の距離と同じだけ後ろ）。画面の外になるときは画面の外に出る
  function spawnClone(state, f, opp) {
    const i = state.fighters.indexOf(f);
    const x = mirrorX(f, opp);
    f.clone = {
      cloneOf: i,
      charId: f.charId,
      x,
      y: C.GROUND_Y * S,
      vy: 0,
      facing: -f.facing,
      onGround: true,
      pose: POSE.STAND,
      crouching: false,
      move: null,
      moveFrame: 0,
      moveHit: false,
      lastMove: null,
      lastFrame: 0,
      action: null,
      actionTimer: 0,
      dive: null,
      head: null,
      grab: null,
      floating: false,
      gauge: 0, // 分身の攻撃で溜まったゲージ（影のゲージにはならない）
      pushVx: 0,
      timer: CHARACTERS[f.charId].clone.frames,
    };
    f.swapCool = 0;
    state.effects.push({ kind: "smoke", x: x / S, y: C.GROUND_Y - CHARACTERS[f.charId].height / 2, owner: i, life: 20 });
  }

  // 分身が動ける範囲：画面の外にも出られる（画面の両側に画面1つ分まで）
  function cloneLimits(c) {
    const lim = stageLimits(c);
    return { min: lim.min - C.STAGE_WIDTH * S, max: lim.max + C.STAGE_WIDTH * S };
  }
  function clampClone(c) {
    const { min, max } = cloneLimits(c);
    if (c.x < min) c.x = min;
    if (c.x > max) c.x = max;
  }
  // 分身が画面の外にいるか（体の真ん中が、本人の動ける範囲の外）
  function cloneOffscreen(c) {
    const lim = stageLimits(c);
    return c.x < lim.min || c.x > lim.max;
  }

  // 分身と相手の体が重ならない距離
  function cloneGap(c, opp) {
    return ((CHARACTERS[c.charId].width + CHARACTERS[opp.charId].width) / 2) * S;
  }

  // 分身の位置：いつも相手をはさんで影の鏡写し（影－相手－分身で、影と相手の距離と相手と分身の距離が同じ）
  function mirrorX(f, opp) {
    const { min, max } = cloneLimits(f);
    return Math.max(min, Math.min(max, 2 * opp.x - f.x));
  }

  // 分身を消す
  function vanishClone(state, f) {
    const c = f.clone;
    if (!c) return;
    state.effects.push({ kind: "smoke", x: c.x / S, y: c.y / S - fighterHeight(c) / 2, owner: c.cloneOf, life: 20 });
    f.clone = null;
  }

  // 影と分身の位置を入れ替える。技の進み具合はそのまま（両方とも同じ行動をしているので途切れない）
  // 分身が画面の外にいるときは、影は分身の側の画面端に行き、分身は相手をはさんで反対側（そのときの影と相手の距離）に行く
  function swapClone(state, f) {
    const c = f.clone;
    const i = state.fighters.indexOf(f);
    const opp = state.fighters[1 - i];
    if (cloneOffscreen(c)) {
      const lim = stageLimits(f);
      const side = Math.sign(c.x - opp.x) || f.facing; // 分身が相手のどちら側にいるか
      f.x = side > 0 ? lim.max : lim.min;
      // 相手が端にいて影が重なるなら、相手を内側へ押し出す（影が相手の後ろに回る）
      const gap = cloneGap(f, opp);
      if (Math.sign(f.x - opp.x) !== side || Math.abs(f.x - opp.x) < gap) {
        opp.x = f.x - side * gap;
        clampToStage(opp);
      }
      c.x = opp.x - (f.x - opp.x);
      clampClone(c);
    } else {
      const x = f.x;
      f.x = c.x;
      c.x = x;
    }
    f.facing = Math.sign(opp.x - f.x) || f.facing;
    c.facing = Math.sign(opp.x - c.x) || c.facing;
    f.swapCool = CHARACTERS[f.charId].clone.swapCooldown;
    state.effects.push({ kind: "swap", x1: c.x / S, x2: f.x / S, y: f.y / S - fighterHeight(f) / 2, owner: i, life: 14 });
  }

  // 分身を1フレーム進める（影が動いたあと）
  //   ・位置と向きは、いつも相手をはさんだ影の鏡写し（影－相手－分身の距離が同じ）
  //   ・影が自分で動ける（技・歩き・ジャンプ・影潜りなど）なら、同じ行動をする
  //   ・影が攻撃を受けている・ガードしている・倒れている・投げている間は、立って待つ
  function updateClone(state, f, opp) {
    const c = f.clone;
    if (!c) return;
    c.timer -= 1;
    if (c.timer <= 0) {
      vanishClone(state, f);
      return;
    }
    const busy = f.stun > 0 || !!f.grab || BUSY_POSES.has(f.pose) || f.pose === POSE.THROW;
    if (busy) {
      c.move = null;
      c.action = null;
      c.dive = null;
      c.crouching = false;
      if (!c.onGround) {
        c.vy += toStats(c.charId).gravity;
        c.y += c.vy;
        if (c.y >= C.GROUND_Y * S) {
          c.y = C.GROUND_Y * S;
          c.vy = 0;
          c.onGround = true;
        }
      }
      c.pose = c.onGround ? POSE.STAND : POSE.JUMP;
      c.lastMove = null;
    } else {
      if (f.move !== c.lastMove || f.moveFrame < c.lastFrame) c.moveHit = false;
      c.lastMove = f.move;
      c.lastFrame = f.moveFrame;
      c.pose = f.pose;
      c.move = f.move;
      c.moveFrame = f.moveFrame;
      c.crouching = f.crouching;
      c.action = f.action;
      c.actionTimer = f.actionTimer;
      c.dive = f.dive ? { ...f.dive } : null;
      c.onGround = f.onGround;
      c.y = f.y;
      c.vy = f.vy;
    }
    // 位置と向きは、相手をはさんだ影の鏡写し（影が動いても相手が動いても、影－相手－分身の距離はいつも同じ）
    c.x = mirrorX(f, opp);
    c.facing = -f.facing;
    c.pushVx = 0;
    // 飛び道具も同じ時に撃つ（分身の飛び道具は画面に1つまで）。向きを決めてから撃つ
    if (!busy) {
      const m = moveData(c);
      if (m && m.projectile && c.moveFrame === m.startup && !state.projectiles.some((p) => p.clone && p.owner === c.cloneOf)) spawnProjectile(state, c, m);
    }
  }

  // 分身の技：ダメージだけ影の damageRate %
  function cloneMove(charId, name) {
    const m = CHARACTERS[charId].moves[name];
    const rate = (CHARACTERS[charId].clone || BATTLE.echo).damageRate;
    const cut = (n) => Math.floor((n * rate) / 100);
    return { ...m, damage: cut(m.damage), ...(m.hits ? { hits: m.hits.map((h) => ({ ...h, damage: cut(h.damage) })) } : {}) };
  }

  // 分身の飛び道具を撃った者（分身が消えていても当たるように、飛び道具から作る）
  function cloneShooter(state, p) {
    const owner = state.fighters[p.owner];
    return { cloneOf: p.owner, charId: owner.charId, facing: p.facing, x: p.x, y: p.y, vy: 0, onGround: true, gauge: 0, pushVx: 0, move: p.move, moveFrame: 0 };
  }

  // 相手の攻撃・飛び道具が分身に当たったら、分身は消える（1発で消える）
  function checkCloneHurt(state) {
    for (let i = 0; i < 2; i++) {
      const owner = state.fighters[i];
      const c = owner.clone;
      if (!c) continue;
      const opp = state.fighters[1 - i];
      const hbs = hurtboxes(c);
      if (!hbs.length) continue;
      let hit = false;
      const strike = hitbox(opp);
      if (strike && hbs.some((b) => overlap(strike, b))) {
        opp.moveHit = true;
        hit = true;
      }
      if (!hit) {
        const p = state.projectiles.find((q) => q.owner === 1 - i && !q.dead && hbs.some((b) => overlap(projectileBox(q), b)));
        if (p) {
          if (!p.strong) p.dead = true;
          hit = true;
        }
      }
      if (hit) {
        state.hitstop = Math.max(state.hitstop, BATTLE.hitstopBlock);
        state.effects.push({ kind: "hit", x: c.x / S, y: c.y / S - fighterHeight(c) / 2, life: 14 });
        vanishClone(state, owner);
      }
    }
  }

  // 飛び道具を進める。画面の外に出たら消える。飛び道具同士がぶつかったら両方消える
  function moveProjectiles(state) {
    for (const p of state.projectiles) {
      if (p.homing && p.age > 0) {
        // ホーミング：相手の体の真ん中の高さに向かって、上下の速さを少しずつ変える（相手を通り過ぎたら変えない）
        const target = state.fighters[1 - p.owner];
        // 出てすぐ、相手が門より内側（弾の後ろ）にいたら、向きを反対に変えて内側へ飛ぶ（1回だけ）
        const h = p.homing;
        if (h.turnBack && !p.turned && !p.turning && p.age <= h.turnBackFrames && (target.x - p.x) * p.facing < -(p.w / 2) * S) p.turning = true;
        if (p.turning) {
          const wantVx = -p.facing * p.speed;
          p.vx = wantVx > p.vx ? Math.min(wantVx, p.vx + h.turnBack) : Math.max(wantVx, p.vx - h.turnBack);
          if (p.vx === wantVx) {
            p.turning = false;
            p.turned = true;
            p.facing = -p.facing;
          }
        }
        const ahead = Math.sign(target.x - p.x) === Math.sign(p.vx);
        if (ahead) {
          const ty = target.y - (fighterHeight(target) / 2) * S;
          const want = Math.max(-p.homing.max, Math.min(p.homing.max, ty - p.y));
          if (p.vy < want) p.vy = Math.min(want, p.vy + p.homing.turn);
          else if (p.vy > want) p.vy = Math.max(want, p.vy - p.homing.turn);
        }
      }
      if (p.latch !== undefined) {
        // 大口（ムクロ）：一度当たったら（ガードされても）すり抜けず、相手にくっついたまま噛み続ける
        p.x = state.fighters[1 - p.owner].x + p.latch;
      } else if (p.age > 0) {
        // 出た瞬間のフレームは動かない（目の前の相手にはすぐ当たる）
        p.x += p.vx;
        p.y += p.vy;
      }
      p.age += 1;
      if (p.cooldown > 0) p.cooldown -= 1;
      // 時間で消える飛び道具（呪縛陣の罠）
      if (p.life !== undefined && (p.life -= 1) <= 0) p.dead = true;
      // 地面に着いたら消える
      if (p.y - (p.h / 2) * S > C.GROUND_Y * S) {
        p.dead = true;
      } else if (p.vy > 0 && p.y + (p.h / 2) * S >= C.GROUND_Y * S) {
        p.dead = true;
        state.effects.push({ kind: "block", x: p.x / S, y: C.GROUND_Y - 6, life: 12 });
      }
    }
    const list = state.projectiles;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].owner !== list[j].owner && !list[i].dead && !list[j].dead && !list[i].trap && !list[j].trap && overlap(projectileBox(list[i]), projectileBox(list[j]))) {
          // 何回も当たる飛び道具（冥府球）は相手の飛び道具を消して、自分は残る
          list[i].dead = !list[i].strong || list[j].strong;
          list[j].dead = !list[j].strong || list[i].strong;
          state.effects.push({ kind: "block", x: (list[i].x + list[j].x) / 2 / S, y: list[i].y / S, life: 12 });
        }
      }
    }
    // 分身の飛び道具は画面の外から飛んでくることがあるので、画面の外でも画面の方へ向かっている間は消さない
    const inside = (p) => p.x > -50 * S && p.x < (C.STAGE_WIDTH + 50) * S;
    const coming = (p) => p.clone && Math.abs(p.x - (C.STAGE_WIDTH / 2) * S) < C.STAGE_WIDTH * 2 * S && (p.x < 0 ? p.vx > 0 : p.vx < 0);
    state.projectiles = list.filter((p) => !p.dead && (inside(p) || coming(p)));
  }

  // 影縫い範囲：技を出してから当たる時間が終わるまで、当たる範囲を少し広げた四角。それ以外は null
  function shadowStitchBox(f) {
    const m = moveData(f);
    if (!m || !m.hitbox || m.kind === "throw" || f.moveHit || f.moveFrame >= m.startup + m.active) return null;
    const h = m.hitbox;
    const x = f.x / S;
    const y = f.y / S;
    const a = x + (h.x1 - BATTLE.shadowStitchX) * f.facing;
    const b = x + (h.x2 + BATTLE.shadowStitchX) * f.facing;
    return {
      left: Math.min(a, b),
      right: Math.max(a, b),
      top: y - h.y2 - BATTLE.shadowStitchY,
      bottom: y - h.y1 + BATTLE.shadowStitchY,
    };
  }

  function overlap(a, b) {
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  }

  // 守る側がこの技をガードできるか
  // しゃがみでしか防げない（"low"）か、立ちでしか防げない（"high"）か。どちらでもなければ null
  const guardHeight = (m) => (m.guard === "low" ? "low" : m.guard === "high" || m.guard === "air" ? "high" : null);
  function canBlock(def, m, att = null, proj = null) {
    if (m.unblockable) return false; // ガードできない技（ゴウの四股踏み・大）
    // 暗転する前からガードを押していないとガードできないゲージ技
    if (!proj && att && m.guardBeforeFreeze && att.move === "super" && !att.superGuardable) return false;
    // 空中ガード（4ボタンのキャラだけ）：攻撃の来る方と反対を押していれば、跳んでいる間も防げる。空中ガードできない技がある
    if (!def.onGround) {
      if (!att || !fourButtons(def) || m.airBlock === false || !(isFree(def) || def.pose === POSE.BLOCK)) return false;
      // 真上・真下から来る球（横の速さ0）は、球のいる方と反対を押す（何も押さなくても防げてしまわないように）
      const away = proj ? Math.sign(proj.vx) || Math.sign(def.x - proj.x) || -def.facing : Math.sign(def.x - att.x) || -def.facing;
      return def.holdX !== 0 && def.holdX === away;
    }
    // 自分で動ける地上の状態か、すでにガード中でないとガードできない
    const ready = def.onGround && ((isFree(def) && def.landingTimer === 0) || def.pose === POSE.BLOCK);
    if (!ready || !def.holdBack) return false;
    // 影重ね：本人と影の下段と中段がほとんど同時に来たら、しゃがみと立ちを替えるのが間に合わない
    if (def.guardAge < BATTLE.echo.mixup && guardHeight(m) && guardHeight(m) !== def.guardKind && att && (att.echo || isEcho(att))) return false;
    // ver 0.17.0 の調整（BATTLE.trapMid）：罠（ゲンマの呪縛陣）は下段ではなく、立ち・しゃがみどちらでも防げる
    if (BATTLE.trapMid && m.projectile && m.projectile.trap) return true;
    if (m.guard === "low") return def.holdDown; // 下段はしゃがみガードだけ
    if (m.guard === "air" || m.guard === "high") return !def.holdDown; // 空中攻撃と中段技は立ちガードだけ
    return true;
  }

  // 攻めた側があと何フレーム動けないか（地上技だけ）
  function attackerRemaining(att, m) {
    return moveTotal(m) - att.moveFrame;
  }

  // 空中にいるキャラが、あと何フレームで着地するか
  function framesUntilLanding(f) {
    // 斜め下へ飛び込んでいる間（カゲの影落ち）は同じ速さで落ちる
    if (diving(f) && f.vy > 0) return Math.ceil((C.GROUND_Y * S - f.y) / f.vy);
    const g = toStats(f.charId).gravity;
    let y = f.y;
    let vy = f.vy;
    let n = 0;
    while (y < C.GROUND_Y * S) {
      vy += g;
      y += vy;
      n += 1;
    }
    return n;
  }

  // 連続技のn発目のダメージの割合（%）
  // down＝投げ・キャンセルの分の補正（%）
  function comboRate(n, down = 0) {
    return Math.max(100 - BATTLE.comboScaleStep * (n - 1) - down, BATTLE.comboScaleMin);
  }

  // コンボ補正をかけたダメージを与える。n発目は 100% − 10%×(n−1)（最低10%）
  function dealDamage(state, att, def, amount, punish = false, name = null) {
    if (punish && def.combo === 0) {
      amount = Math.floor((amount * BATTLE.backstepPunishRate) / 100);
      state.effects.push({ kind: "text", text: "隙狩り！", x: def.x / S, y: def.y / S - 190, life: 45 });
    }
    def.combo += 1;
    // 踏み込みのキャンセルから出した技（投げも）が1発目なら、補正が forwardDash.cancelScale %から始まる（金剛中はなし）
    const fd = CHARACTERS[att.charId] && CHARACTERS[att.charId].forwardDash;
    if (def.combo === 1 && fd && fd.cancelScale && att.stepCancelMove && att.stepCancelMove === name && !(att.kongo > 0)) def.scaleDown += 100 - fd.cancelScale;
    let rate = comboRate(def.combo, def.scaleDown);
    const mv = CHARACTERS[att.charId].moves[name];
    if (mv && mv.hits) {
      // 何回も当たるゲージ技：1発目で割合を決めて、最後まで同じ。minRate より下がらない
      if (!att.superRate) att.superRate = Math.max(rate, mv.minRate);
      rate = att.superRate;
    }
    const dmg = Math.floor((amount * rate) / 100);
    const before = def.health;
    // トレーニングでは体力が1より下に減らない（0になると「体力0の相手はどの技でもダウン」の決まりにかかってしまう）
    def.health = Math.max(state.training ? Math.min(1, before) : 0, def.health - dmg);
    def.comboDamage += dmg;
    gaugeForDamage(state, att, def, before - def.health, name);
    state.comboInfo[sideOf(state, att)] = { hits: def.combo, damage: def.comboDamage, timer: 90 };
    return before - def.health; // 実際に減った体力（記録用。体力が0より下には減らない）
  }

  // 掴んでいる最中に攻撃を受けたら、掴んでいた相手を放す
  function releaseGrab(state, f) {
    if (!f.grab) return;
    f.grab = null;
    f.gaugeAct = null;
    const other = state.fighters[1 - state.fighters.indexOf(f)];
    // 後ろ投げで持ち上げている途中なら、空中から落ちる
    if (other.y < C.GROUND_Y * S) other.onGround = false;
    if (other.pose === POSE.THROWN) other.pose = other.onGround ? POSE.STAND : POSE.JUMP;
  }

  // 当たった瞬間に止まる時間。4ボタンのキャラの技は長めで、強い技ほど長い
  function hitstopOf(charId, name, blocked) {
    if (CHARACTERS[charId].buttons !== 4) return blocked ? BATTLE.hitstopBlock : BATTLE.hitstopHit;
    const h = BATTLE.hitstop4;
    if (SUPERS4.includes(name)) return h.hitSpecial;
    if (CHARACTERS[charId].moves[name].kind === "special") return blocked ? h.blockSpecial : h.hitSpecial;
    return (blocked ? h.block : h.hit)[strengthOf(name)];
  }

  // カウンターヒットになる状態か：技を出し始めてから、当たる時間が終わるまで
  function counterable(f) {
    const m = moveData(f);
    return !!m && f.combo === 0 && !f.grab && f.moveFrame < m.startup + m.active;
  }

  // 当たった・ガードされたときの処理。
  // proj＝飛び道具が当たったとき。硬直の長さは「目の前で当てたとき」と同じにする（離れて当てるほど攻めた側が有利）
  // name＝当たった技の名前（記録用。相打ちで先に処理した当たりが技を止めても、正しい名前で数える）
  // counter＝相手が技を出している最中に当たったか（カウンターヒット）
  function applyHit(state, att, def, m, box, body, proj = null, name = proj ? proj.move : att.move, counter = false) {
    const air = m.recovery === null;
    const blocked = canBlock(def, m, att, proj);
    const moveName = name;
    const multi = proj && m.projectile.multi;
    // 何回も当たる飛び道具は、1つの飛び道具で1回だけ数える（命中率が100%を超えないように）
    if (!multi || proj.hitsLeft === multi.hits) record(state, att, moveName, blocked ? "blocks" : "hits");
    if (!proj) {
      att.moveHit = true;
      att.moveLanded = !blocked;
    }
    if (proj) proj.hitsLeft -= 1;
    if (proj && proj.headSuper && proj.latch === undefined) proj.latch = proj.x - def.x;
    if (multi) proj.cooldown = multi.interval;
    // 何回も当たる飛び道具は、最後の1発より前はダウンさせず、押す距離も小さい
    const midMulti = multi && proj.hitsLeft > 0;
    // 影重ねの影の攻撃か：止まる時間を短くし、相手の硬直は本人が作った分より短くしない
    const echo = isEcho(att);
    const oldStun = def.pose === POSE.HIT || def.pose === POSE.BLOCK ? def.stun : 0;
    // 何回も当たるゲージ技（ソウマ）の、最後より前の1発か
    const midSuper = !!m.hits && att.hitIndex < m.hits.length - 1;
    const power = m.hits ? m.hits[att.hitIndex].damage : m.damage;
    const hitAdv = midMulti ? multi.hitAdv : midSuper ? 0 : m.hitAdv;
    // ゲージガードは、ふつうのガードより大きく離れる
    const gg = blocked && gaugeGuarding(def);
    const ggRule = BATTLE.gaugeGuard;
    // 飛び道具のゲージガードは離れずに、硬直が短くなる（BATTLE.gaugeGuard.projectileStun）
    const pushPx = midMulti ? multi.push : midSuper ? 4 : gg && !(proj && ggRule.projectileStun) ? (m.push * BATTLE.gaugeGuard.push) / 100 + BATTLE.gaugeGuard.pushAdd : m.push;
    // のけぞり・ガード硬直の長さは、硬直差がそのとおりになるように決める。
    // 空中攻撃は「着地して着地硬直が終わるまで」を数え、低い所で当てたときに表どおりになる
    const base = proj
      ? air
        ? // 空中から撃った飛び道具：低い所で撃って、すぐ着地したときと同じに数える
          BATTLE.airHitLow + toStats(att.charId).landingLag
        : moveTotal(m) - m.startup
      : air
        ? // 空中攻撃：着地の airHitLow フレーム前より低い所で当てたら表どおりの有利。
          // それより高い所（上りや頂上）で当てると、早く当てた分だけ有利が減る
          Math.min(framesUntilLanding(att), BATTLE.airHitLow) + (m.landingLag || toStats(att.charId).landingLag)
        : attackerRemaining(att, m);
    const dir = att.facing;
    // 火花は当たる範囲と体が重なった所の真ん中に出す
    const fx = (Math.max(box.left, body.left) + Math.min(box.right, body.right)) / 2;
    const fy = (Math.max(box.top, body.top) + Math.min(box.bottom, body.bottom)) / 2;

    // 踏ん張り（ゴウの大張り手）：1発だけ受け止めて、技を止めずに出し続ける（ダメージは受ける。ゲージ技は受け止められない）
    if (!blocked && moveName !== "super" && m.kind !== "super" && armorActive(def)) {
      def.armorUsed = true;
      if (!def.onGround && def.kongo > 0) def.jumpArmorUsed = true;
      record(state, att, moveName, "damage", dealDamage(state, att, def, power, false, moveName));
      state.hitstop = Math.max(state.hitstop, BATTLE.hitstopHit);
      state.effects.push({ kind: "hit", x: fx, y: fy, life: 14 });
      state.effects.push({ kind: "text", text: "踏ん張り！", x: def.x / S, y: def.y / S - fighterHeight(def) - 30, life: 45 });
      if (!proj && !air) att.pushVx = (-dir * pushPx * S) / 5;
      return;
    }

    if (blocked) {
      def.pose = POSE.BLOCK;
      def.crouching = def.onGround && def.holdDown;
      if (def.onGround && guardHeight(m)) {
        def.guardKind = guardHeight(m);
        def.guardAge = 0;
      }
      // 最大までためた技は、ガードされたときの硬直差が変わる
      const blockAdv = !proj && fullCharge(att) && m.charge.full.blockAdv !== undefined ? m.charge.full.blockAdv : m.blockAdv;
      let stun = base + blockAdv;
      if (gg && proj && !midMulti) stun -= ggRule.projectileStun;
      // 昇りで出した空中弱・空中強は、ガードした側が先に動ける（次の空中攻撃や着地を対空で落とせる）。空中の必殺技・飛び道具はGGで返す
      if (BATTLE.riseLightStun && !proj && (moveName === "airLight" || (BATTLE.riseHeavyStun && moveName === "airHeavy")) && fourButtons(att) && def.onGround && att.moveRising) stun = Math.min(stun, BATTLE.riseLightStun);
      def.stun = Math.max(1, stun, echo ? oldStun : 0);
      def.vx = 0;
      if (!def.onGround) {
        // 空中ガード：少し浮き直して後ろへ離れる
        def.vx = dir * 2 * S;
        def.vy = Math.min(def.vy, -2 * S);
      }
      // ガードさせた側もゲージが少し溜まる（ゲージ技では溜まらない）
      addAttackGauge(att, (power * gaugeRule(att).blocked * 100) / CHARACTERS[def.charId].health, moveName);
      // ガードした側も溜まる。飛び道具（冥府球も）をガードしたときは、食らったときと同じだけ
      //   ゲージガードでは溜まらない
      if (!gg) addGauge(def, (power * (proj ? gaugeRule(def).guardedProjectile : gaugeRule(def).guarded) * 100) / CHARACTERS[def.charId].health);
      // 必殺技はガードされても少しだけ体力が減る（削り）
      //   ゲージガードなら減らない
      if ((m.kind === "special" || m.kind === "super") && !gg) {
        const chip = Math.min(Math.max(0, def.health - (state.training ? 1 : 0)), Math.floor((power * BATTLE.chipRate) / 100));
        def.health -= chip;
        record(state, att, moveName, "damage", chip);
      }
      state.hitstop = Math.max(state.hitstop, midSuper || (midMulti && fourButtons(att)) ? 4 : echo ? BATTLE.echo.hitstop : hitstopOf(att.charId, moveName, true));
      state.effects.push({ kind: "block", x: fx, y: fy, life: 12, gauge: gg });
    } else {
      const ch = counter && m.counter ? m.counter : null;
      const damage = ch ? Math.floor((m.damage * BATTLE.counterRate) / 100) : power;
      record(state, att, moveName, "damage", dealDamage(state, att, def, damage, backstepPunishable(def), moveName));
      const juggled = def.pose === POSE.LAUNCH; // 浮かされていたところに当たった（次の着地でダウン）
      // 闇柱・極で縛られている所に当たった。BATTLE.holdOnce なら、闇柱・極でも縛り直さない（あいだにRCを挟んだときだけ縛り直す）
      const reholdBlocked = !!def.hold && BATTLE.holdOnce && !def.hold.rc;
      const juggleLeft = juggled ? def.juggle - (echo ? 0 : 1) : 0; // このあとまだ何発当たるか
      // ver 0.17.0 の調整（BATTLE.airGroundDown）：1つの連続技の中で、地上にいるときに空中攻撃（空中の必殺技・空中から撃った飛び道具も）を
      // この回数受けたら、その1発でダウンする（低く浮くので追撃はできるが、同じ所に戻ってくり返すことはできない）
      if (def.combo === 1) def.airGroundHits = 0;
      let forcedDown = false;
      if (BATTLE.airGroundDown > 0 && air && def.onGround && !juggled && def.health > 0) {
        def.airGroundHits = (def.airGroundHits || 0) + 1;
        forcedDown = def.airGroundHits >= BATTLE.airGroundDown;
      }
      def.juggle = 0;
      def.glide = null;
      def.hold = null;
      def.inertia = 0;
      def.juggleTime = 999;
      def.slowFall = false;
      def.bounce = 0;
      def.downCut = 0;
      releaseGrab(state, def);
      def.move = null;
      def.action = null;
      def.dive = null;
      def.dizzy = false;
      def.landingTimer = 0;
      def.buffer = null; // 当たる前の入力は捨てる（のけぞり中に押したものは出る）
      state.hitstop = Math.max(state.hitstop, echo ? BATTLE.echo.hitstop : midSuper || (midMulti && fourButtons(att)) ? 5 : m.hits ? 22 : hitstopOf(att.charId, moveName, false) + (ch ? BATTLE.hitstop4.counter : 0));
      state.effects.push({ kind: "hit", x: fx, y: fy, life: 14, counter: !!ch });
      if (ch) state.effects.push({ kind: "text", text: "カウンター！", x: def.x / S, y: def.y / S - 190, life: 45, counter: true });
      if (midSuper && !def.onGround && def.health > 0) {
        // ゲージ技の途中の1発を空中で受けたら、次の1発も当たるように、その場に浮かせる
        def.pose = POSE.LAUNCH;
        def.juggle = 1;
        def.stun = 0;
        def.crouching = false;
        def.vy = -3 * S;
        def.vx = dir * 2 * S;
      } else if (m.blow && !midSuper) {
        // ゲージ技の最後の1発：大きく吹き飛ばしてダウン
        def.pose = POSE.LAUNCH;
        def.stun = 0;
        def.crouching = false;
        def.onGround = false;
        def.vy = -m.blow.up * S;
        def.vx = dir * m.blow.forward * S;
        tumble(att, def, m, dir, proj);
      } else if (ch && ch.float && def.health > 0) {
        // カウンターで浮かせる：落ちるまでにもう1発当たる
        def.pose = POSE.LAUNCH;
        def.juggle = 1;
        def.stun = 0;
        def.crouching = false;
        def.onGround = false;
        def.vy = -Math.round(ch.float * S);
        def.vx = Math.round(dir * 0.6 * S);
      } else if (juggled && juggleLeft > 0 && (moveName === "airLight" || moveName === "airMedium") && def.health > 0) {
        // 空中コンボの途中：両方とも少し浮き直して、次の技が届く所にとどまる
        def.pose = POSE.LAUNCH;
        def.juggle = juggleLeft;
        def.vy = -5 * S;
        att.vy = -5 * S;
        att.vx = dir * 2 * S;
        def.vx = dir * 2 * S;
      } else if (m.launch && !juggled && def.health > 0) {
        // 高く浮かせる（ソウマの天衝掌・極）。ジャンプで追いかけて空中コンボができる
        def.pose = POSE.LAUNCH;
        def.juggle = m.juggle;
        def.stun = 0;
        def.crouching = false;
        def.onGround = false;
        def.vy = -m.launch * S;
        def.vx = dir * S;
      } else if (!def.onGround && midMulti) {
        // 何回も当たる飛び道具（冥府球）を空中で受けたら、球の中に浮いたまま運ばれる（次の1発も当たる）
        def.pose = POSE.LAUNCH;
        def.stun = 0;
        def.crouching = false;
        def.vy = -multi.airLift * S;
        def.vx = proj.vx;
      } else if (!def.onGround && m.airHit === "stand" && !juggled && def.health > 0) {
        // 軽い技を空中で受けたら、立ったまま後ろへ落ちる
        def.pose = POSE.AIR_HIT;
        def.stun = 0;
        def.crouching = false;
        def.vy = -4 * S;
        def.vx = dir * 3 * S;
      } else if (!def.onGround) {
        // 空中で受けたら落ちてダウン
        def.pose = POSE.LAUNCH;
        def.stun = 0;
        def.crouching = false;
        def.vy = -5 * S;
        def.vx = dir * 2 * S;
        if (fourButtons(def) && m.airHit) tumble(att, def, m, dir, proj);
      } else if (def.health === 0 || ((hitAdv === "down" || forcedDown) && !(ch && ch.crumple))) {
        if (fourButtons(def) && m.airHit) {
          // すぐには倒れず、低く浮いてからダウンする
          def.pose = POSE.LAUNCH;
          def.stun = 0;
          def.crouching = false;
          def.onGround = false;
          def.vy = -(m.fall === "slow" ? BATTLE.tumble.slowUp : BATTLE.tumble.hopUp) * S;
          def.vx = dir * S;
          tumble(att, def, m, dir, proj);
          def.downCut = BATTLE.tumble.downCut - ((ch && ch.down) || 0);
        } else {
          knockDown(def);
          if (ch && ch.down) def.downTimer += ch.down;
        }
      } else if (m.bind && def.health > 0 && def.combo <= 1) {
        // 縛り（ゲンマの呪縛陣）：その場で長く動けない（連続技が入る）。連続技の途中で踏ませても縛らない（くり返せないように）
        def.pose = POSE.HIT;
        def.dizzy = true;
        def.crouching = false;
        def.stun = m.bind;
        def.vx = 0;
      } else if (ch && ch.crumple) {
        // カウンターでよろける：立ったまま長く動けない（連続技が入る）
        def.pose = POSE.HIT;
        def.dizzy = true;
        def.crouching = false;
        def.stun = Math.max(1, base + ch.crumple);
        def.vx = 0;
      } else {
        def.pose = POSE.HIT;
        def.stun = Math.max(1, base + hitAdv + ((ch && ch.adv) || 0), echo ? oldStun : 0);
        def.vx = 0;
      }
      // 闇柱・極（ゲンマ）：浮かせた相手を柱の中で縛り、そのあと地面へ叩き落とす
      if (m.hold && !reholdBlocked && def.pose === POSE.LAUNCH && def.health > 0) {
        def.hold = { left: m.hold.frames, rise: Math.round(m.hold.rise * S), slam: Math.round(m.hold.slam * S) };
        def.bounce = 0;
        def.slowFall = false;
        def.vx = 0;
      }
      if (!echo && startGlide(att, def, m, dir)) return;
    }

    // 押し返し。ガードされたときは両方が下がり、攻めた側の方が多く下がる（守った側 BLOCK_PUSH_DEF %、残りが攻めた側）。
    //   守った側が画面端で下がれなかった分は、攻めた側が下がる
    if (blocked) {
      if (!proj) {
        const push = pushPx * S;
        const limits = stageLimits(def);
        const room = dir === 1 ? limits.max - def.x : def.x - limits.min;
        let defPush = Math.min(Math.trunc((push * (gg ? ggRule.share : BLOCK_PUSH_DEF)) / 100), Math.max(0, room));
        if (gg && ggRule.both && !echo) {
          // ゲージガード：攻めた側が下がれない分は、守った側が下がる
          const al = stageLimits(att);
          const attRoom = Math.max(0, dir === 1 ? att.x - al.min : al.max - att.x);
          defPush = Math.min(Math.max(defPush, push - attRoom), Math.max(0, room));
        }
        const moves = def.onGround || (gg && ggRule.air); // 空中のゲージガードでも、守った側が下がる
        if (moves) def.pushVx = Math.trunc((dir * defPush) / 5);
        att.pushVx = Math.trunc((-dir * (push - (moves ? defPush : 0))) / 5);
      }
      // 何回も当たる飛び道具は、ガードしている相手を押し出していく
      else if (multi) def.pushVx = (Math.sign(proj.vx) * pushPx * S) / 5;
    } else if (def.onGround) {
      // 当たったときは相手を押す。相手が画面端なら、押せなかった分だけ自分が下がる
      const push = pushPx * S;
      const limits = stageLimits(def);
      const room = dir === 1 ? limits.max - def.x : def.x - limits.min;
      const defPush = Math.min(push, Math.max(0, room));
      def.pushVx = (dir * defPush) / 5;
      if (!air && !proj && defPush < push) att.pushVx = (-dir * (push - defPush)) / 5;
    }
  }

  // 当てた相手を運ぶ技（carry）・位置が入れ替わる技（swap）：両方の行き先を決めて、少しずつ動かす。それ以外の技は false
  function startGlide(att, def, m, dir) {
    if (!m.carry && !m.swap) return false;
    const gap = ((CHARACTERS[att.charId].width + CHARACTERS[def.charId].width) / 2 + 6) * S;
    const clamp = (f, x) => Math.max(stageLimits(f).min, Math.min(stageLimits(f).max, x));
    let attTo;
    let defTo;
    if (m.carry) {
      defTo = clamp(def, def.x + dir * m.carry.push * S);
      attTo = clamp(att, defTo - dir * gap);
      // 相手が端にいて運べないときに、自分が後ろへ引き戻されすぎないようにする
      if ((attTo - att.x) * dir < 0 && Math.abs(def.x - att.x) >= gap) attTo = att.x;
    } else {
      // 相手の向こう側へ抜ける。画面端で場所がなければ、相手を内側へ送る
      attTo = clamp(att, def.x + dir * gap);
      defTo = clamp(def, attTo - dir * gap);
    }
    att.glide = { t: 0, from: att.x, to: attTo };
    def.glide = { t: 0, from: def.x, to: defTo };
    for (const f of [att, def]) {
      f.vx = 0;
      f.pushVx = 0;
    }
    return true;
  }

  // 運ぶ・入れ替わる動きを1フレーム進める（はじめ速く、だんだんゆっくり）
  function updateGlide(f) {
    const g = f.glide;
    if (!g) return;
    g.t += 1;
    const left = 1 - g.t / BATTLE.glideFrames;
    f.x = Math.round(g.to + (g.from - g.to) * left * left);
    if (g.t >= BATTLE.glideFrames) f.glide = null;
  }

  // ガードされたとき、押し返しの距離のうち守った側が下がる割合（%）。残りは攻めた側が下がる
  const BLOCK_PUSH_DEF = 40;

  // ダウンする技を受けて浮いた相手に、少しの間だけ当たり判定を残す。
  //   残る時間は、当てた側がふつうに動けるようになってから最速の弱を出しても、ぎりぎり当たらない長さ。
  //   技の途中をキャンセルしたり、先に撃っておいた飛び道具が来れば当たる。1つの連続技で BATTLE.tumble.max 回まで
  function tumble(att, def, m, dir, proj) {
    const T = BATTLE.tumble;
    def.tumbles += 1;
    def.juggle = def.health > 0 && def.tumbles <= T.max ? 1 : 0;
    const busy = proj ? T.projectile : att.stun > 0 ? att.stun : m.recovery === null ? framesUntilLanding(att) + (m.landingLag || toStats(att.charId).landingLag) : attackerRemaining(att, m);
    def.juggleTime = Math.min(T.limit, busy + T.extra);
    def.slowFall = m.fall === "slow";
    def.bounce = def.slowFall ? 0 : 1;
    def.bounceVx = dir * S;
  }

  function knockDown(f) {
    f.pose = POSE.DOWN;
    f.hold = null;
    f.stun = 0;
    f.juggle = 0;
    f.crouching = false;
    f.vx = 0;
    f.downTimer = BATTLE.downFrames - f.downCut;
    f.downCut = 0;
    f.slowFall = false;
    f.bounce = 0;
    f.downFrame = 0;
  }

  // 両方の技（と飛び道具）の当たりを調べる。
  // 同時に当たったら強い方だけが当たる（弱と強なら強）。同じ強さなら両方当たる（相打ち）。
  // 打撃が先で、そのあと投げ。打撃を受けた側の投げは出ない（投げと攻撃が同時なら攻撃が勝つ）
  function checkHits(state) {
    checkBurst(state);
    const hits = [];
    // 地上の対空無敵の技には、空中の必殺技の無敵が効かない
    state.fighters.forEach((f, i) => (f.airSpecialBeaten = !f.onGround && isAirSpecial(f.charId, f.move) && beatsAirSpecials(state.fighters[1 - i])));
    for (let i = 0; i < 2; i++) {
      const att = state.fighters[i];
      const def = state.fighters[1 - i];
      const box = hitbox(att);
      // 地面を揺らす技は、地面にいる相手にだけ当たる（跳んだ瞬間から当たらない）
      if (box && (moveData(att).shockwave || moveData(att).groundOnly) && !def.onGround) continue; // 地面だけに当たる技（跳んだ相手には当たらない）
      const body = box && touching(box, def);
      // つかみ上げ（ゴウ）の出だしは、空中の相手の攻撃が当たらない
      if (body && !att.onGround && (airInvincible(def) || att.airSpecialBeaten)) continue;
      if (body) hits.push({ att, def, m: moveData(att), box, body, p: null, rank: hitRank(att.move), name: att.move });
      // 分身（カゲ）の攻撃：影の半分のダメージ
      const c = att.clone;
      const cbox = c && hitbox(c);
      const cbody = cbox && touching(cbox, def);
      if (cbody && !(!c.onGround && (airInvincible(def) || (isAirSpecial(c.charId, c.move) && beatsAirSpecials(def))))) hits.push({ att: c, def, m: cloneMove(c.charId, c.move), box: cbox, body: cbody, p: null, rank: hitRank(c.move), name: c.move });
      // 影重ねの影の攻撃
      const e = att.echo && att.echo.now;
      const ebox = e && echoBox(e, def);
      const ebody = ebox && touching(ebox, def);
      if (ebody && !(!e.onGround && airInvincible(def)) && !(isAirSpecial(e.charId, e.move) && beatsAirSpecials(def))) hits.push({ att: e, def, m: cloneMove(e.charId, e.move), box: ebox, body: ebody, p: null, rank: hitRank(e.move), name: e.move });
    }
    for (const p of state.projectiles) {
      const att = p.clone ? cloneShooter(state, p) : state.fighters[p.owner];
      const def = state.fighters[1 - p.owner];
      // 最大までためた突進拳・ゴウの踏み込みや大地落としの出だしは、飛び道具をすり抜ける（飛び道具は消えずにそのまま飛ぶ）
      if (projectileImmune(def)) continue;
      if (p.cooldown > 0) continue; // 何回も当たる飛び道具の、次に当たれるまで
      if (p.trap && !def.onGround) continue; // 罠（呪縛陣）は地面にいる相手にだけ当たる
      const box = projectileBox(p);
      // 空中から撃った球は、地上の対空無敵の技の体か当たる範囲に触れたら消える
      if (isAirSpecial(att.charId, p.move) && beatsAirSpecials(def)) {
        if ([launchBox(def), hitbox(def), grabBox(def)].some((b) => b && overlap(box, b))) {
          p.dead = true;
          state.effects.push({ kind: "block", x: p.x / S, y: p.y / S, life: 12 });
        }
        continue;
      }
      // 何回も当たる飛び道具は、空中でやられている相手（ふつうは攻撃が当たらない）にも当たり続ける
      const juggled = p.strong && def.pose === POSE.LAUNCH ? launchBox(def) : null;
      const body = touching(box, def) || (juggled && overlap(box, juggled) ? juggled : null);
      if (body) hits.push({ att, def, m: p.clone ? cloneMove(att.charId, p.move) : CHARACTERS[att.charId].moves[p.move], box, body, p, rank: hitRank(p.move), name: p.move });
    }
    // 両方が当てていたら、相手より弱い方の当たりは消す
    const best = [0, 1].map((i) => Math.max(-1, ...hits.filter((h) => sideOf(state, h.att) === i).map((h) => h.rank)));
    const win = hits.filter((h) => {
      const other = best[1 - sideOf(state, h.att)];
      return other < 0 || h.rank >= other;
    });
    // 相打ちでも両方をカウンターにできるように、当てる前に決めておく
    for (const h of win) h.counter = counterable(h.def);
    for (const h of win) {
      applyHit(state, h.att, h.def, h.m, h.box, h.body, h.p, h.name, h.counter);
      if (!h.p && isEcho(h.att)) state.fighters[h.att.cloneOf].echo.hit = h.att.echoKey;
      if (h.p && h.p.hitsLeft <= 0) h.p.dead = true;
    }
    checkCloneHurt(state);
    state.projectiles = state.projectiles.filter((p) => !p.dead);
    checkHeadHits(state);
    checkThrows(state);
  }

  // 投げられる状態か：地上にいて、のけぞり・ガード硬直・ダウン中・バックステップで下がっている最中・ジャンプの着地硬直中でない
  function throwable(f) {
    return f.onGround && f.stun === 0 && f.action !== POSE.BACKSTEP && !stepInvincible(f) && f.action !== POSE.WARP && f.pose !== POSE.LANDING && !f.grab && f.pose !== POSE.DOWN && f.pose !== POSE.LAUNCH && f.pose !== POSE.THROWN;
  }

  // 空中で掴める状態か（ゴウのつかみ上げ）：空中にいて、空中でやられて落ちている最中でない
  function airGrabbable(f) {
    return !f.onGround && f.pose !== POSE.LAUNCH && f.pose !== POSE.THROWN && !f.grab;
  }

  // 大地落とし（暗転のあとで跳んだりよけたりしても掴む）で掴める状態か：のけぞり・ガード硬直・ダウン中でない
  function lockGrabbable(f) {
    return f.stun === 0 && f.pose !== POSE.DOWN && f.pose !== POSE.LAUNCH && f.pose !== POSE.THROWN && !f.grab;
  }

  // のけぞっている相手も掴む投げ（ゴウの大地落とし）で掴める状態か：地上でのけぞっているか、投げられる状態
  function hitstunGrabbable(f) {
    return throwable(f) || (f.onGround && f.pose === POSE.HIT && !f.grab);
  }

  function checkThrows(state) {
    const grabs = [];
    for (let i = 0; i < 2; i++) {
      const att = state.fighters[i];
      const def = state.fighters[1 - i];
      const box = grabBox(att);
      // 暗転を見てから跳んだりよけたりした相手も掴むゲージ技（ゴウの大地落とし）は、体の範囲そのものを見る
      const lock = box && att.move === "super" && att.superCatch;
      const body = lock ? launchBox(def) : hurtbox(def);
      const antiAir = box && moveData(att).antiAir;
      const m = box && moveData(att);
      // 投げ抜けできない投げ（コマンド投げ・金剛中の投げ）は、硬直やダウンが終わってすぐは掴めない（跳べば逃げられる）
      const noTech = m && (m.noTech || (att.kongo > 0 && BATTLE.kongo.reach > 0));
      // ver 0.17.0 の調整（BATTLE.preJumpDodge）：投げ抜けできない投げは、ジャンプの踏み切り中の相手を掴めない（跳べば避けられる）
      const untechable = noTech && (def.freeFor < BATTLE.untechableThrowGuard || (BATTLE.preJumpDodge && def.preJump > 0));
      // ふつうの投げ（T・T4）も、踏み切り中は掴めない（BATTLE.preJumpThrowDodge）
      const hopping = !noTech && BATTLE.preJumpThrowDodge && def.preJump > 0;
      // 大地落としの暗転より前にジャンプを押していた相手は、踏み切り終わるまで掴めない（のけぞっているときは掴む）
      const jumped = m && m.hitstunGrab && att.superJumped && def.pose !== POSE.HIT && (def.preJump > 0 || def.buffer === "jump");
      const can = antiAir ? airGrabbable(def) : lock ? lockGrabbable(def) : m && m.hitstunGrab ? hitstunGrabbable(def) && !jumped : throwable(def) && !untechable && !hopping;
      if (box && body && can && overlap(box, body)) grabs.push([att, def]);
    }
    if (grabs.length === 2) {
      // 同時に掴み合ったら、両方とも投げ抜けしたことにする
      const [a, b] = state.fighters;
      a.moveHit = b.moveHit = true;
      record(state, a, a.move, "techs");
      record(state, b, b.move, "techs");
      throwTech(state, a, b);
      return;
    }
    for (const [att, def] of grabs) {
      // ver 0.17.0 の調整（BATTLE.airDropInPlace）：空中投げ（ゴウの空岩落とし）は、一緒に落ちて叩きつけずに、掴んだ所で相手をそのまま下へ落とす
      if (BATTLE.airDropInPlace && moveData(att).airSlam) {
        dropThrow(state, att, def, moveData(att), att.move);
        continue;
      }
      att.moveHit = true;
      att.grab = { timer: 0, move: att.move, back: att.move === "throw" && fourButtons(att) && !!att.throwBack, y0: att.y };
      att.pose = POSE.THROW;
      att.vx = 0;
      att.pushVx = 0;
      att.glide = null;
      def.glide = null;
      def.onGround = true; // 空中で掴んだ相手（つかみ上げ）も、投げ終わるまでは投げの動きで動かす
      def.vy = 0;
      def.pushVx = 0;
      def.floating = false;
      def.punishedGrab = backstepPunishable(def);
      def.pose = POSE.THROWN;
      def.move = null;
      def.action = null;
      def.dive = null;
      def.landingTimer = 0;
      def.crouching = false;
      def.vx = 0;
      def.buffer = null;
      // 掴まれる少し前（投げ抜けの受付と同じフレーム数以内）にU＋Iを押していたら、投げ抜けになる
      // （ガード硬直が終わる頃に投げ返そうとしたら、相手の投げのほうが早かったとき）
      def.techInput = !moveData(att).noTech && !(att.kongo > 0 && BATTLE.kongo.reach > 0) && def.throwPressAge <= BATTLE.throwTechWindow;
      // 相手を自分の目の前に引き寄せる
      const near = ((CHARACTERS[att.charId].width + CHARACTERS[def.charId].width) / 2 + 4) * S;
      def.x = att.x + att.facing * near;
      clampToStage(def);
    }
  }

  // 空中投げで、掴んだ所から相手を真下へ落とす。投げた側は掴んだ高さからそのまま落ちる（着地硬直は技のもの）
  function dropThrow(state, att, def, m, name) {
    att.moveHit = true;
    att.moveLanded = true;
    att.vx = 0;
    att.vy = Math.max(att.vy, 0);
    record(state, att, name, "hits");
    record(state, att, name, "damage", dealDamage(state, att, def, m.damage, false, name));
    def.move = null;
    def.action = null;
    def.dive = null;
    def.floating = false;
    def.glide = null;
    def.buffer = null;
    def.crouching = false;
    def.pose = POSE.LAUNCH;
    def.juggle = 0;
    def.stun = 0;
    def.onGround = false;
    def.vx = 0;
    def.vy = 4 * S;
    def.scaleDown += BATTLE.throwScale;
    state.hitstop = Math.max(state.hitstop, BATTLE.hitstopHit);
    state.effects.push({ kind: "hit", x: def.x / S, y: def.y / S - 60, life: 14 });
  }

  // 投げ抜け：両方が離れて、同じだけ動けない（五分）
  function throwTech(state, a, b) {
    for (const f of [a, b]) {
      f.grab = null;
      f.gaugeAct = null;
      f.move = null;
      f.action = null;
      f.buffer = null;
      f.techInput = false;
      f.crouching = false;
      f.pose = POSE.TECH;
      f.stun = BATTLE.throwTechStun;
      f.vx = 0;
    }
    const dir = a.x < b.x ? 1 : -1;
    a.pushVx = (-dir * BATTLE.throwTechPush * S) / 5;
    b.pushVx = (dir * BATTLE.throwTechPush * S) / 5;
    state.effects.push({ kind: "text", text: "投げ抜け！", x: (a.x + b.x) / 2 / S, y: Math.min(a.y, b.y) / S - 150, life: 45 });
    state.effects.push({ kind: "block", x: (a.x + b.x) / 2 / S, y: Math.min(a.y, b.y) / S - 90, life: 12 });
  }

  // 掴んでいる投げを進める。投げ抜けの受付が終わったら投げる。
  // 投げ抜けできない投げ（ゴウ）は、hold フレームかけて相手を持ち上げてから叩きつける
  function updateThrows(state) {
    for (let i = 0; i < 2; i++) {
      const att = state.fighters[i];
      const def = state.fighters[1 - i];
      if (!att.grab) continue;
      att.grab.timer += 1;
      const name = att.grab.move;
      const m = CHARACTERS[att.charId].moves[name];
      if (m.noTech) {
        slamMotion(att, def, name, att.grab.timer / m.hold);
        if (att.grab.timer >= m.hold) finishThrow(state, att, def, m, name);
      } else if (def.techInput && !(att.kongo > 0 && BATTLE.kongo.reach > 0) && att.grab.timer <= BATTLE.throwTechWindow) {
        record(state, att, name, "techs");
        throwTech(state, att, def);
      } else if (att.grab.back && att.grab.timer <= BATTLE.throwTechWindow + BATTLE.backThrowFrames) {
        if (att.grab.timer > BATTLE.throwTechWindow) backThrowMotion(att, def, (att.grab.timer - BATTLE.throwTechWindow) / BATTLE.backThrowFrames);
      } else if (att.grab.timer > BATTLE.throwTechWindow) {
        finishThrow(state, att, def, m, name);
      }
    }
  }

  // 投げ抜けできない投げの動き（t は 0〜1）。掴んだ相手を持ち上げる・一緒に跳ぶ（位置だけ動かす。この間はどちらにも攻撃は当たらない）
  function slamMotion(att, def, name, t) {
    const ground = C.GROUND_Y * S;
    const near = ((CHARACTERS[att.charId].width + CHARACTERS[def.charId].width) / 2 + 4) * S;
    const overhead = CHARACTERS[att.charId].height - 10;
    const m = CHARACTERS[att.charId].moves[name];
    if (m.airSlam) {
      // 空中投げ（ゴウの空岩落とし）：掴んだ高さから、相手を下に抱えて一緒に落ちる
      const y0 = att.grab.y0 === undefined ? att.y : att.grab.y0;
      att.y = y0 + Math.round((ground - y0) * t * t / S) * S;
      def.x = att.x + Math.round((att.facing * near) / S / 2) * S;
      def.y = Math.min(ground, att.y + 10 * S);
      clampToStage(def);
      return;
    }
    if (name === "super" || m.leap) {
      // 大地落とし：相手を頭の上に担いで高く跳び、落ちてくる（上り60%、下り40%）
      const u = t < 0.6 ? (t / 0.6) * 0.5 : 0.5 + ((t - 0.6) / 0.4) * 0.5;
      att.y = ground - Math.round(Math.sin(Math.PI * Math.min(1, u)) * 240) * S;
      def.x = att.x + att.facing * 10 * S;
      def.y = att.y - overhead * S;
    } else {
      // 岩落とし：前の相手を頭の上まで持ち上げてから、前へ叩きつける。つかみ上げ：空中で掴んで頭の上から叩きつける
      const lift = name === "crouchSpecial" || m.antiAir;
      const up = lift ? 0.3 : 0.55;
      const a = t < up ? (lift ? 1 : t / up) : 1 - (t - up) / (1 - up);
      const th = (Math.PI / 2) * Math.max(0, Math.min(1, a));
      def.x = att.x + Math.round(att.facing * Math.cos(th) * (near / S)) * S;
      def.y = ground - Math.round(Math.sin(th) * overhead) * S;
    }
    clampToStage(def);
  }

  // 後ろ投げの動き（t は 0〜1）：相手を頭の上を通して、自分の後ろへ回す。後ろに場所がなければ、その分だけ前へ出る
  function backThrowMotion(att, def, t) {
    const near = ((CHARACTERS[att.charId].width + CHARACTERS[def.charId].width) / 2 + 4) * S;
    const probe = { charId: def.charId, x: att.x - att.facing * near };
    clampToStage(probe);
    att.x = probe.x + att.facing * near;
    const th = Math.PI * t;
    def.x = att.x + Math.round((att.facing * Math.cos(th) * near) / S) * S;
    def.y = (C.GROUND_Y - Math.round(Math.sin(th) * (CHARACTERS[att.charId].height - 10))) * S;
    clampToStage(def);
  }

  // 投げる：相手を前（後ろ投げなら後ろ）に放り投げてダウンさせる
  function finishThrow(state, att, def, m, name) {
    const ground = C.GROUND_Y * S;
    if (att.grab.back) {
      att.facing = -att.facing;
      def.facing = -att.facing;
      def.y = ground;
    }
    att.grab = null;
    att.move = null;
    att.pose = POSE.THROW;
    att.stun = m.finish || BATTLE.throwFinish;
    att.y = ground;
    def.techInput = false;
    if (m.noTech) {
      // 叩きつけ：相手は自分の目の前の地面に落ちる
      const near = ((CHARACTERS[att.charId].width + CHARACTERS[def.charId].width) / 2 + 4) * S;
      def.x = att.x + att.facing * near;
      def.y = ground;
      clampToStage(def);
    }
    record(state, att, name, "hits");
    // 頭が外れているときの投げ（ムクロの締めつけ）はダメージが違う
    const hl = name === "throw" && att.head && CHARACTERS[att.charId].headless;
    const damage = hl ? hl.throwDamage : m.damage;
    record(state, att, name, "damage", dealDamage(state, att, def, damage, def.punishedGrab, name));
    def.punishedGrab = false;
    if (m.stagger) {
      // 立ち眩み（カゲの影縛り）：倒さずに、その場でしばらく動けなくする。続く攻撃は連続技の2発目から数える
      def.pose = POSE.HIT;
      def.stun = m.stagger;
      def.dizzy = true;
      def.pushVx = (att.facing * 20 * S) / 5;
      state.hitstop = Math.max(state.hitstop, BATTLE.hitstopHit);
      state.effects.push({ kind: "text", text: "立ち眩み！", x: def.x / S, y: def.y / S - fighterHeight(def) - 30, life: 45 });
      return;
    }
    if (fourButtons(def) && fourButtons(att)) {
      // 高めに放り投げられ、ゆっくり落ちてダウンする（その間にキャンセルすれば追撃できる）
      def.pose = POSE.LAUNCH;
      def.stun = 0;
      def.crouching = false;
      def.onGround = false;
      def.vy = -m.toss.up * S;
      def.vx = att.facing * m.toss.forward * S;
      def.pushVx = 0;
      tumble(att, def, m, att.facing);
      def.scaleDown += BATTLE.throwScale; // このあとの追撃はダメージが下がる
      def.downCut = BATTLE.tumble.downCut;
    } else {
      knockDown(def);
      def.pushVx = (att.facing * (m.noTech ? 30 : 60) * S) / 5;
    }
    state.hitstop = Math.max(state.hitstop, BATTLE.hitstopHit);
    state.effects.push({ kind: "hit", x: def.x / S, y: def.y / S - 20, life: 14 });
  }

  // 2人の体が重なっていたら、半分ずつ押し戻す。
  // 片方が画面端なら、もう片方が全部押し戻される。
  // 体の上下が重なっていなければ（ジャンプで相手の上にいるなど）押さないので、飛び越えられる
  // ぶつかり判定は体の下の方（高さの PUSH_HEIGHT_RATIO 倍）だけで見る。
  // 頭や肩まで含めると、相手より高く跳んでも飛び越えられなくなるため
  const PUSH_HEIGHT_RATIO = 0.6;

  function pushApart(a, b) {
    // 影潜り（カゲ）の最中は相手をすり抜ける
    if (a.action === POSE.SHADOW || b.action === POSE.SHADOW) return;
    // 空中で相手をすり抜ける技（ソウマの空渡り）
    if ([a, b].some((f) => f.move && moveData(f).pass)) return;
    // 消えている間（ゲンマの影渡り）もすり抜ける
    if (vanished(a) || vanished(b)) return;
    const aTop = a.y - Math.round(fighterHeight(a) * PUSH_HEIGHT_RATIO) * S;
    const bTop = b.y - Math.round(fighterHeight(b) * PUSH_HEIGHT_RATIO) * S;
    if (a.y <= bTop || b.y <= aTop) return; // 上下が重なっていない

    const minDist = ((CHARACTERS[a.charId].width + CHARACTERS[b.charId].width) / 2) * S;
    const dist = Math.abs(a.x - b.x);
    if (dist >= minDist) return;

    // どちらが左かを決める。ぴったり同じ位置なら向きで決める
    let left = a;
    let right = b;
    if (a.x > b.x || (a.x === b.x && a.facing === -1)) {
      left = b;
      right = a;
    }
    const overlapPx = minDist - dist;
    const half = Math.floor(overlapPx / 2);
    left.x -= half;
    right.x += overlapPx - half;

    // 画面端からはみ出したら、はみ出した分を相手側に回す
    const l = stageLimits(left);
    if (left.x < l.min) {
      right.x += l.min - left.x;
      left.x = l.min;
    }
    const r = stageLimits(right);
    if (right.x > r.max) {
      left.x -= right.x - r.max;
      right.x = r.max;
    }
    clampToStage(left);
  }

  // お互いの方を向く（空中や技の最中は向きを変えない）
  // 向き直れるのは、地上で自由に動けるとき・着地硬直・ステップやワープの止まり際・のけぞりやガード硬直・投げ抜けのあと
  // （相手に裏に回られても、動けるようになる前に向き直っておく）。技の最中・空中・ダウン中は向きを変えない
  function canTurn(f) {
    if (!f.onGround) return false;
    if (isFree(f)) return true;
    if (f.move || f.grab) return false;
    if (f.action === POSE.DASH_RECOVERY) return true;
    return f.stun > 0 && (f.pose === POSE.HIT || f.pose === POSE.BLOCK || f.pose === POSE.TECH);
  }
  function updateFacing(a, b) {
    if (a.x === b.x) return;
    if (canTurn(a)) a.facing = a.x < b.x ? 1 : -1;
    if (canTurn(b)) b.facing = b.x < a.x ? 1 : -1;
  }

  // ラウンドの勝ち負けを調べる
  // トレーニングで体力が満タンに戻るまでの待ち（連続技が途切れてから何フレームか）
  const TRAINING_REFILL = 40;

  function checkRoundEnd(state) {
    const r = state.round;
    const [a, b] = state.fighters;
    if (state.training) {
      r.timer = BATTLE.roundSeconds * C.FPS;
      state.fighters.forEach((f, i) => {
        const max = CHARACTERS[f.charId].health;
        f.health = Math.max(1, f.health);
        if (f.combo > 0 || f.health >= max) state.training.wait[i] = 0;
        else if (++state.training.wait[i] >= TRAINING_REFILL) {
          f.health = max;
          state.training.wait[i] = 0;
        }
      });
      return;
    }
    let winner = null;
    if (a.health === 0 || b.health === 0) {
      r.reason = "ko";
      winner = a.health === 0 && b.health === 0 ? "draw" : a.health === 0 ? 1 : 0;
    } else if (r.timer === 0) {
      // 時間切れは体力の割合が多い方の勝ち（キャラで最大体力が違うため割合で比べる）
      r.reason = "time";
      const ra = a.health * CHARACTERS[b.charId].health;
      const rb = b.health * CHARACTERS[a.charId].health;
      winner = ra === rb ? "draw" : ra > rb ? 0 : 1;
    }
    if (winner === null) return;
    r.winner = winner;
    // 引き分けは両方に1本
    if (winner === "draw") {
      r.wins[0] += 1;
      r.wins[1] += 1;
    } else {
      r.wins[winner] += 1;
    }
    r.phase = PHASE.ROUND_END;
    r.phaseTimer = BATTLE.roundEndFrames;
  }

  function nextRound(state) {
    const r = state.round;
    const need = BATTLE.winsToMatch;
    if (r.wins[0] >= need || r.wins[1] >= need) {
      r.phase = PHASE.MATCH_END;
      r.matchWinner = r.wins[0] === r.wins[1] ? "draw" : r.wins[0] > r.wins[1] ? 0 : 1;
      return;
    }
    r.number += 1;
    r.timer = BATTLE.roundSeconds * C.FPS;
    r.winner = null;
    r.reason = null;
    r.phase = PHASE.INTRO;
    r.phaseTimer = BATTLE.introFrames;
    resetFighters(state);
  }

  // 状態を1フレーム進める。inputs は [左のプレイヤーの入力, 右のプレイヤーの入力]
  function step(state, inputs) {
    const r = state.round;
    state.frame += 1;
    inputs = state.fighters.map((f, i) => expandInput(f, state.fighters[1 - i], inputs[i] | 0));
    for (const e of state.effects) e.life -= 1;
    state.effects = state.effects.filter((e) => e.life > 0);

    state.fighters.forEach((f, i) => (f.burstLocked = locksBurst(state.fighters[1 - i])));

    // 当たった瞬間は両者とも一瞬止まる（硬直差は変わらない）
    if (state.hitstop > 0) {
      state.hitstop -= 1;
      // 止まっている間に押したボタンも先行入力として覚える
      if (r.phase === PHASE.FIGHT) {
        state.fighters.forEach((f, i) => {
          const input = inputs[i] | 0;
          registerPresses(f, input);
          f.prevInput = input;
        });
      }
      return state;
    }

    // ゲージ技を出した瞬間は画面が止まる（暗転）。止まっている間に押したボタンも先行入力として覚える
    if (state.superFreeze > 0) {
      state.superFreeze -= 1;
      state.fighters.forEach((f, i) => {
        const input = inputs[i] | 0;
        registerPresses(f, input);
        f.prevInput = input;
      });
      return state;
    }

    // キャンセルした瞬間も少し止まる。止まっている間に押した方向に、動き出すとき勢いがつく
    if (state.cancelFreeze > 0) {
      state.cancelFreeze -= 1;
      state.fighters.forEach((f, i) => {
        const input = inputs[i] | 0;
        registerPresses(f, input);
        f.prevInput = input;
        if (!f.cancelling) return;
        // 中＋強に少し遅れて必殺技が押された：キャンセルではなく3ゲージ技だったことにする（使った分は戻す）
        const late = BATTLE.cancel.freeze - state.cancelFreeze <= BATTLE.throwInputWindow;
        const refund = BATTLE.cancel.cost * GAUGE_FULL;
        if (late && f.cancelling.super3 && f.specialAge === 0 && f.gauge + refund >= CHARACTERS[f.charId].moves.super3.cost * GAUGE_FULL) {
          f.gauge += refund;
          const opp = state.fighters[1 - i];
          const u = f.cancelling.undo;
          if (opp.combo > 0) {
            // RCしなかったことにする：連続技の補正・縛り直し・空中の追撃の残りを元に戻す
            opp.scaleDown -= BATTLE.cancelScale;
            f.cancelCombo = u.cancelCombo;
            if (opp.hold && u.holdRc !== null) opp.hold.rc = u.holdRc;
            opp.juggle = u.juggle;
            opp.juggleTime = u.juggleTime;
          }
          f.cancelling = null;
          f.cancelCool = 0;
          state.cancelFreeze = 0;
          startSuper4(state, f, "super3");
          return;
        }
        aimCancel(f, input);
        if (state.cancelFreeze === 0) finishCancel(f);
      });
      return state;
    }

    // 戦っている間だけ操作できる
    const fighting = r.phase === PHASE.FIGHT;
    const [a, b] = state.fighters;
    // 連続技の表示を少しずつ消す
    for (let i = 0; i < 2; i++) {
      const info = state.comboInfo[i];
      if (info && --info.timer <= 0) state.comboInfo[i] = null;
    }
    // のけぞり・空中やられ・ダウン・投げられ中でなくなったら、連続技は途切れる（コンボ補正も戻る）
    for (const f of state.fighters) {
      if (f.pose !== POSE.HIT && f.pose !== POSE.LAUNCH && f.pose !== POSE.AIR_HIT && f.pose !== POSE.DOWN && f.pose !== POSE.THROWN) {
        f.combo = 0;
        f.comboDamage = 0;
        f.tumbles = 0;
        f.scaleDown = 0;
        state.fighters[1 - state.fighters.indexOf(f)].cancelCombo = false;
      }
    }
    // 影縫い：動く前の位置で、相手の技の影縫い範囲に体が入っているか
    for (let i = 0; i < 2; i++) {
      const zone = shadowStitchBox(state.fighters[1 - i]);
      const body = hurtbox(state.fighters[i]);
      state.fighters[i].pinned = !!(zone && body && overlap(zone, body));
    }
    updateFighter(state, a, fighting ? inputs[0] | 0 : 0);
    updateFighter(state, b, fighting ? inputs[1] | 0 : 0);
    if (fighting) updateThrows(state);
    if (a.glide || b.glide) {
      updateGlide(a);
      updateGlide(b);
    } else pushApart(a, b);
    if (fighting) {
      updateClone(state, a, b);
      updateClone(state, b, a);
      updateEcho(state, a);
      updateEcho(state, b);
      for (const f of [a, b]) if (f.kongo > 0) f.kongo -= 1;
      for (const f of [a, b]) updateGates(state, f);
      for (const f of [a, b]) f.freeFor = f.stun > 0 || f.pose === POSE.DOWN || f.pose === POSE.HIT || f.pose === POSE.BLOCK ? 0 : Math.min(99, f.freeFor + 1);
    } else {
      a.echo = b.echo = null;
      a.kongo = b.kongo = 0;
      a.gates = b.gates = null;
      // 決着したら分身は消える（止まったまま残らない）
      for (const f of state.fighters) if (f.clone) vanishClone(state, f);
    }
    moveProjectiles(state);
    if (fighting) state.fighters.forEach((f) => updateHead(state, f));
    if (fighting) checkHits(state);
    // 撃った側が攻撃を受けたら消える飛び道具（ゲンマの異空間弾）
    for (const p of state.projectiles) {
      const owner = state.fighters[p.owner];
      if (p.vanishOnHit && !p.dead && (owner.pose === POSE.HIT || owner.pose === POSE.LAUNCH || owner.pose === POSE.THROWN)) {
        p.dead = true;
        state.effects.push({ kind: "block", x: p.x / S, y: p.y / S, life: 12 });
      }
    }
    state.projectiles = state.projectiles.filter((p) => !p.dead);
    if (fighting) {
      updatePassive(state, a, b);
      updatePassive(state, b, a);
    }
    updateFacing(a, b);

    if (r.phase === PHASE.INTRO) {
      r.phaseTimer -= 1;
      if (r.phaseTimer <= 0) r.phase = PHASE.FIGHT;
    } else if (r.phase === PHASE.FIGHT) {
      if (r.timer > 0) r.timer -= 1;
      checkRoundEnd(state);
    } else if (r.phase === PHASE.ROUND_END) {
      r.phaseTimer -= 1;
      if (r.phaseTimer <= 0) nextRound(state);
    }
    return state;
  }

  // 状態を短い数字にまとめる。同じ試合が再現できているかの確認に使う
  function hashState(state) {
    const text = JSON.stringify(state);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  SF.game = {
    POSE,
    PHASE,
    createGame,
    step,
    fighterHeight,
    hurtbox,
    hitbox,
    limbHurtbox,
    grabBox,
    projectileBox,
    shadowStitchBox,
    headHurtbox,
    headHitbox,
    isFree,
    moveData,
    gaugeFull,
    GAUGE_FULL,
    gaugeMax,
    hasBars,
    gaugeGuarding,
    canCancel,
    canBurst,
    superInvincible,
    diveInvincible,
    cancelAllActive,
    fullCharge,
    comboRate,
    hitstopOf,
    toStats,
    hashState,
  };
})(globalThis);

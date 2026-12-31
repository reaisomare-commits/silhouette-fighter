// CPU（コンピューターの対戦相手）。強さは「よわい・ふつう・つよい」の3段階。
// プレイヤーと同じ「キー入力（ボタンのビット）」を作って渡すだけで、特別な動きはしない。
// 相手の様子は「反応の速さ」のフレーム数だけ前のものしか見えない（人間が見てから動くのと同じ）。
// ガード・投げ抜け・ヒット確認も人間と同じく「見えてから」しか正しく反応できない：
//   ・相手の技は「見てから反応」のフレーム数がたってから種類（中段・下段）がわかる。それより速い技は、
//     その時の構え（立ちガード・しゃがみガード・投げ抜け狙いのどれで待っていたか）で受ける。読みが外れたら当たる
//   ・投げ抜けは、投げ抜けを狙って待っていたときだけ。そのかわり、その間は打撃をガードしそこないやすい
//   ・連続技は、当たったのを見てから次をつなぐ。見る前に技が終わってしまう弱攻撃からは、当たったか見ずに出しきるか止めるかを決める
// 乱数はCPUごとに自分の種を持つので、同じ種なら同じ試合になる。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const { BUTTON } = SF.input;
  const { CHARACTERS, throwButtons } = SF.characters;
  const S = SF.constants.SCALE;

  // 強さの数字。調整するときはここを書き換える（確率は%）
  //   reaction: 反応の速さ（相手の位置やジャンプが何フレーム遅れて見えるか。様子見の考え直しの間隔もこれ）
  //   see: 相手の技の種類（中段・下段）や、自分の技が当たったかガードされたかが、何フレームたつと見えるか
  //   guard: ガードできる確率（相手の技1つごとに決める）。見えていない速い技は、構えが合っていないと防げない
  //   antiAir: 相手が跳んできたときに対空技（S+O）を出す確率（1回のジャンプごとに決める）
  //   combo: 連続技を最後までつなぐ確率（失敗すると途中で止める）
  //   commit: 当たったかを見る前に技が終わってしまうとき（弱攻撃から）、見ずに連続技を出しきる確率
  //   tech: 投げ抜けを狙って待つ割合（構えを決めるたびに。投げ抜けできるのはこのときだけ）
  //   superUse: ゲージが満タンのとき、ゲージ技を使う確率（連続技の締め・切り返しなど、場面ごとに決める）
  const LEVELS = [
    { id: "easy", label: "よわい", reaction: 30, see: 30, guard: 30, antiAir: 20, combo: 30, commit: 20, tech: 0, superUse: 20 },
    { id: "normal", label: "ふつう", reaction: 18, see: 20, guard: 60, antiAir: 50, combo: 70, commit: 35, tech: 25, superUse: 50 },
    { id: "hard", label: "つよい", reaction: 15, see: 15, guard: 85, antiAir: 80, combo: 95, commit: 50, tech: 40, superUse: 80 },
    // （つよい・癖読みの reaction は ver 0.17.6 で 10 → 15）
    // 学習AI（今のゲームでは読み込まない）：反射神経は ver 0.17.5 までの「つよい」と同じで、
    // 様子見で何をするかだけを機械学習（src/core/learn.js）の表で決める
    { id: "learn", label: "学習AI", reaction: 10, see: 15, guard: 85, antiAir: 80, combo: 95, commit: 50, tech: 40, superUse: 80, learned: true },
    // 癖読み：AIモデル（src/core/ai.js・ai-data.js）が戦う。相手の癖（habits.js）を覚えて、戦い方を変える。
    // モデルのないキャラと、4ボタンでない相手には「つよい」と同じ動きをする
    { id: "read", label: "癖読み", reaction: 15, see: 15, guard: 85, antiAir: 80, combo: 95, commit: 50, tech: 40, superUse: 80, model: true },
  ];
  const LEARN_LEVEL = LEVELS.findIndex((lv) => lv.learned);

  // 連続技のつなぎ方。始めの技ごとに、そのあと押すボタンの順番
  //   "light"＝U、"heavy"＝I、"special"＝O、"crouchSpecial"＝S+O（しゃがみ技からはS押しっぱなし）
  const COMBOS = {
    // ソウマ（4ボタン）：弱 → 弱 → 中 → 必殺技。"ender" は締めの必殺技（ENDERS からえらぶ）
    soma: {
      standLight: ["light", "medium", "ender"],
      standMedium: ["ender"],
      crouchLight: ["crouchLight", "crouchMedium", "ender"],
      crouchMedium: ["ender"],
    },
    // ゴウ（4ボタン）：弱 → 中 → ぶちかまし（運ぶ）。コマンド投げはのけぞり中の相手を掴めないので入れない
    gou4: {
      standLight: ["medium", "ender"],
      standMedium: ["ender"],
      crouchLight: ["crouchMedium", "ender"],
      crouchMedium: ["ender"],
    },
    // ゲンマ（4ボタン）：闇爪 → 影手 → 闇柱（極は縛って叩きつける）。影手は遠くから当たるので、そこから締める
    genma4: {
      standLight: ["medium", "ender"],
      standMedium: ["ender"],
      crouchLight: ["crouchMedium", "ender"],
      crouchMedium: ["ender"],
    },
    kagetsu: {
      standLight: ["heavy", "special"], // 柄打ち → 大振り斬り → 飛刃
      standHeavy: ["special"], // 大振り斬り → 飛刃（隙が少ないので、ガードされても出す）
      crouchLight: ["special"], // 足元突き → 飛刃
    },
    rin: {
      // かかと落とし（中段・発生18）は遅くて弱攻撃からはつながらないので、連続技には入れない（単発で崩しに使う）
      standLight: ["light", "special"], // ジャブ → ジャブ → 突進拳
      crouchLight: ["light", "heavy"], // 小足 → 小足 → 足払い
    },
    genma: {
      standLight: ["heavy", "crouchSpecial"], // 闇爪 → 影の鎌 → 闇柱
      standHeavy: ["crouchSpecial"], // 影の鎌 → 闇柱
      crouchLight: ["heavy"], // 影這い → 闇溜まり
    },
    // ゴウ：張り手やすね蹴りから四股踏み（のけぞり中の相手は掴めないので、投げは連続技に入れない）
    gou: {
      standLight: ["crouchHeavy"], // 張り手 → 四股踏み
      crouchLight: ["crouchHeavy"], // すね蹴り → 四股踏み
    },
    // ムクロ：腐れ爪 → 頭突き（頭が外れていれば振り下ろし）、足元引っかき → 頭転がし（頭が外れていれば噛みつき）
    mukuro: {
      standLight: ["heavy"],
      crouchLight: ["special"],
    },
    // カゲ：影突き → 影突き → 影薙ぎ → 影苦無、影這い → 影這い → 影払い、影薙ぎ → 影苦無
    kage: {
      standLight: ["light", "heavy", "special"],
      standHeavy: ["special"],
      crouchLight: ["crouchLight", "crouchHeavy"],
    },
  };
  // 連続技の締めに使う必殺技の選びやすさ：運ぶ・入れ替わる（画面端を背負っているときは入れ替わりを選ぶ）
  // riseHeavy は浮かせて空中コンボへ
  const ENDERS = { rushMedium: 45, rushHeavy: 15, riseHeavy: 40 };
  // ガードされても続ける連続技（隙の少ないキャンセル）。カゲツの大振り斬り → 飛刃
  const BLOCK_COMBOS = {
    soma: { standMedium: ["shotLight"], crouchMedium: ["rushLight"] },
    kagetsu: { standHeavy: ["special"] },
  };

  // 様子見のときに選ぶ行動と、その選びやすさ（重み）。距離は「近い・中くらい・遠い」の3つ
  //   近い＝弱攻撃が届く、中くらい＝強攻撃が届く、遠い＝それより外
  const PLANS = {
    soma: {
      near: { light: 25, crouchLight: 20, throw: 20, crouchMedium: 8, feintHeavy: 4, feintLight: 3, crouchHeavy: 2, back: 10, wait: 12 },
      mid: { medium: 16, crouchMedium: 18, heavy: 12, rushLight: 14, rushHeavy: 2, feintHeavy: 5, feintLight: 4, crouchHeavy: 4, forward: 16, shotMedium: 4, jump: 9, wait: 12 },
      far: { shotLight: 12, shotMedium: 10, shotHeavy: 12, forward: 34, dash: 12, feintMedium: 3, jump: 18, wait: 10 },
    },
    // ゴウ（4ボタン）：踏み込みとぶちかまし・弾（飛び道具をすり抜ける）で近づき、近ければ岩落とし（コマンド投げ）と投げ。
    //   ときどき地震（四股踏み・小）で離れた所から崩し、足元でガードできない四股踏み・大
    gou4: {
      near: { grabLight: 16, grabMedium: 10, throw: 14, light: 16, crouchLight: 14, medium: 6, stompHeavy: 3, back: 6, wait: 10 },
      mid: { forward: 22, dash: 18, light: 12, crouchMedium: 10, heavy: 8, rushLight: 8, rushHeavy: 4, stompLight: 5, grabHeavy: 4, jump: 6, wait: 8 },
      far: { forward: 34, dash: 30, rushLight: 8, stompLight: 4, jump: 10, wait: 14 },
    },
    // ゲンマ（4ボタン）：離れて異空間弾と呪縛陣（足元の罠）を置き、近づかれたら影渡りで後ろへ回るかワープで離れる。
    //   闇柱は近くの対空と切り返し。跳んだら浮いて空中から撃つ
    genma4: {
      near: { light: 25, crouchLight: 20, throw: 20, crouchMedium: 8, pillarLight: 3, walkMedium: 2, back: 10, wait: 12 },
      mid: { medium: 16, crouchMedium: 18, orbLight: 8, trapMedium: 4, walkLight: 2, forward: 16, backdash: 6, jumpUp: 2, wait: 12 },
      far: { orbMedium: 12, orbHeavy: 10, trapHeavy: 4, forward: 30, dash: 10, jumpUp: 4, wait: 10 },
    },
    kagetsu: {
      near: { light: 30, crouchLight: 20, throw: 20, crouchHeavy: 10, back: 12, wait: 8 },
      mid: { heavy: 35, forward: 25, crouchHeavy: 10, special: 10, wait: 15, back: 5 },
      far: { special: 40, forward: 40, wait: 20 },
    },
    rin: {
      near: { light: 30, crouchLight: 20, throw: 25, crouchHeavy: 10, back: 8, wait: 7 },
      mid: { heavy: 25, forward: 30, dash: 15, jump: 15, wait: 10, crouchHeavy: 5 },
      far: { forward: 40, dash: 25, jump: 20, wait: 15 },
    },
    // ゲンマ：近づかれたらワープで離れ、遠くから異空間弾。垂直ジャンプで浮いて空中からも撃つ
    genma: {
      near: { light: 25, crouchLight: 20, throw: 20, backdash: 15, crouchHeavy: 10, wait: 10 },
      mid: { heavy: 30, backdash: 20, crouchHeavy: 10, jumpUp: 10, back: 10, wait: 20 },
      far: { special: 40, jumpUp: 20, dash: 15, wait: 15, forward: 10 },
    },
    // ゴウ：踏み込みとガードで近づき、近ければ岩落とし（コマンド投げ）と投げ、張り手で止める
    gou: {
      near: { special: 30, throw: 15, light: 20, crouchLight: 15, crouchHeavy: 5, wait: 10, guardLow: 5 },
      mid: { forward: 30, dash: 25, light: 20, heavy: 10, crouchHeavy: 5, wait: 10 },
      far: { forward: 40, dash: 40, jump: 5, wait: 15 },
    },
    // ムクロ：頭を転がして相手の後ろに置き、這い寄り（前2回）で近づく。頭が外れたら噛みつき（cpu の頭の動き）で有利を取って崩す
    mukuro: {
      near: { light: 20, crouchLight: 20, throw: 15, heavy: 15, special: 10, wait: 10, back: 10 },
      mid: { special: 30, dash: 25, crouchLight: 10, wait: 15, guardLow: 10, light: 10 },
      far: { special: 30, dash: 40, wait: 15, forward: 15 },
    },
    // カゲ：影走り（前2回）で近づき、弱攻撃と投げ（影縛りから連続技）で崩す。離れたら影苦無とジャンプ（空中で影球）
    kage: {
      near: { light: 25, crouchLight: 20, throw: 25, heavy: 10, back: 10, wait: 10 },
      mid: { heavy: 20, dash: 30, special: 15, forward: 20, jump: 10, wait: 5 },
      far: { special: 30, dash: 30, forward: 25, jump: 10, wait: 5 },
    },
  };

  // 浮遊できるキャラ（ゲンマ）が、1回のジャンプで浮くか・空中の飛び道具を撃つかを決める確率（%）
  const FLOAT_CHANCE = 60;
  const AIR_SHOT_CHANCE = 60;

  // 構えを決めるとき、投げ抜け狙いでなければ、しゃがみガードで待つ割合（%）。下段と中段を防げるので多め。
  // 立ちガードで待つと、中段（リンのかかと落とし）と跳び込みを防げる
  const CROUCH_GUESS = 65;
  const PROJECTILE_ALERT = 260; // 飛び道具がこれより近づいたらガードを考える（ピクセル）
  // 空中の必殺技の選びやすさ（ソウマ）
  const AIR_PLANS = { shotLight: 14, shotMedium: 18, shotHeavy: 22, rushLight: 22, rushMedium: 14, rushHeavy: 16, riseMedium: 8, riseLight: 6 };
  // 4ボタンのキャラごとの技の使い分け
  //   enders: 連続技の締め（選びやすさ）、swapEnder: 画面端を背負っているときの締め（なければ enders から）
  //   airFinish: 空中コンボの最後の空中の必殺技、antiAir: 対空（far＝遠め、strong＝ときどき出す強いもの、fast＝近いとき）
  //   airPlans: ジャンプ中に出す空中の必殺技、airAntiAir: 跳んできた相手に空中で出す技、dodge: 見えた飛び道具をすり抜ける技
  //   airReady(plan, 横の距離, 高さ): その空中の必殺技を今出すか
  const PROFILE4 = {
    soma: {
      enders: ENDERS,
      swapEnder: "rushHeavy",
      airFinish: { riseHeavy: 45, rushHeavy: 35, rushMedium: 15, riseLight: 5 },
      antiAir: { far: "riseMedium", strong: "riseHeavy", fast: "riseLight" },
      airPlans: AIR_PLANS,
      airAntiAir: "riseMedium",
      dodge: "feintMedium",
      airReady: (plan, d, h) => (/^shot/.test(plan) ? d > 100 && d < 330 : plan === "rushLight" || plan === "riseLight" ? d < 110 : plan === "rushMedium" ? d < 190 && h < 100 : d > 70 && d < 170),
    },
    gou4: {
      enders: { rushMedium: 80, rushLight: 20 },
      swapEnder: null,
      airFinish: { rushMedium: 60, rushLight: 40 },
      antiAir: { far: "liftMedium", strong: "liftHeavy", fast: "liftLight" },
      airPlans: { rushLight: 30, rushMedium: 40, rushHeavy: 30 },
      airAntiAir: "grabMedium",
      dodge: "rushLight",
      airReady: (plan, d) => (plan === "rushLight" ? d < 60 : plan === "rushMedium" ? d > 40 && d < 150 : d > 80 && d < 220),
      // つかみ上げ（中）は上へ長く掴むので、跳びの頂上の少し前から出せば届く。近いときだけ速い弱
      antiAirWhen: (dist, o) => o.vy > -6 * S,
      antiAirPick: (dist) => (dist < 110 ? "liftLight" : "liftMedium"),
    },
  };
  PROFILE4.genma4 = {
    enders: { pillarHeavy: 50, pillarMedium: 30, walkMedium: 20 },
    swapEnder: "walkMedium",
    airFinish: { pillarLight: 50, orbLight: 50 },
    antiAir: { far: "pillarMedium", strong: "pillarHeavy", fast: "pillarLight" },
    airPlans: { orbLight: 25, orbMedium: 20, orbHeavy: 15, walkLight: 15, walkHeavy: 10, pillarMedium: 15 },
    airAntiAir: "orbLight",
    dodge: "walkMedium",
    // 空中：弾は離れているとき、空渡り（前）は遠いとき、空渡り（真上）と影落としは近いとき
    airReady: (plan, d) => (/^orb/.test(plan) ? d > 90 && d < 340 : plan === "walkLight" ? d > 180 : /^walk/.test(plan) ? d < 160 : d > 60 && d < 200),
  };
  const profile4 = (id) => PROFILE4[id] || PROFILE4.soma;
  const ANTI_AIR_RANGE = 130; // 跳んできた相手がこれより近づいたら対空技を出す（ピクセル、横の距離）
  const ANTI_AIR_RANGE4 = 175; // ソウマは前へ出る対空（天衝掌・追）があるので、もう少し遠くから
  const SHOT_DODGE = 25; // 飛び道具が見えたとき、霞抜けですり抜ける確率（ガードできる確率の何%か）
  const HISTORY = 64;
  const SUPER = BUTTON.HEAVY | BUTTON.SPECIAL; // ゲージ技（I＋O の同時押し）
  // 4ボタンのキャラのゲージの使い方（ソウマ）。確率は、強さの superUse に掛ける割合（%）
  const SUPER1 = BUTTON.SPECIAL | BUTTON.LIGHT | BUTTON.MEDIUM;
  const SUPER3 = BUTTON.SPECIAL | BUTTON.MEDIUM | BUTTON.HEAVY;
  const CANCEL = BUTTON.MEDIUM | BUTTON.HEAVY;
  const BURST = BUTTON.LIGHT | BUTTON.MEDIUM | BUTTON.HEAVY;
  const GAUGE4 = {
    super3: 55, // 連続技の途中で3ゲージ技（影重ね）を使い、そのまま攻め続ける
    super1: 45, // 連続技の締めを1ゲージ技にする（2本以上あるときは、3本ためるために少し控える）
    reversal: 40, // 見えた相手の技に、1ゲージ技の無敵で切り返す
    burst: 60, // 連続技を burstDamage より多く受けたらバースト（連続技1回ごとに決める）
    burstDamage: 110,
    cancelHit: 60, // 当てた強攻撃をキャンセルして、もう一度攻める
    cancelThrow: 35, // 投げのあとをキャンセルして追撃する
    cancelBlock: 45, // 防がれて反撃される技をキャンセルして隙を消す
    guard: 20, // ゲージガードを使う（画面端では2倍）
  };
  // ゲージ技を様子見のときに使う場面。band＝距離（近い・中くらい・遠い）、rate＝superUse の何分の1の確率で使うか
  //   カゲツの月影斬は突進するので中くらい〜少し遠い所から、リンの練気は近づく前に、ゲンマの冥府球は離れた所から
  //   confirm: 様子見で使わず、相手が技（牽制など）を出したのを見て、届く距離なら撃つ（技1つごとに superUse の確率）
  //   カゲツの月影斬・ゴウの大地落としは「攻められているときの切り返し」と「相手が動いたのを見て」。リンの練気は近づいて攻めている最中に。
  //   ゲンマの冥府球は離れた所から（ガードさせたら、後ろからついて行って上りの空中攻撃と下段で崩す）
  const SUPER_PLAN = {
    kagetsu: { confirm: true, maxDist: 300 },
    rin: { bands: ["near"], maxDist: 999, rate: 2 },
    genma: { bands: ["mid", "far"], maxDist: 999, rate: 3 },
    gou: { confirm: true, maxDist: 240, grab: true },
    // ムクロの大口：どこからでも（ジャンプでかわせない）。頭が離れていれば、攻められている最中の切り返しにも使う
    mukuro: { bands: ["near", "mid", "far"], maxDist: 999, rate: 3 },
    // カゲの分身：近い〜中くらいで出して、挟んで攻める（攻撃の出だしで入れ替えて表裏の択）
    kage: { bands: ["near", "mid"], maxDist: 999, rate: 2 },
  };
  // カゲ（CPU）：分身がいる間、自分の攻撃が当たる少し前に入れ替える確率（%。強さの combo に掛ける）
  const KAGE_SWAP = 50;
  // ムクロの頭の動き（CPU）
  //   BITE_RANGE：頭から相手（の真ん中）までがこれより近ければ噛みつく（噛みつきは頭1つ分しか飛ばない）。FETCH_RANGE：これより遠ければ頭を拾いに行く（ピクセル）
  //   MIX：噛みつきを当てた・ガードさせたあとの崩しの選びやすさ（振り下ろし＝中段、足元引っかき＝下段、投げ）
  const MUKURO = { BITE_RANGE: 85, FETCH_RANGE: 270, MIX: { standHeavy: 35, crouchLight: 35, throw: 30 } };
  // リンの練気で強くなっている間の連続技（すべての攻撃がキャンセルできるので長くつなぐ）
  //   かかと落とし・小足・足払いと突進拳を交互にキャンセルし続けて、ガードされても攻めを続ける
  //   （かかと落としが当たったら相手はダウンするので、そこで連続技は終わる）
  const BUFF_COMBOS = {
    rin: {
      standLight: ["heavy", "special", "crouchLight", "special", "heavy", "special"], // ジャブ → かかと落とし → 突進拳 → 小足 → 突進拳 → かかと落とし → 突進拳
      standHeavy: ["special", "crouchLight", "special", "crouchHeavy", "special"], // かかと落とし → 突進拳 → 小足 → 突進拳 → 足払い → 突進拳
      crouchLight: ["special", "heavy", "special", "crouchHeavy", "special"], // 小足 → 突進拳 → かかと落とし → 突進拳 → 足払い → 突進拳
      crouchHeavy: ["special", "heavy", "special", "crouchLight", "special"], // 足払い → 突進拳 → かかと落とし → 突進拳 → 小足 → 突進拳
    },
  }; // 相手の様子を何フレーム前まで覚えておくか（反応の速さより長く）

  // opts.table は癖読みのときだけ使う：前の試合までに覚えた、相手の癖の記録（habits.js）
  // ほかの opts は学習AIのときだけ使う：brain＝使う頭脳（なければ今の頭脳）、train＝学習するか、explore＝わざと別の行動を試す確率、alpha＝表を直す強さ
  function createCpu(level = 1, seed = 1, opts = {}) {
    const learner = LEVELS[level].learned ? SF.learn.createLearner(opts.brain || SF.learn.currentBrain(), opts.train, opts.explore, opts.alpha) : null;
    return {
      ai: null, // 癖読みのAIモデル（最初のフレームで、キャラに合わせて用意する）
      seed,
      table: opts.table || null,
      learner, // 学習AIの記録（学習AIでなければ null）
      level,
      rng: SF.rng.createRng(seed ^ 0x5bd1e995),
      history: [], // 相手の様子（古い順）
      prev: 0, // 前のフレームに出した入力
      noGuard: 0, // このフレームで押さない方向キー（ガードしないと決めた技の間の「後ろ」）
      queue: [], // これから出す入力（1フレームに1つずつ）
      hold: 0, // 考え直すまで押し続ける方向キー
      thinkTimer: 0, // 次に様子見の行動を考え直すまでのフレーム
      // 相手の技と飛び道具に番号をつけて、1つごとにガードするかを1回だけ決める
      oppMoveId: 0,
      oppLastMove: null,
      oppLastFrame: 0,
      oppProjCount: 0,
      projId: 0,
      guardKey: null,
      guardOk: false, // 見えていない間に、構えで受けられるか（技1つごとに決める）
      seenOk: null, // 見えてから、正しい種類でガードできるか（見えたときに決める）
      stance: "stand", // 構え（読み）："stand"＝立ちガード、"crouch"＝しゃがみガード、"tech"＝投げ抜け狙い
      stanceTimer: 0, // 次に構えを決め直すまでのフレーム
      // 相手のジャンプにも番号をつけて、1回ごとに対空を出すかを決める
      jumpId: 0,
      oppWasAir: false,
      antiAirKey: null,
      antiAirOk: false,
      antiAirFar: false,
      // 自分の技にも番号をつけて、連続技を続けるかを決める
      myMoveId: 0,
      myLastMove: null,
      myLastFrame: 0,
      comboStep: 0, // 今の連続技で何回つないだか
      comboFrom: null, // 連続技の始めの技
      comboStop: null, // 今の連続技で何回つないだら止めるか
      comboPressedFor: -1, // どの技のときにつなぎのボタンを押したか
      comboSuper: false, // 今の連続技の締めをゲージ技にするか
      contactFor: -1, // どの技（自分の技の番号）が当たったかガードされたのを、もう数えたか
      contactAt: 0, // 連続技の1発目が当たった（ガードされた）フレーム
      blind: false, // 当たったかを見る前に今の技が終わるので、見ずに決めるか
      blindGo: null, // 見ずに決めるとき、つなぐか（連続技1回ごとに決める）
      confirmKey: null, // 相手の技を見てゲージ技を撃つかを決めた、相手の技の番号
      chargeLeft: 0, // ためる技（リンの突進拳）で、あと何フレーム O を押し続けるか
      rising: false, // このジャンプで、跳んですぐ（上りで）空中攻撃を出すか
      macro: null, // 学習AIのひとまとまりの攻め（起き攻め・ダッシュからの崩し）：{ kind, move, timer }
      downWas: [false, false], // 前のフレームでダウンしていたか [自分, 相手]（学習AIの得点用に、ダウンした回数を数える）
      okiPlan: null, // ゴウの起き攻め：相手が倒れている間に決める（"grab"＝起き上がりに重ねて岩落とし、"watch"＝様子を見て対応）
      okiWatch: 0, // 起き上がりを見ている残りフレーム
      reversalOk: false, // 今の相手の技に、ゲージ技で切り返すか（無敵のあるゲージ技だけ）
      techAt: -1, // 投げ抜けのU＋Iを押すフレーム
      grabbed: 0, // 掴まれたフレーム（掴まれていなければ0）
      myAir: false, // 前のフレームで自分が空中にいたか（ジャンプ1回ごとに浮くかを決める）
      floatPlan: false, // このジャンプで浮くか
      airShotPlan: false, // このジャンプで空中の飛び道具を撃つか
      bitePlan: false, // ムクロ：噛みつきを出したので、当たった・ガードさせたら崩しに行く
      headSuperKey: null, // ムクロ：どの相手の技のときに、頭からの大口で切り返すかを決めたか
      headHitKey: null, // 相手（ムクロ）の頭を叩くかを決めた時（32フレームごとに1回）
      launchKey: null, // どの浮かせ技のときに、追いかけるかを決めたか
      airPlan: null, // このジャンプで出す空中の必殺技（なければ null）
      gaugeGuard: false, // 今の相手の技を、ゲージガードで受けるか
      burstPlan: null, // 今受けている連続技をバーストで抜けるか（まだ決めていなければ null）
      cancelKey: null, // どの自分の技のときに、キャンセルするかを決めたか
      airKey: null, // どの空中の弱のときに、次の弱をつなぐかを決めたか
      dodgeKey: null, // どの飛び道具のときに、すり抜けるかを決めたか
      swapKey: null, // カゲ：どの自分の技のときに、分身と入れ替えるかを決めたか
      dizzyKey: null, // カゲ：どの立ち眩みのときに、連続技を入れるかを決めたか
      play: SF.cpuPlay ? SF.cpuPlay.create() : null, // 見つけた連続技・セットプレイの進み具合（cpu-play.js）
    };
  }

  function nextLevel(cpu) {
    cpu.level = (cpu.level + 1) % LEVELS.length;
  }

  // 0〜99 の乱数が p より小さければ成功（p%の確率）
  function chance(cpu, p) {
    return SF.rng.nextInt(cpu.rng, 100) < p;
  }

  function pick(cpu, weights) {
    const keys = Object.keys(weights);
    let total = 0;
    for (const k of keys) total += weights[k];
    let r = SF.rng.nextInt(cpu.rng, total);
    for (const k of keys) {
      if (r < weights[k]) return k;
      r -= weights[k];
    }
    return keys[keys.length - 1];
  }

  // 今の相手の様子を覚える。技・飛び道具・ジャンプに番号をつける
  function observe(cpu, state, index) {
    const opp = state.fighters[1 - index];
    if (opp.move && (opp.move !== cpu.oppLastMove || opp.moveFrame < cpu.oppLastFrame)) cpu.oppMoveId += 1;
    cpu.oppLastMove = opp.move;
    cpu.oppLastFrame = opp.moveFrame;
    const projs = state.projectiles.filter((p) => p.owner === 1 - index).map((p) => ({ x: p.x, vx: p.vx, guard: "mid" }));
    // ムクロの頭の攻撃も飛び道具と同じように見張る（頭転がしは下段）
    const oh = opp.head;
    if (oh && (oh.state === "roll" || oh.state === "bite" || oh.state === "hop") && !oh.hit) projs.push({ x: oh.x, vx: oh.vx || oh.dir, guard: oh.state === "roll" ? "low" : "mid" });
    if (projs.length > cpu.oppProjCount) cpu.projId += 1;
    cpu.oppProjCount = projs.length;
    const air = !opp.onGround && opp.pose === SF.game.POSE.JUMP;
    if (air && !cpu.oppWasAir) cpu.jumpId += 1;
    cpu.oppWasAir = air;
    cpu.history.push({
      x: opp.x,
      y: opp.y,
      vx: opp.vx,
      vy: opp.vy,
      onGround: opp.onGround,
      pose: opp.pose,
      move: opp.move,
      moveFrame: opp.moveFrame,
      moveHit: opp.moveHit,
      moveId: cpu.oppMoveId,
      jumpId: cpu.jumpId,
      projs,
      projId: cpu.projId,
    });
    if (cpu.history.length > HISTORY) cpu.history.shift();
  }

  // 反応の速さのぶんだけ前の相手の様子
  function seen(cpu) {
    const delay = LEVELS[cpu.level].reaction;
    const i = Math.max(0, cpu.history.length - 1 - delay);
    return cpu.history[i];
  }

  // delay フレーム前の相手の様子
  function seenAgo(cpu, delay) {
    return cpu.history[Math.max(0, cpu.history.length - 1 - delay)];
  }

  // 今の脅威（相手の技・飛び道具）が、見てから反応のフレーム数より前から出ていた（＝もう見えている）か
  function visibleThreat(cpu, lv, t) {
    const ov = seenAgo(cpu, lv.see);
    if (t.kind === "p") return ov.projId >= t.id && ov.projs.length > 0;
    return ov.moveId === t.id && !!ov.move;
  }

  // 構え（読み）を決め直す：反応の速さごとに、立ちガード・しゃがみガード・投げ抜け狙いのどれで待つか。
  // 学習AIや様子見で後ろ（ガード）を押しているときは、その構え
  function updateStance(cpu, lv, back) {
    if (cpu.stanceTimer > 0) {
      cpu.stanceTimer -= 1;
      return;
    }
    cpu.stanceTimer = lv.reaction;
    if (cpu.hold & back) cpu.stance = cpu.hold & BUTTON.DOWN ? "crouch" : "stand";
    else cpu.stance = chance(cpu, lv.tech) ? "tech" : chance(cpu, CROUCH_GUESS) ? "crouch" : "stand";
  }

  // 見えている相手の技が、自分に届きそうなら { key, guard } を返す（ガードの種類 "mid"・"low"・"high"・"air"）
  function threat(cpu, me, opp, o) {
    const dist = Math.abs(me.x - o.x) / S;
    // 飛び道具がこちらに向かってきている
    for (const p of o.projs) {
      const toward = Math.sign(me.x - p.x) === Math.sign(p.vx);
      if (toward && Math.abs(me.x - p.x) / S < PROJECTILE_ALERT) return { key: "p" + o.projId, kind: "p", id: o.projId, guard: p.guard || "mid" };
    }
    if (!o.move || o.moveHit) return null;
    const m = CHARACTERS[opp.charId].moves[o.move];
    // ガードできない投げの技（ゴウの岩落とし・大地落とし）：掴まれる前なら、弱攻撃で止めるか跳んで避ける（guard: "grab"）
    // （暗転のあとでは避けられない大地落としは除く）
    if (m && m.kind === "throw" && o.move !== "throw" && !m.antiAir && !m.catchAfterFreeze && o.moveFrame < m.startup) {
      let grabReach = m.hitbox.x2 + CHARACTERS[me.charId].width / 2 + 10;
      if (m.lunge) grabReach += (m.lunge.to - m.lunge.from + 1) * m.lunge.speed;
      return dist <= grabReach ? { key: "m" + o.moveId, kind: "m", id: o.moveId, guard: "grab", lunge: !!m.lunge } : null;
    }
    // バーストは防げる。相手がやられ終わる前に出るので、連続技を途中で止めて備えていたときだけ間に合う
    if (m && m.kind === "burst" && o.moveFrame < m.startup + m.active && dist <= m.area.x2 + CHARACTERS[me.charId].width / 2) return { key: "m" + o.moveId, kind: "m", id: o.moveId, guard: "mid" };
    if (!m || m.kind === "throw" || !m.hitbox) return null;
    // 当たる時間が終わった技はもう怖くない
    if (o.moveFrame >= m.startup + m.active) return null;
    let reach = m.hitbox.x2 + CHARACTERS[me.charId].width / 2 + 30;
    if (m.lunge) reach += (m.lunge.to - m.lunge.from + 1) * m.lunge.speed;
    if (m.fly) reach += (m.fly.to - m.fly.from + 1) * m.fly.speed;
    if (m.dive) reach += 100;
    if (dist > reach) return null;
    return { key: "m" + o.moveId, kind: "m", id: o.moveId, guard: m.guard };
  }

  // 自分の技の届く距離（体の中心どうしの距離、ピクセル）
  function reachOf(me, opp, name) {
    const m = CHARACTERS[me.charId].moves[name];
    return m.hitbox.x2 + CHARACTERS[opp.charId].width / 2 - 6;
  }

  // forward・back は、必殺技の種類を決める方向キー。種類と方向はキャラの specials で決まる
  //   （ソウマ：方向なし＝shot、前＝rush、下＝rise、後ろ＝feint。ゴウ：方向なし＝grab、前＝rush、下＝lift、後ろ＝stomp）
  function buttonFor(kind, forward = 0, back = 0, charId = "soma") {
    const sp = /^([a-z]+)(Light|Medium|Heavy)$/.exec(kind);
    const specials = (CHARACTERS[charId] && CHARACTERS[charId].specials) || CHARACTERS.soma.specials;
    const dirName = sp && Object.keys(specials).find((k) => specials[k] === sp[1]);
    if (sp && dirName) {
      const dir = { neutral: 0, forward, down: BUTTON.DOWN, back }[dirName];
      return BUTTON.SPECIAL | dir | { Light: BUTTON.LIGHT, Medium: BUTTON.MEDIUM, Heavy: BUTTON.HEAVY }[sp[2]];
    }
    return {
      light: BUTTON.LIGHT,
      medium: BUTTON.MEDIUM,
      heavy: BUTTON.HEAVY,
      special: BUTTON.SPECIAL,
    }[kind];
  }

  // このフレームのCPUの入力を作る。index はCPUが何番目のキャラか
  function input(cpu, state, index) {
    const { POSE, PHASE, isFree } = SF.game;
    const lv = LEVELS[cpu.level];
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    if (lv.model && SF.ai && SF.ai.ready(me.charId, opp.charId)) {
      cpu.ai ||= SF.ai.createAi(SF.ai.modelOf(me.charId), cpu.seed, { table: cpu.table });
      return SF.ai.input(cpu.ai, state, index);
    }
    observe(cpu, state, index);
    const o = seen(cpu);
    // 学習AI：ダウンした回数を数える（学ぶ部分が、相手をダウンさせたら得点を足す）
    if (cpu.learner) {
      for (const k of [0, 1]) {
        const down = state.fighters[k === 0 ? index : 1 - index].pose === SF.game.POSE.DOWN;
        if (down && !cpu.downWas[k]) cpu.learner.downCount[k] += 1;
        cpu.downWas[k] = down;
      }
    }
    const forward = me.facing === 1 ? BUTTON.RIGHT : BUTTON.LEFT;
    const back = me.facing === 1 ? BUTTON.LEFT : BUTTON.RIGHT;

    let out = 0;
    cpu.noGuard = 0; // このフレームで押さない方向キー（ガードしないと決めた技の間の「後ろ」）
    if (state.round.phase !== PHASE.FIGHT) {
      if (cpu.learner) SF.learn.endRound(cpu.learner, state, index); // ラウンドの勝ち負けを学習に伝える
      cpu.queue = [];
      cpu.hold = 0;
      cpu.thinkTimer = 0;
      cpu.macro = null;
      return finish(cpu, 0);
    }

    // 自分の技に番号をつける（連続技の管理）。つなぎのボタンで出た技でなければ、連続技はここから
    if (me.move && (me.move !== cpu.myLastMove || me.moveFrame < cpu.myLastFrame)) {
      cpu.myMoveId += 1;
      if (cpu.comboPressedFor !== cpu.myMoveId - 1) {
        cpu.comboFrom = me.move;
        cpu.comboStep = 0;
        cpu.comboStop = null;
      }
    }
    cpu.myLastMove = me.move;
    cpu.myLastFrame = me.moveFrame;

    // 掴まれた：投げ抜けを狙って待っていたときだけ、少し遅れてU＋I（投げを読んでいなければ抜けられない）
    updateStance(cpu, lv, back);
    if (me.pose === POSE.THROWN) {
      cpu.queue = [];
      cpu.hold = 0;
      if (!cpu.grabbed) {
        cpu.grabbed = state.frame;
        cpu.techAt = cpu.stance === "tech" ? state.frame + 2 + SF.rng.nextInt(cpu.rng, 5) : -1;
      }
      if (state.frame === cpu.techAt) out = throwButtons(me.charId);
      return finish(cpu, out);
    }
    cpu.grabbed = 0;

    // ためる技（リンの突進拳）：決めたフレーム数だけ O を押し続けてから離す
    if (cpu.chargeLeft > 0) {
      cpu.chargeLeft -= 1;
      if (me.move === "special" || (isFree(me) && cpu.chargeLeft > 0)) {
        cpu.prev = BUTTON.SPECIAL | cpu.hold;
        return cpu.prev;
      }
      cpu.chargeLeft = 0;
    }

    // バースト：大きな連続技を受けたら、連続技1回ごとに1回だけ決める
    if (me.combo === 0) cpu.burstPlan = null;
    else if (cpu.burstPlan === null && me.comboDamage >= GAUGE4.burstDamage && SF.game.canBurst(me)) {
      cpu.burstPlan = chance(cpu, (lv.superUse * GAUGE4.burst) / 100);
      if (cpu.burstPlan) {
        cpu.queue = Array(4 + SF.rng.nextInt(cpu.rng, 8)).fill(0).concat(BURST);
        return finish(cpu, 0);
      }
    }

    // 見つけた連続技・セットプレイ（データのあるキャラ。cpu-play.js）
    const found = !!cpu.play && SF.cpuPlay.usable(cpu, me, opp);
    if (found) {
      const v = SF.cpuPlay.step(cpu, state, index, lv);
      if (v !== null) return finish(cpu, v, true);
    }

    // 決めてある入力があればそれを出す（ボタンを押す・離す、しゃがんでからOなど）
    if (cpu.queue.length) return finish(cpu, cpu.queue.shift());

    // 連続技：自分の技が当たったら、決めた確率で次のボタンを押す
    //   ガードされたときは、ガードされても続ける連続技（BLOCK_COMBOS、リンの練気の間は BUFF_COMBOS）だけ
    //   ヒット確認：当たったかガードされたかは「見てから反応」のフレーム数がたってからわかる。
    //   それより前に技が終わってしまう（弱攻撃など）ときは、見ずに次をつなぐか（commit の確率、連続技1回ごとに決める）、そこで止めるかを決める。
    //   見ずにつなぐと、ガードされていてもつないでしまう（隙をさらす）。つないでいる間に見えたら、そこからは見て決める
    if (me.move && me.moveHit && (opp.pose === POSE.HIT || opp.pose === POSE.BLOCK) && cpu.contactFor !== cpu.myMoveId) {
      cpu.contactFor = cpu.myMoveId;
      // 連続技の1発目が当たった（ガードされた）時から数える。2発目・3発目の間に見えれば、そこで確認できる
      if (cpu.comboStep === 0) {
        cpu.contactAt = state.frame;
        cpu.blindGo = null;
      }
      // この技が終わるまでに見えるか（当たった瞬間に止まる時間は、ガードされたときの短い方で数える。どちらかはまだわからないので）
      const mm = CHARACTERS[me.charId].moves[me.move];
      const left = mm.startup - 1 + mm.active + mm.recovery - me.moveFrame + SF.game.hitstopOf(me.charId, me.move, true);
      cpu.blind = state.frame - cpu.contactAt + left < lv.see;
      if (cpu.blind && cpu.blindGo === null) cpu.blindGo = chance(cpu, lv.commit);
    }
    const confirmed = state.frame - cpu.contactAt >= lv.see;
    const blocked = opp.pose === POSE.BLOCK && !(cpu.blind && cpu.blindGo);
    if (!found && me.move && me.moveHit && (opp.pose === POSE.HIT || opp.pose === POSE.BLOCK) && cpu.comboPressedFor !== cpu.myMoveId && (confirmed || cpu.blind)) {
      const buffed = SF.game.cancelAllActive(me);
      const routes = buffed && BUFF_COMBOS[me.charId] ? BUFF_COMBOS[me.charId] : blocked ? BLOCK_COMBOS[me.charId] : COMBOS[me.charId];
      // 見ずに止めると決めたら、つながない。ただし弱攻撃へのつなぎ（ガードされても隙が少ない）は、見る時間をかせぐためにつなぐ。
      // リンの練気の間は、ガードされても続けられるのでつなぐ
      let route = (routes || {})[cpu.comboFrom];
      const nextMove = route && route[cpu.comboStep];
      if (cpu.blind && !cpu.blindGo && !buffed && nextMove !== "light" && nextMove !== "crouchLight") route = null;
      if (route && cpu.comboStep < route.length) {
        // 最後までつなぐかを1回だけ決める。失敗するときは途中のどこかで止める（1回もつながないこともある）
        if (cpu.comboStop === null) {
          cpu.comboStop = chance(cpu, lv.combo) ? route.length : SF.rng.nextInt(cpu.rng, route.length);
          // ゲージが満タンなら、最後のつなぎをゲージ技にするかを決める（当たる技で、そのまま連続技になるカゲツの月影斬だけ）
          const sup = CHARACTERS[me.charId].moves.super;
          cpu.comboSuper = !!(sup && sup.hitbox) && !(SUPER_PLAN[me.charId] || {}).confirm && SF.game.gaugeFull(me) && chance(cpu, lv.superUse);
        }
        if (cpu.comboStep < cpu.comboStop) {
          const last = cpu.comboStep === route.length - 1;
          let next = last && cpu.comboSuper && SF.game.gaugeFull(me) ? "super" : route[cpu.comboStep];
          if (next === "ender") {
            // 自分が画面端を背負っていれば、位置が入れ替わる技で抜け出す
            const behind = (me.facing === 1 ? me.x / S : SF.constants.STAGE_WIDTH - me.x / S) < 220;
            const pf = profile4(me.charId);
            next = behind && pf.swapEnder ? pf.swapEnder : pick(cpu, pf.enders);
            // ゲージがあれば、ゲージ技で締める
            if (SF.game.hasBars(me, 3) && chance(cpu, (lv.superUse * GAUGE4.super3) / 100)) next = "super3";
            else if (SF.game.hasBars(me, 1) && chance(cpu, (lv.superUse * GAUGE4.super1 * (SF.game.hasBars(me, 2) ? 0.6 : 1)) / 100)) next = "super1";
          }
          cpu.comboStep += 1;
          cpu.comboPressedFor = cpu.myMoveId;
          const down = cpu.comboFrom.startsWith("crouch") ? BUTTON.DOWN : 0;
          if (next === "super") cpu.queue.push(down, down | SUPER);
          else if (next === "super1") cpu.queue.push(0, SUPER1);
          else if (next === "super3") cpu.queue.push(0, SUPER3, ...Array(CHARACTERS[me.charId].moves.super3.freeze).fill(0), BUTTON.MEDIUM); // 暗転のあとすぐ動けるので、中攻撃からもう一度
          else if (next === "crouchSpecial") cpu.queue.push(BUTTON.DOWN, BUTTON.DOWN | BUTTON.SPECIAL);
          else if (next === "crouchLight") cpu.queue.push(BUTTON.DOWN, BUTTON.DOWN | BUTTON.LIGHT);
          else if (next === "crouchMedium") cpu.queue.push(BUTTON.DOWN, BUTTON.DOWN | BUTTON.MEDIUM);
          else if (next === "crouchHeavy") cpu.queue.push(BUTTON.DOWN, BUTTON.DOWN | BUTTON.HEAVY);
          else if (next === "special") cpu.queue.push(0, BUTTON.SPECIAL); // O は S を離して（S＋O の対空技にならないように）
          else cpu.queue.push(0, buttonFor(next, forward, back, me.charId));
          return finish(cpu, cpu.queue.shift());
        }
        cpu.comboPressedFor = cpu.myMoveId;
      }
    }

    // キャンセル（4ボタンのキャラ）：当てた強攻撃からもう一度攻める。防がれて反撃される技の隙を消す
    if (me.move && me.moveHit && me.onGround && cpu.cancelKey !== cpu.myMoveId && confirmed && SF.game.canCancel(me)) {
      const mm = CHARACTERS[me.charId].moves[me.move];
      const hit = me.moveLanded && me.move === "standHeavy" && opp.pose === POSE.HIT;
      const unsafe = !me.moveLanded && opp.pose === POSE.BLOCK && mm.blockAdv <= -11;
      if (hit || unsafe) {
        cpu.cancelKey = cpu.myMoveId;
        if (chance(cpu, (lv.superUse * (hit ? GAUGE4.cancelHit : GAUGE4.cancelBlock)) / 100)) {
          cpu.hold = 0;
          cpu.thinkTimer = 0;
          const aim = hit || chance(cpu, 60) ? forward : back;
          cpu.queue = Array(state.hitstop + SF.characters.BATTLE.cancel.freeze).fill(aim);
          if (hit) cpu.queue.push(BUTTON.MEDIUM);
          return finish(cpu, CANCEL);
        }
      }
    }

    // 投げのあと（4ボタンのキャラ）：キャンセルで追いかけて、浮いている相手に追撃する
    if (!found && me.pose === POSE.THROW && !me.move && !me.grab && me.stun > 0 && opp.pose === POSE.LAUNCH && cpu.cancelKey !== "throw" + opp.tumbles + cpu.myMoveId && confirmed && SF.game.canCancel(me)) {
      cpu.cancelKey = "throw" + opp.tumbles + cpu.myMoveId;
      if (chance(cpu, (lv.superUse * GAUGE4.cancelThrow) / 100)) {
        cpu.hold = 0;
        cpu.thinkTimer = 0;
        cpu.queue = Array(state.hitstop + SF.characters.BATTLE.cancel.freeze).fill(forward);
        cpu.queue.push(BUTTON.MEDIUM);
        return finish(cpu, CANCEL);
      }
    }

    // カゲ：分身がいる間は、自分の攻撃が当たる少し前に入れ替えて、相手の後ろから当てる（技1つごとに決める）
    if (me.clone && me.move && me.onGround && me.swapCool === 0 && cpu.swapKey !== cpu.myMoveId) {
      const mm = CHARACTERS[me.charId].moves[me.move];
      if (mm && mm.hitbox && me.moveFrame >= Math.max(1, mm.startup - 4)) {
        cpu.swapKey = cpu.myMoveId;
        if (chance(cpu, (lv.combo * KAGE_SWAP) / 100)) return finish(cpu, SUPER);
      }
    }

    // ソウマ：天衝掌・極で浮かせたら、ジャンプで追いかけて 弱 → 弱 → 中 → 空中の必殺技
    if (me.move === "riseHeavy" && me.moveLanded && opp.pose === POSE.LAUNCH && cpu.launchKey !== cpu.myMoveId) {
      cpu.launchKey = cpu.myMoveId;
      if (chance(cpu, lv.combo)) return finish(cpu, BUTTON.JUMP | forward);
    }
    if (!me.onGround && opp.juggle > 0 && opp.pose === POSE.LAUNCH && CHARACTERS[me.charId].buttons === 4) {
      const next = !me.move && !me.airAttackUsed ? "light" : me.moveHit && me.move === "airLight" ? (me.airLights < 2 ? "light" : "medium") : me.moveHit && me.move === "airMedium" ? pick(cpu, profile4(me.charId).airFinish) : null;
      const close = Math.abs(me.x - opp.x) / S < 80 && Math.abs(me.y - opp.y) / S < 70;
      if (next && close && cpu.airKey !== `${cpu.myMoveId}${me.move}`) {
        cpu.airKey = `${cpu.myMoveId}${me.move}`;
        return finish(cpu, buttonFor(next, forward, back, me.charId));
      }
    }

    // ガード：相手が技を出したら、技1つごとに決める。
    //   見えるまで（see フレーム）は、構え（読み）で受ける：構えが合っていて guardOk なら防げる。下段に立ちガード、中段（上から）にしゃがみガードは外れ。
    //     投げ抜け狙いで待っていたときは、しゃがみガードで受けるが、打撃をガードできる確率が半分
    //   見えてからは、正しい種類のガードをする（技1つごとに guard の確率）。発生の遅い技なら間に合う
    const t = threat(cpu, me, opp, cpu.history[cpu.history.length - 1]);
    if (t) {
      if (cpu.guardKey !== t.key) {
        cpu.guardKey = t.key;
        cpu.guardOk = chance(cpu, cpu.stance === "tech" ? lv.guard / 2 : lv.guard);
        cpu.seenOk = null;
        cpu.reversalOk = false;
        const cornered = Math.min(me.x / S, SF.constants.STAGE_WIDTH - me.x / S) < 140;
        cpu.gaugeGuard = CHARACTERS[me.charId].buttons === 4 && SF.game.hasBars(me, 0.5) && chance(cpu, (lv.superUse * GAUGE4.guard * (cornered ? 2 : 1)) / 100);
      }
      const visible = visibleThreat(cpu, lv, t);
      if (visible && cpu.seenOk === null) {
        cpu.seenOk = chance(cpu, lv.guard);
        // 切り返し：ゲージが満タンで、出だしが無敵のゲージ技があれば、見えた相手の技（飛び道具でないもの）にゲージ技を合わせるかを決める
        const sup = CHARACTERS[me.charId].moves.super;
        cpu.reversalOk = !!(sup && sup.invincible) && t.kind === "m" && SF.game.gaugeFull(me) && chance(cpu, lv.superUse / 2);
        if (CHARACTERS[me.charId].buttons === 4) cpu.reversalOk = t.kind === "m" && Math.abs(me.x - opp.x) / S < 130 && SF.game.hasBars(me, 1) && chance(cpu, (lv.superUse * GAUGE4.reversal) / 100);
      }
      if (cpu.reversalOk && isFree(me) && me.onGround && me.landingTimer === 0) {
        cpu.reversalOk = false;
        cpu.hold = 0;
        cpu.thinkTimer = 0;
        return finish(cpu, CHARACTERS[me.charId].buttons === 4 ? SUPER1 : SUPER);
      }
      // 跳んでいる相手の空中攻撃は、跳んだのが見えていれば立ちガードで待てる
      const airSeen = t.guard === "air" && !seenAgo(cpu, lv.see).onGround;
      let guardAs = null; // "stand"・"crouch"・null（ガードしない）
      if (t.guard === "grab") {
        // ガードできない投げの技：見えてから（突進するもの）か、投げ抜け狙いで待っていたときだけ逃げられる
        const dodge = visible ? cpu.seenOk : cpu.stance === "tech" && cpu.guardOk;
        // 突進して掴む技（大地落とし）は後ろへ跳んで避け、その場で掴む技（岩落とし）は弱攻撃で止める
        if (dodge && isFree(me) && me.onGround && me.landingTimer === 0) {
          cpu.guardOk = false;
          cpu.seenOk = false;
          cpu.hold = 0;
          cpu.thinkTimer = 0;
          if (t.lunge) {
            cpu.hold = back;
            cpu.thinkTimer = 50;
            return finish(cpu, BUTTON.JUMP | back);
          }
          return finish(cpu, BUTTON.LIGHT);
        }
      } else if (visible || airSeen) {
        if (visible ? cpu.seenOk : cpu.guardOk) guardAs = t.guard === "low" ? "crouch" : t.guard === "mid" && cpu.stance !== "stand" ? "crouch" : "stand";
      } else if (cpu.guardOk) {
        // 投げ抜け狙いのときは、しゃがみガードしながら投げに備える
        guardAs = cpu.stance === "stand" ? "stand" : "crouch";
      }
      // 空中ガード（4ボタンのキャラ）：跳んでいる間に技を出していなければ、相手と反対を押して防ぐ
      if (!me.onGround && CHARACTERS[me.charId].buttons === 4 && !me.move && t.guard !== "grab" && (cpu.guardOk || cpu.seenOk)) {
        const gg = cpu.gaugeGuard && SF.characters.BATTLE.gaugeGuard.air;
        return finish(cpu, (me.x < opp.x ? BUTTON.LEFT : BUTTON.RIGHT) | (gg ? BUTTON.SPECIAL : 0), gg);
      }
      // 見えた飛び道具は、ときどき霞抜けですり抜ける
      if (t.kind === "p" && visible && cpu.seenOk && CHARACTERS[me.charId].buttons === 4 && cpu.dodgeKey !== t.key && isFree(me) && me.onGround && me.landingTimer === 0) {
        cpu.dodgeKey = t.key;
        if (chance(cpu, SHOT_DODGE)) {
          cpu.noGuard = 0;
          return finish(cpu, buttonFor(profile4(me.charId).dodge, forward, back, me.charId));
        }
      }
      if (t.guard !== "grab" && guardAs && me.onGround) {
        cpu.hold = 0;
        cpu.thinkTimer = 0;
        return finish(cpu, back | (guardAs === "crouch" ? BUTTON.DOWN : 0) | (cpu.gaugeGuard ? BUTTON.SPECIAL : 0), cpu.gaugeGuard);
      } else if (t.guard !== "grab") {
        // ガードしないと決めた技の間は、何をしていても後ろを押さない（構えない）。
        // 学習AIが「下がる」「しゃがみガード」を選ぶと、決めた確率より多くガードできてしまうため
        cpu.noGuard = back;
        cpu.hold &= ~back;
      }
    }
    // ガード硬直の間は構えを続ける（次の技にも備える）
    if (me.pose === POSE.BLOCK && !cpu.noGuard) return finish(cpu, back | (me.crouching ? BUTTON.DOWN : 0) | (cpu.gaugeGuard ? BUTTON.SPECIAL : 0), cpu.gaugeGuard);

    const free = isFree(me) && me.onGround && me.landingTimer === 0;
    const dist = Math.abs(me.x - o.x) / S;

    // 対空：相手が跳んできたら、ジャンプ1回ごとに対空技を出すかを決める
    if (free && !o.onGround && o.pose === POSE.JUMP && dist < (CHARACTERS[me.charId].buttons === 4 ? ANTI_AIR_RANGE4 : ANTI_AIR_RANGE)) {
      const key = o.jumpId;
      if (cpu.antiAirKey !== key) {
        cpu.antiAirKey = key;
        cpu.antiAirOk = chance(cpu, lv.antiAir);
        cpu.antiAirFar = chance(cpu, 45); // 4ボタン：前へ出る中で早めに落とすか、引きつけて弱・強で落とすか
      }
      const four = CHARACTERS[me.charId].buttons === 4;
      const pf = four && profile4(me.charId);
      if (pf && pf.antiAirWhen) {
        if (cpu.antiAirOk && pf.antiAirWhen(dist, o)) {
          cpu.antiAirOk = false;
          cpu.hold = 0;
          return finish(cpu, buttonFor(pf.antiAirPick(dist, (SF.constants.GROUND_Y * S - o.y) / S), forward, back, me.charId));
        }
      } else if (cpu.antiAirOk && o.vy > -4 * S && (!four || cpu.antiAirFar || dist <= 95)) {
        cpu.antiAirOk = false;
        cpu.hold = 0;
        // 4ボタン：遠めの跳びは前へ出る中、近い跳びは隙の少ない弱（ときどき無敵の強）
        const aa = profile4(me.charId).antiAir;
        if (four) return finish(cpu, buttonFor(cpu.antiAirFar && dist > 60 ? aa.far : chance(cpu, 25) ? aa.strong : aa.fast, forward, back, me.charId));
        cpu.queue.push(BUTTON.DOWN | BUTTON.SPECIAL);
        return finish(cpu, BUTTON.DOWN);
      }
    }

    // 浮遊できるキャラ：ジャンプ1回ごとに浮くか・空中の飛び道具を撃つかを決める
    const st = CHARACTERS[me.charId];
    if (!me.onGround && !cpu.myAir) {
      cpu.floatPlan = !!st.float && chance(cpu, FLOAT_CHANCE);
      cpu.airShotPlan = !!st.moves.airSpecial && chance(cpu, AIR_SHOT_CHANCE);
    }
    if (!me.onGround && !cpu.myAir) cpu.airPlan = "undecided";
    cpu.myAir = !me.onGround;
    if (!me.onGround && st.moves.airSpecial && cpu.airShotPlan && !me.move && !me.airAttackUsed && me.vy >= 0) {
      // 斜め下に飛ぶ（相手の高さへ少し曲がる）ので、相手の体に届く横の距離のときに撃つ
      const pr = st.moves.airSpecial.projectile;
      const above = (SF.constants.GROUND_Y * S - me.y) / S + pr.y;
      const realDist = Math.abs(me.x - o.x) / S;
      const land = pr.spawnX + above; // 地面に着く所までの横の距離
      if (o.onGround && realDist > land - 150 && realDist < land + 60 && !state.projectiles.some((p) => p.owner === index)) {
        cpu.airShotPlan = false;
        return finish(cpu, BUTTON.SPECIAL | (cpu.floatPlan ? BUTTON.JUMP : 0) | cpu.hold, true);
      }
    }
    if (!me.onGround && cpu.floatPlan && (me.floating || me.floatLeft > 0)) {
      // 浮く：頂上からジャンプのキーを押し続ける（押しっぱなしでよい）
      const out = BUTTON.JUMP | cpu.hold;
      const realDist = Math.abs(me.x - o.x) / S;
      if (!me.move && !me.airAttackUsed && !cpu.airShotPlan && me.vy >= 0 && realDist < reachOf(me, opp, "airHeavy") + 20 && o.onGround) {
        return finish(cpu, out | (cpu.prev & BUTTON.HEAVY ? 0 : BUTTON.HEAVY), true);
      }
      return finish(cpu, out, true);
    }

    if (me.onGround) cpu.rising = false;
    // 上りの空中攻撃（ゲンマの冥府球をガードさせたあと）：跳んですぐ出す
    if (!me.onGround && cpu.rising && !me.move && !me.airAttackUsed) {
      cpu.rising = false;
      return finish(cpu, BUTTON.HEAVY | cpu.hold);
    }
    // 空中（4ボタンのキャラ）：弱が当たったらもう一度弱、相手も跳んでいれば上に強い中
    if (!me.onGround && CHARACTERS[me.charId].buttons === 4) {
      if (me.move === "airLight" && me.moveHit && cpu.airKey !== cpu.myMoveId) {
        cpu.airKey = cpu.myMoveId;
        if (chance(cpu, lv.combo)) return finish(cpu, BUTTON.LIGHT | cpu.hold);
      }
      if (!me.move && !me.airAttackUsed) {
        const realDist = Math.abs(me.x - o.x) / S;
        // 空中の必殺技：ジャンプ1回ごとに、使うかとその種類を決める
        const pf = profile4(me.charId);
        if (cpu.airPlan === "undecided") cpu.airPlan = chance(cpu, 60) ? pick(cpu, pf.airPlans) : null;
        // 相手も跳んできて近ければ、予定を変えて空中の対空
        if (!o.onGround && o.pose === POSE.JUMP && realDist < 110 && !me.airSpecialUsed && chance(cpu, lv.antiAir / 5)) cpu.airPlan = pf.airAntiAir;
        if (cpu.airPlan && !me.airSpecialUsed) {
          const plan = cpu.airPlan;
          const height = (SF.constants.GROUND_Y * S - me.y) / S;
          const ready =
            plan === pf.airAntiAir
              ? !o.onGround && o.pose === POSE.JUMP && realDist < 110
              : me.vy > -2 * S && height > 60 && pf.airReady(plan, realDist, height);
          if (ready) {
            cpu.airPlan = null;
            return finish(cpu, buttonFor(plan, forward, back, me.charId));
          }
        }
        if (!o.onGround && o.pose === POSE.JUMP && realDist < reachOf(me, opp, "airMedium") && o.y <= me.y + 20 * S && chance(cpu, lv.antiAir / 8)) return finish(cpu, BUTTON.MEDIUM | cpu.hold);
        // 低い所まで落ちてから出す速い弱（強で飛び込むと見せて）
        if (me.vy > 0 && o.onGround && realDist < reachOf(me, opp, "airLight") && chance(cpu, 6)) return finish(cpu, BUTTON.LIGHT | cpu.hold);
      }
    }
    // 空中：落ちてきて相手に届きそうなら空中攻撃
    if (!me.onGround && !me.move && !me.airAttackUsed && me.vy > 0) {
      const realDist = Math.abs(me.x - o.x) / S;
      if (realDist < reachOf(me, opp, "airHeavy") + 20 && o.onGround) {
        return finish(cpu, (cpu.prev & BUTTON.HEAVY ? 0 : BUTTON.HEAVY) | cpu.hold);
      }
    }

    // ムクロ：頭が離れていれば、攻められている（のけぞり・ガード・ダウン）最中でも頭から大口を出して切り返す（1回の攻めごとに決める）
    if (me.head && SUPER_PLAN[me.charId] && SF.game.gaugeFull(me) && me.head.state !== "stunned" && me.head.state !== "super" && (me.pose === POSE.HIT || me.pose === POSE.BLOCK || me.pose === POSE.DOWN)) {
      if (cpu.headSuperKey !== o.moveId) {
        cpu.headSuperKey = o.moveId;
        if (chance(cpu, lv.superUse / 2)) return finish(cpu, SUPER);
      }
    }
    if (!free) return finish(cpu, cpu.hold & ~(BUTTON.LIGHT | BUTTON.MEDIUM | BUTTON.HEAVY | BUTTON.SPECIAL));

    // 学習AIのひとまとまりの攻め（起き攻め・ダッシュからの崩し）の続き
    if (cpu.macro) {
      const out = runMacro(cpu, state, me, opp, forward);
      if (out !== null) return finish(cpu, out);
    }

    // ゲージ技を「相手が動いたのを見て」撃つ（カゲツの月影斬・ゴウの大地落とし）。飛び道具だけの技には撃たない
    const sp = SUPER_PLAN[me.charId];
    if (sp && sp.confirm && SF.game.gaugeFull(me) && o.move && o.onGround && cpu.confirmKey !== o.moveId) {
      const om = CHARACTERS[opp.charId].moves[o.move];
      if (om && !om.projectile && om.recovery !== null && dist <= sp.maxDist) {
        cpu.confirmKey = o.moveId;
        if (chance(cpu, lv.superUse)) {
          cpu.hold = 0;
          cpu.thinkTimer = 0;
          return finish(cpu, SUPER);
        }
      }
    }

    // ゴウの起き攻め：相手が倒れている間に、起き上がりに岩落としを重ねるか、様子を見て対応するかを決める
    //   様子を見るとき：跳んだらつかみ上げ、バックステップしたら止まり際を張り手で叩き、何もしなければ岩落とし
    //   学習AIは、起き攻めも自分で選ぶ（行動の「起き攻め」）ので、ここは使わない
    if (me.charId === "gou" && !cpu.learner && opp.pose === POSE.DOWN && opp.health > 0) {
      if (!cpu.okiPlan) cpu.okiPlan = chance(cpu, lv.combo) ? (chance(cpu, 50) ? "grab" : "watch") : "none";
      const grabReach = reachOf(me, opp, "special") - 6;
      const realDist = Math.abs(me.x - opp.x) / S;
      if (cpu.okiPlan !== "none") {
        // 岩落としの発生に合わせて、起き上がりの瞬間に掴む所で押す
        if (cpu.okiPlan === "grab" && realDist <= grabReach + 4 && opp.downTimer === st.moves.special.startup - 1) {
          cpu.hold = 0;
          return finish(cpu, BUTTON.SPECIAL);
        }
        cpu.hold = realDist > grabReach - 10 ? forward : 0;
        if (cpu.okiPlan === "watch") cpu.okiWatch = 24;
        return finish(cpu, cpu.hold);
      }
    } else if (me.charId === "gou" && cpu.okiPlan) {
      cpu.okiPlan = null;
    }
    if (cpu.okiWatch > 0 && free) {
      cpu.okiWatch -= 1;
      cpu.hold = 0;
      if (!o.onGround && o.pose === POSE.JUMP) {
        cpu.okiWatch = 0;
        cpu.queue.push(BUTTON.DOWN | BUTTON.SPECIAL);
        return finish(cpu, BUTTON.DOWN);
      }
      if (o.pose === POSE.BACKSTEP || (o.pose === POSE.DASH_RECOVERY && dist > reachOf(me, opp, "special"))) {
        cpu.okiWatch = 0;
        return finish(cpu, BUTTON.LIGHT);
      }
      if (cpu.okiWatch === 0 && dist <= reachOf(me, opp, "special")) return finish(cpu, BUTTON.SPECIAL);
      return finish(cpu, 0);
    }

    // ゲンマの冥府球をガードさせている間：球の後ろについて行き、近づいたら上りの空中攻撃か下段で崩す
    const ball = state.projectiles.find((p) => p.owner === index && p.strong);
    if (ball && me.charId === "genma" && !cpu.learner) {
      if (opp.pose === POSE.BLOCK || dist < 200) {
        if (dist > 150) {
          cpu.hold = forward;
          return finish(cpu, forward);
        }
        cpu.thinkTimer = 30;
        if (chance(cpu, 50)) {
          cpu.rising = true;
          cpu.hold = forward;
          return finish(cpu, BUTTON.JUMP | forward);
        }
        cpu.queue.push(BUTTON.DOWN | (chance(cpu, 50) ? BUTTON.LIGHT : BUTTON.HEAVY), BUTTON.DOWN);
        return finish(cpu, BUTTON.DOWN);
      }
    }

    // カゲ：影縛りで相手が立ち眩みになったら、影薙ぎから連続技（立ち眩み1回ごとに決める）
    if (me.charId === "kage" && opp.dizzy && opp.stun > 0 && cpu.dizzyKey !== opp.stun + state.frame) {
      cpu.dizzyKey = opp.stun + state.frame;
      if (chance(cpu, lv.combo)) {
        cpu.hold = 0;
        cpu.thinkTimer = lv.reaction;
        return finish(cpu, BUTTON.HEAVY);
      }
    }

    // 相手が倒れている・投げられているときは、近づいて待つ（学習AIは、倒れている間も表を見て選ぶ）
    if ((o.pose === POSE.DOWN && !cpu.learner) || o.pose === POSE.LAUNCH) {
      cpu.hold = dist > reachOf(me, opp, "standLight") ? forward : 0;
      return finish(cpu, cpu.hold);
    }

    // ムクロの頭（学習AIも、頭の噛みつき・崩し・拾いはここで決める）
    if (me.head && me.charId === "mukuro") {
      const out = mukuroHead(cpu, state, me, opp, o, lv, forward, back);
      if (out !== null) return finish(cpu, out);
    }
    // 相手（ムクロ）の頭が届く所に置いてあれば、先に下段で叩く（学習AIでないとき）
    const oh = opp.head;
    if (!cpu.learner && oh && (oh.state === "rest" || oh.state === "recover") && cpu.headHitKey !== state.frame >> 5) {
      cpu.headHitKey = state.frame >> 5;
      const cl = CHARACTERS[me.charId].moves.crouchLight;
      const ahead = (oh.x - me.x) * me.facing;
      if (ahead > 0 && ahead / S <= cl.hitbox.x2 + CHARACTERS.mukuro.head.size / 2 - 4 && chance(cpu, lv.guard / 2 + 20)) {
        cpu.queue.push(BUTTON.DOWN | BUTTON.LIGHT, BUTTON.DOWN);
        return finish(cpu, BUTTON.DOWN);
      }
    }

    // 様子見：考え直す時間になったら、距離に合わせて行動を選ぶ
    if (cpu.thinkTimer > 0) {
      cpu.thinkTimer -= 1;
      return finish(cpu, cpu.hold);
    }
    cpu.thinkTimer = lv.reaction;
    cpu.hold = 0;
    const plans = PLANS[me.charId] || PLANS.kagetsu;
    const band = dist <= reachOf(me, opp, "standLight") ? "near" : dist <= reachOf(me, opp, "standHeavy") ? "mid" : "far";
    let plan;
    // ゲージが満タンなら、場面に合えばゲージ技を使う。
    //   学習AIは、様子見で使うかどうかを表で選ぶ（行動の「ゲージ技」）。連続技の締め・切り返し・見てから撃つのは反射神経なので、ほかのCPUと同じ
    const grabbable = !sp || !sp.grab || (o.onGround && o.pose !== POSE.HIT && o.pose !== POSE.BLOCK);
    if (sp && !sp.confirm && !cpu.learner && grabbable && SF.game.gaugeFull(me) && sp.bands.includes(band) && dist <= sp.maxDist && chance(cpu, lv.superUse / sp.rate)) {
      return finish(cpu, SUPER);
    }
    if (cpu.learner) {
      // 学習AI：表を見て選ぶ（届かない技を選んでも直さない。空振りして損をしたら、それも学習する）
      plan = SF.learn.decide(cpu.learner, cpu.rng, state, index, o);
    } else {
      plan = pick(cpu, plans[band]);
      // 飛刃は画面に1つまで
      if (plan === "special" && state.projectiles.some((p) => p.owner === index)) plan = "forward";
      if (/^shot/.test(plan) && state.projectiles.some((p) => p.owner === index)) plan = "forward";
      // コマンド投げ（ゴウの岩落とし）は届く距離でだけ
      const spm = st.moves.special;
      if (plan === "special" && spm && spm.kind === "throw" && dist > reachOf(me, opp, "special") + 4) plan = "forward";
      // 4ボタンのコマンド投げ（ゴウの岩落とし）も、届く距離でだけ。四股踏み・大は足元の相手にだけ
      if (/^grab/.test(plan) && dist > reachOf(me, opp, plan) + 4) plan = "forward";
      // 弱いCPUほど、コマンド投げを狙うのを控える（よわい 70%・ふつう 85%・つよい 100% だけ出す）
      if (/^grab/.test(plan) && !chance(cpu, lv.commit + 50)) plan = "light";
      if (plan === "stompHeavy" && dist > reachOf(me, opp, plan)) plan = "forward";
      if (plan === "throw" && dist > reachOf(me, opp, "throw") + 4) plan = "light";
      if (plan === "crouchHeavy" && dist > reachOf(me, opp, "crouchHeavy")) plan = "forward";
    }

    switch (plan) {
      case "okiStrike":
      case "okiLow":
      case "okiThrow": {
        // 起き攻め：相手が倒れていれば、近づいて起き上がりに重ねる。倒れていなければ、ふつうの強攻撃・しゃがみ弱・投げ
        const move = okiMove(st, plan);
        if (opp.pose === POSE.DOWN && opp.health > 0) {
          cpu.macro = { kind: "oki", move, timer: 0 };
          const out = runMacro(cpu, state, me, opp, forward);
          if (out !== null) return finish(cpu, out);
          return finish(cpu, 0);
        }
        return pressMove(cpu, move);
      }
      case "super":
        cpu.hold = 0;
        return finish(cpu, SUPER);
      case "dashThrow":
      case "dashLow": {
        // ダッシュで近づき、着いたら投げ（ゴウは岩落とし）・しゃがみ弱。届かなければ少し歩いてから
        cpu.macro = { kind: "dash", move: plan === "dashThrow" ? okiMove(st, "okiThrow") : "crouchLight", timer: 40 };
        cpu.queue.push(0, forward, forward, forward, forward, forward, forward, forward);
        cpu.thinkTimer = 40;
        return finish(cpu, forward);
      }
      case "special":
        // ためる技（リンの突進拳）は、ためながら近づく：15〜30フレーム押し続けてから離す
        if (st.moves.special.charge) {
          cpu.chargeLeft = 14 + SF.rng.nextInt(cpu.rng, 16);
          cpu.thinkTimer = Math.max(cpu.thinkTimer, cpu.chargeLeft + 10);
          cpu.prev = BUTTON.SPECIAL;
          return BUTTON.SPECIAL;
        }
        return finish(cpu, buttonFor(plan));
      case "light":
      case "medium":
      case "heavy":
      case "shotLight":
      case "shotMedium":
      case "shotHeavy":
      case "rushLight":
      case "rushHeavy":
      case "feintLight":
      case "feintMedium":
      case "feintHeavy":
      case "grabLight":
      case "grabMedium":
      case "grabHeavy":
      case "stompLight":
      case "stompMedium":
      case "stompHeavy":
        return finish(cpu, buttonFor(plan, forward, back, me.charId));
      case "crouchLight":
        cpu.queue.push(BUTTON.DOWN | BUTTON.LIGHT, BUTTON.DOWN);
        return finish(cpu, BUTTON.DOWN);
      case "crouchMedium":
        cpu.queue.push(BUTTON.DOWN | BUTTON.MEDIUM, BUTTON.DOWN);
        return finish(cpu, BUTTON.DOWN);
      case "crouchHeavy":
        cpu.queue.push(BUTTON.DOWN | BUTTON.HEAVY, BUTTON.DOWN);
        return finish(cpu, BUTTON.DOWN);
      case "crouchSpecial":
        cpu.queue.push(BUTTON.DOWN | BUTTON.SPECIAL, BUTTON.DOWN);
        return finish(cpu, BUTTON.DOWN);
      case "throw":
        // 自分の後ろの方が画面端に近ければ、後ろ投げで端へ送る（4ボタンのキャラ）
        return finish(cpu, throwButtons(me.charId) | (CHARACTERS[me.charId].buttons === 4 && (me.facing === 1 ? me.x / S < SF.constants.STAGE_WIDTH * 0.35 : me.x / S > SF.constants.STAGE_WIDTH * 0.65) ? back : 0));
      case "forward":
        cpu.hold = forward;
        return finish(cpu, forward);
      case "back":
        cpu.hold = back;
        return finish(cpu, back);
      case "guardLow":
        cpu.hold = back | BUTTON.DOWN;
        return finish(cpu, cpu.hold);
      case "dash":
        // 前を素早く2回（リンは押している間走る）
        cpu.queue.push(0, forward, forward, forward, forward, forward, forward, forward);
        cpu.thinkTimer = Math.max(cpu.thinkTimer, 10);
        return finish(cpu, forward);
      case "backdash":
        // 後ろを素早く2回
        cpu.queue.push(0, back);
        cpu.thinkTimer = Math.max(cpu.thinkTimer, 10);
        return finish(cpu, back);
      case "jump":
        cpu.hold = forward;
        cpu.thinkTimer = 50; // 着地するまで考え直さない
        return finish(cpu, BUTTON.JUMP | forward);
      case "jumpUp":
        cpu.hold = 0;
        cpu.thinkTimer = 50;
        return finish(cpu, BUTTON.JUMP);
      case "jumpBack":
        cpu.hold = back;
        cpu.thinkTimer = 50;
        return finish(cpu, BUTTON.JUMP | back);
      default:
        // 4ボタンのキャラの必殺技（種類＋強さ。ゲンマの orbLight・walkMedium・trapHeavy など）
        if (/^[a-z]+(Light|Medium|Heavy)$/.test(plan) && CHARACTERS[me.charId].buttons === 4) return finish(cpu, buttonFor(plan, forward, back, me.charId));
        return finish(cpu, 0);
    }
  }

  // ムクロの頭の動かし方。このフレームの入力を返す（何もしないなら null）
  //   ・相手が頭転がしをガードした（当たった）・頭の近くにいるなら、噛みつき
  //   ・噛みつきを当てた・ガードさせたら、這い寄りで近づいて中段・下段・投げの択
  //   ・頭が転がって動けない、または相手からも自分からも遠い所にあれば、拾いに行く（相手の向こうなら跳び越える）
  function mukuroHead(cpu, state, me, opp, o, lv, forward, back) {
    const { POSE } = SF.game;
    const h = me.head;
    const toOpp = Math.abs(h.x - o.x) / S;
    if (h.state === "rest" && toOpp <= MUKURO.BITE_RANGE && o.onGround && chance(cpu, lv.combo)) {
      cpu.bitePlan = true;
      return BUTTON.SPECIAL;
    }
    if (cpu.bitePlan && h.state === "recover" && (opp.pose === POSE.BLOCK || opp.pose === POSE.HIT)) {
      cpu.bitePlan = false;
      const move = pick(cpu, MUKURO.MIX);
      cpu.macro = { kind: "dash", move, timer: 30 };
      cpu.queue.push(0, forward, forward, forward);
      cpu.thinkTimer = 30;
      return forward;
    }
    if (h.state === "stunned" || (h.state === "rest" && toOpp > MUKURO.FETCH_RANGE)) {
      const dx = h.x - me.x;
      const behindOpp = Math.sign(o.x - me.x) === Math.sign(dx) && Math.abs(dx) > Math.abs(o.x - me.x);
      const toward = dx * me.facing > 0 ? forward : back;
      cpu.thinkTimer = 10;
      if (behindOpp && chance(cpu, 30)) {
        cpu.thinkTimer = 50;
        cpu.hold = forward;
        return BUTTON.JUMP | forward;
      }
      if (!behindOpp) {
        cpu.hold = toward;
        return toward;
      }
    }
    return null;
  }

  // 起き攻め・ダッシュからの崩しで使う技の名前。投げは、コマンド投げ（ゴウの岩落とし）があればそちら
  function okiMove(st, plan) {
    if (plan === "okiStrike") return "standHeavy";
    if (plan === "okiLow") return "crouchLight";
    return st.moves.special.kind === "throw" ? "special" : "throw";
  }

  // 技を出す入力（しゃがみ技は、しゃがんでから押す）
  function pressMove(cpu, move) {
    if (move === "crouchLight" || move === "crouchHeavy") {
      cpu.queue.push(BUTTON.DOWN | (move === "crouchLight" ? BUTTON.LIGHT : BUTTON.HEAVY), BUTTON.DOWN);
      return finish(cpu, BUTTON.DOWN);
    }
    if (move === "throw") return finish(cpu, BUTTON.LIGHT | BUTTON.HEAVY);
    return finish(cpu, { standLight: BUTTON.LIGHT, standHeavy: BUTTON.HEAVY, special: BUTTON.SPECIAL }[move]);
  }

  // ひとまとまりの攻めを1フレーム進める。このフレームの入力を返す（終わったら null）
  //   oki：相手が倒れている間に、技が届く所まで歩き、起き上がりの瞬間に当たる（掴む）フレームで押す
  //   dash：ダッシュのあと、技が届けば押す。届かなければ timer の間は歩いて近づく
  function runMacro(cpu, state, me, opp, forward) {
    const mc = cpu.macro;
    const st = CHARACTERS[me.charId];
    // 頭が外れているムクロの I は振り下ろし
    const name = mc.move === "standHeavy" && me.head && st.moves.headlessHeavy ? "headlessHeavy" : mc.move;
    const m = st.moves[name];
    const reach = reachOf(me, opp, mc.move === "special" && m.kind === "throw" ? "special" : name) - 6;
    const realDist = Math.abs(me.x - opp.x) / S;
    if (mc.kind === "oki") {
      if (opp.pose !== POSE_DOWN() || opp.health <= 0) {
        cpu.macro = null;
        return null;
      }
      // 起き上がりの瞬間（downTimer が 0 になったフレームの次）に、技の当たる時間（投げは掴む時間）の始めが来るように押す
      const crouch = mc.move === "crouchLight";
      const pressAt = m.startup - 1 + (crouch ? 1 : 0);
      if (realDist <= reach + 4 && opp.downTimer === pressAt) {
        cpu.macro = null;
        cpu.hold = 0;
        cpu.thinkTimer = Math.max(cpu.thinkTimer, m.startup + 4);
        if (crouch) {
          cpu.queue.push(BUTTON.DOWN | BUTTON.LIGHT, BUTTON.DOWN);
          return BUTTON.DOWN;
        }
        return mc.move === "throw" ? BUTTON.LIGHT | BUTTON.HEAVY : mc.move === "special" ? BUTTON.SPECIAL : BUTTON.HEAVY;
      }
      cpu.hold = realDist > reach - 10 ? forward : 0;
      cpu.thinkTimer = Math.max(cpu.thinkTimer, 2);
      return cpu.hold;
    }
    // dash
    mc.timer -= 1;
    if (realDist <= reach + 4 && (mc.move === "crouchLight" || opp.onGround)) {
      cpu.macro = null;
      cpu.hold = 0;
      cpu.thinkTimer = Math.max(cpu.thinkTimer, m.startup + 4);
      if (mc.move === "crouchLight") {
        cpu.queue.push(BUTTON.DOWN | BUTTON.LIGHT, BUTTON.DOWN);
        return BUTTON.DOWN;
      }
      if (mc.move === "standHeavy") return BUTTON.HEAVY;
      return mc.move === "throw" ? BUTTON.LIGHT | BUTTON.HEAVY : BUTTON.SPECIAL;
    }
    if (mc.timer <= 0) {
      cpu.macro = null;
      return null;
    }
    cpu.hold = forward;
    return forward;
  }
  const POSE_DOWN = () => SF.game.POSE.DOWN;

  // 前のフレームから押しっぱなしのボタンは、いったん離さないと「押した」にならない。
  // 方向キーは押しっぱなしでよいが、攻撃ボタンとジャンプは押しっぱなしにしない
  // hold＝浮くためのジャンプ・ゲージガードの必殺技のキーを、押しっぱなしにしてよい
  function finish(cpu, out, hold = false) {
    out &= ~(cpu.noGuard || 0);
    const taps = BUTTON.LIGHT | BUTTON.MEDIUM | BUTTON.HEAVY | (hold ? 0 : BUTTON.SPECIAL | BUTTON.JUMP);
    if (out & cpu.prev & taps) {
      // 押しっぱなしになってしまうので、このフレームは離して次のフレームで押し直す
      cpu.queue.unshift(out);
      out &= ~taps;
    }
    cpu.prev = out;
    return out;
  }

  SF.cpu = { LEVELS, LEARN_LEVEL, createCpu, nextLevel, input };
})(globalThis);

// 仮の練習相手。CPU（制作順5）ができるまで、右の相手をこれで動かす。
// プレイヤーと同じ「キー入力」を作って渡すだけで、特別な動きはしない。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const { BUTTON } = SF.input;

  const MODES = [
    { id: "idle", label: "何もしない" },
    { id: "guardStand", label: "立ちガード" },
    { id: "guardCrouch", label: "しゃがみガード" },
    { id: "guardTech", label: "立ちガード＋投げ抜け" },
    { id: "attack", label: "攻撃をくり返す" },
    { id: "jump", label: "ジャンプをくり返す" },
    { id: "guardAir", label: "ジャンプして空中ガード" },
    { id: "gaugeGuard", label: "ゲージガード" },
    { id: "burst", label: "ランダムにバースト" },
  ];

  // 攻撃をくり返すときの順番
  const PATTERN = ["light", "heavy", "crouchLight", "crouchHeavy", "jumpLight", "jumpHeavy", "special", "crouchSpecial", "throw"];
  const PATTERN4 = ["light", "medium", "heavy", "crouchLight", "crouchMedium", "crouchHeavy", "jumpLight", "jumpMedium", "jumpHeavy", "shotLight", "shotMedium", "shotHeavy", "rushLight", "rushMedium", "rushHeavy", "riseLight", "riseMedium", "riseHeavy", "feintLight", "feintMedium", "feintHeavy", "throw", "super1", "super3",
    "airShotLight", "airShotMedium", "airShotHeavy", "airRushLight", "airRushMedium", "airRushHeavy", "airRiseLight", "airRiseMedium", "airRiseHeavy"]; // 4ボタンのキャラ
  const CYCLE = 75; // 1つの技を出してから次の技までのフレーム
  const NEAR = 120; // これより離れていたら歩いて近づく（ピクセル）
  const THREAT_NEAR = 260; // 相手の飛び道具がこれより近ければガードする（ピクセル）
  const BURST_HIT = 30; // 1発受けるごとに、バーストを出すと決める確率（%）
  const BURST_DOWN = 50; // ダウンしたときに、バーストを出すと決める確率（%）
  const THROW_NEAR = 70; // 投げのときはここまで近づく

  function createDummy() {
    return { mode: 0, t: 0, rng: SF.rng.createRng(1), combo: 0, pose: null, burstWait: -1 };
  }

  function nextMode(d) {
    d.mode = (d.mode + 1) % MODES.length;
    d.t = 0;
    d.burstWait = -1;
  }

  // ランダムにバースト：攻撃を受けるたびと、ダウンしたときに、出すかどうかと出すまでの間をくじで決める
  function burstInput(d, state, me) {
    const roll = (n) => SF.rng.nextInt(d.rng, n);
    const down = me.pose === SF.game.POSE.DOWN;
    const thrown = me.pose === SF.game.POSE.THROWN;
    if (me.combo === 0 && !thrown) d.burstWait = -1;
    if (d.burstWait < 0 && thrown && d.pose !== me.pose && roll(100) < BURST_HIT) d.burstWait = roll(6);
    if (d.burstWait < 0 && me.combo > d.combo && roll(100) < BURST_HIT) d.burstWait = roll(12);
    if (d.burstWait < 0 && down && d.pose !== me.pose && roll(100) < BURST_DOWN) d.burstWait = roll(25);
    d.combo = me.combo;
    d.pose = me.pose;
    if (d.burstWait < 0 || state.hitstop > 0) return 0;
    d.burstWait -= 1;
    return d.burstWait < 0 && SF.game.canBurst(me) ? BUTTON.BURST : 0;
  }

  // 練習相手のこのフレームの入力を作る。index は練習相手が何番目のキャラか
  function input(d, state, index) {
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    const back = me.facing === 1 ? BUTTON.LEFT : BUTTON.RIGHT;
    const forward = me.facing === 1 ? BUTTON.RIGHT : BUTTON.LEFT;
    const mode = MODES[d.mode].id;
    // 相手が技を出している間（とガード中）だけ後ろを押す。押しっぱなしだと端まで下がってしまうため
    // 相手の飛び道具・罠・門の球が近くにあるときと、分身・影が技を出している間もガードする
    const near = (x) => Math.abs(x - me.x) / SF.constants.SCALE < THREAT_NEAR;
    const threatened =
      opp.move !== null ||
      me.pose === SF.game.POSE.BLOCK ||
      state.projectiles.some((p) => p.owner === 1 - index && !p.dead && near(p.x)) ||
      !!(opp.clone && opp.clone.move) ||
      !!(opp.echo && opp.echo.now && opp.echo.now.move);

    if (mode === "gaugeGuard") return threatened ? back | BUTTON.SPECIAL : 0;
    if (mode === "burst") return burstInput(d, state, me);
    if (mode === "guardStand") return threatened ? back : 0;
    if (mode === "guardTech") {
      // 掴まれたらすぐ投げと同じ同時押し（押しっぱなしでは出ないので、1フレームおきに押す）
      if (me.pose === SF.game.POSE.THROWN) return state.frame % 2 === 0 ? SF.characters.throwButtons(me.charId) : 0;
      return threatened ? back : 0;
    }
    if (mode === "guardCrouch") return BUTTON.DOWN | (threatened ? back : 0);
    if (mode === "jump" || mode === "guardAir") {
      if (me.onGround) return state.frame % 40 === 0 ? BUTTON.JUMP : 0;
      return mode === "guardAir" ? (me.x < opp.x ? BUTTON.LEFT : BUTTON.RIGHT) : 0;
    }
    if (mode !== "attack") return 0;

    const dist = Math.abs(me.x - opp.x) / SF.constants.SCALE;
    const k = d.t % CYCLE;
    const pattern = SF.characters.CHARACTERS[me.charId].buttons === 4 ? PATTERN4 : PATTERN;
    const kind = pattern[Math.floor(d.t / CYCLE)];
    // 長い技（ゲージ技）がまだ終わっていなければ、終わるまで待つ
    if (k === 0 && me.move) return 0;
    // 次の技を出す前に、離れていたら歩いて近づく
    if (k === 0 && dist > (kind === "throw" ? THROW_NEAR : NEAR)) return forward;

    d.t = (d.t + 1) % (CYCLE * pattern.length);

    // 4ボタンのキャラの必殺技：種類は方向、強さはボタン
    const sp = /^(air)?(shot|rush|rise|feint)(Light|Medium|Heavy)$/i.exec(kind);
    if (sp) {
      const [, air, type, power] = sp;
      // 空中の必殺技は、前ジャンプの頂上のあたりで出す
      const at = air ? 16 : 0;
      if (air && k === 0) return BUTTON.JUMP | forward;
      const dir = { shot: 0, rush: forward, rise: BUTTON.DOWN, feint: back }[type.toLowerCase()];
      return k >= at && k < at + 2 ? BUTTON.SPECIAL | dir | { Light: BUTTON.LIGHT, Medium: BUTTON.MEDIUM, Heavy: BUTTON.HEAVY }[power] : 0;
    }

    switch (kind) {
      case "light":
        return k < 2 ? BUTTON.LIGHT : 0;
      case "heavy":
        return k < 2 ? BUTTON.HEAVY : 0;
      case "medium":
        return k < 2 ? BUTTON.MEDIUM : 0;
      case "crouchMedium":
        return BUTTON.DOWN | (k >= 2 && k < 4 ? BUTTON.MEDIUM : 0);
      case "crouchLight":
        return BUTTON.DOWN | (k >= 2 && k < 4 ? BUTTON.LIGHT : 0);
      case "crouchHeavy":
        return BUTTON.DOWN | (k >= 2 && k < 4 ? BUTTON.HEAVY : 0);
      case "super1":
        return k < 2 ? BUTTON.SPECIAL | BUTTON.LIGHT | BUTTON.MEDIUM : 0;
      case "super3":
        return k < 2 ? BUTTON.SPECIAL | BUTTON.MEDIUM | BUTTON.HEAVY : 0;
      case "special":
        return k < 2 ? BUTTON.SPECIAL : 0;
      case "crouchSpecial":
        return k < 4 ? BUTTON.DOWN | (k >= 2 ? BUTTON.SPECIAL : 0) : 0;
      case "throw":
        return k < 2 ? SF.characters.throwButtons(me.charId) : 0;
      case "jumpLight":
      case "jumpMedium":
      case "jumpHeavy": {
        // 前ジャンプして、落ちてくるところで攻撃
        const btn = kind === "jumpLight" ? BUTTON.LIGHT : kind === "jumpMedium" ? BUTTON.MEDIUM : BUTTON.HEAVY;
        if (k === 0) return BUTTON.JUMP | forward;
        if (k >= 20 && k < 22) return btn;
        return 0;
      }
    }
    return 0;
  }

  SF.dummy = { MODES, createDummy, nextMode, input };
})(globalThis);

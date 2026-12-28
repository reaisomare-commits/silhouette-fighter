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
  ];

  // 攻撃をくり返すときの順番
  const PATTERN = ["light", "heavy", "crouchLight", "crouchHeavy", "jumpLight", "jumpHeavy", "special", "crouchSpecial", "throw"];
  const PATTERN4 = ["light", "medium", "heavy", "crouchLight", "crouchMedium", "crouchHeavy", "jumpLight", "jumpMedium", "jumpHeavy", "specialLight", "specialMedium", "specialHeavy", "throw"]; // 4ボタンのキャラ
  const CYCLE = 75; // 1つの技を出してから次の技までのフレーム
  const NEAR = 120; // これより離れていたら歩いて近づく（ピクセル）
  const THROW_NEAR = 70; // 投げのときはここまで近づく

  function createDummy() {
    return { mode: 0, t: 0 };
  }

  function nextMode(d) {
    d.mode = (d.mode + 1) % MODES.length;
    d.t = 0;
  }

  // 練習相手のこのフレームの入力を作る。index は練習相手が何番目のキャラか
  function input(d, state, index) {
    const me = state.fighters[index];
    const opp = state.fighters[1 - index];
    const back = me.facing === 1 ? BUTTON.LEFT : BUTTON.RIGHT;
    const forward = me.facing === 1 ? BUTTON.RIGHT : BUTTON.LEFT;
    const mode = MODES[d.mode].id;
    // 相手が技を出している間（とガード中）だけ後ろを押す。押しっぱなしだと端まで下がってしまうため
    const threatened = opp.move !== null || me.pose === SF.game.POSE.BLOCK;

    if (mode === "guardStand") return threatened ? back : 0;
    if (mode === "guardTech") {
      // 掴まれたらすぐ投げと同じ同時押し（押しっぱなしでは出ないので、1フレームおきに押す）
      if (me.pose === SF.game.POSE.THROWN) return state.frame % 2 === 0 ? SF.characters.throwButtons(me.charId) : 0;
      return threatened ? back : 0;
    }
    if (mode === "guardCrouch") return BUTTON.DOWN | (threatened ? back : 0);
    if (mode !== "attack") return 0;

    const dist = Math.abs(me.x - opp.x) / SF.constants.SCALE;
    const k = d.t % CYCLE;
    const pattern = SF.characters.CHARACTERS[me.charId].buttons === 4 ? PATTERN4 : PATTERN;
    const kind = pattern[Math.floor(d.t / CYCLE)];
    // 次の技を出す前に、離れていたら歩いて近づく
    if (k === 0 && dist > (kind === "throw" ? THROW_NEAR : NEAR)) return forward;

    d.t = (d.t + 1) % (CYCLE * pattern.length);

    switch (kind) {
      case "light":
        return k < 2 ? BUTTON.LIGHT : 0;
      case "heavy":
        return k < 2 ? BUTTON.HEAVY : 0;
      case "medium":
        return k < 2 ? BUTTON.MEDIUM : 0;
      case "specialLight":
        return k < 2 ? BUTTON.SPECIAL | BUTTON.LIGHT : 0;
      case "specialMedium":
        return k < 2 ? BUTTON.SPECIAL | BUTTON.MEDIUM : 0;
      case "specialHeavy":
        return k < 2 ? BUTTON.SPECIAL | BUTTON.HEAVY : 0;
      case "crouchMedium":
        return BUTTON.DOWN | (k >= 2 && k < 4 ? BUTTON.MEDIUM : 0);
      case "crouchLight":
        return BUTTON.DOWN | (k >= 2 && k < 4 ? BUTTON.LIGHT : 0);
      case "crouchHeavy":
        return BUTTON.DOWN | (k >= 2 && k < 4 ? BUTTON.HEAVY : 0);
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

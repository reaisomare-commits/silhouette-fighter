// 1フレームぶんの入力を「ボタンごとのビット」で表す。
// キーボードでもCPUでも、同じこの形で入力を渡す（CPUに特別な動きをさせないため）。
(function (root) {
  const SF = (root.SF = root.SF || {});

  const BUTTON = Object.freeze({
    LEFT: 1 << 0, // A
    RIGHT: 1 << 1, // D
    DOWN: 1 << 2, // S（しゃがみ）
    JUMP: 1 << 3, // スペース
    LIGHT: 1 << 4, // U（弱攻撃）
    HEAVY: 1 << 5, // O（強攻撃）
    SPECIAL: 1 << 6, // P（必殺技。新しい操作のキャラは、押しながら弱・中・強で3つの技を出し分ける）
    MEDIUM: 1 << 7, // I（中攻撃。新しい操作のキャラだけが使う）
    // 同時押しの操作を1つのキーで出すためのボタン（4ボタンのキャラだけ。キーコンフィグで割り当てる）
    THROW: 1 << 8, // 投げ（弱＋中と同じ）
    CANCEL: 1 << 9, // キャンセル（中＋強）
    BURST: 1 << 10, // バースト（弱＋中＋強）
    SUPER1: 1 << 11, // 1ゲージ技（必殺技＋弱＋中）
    SUPER3: 1 << 12, // 3ゲージ技（必殺技＋中＋強）
    GAUGE_GUARD: 1 << 13, // ゲージガード（必殺技＋相手と反対）
    SPECIAL_LIGHT: 1 << 14, // 必殺技＋弱
    SPECIAL_MEDIUM: 1 << 15, // 必殺技＋中
    SPECIAL_HEAVY: 1 << 16, // 必殺技＋強
  });

  const NONE = 0;

  function isDown(input, button) {
    return (input & button) !== 0;
  }

  // 前のフレームでは押しておらず、今のフレームで押した
  function justPressed(input, prevInput, button) {
    return (input & button) !== 0 && (prevInput & button) === 0;
  }

  SF.input = { BUTTON, NONE, isDown, justPressed };
})(globalThis);

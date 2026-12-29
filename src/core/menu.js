// タイトル・モード選択・キャラと強さの選択の「どこを選んでいるか」だけを持つ部分。
// 画面やキーボードにはさわらず、「上・下・左・右・決定・もどる」の操作を受けて状態を変えるだけ。
// 描くのは renderer.js、キーを操作に変えるのは main.js。
//
// モードは3つ：
//   対戦　　　　…… あなた VS CPU か、CPU VS CPU（観戦）
//   トレーニング …… 時間無制限・体力が自動で戻る練習。相手の動き（練習相手かCPU）を選べる
//   資料　　　　…… 操作・ルール・キャラごとの技とフレーム。キーコンフィグもここから
(function (root) {
  const SF = (root.SF = root.SF || {});

  const SCREEN = Object.freeze({
    TITLE: "title", // タイトル
    MODE: "mode", // モード選択
    SELECT: "select", // キャラと強さの選択（対戦・トレーニング）
  });

  const MODES = [
    { id: "versus", label: "対戦", note: "CPUと戦う。CPU同士の対戦を観ることもできる" },
    { id: "training", label: "トレーニング", note: "時間無制限、体力も自動で戻る。技や連続技を練習する" },
    { id: "library", label: "資料", note: "操作のしかた・ルール・キャラごとの技とフレーム。キーの変更もここ" },
  ];

  // 対戦のしかた
  const VS_TYPES = [
    { id: "pvc", label: "あなた VS CPU" },
    { id: "cvc", label: "CPU VS CPU（観戦）" },
  ];

  // キャラ選択画面の行。kind: vsType＝対戦のしかた、char＝キャラ、level＝CPUの強さ、partner＝トレーニングの相手の動き、start＝はじめる
  const ROWS = {
    pvc: [
      { kind: "vsType", label: "対戦のしかた" },
      { kind: "char", side: 0, label: "あなたのキャラ" },
      { kind: "char", side: 1, label: "相手のキャラ" },
      { kind: "level", side: 1, label: "CPUの強さ" },
      { kind: "start", label: "たたかう！" },
    ],
    cvc: [
      { kind: "vsType", label: "対戦のしかた" },
      { kind: "char", side: 0, label: "左のキャラ" },
      { kind: "level", side: 0, label: "左のCPUの強さ" },
      { kind: "char", side: 1, label: "右のキャラ" },
      { kind: "level", side: 1, label: "右のCPUの強さ" },
      { kind: "start", label: "観戦スタート" },
    ],
    training: [
      { kind: "char", side: 0, label: "あなたのキャラ" },
      { kind: "char", side: 1, label: "相手のキャラ" },
      { kind: "partner", side: 1, label: "相手の動き" },
      { kind: "start", label: "練習スタート" },
    ],
  };

  // 今選べるキャラ（4ボタンで作り直したもの。SF.characters.roster）
  const active = () => SF.characters.roster.active;
  // 選べるキャラ。隠しキャラ（カゲ）は解禁するまで出さない
  const charIds = (menu) => active().filter((id) => !SF.characters.CHARACTERS[id].hidden || (menu && menu.unlocked));

  // 隠しキャラの解禁：タイトル画面にいる間、夕日が SUNSET_FRAMES かけて沈む（メニューを操作していても数える。タイトルを離れたら最初から）。
  // 沈み切ると真ん中に影が現れ、クリックするか決定キーを押すと解禁
  const SUNSET_FRAMES = 5 * 60 * 60;
  // 夕日の沈み具合（0〜1）
  const sunset = (menu) => Math.min(1, menu.titleFrames / SUNSET_FRAMES);
  // 影が現れていて、まだ解禁していないか
  const kageReady = (menu) => active().includes("kage") && !menu.unlocked && menu.screen === SCREEN.TITLE && menu.titleFrames >= SUNSET_FRAMES;
  // 1フレーム進める（main.js が毎フレーム呼ぶ）
  function tick(menu) {
    if (menu.screen === SCREEN.TITLE) menu.titleFrames += 1;
    else menu.titleFrames = 0;
    if (menu.unlockFlash > 0) menu.unlockFlash -= 1;
  }
  // 解禁する。解禁したら true（保存は main.js）
  function unlock(menu) {
    if (!kageReady(menu)) return false;
    menu.unlocked = true;
    menu.unlockFlash = 240;
    return true;
  }
  // 選べる強さ。前の表で学ぶ「学習AI」は前のキャラだけ、「癖読み」は4ボタンのキャラだけに出す
  const levels = () => (active().every((id) => SF.characters.LEGACY_IDS.includes(id)) ? SF.cpu.LEVELS.filter((lv) => !lv.model) : SF.cpu.LEVELS.filter((lv) => !lv.learned));
  // 強さの番号（SF.cpu.LEVELS の何番目か）が、選べる強さの何番目か
  const levelPlace = (level) => levels().indexOf(SF.cpu.LEVELS[level]);
  const levelCount = () => levels().length;

  // トレーニングの相手の動き：練習相手（SF.dummy の動き）のあとに、CPUの強さが並ぶ
  function partners() {
    const list = SF.dummy ? SF.dummy.MODES.map((m, i) => ({ dummy: i, label: m.label })) : [];
    levels().forEach((lv) => list.push({ level: SF.cpu.LEVELS.indexOf(lv), label: `CPU ${lv.label}` }));
    return list;
  }

  // unlocked＝隠しキャラを解禁しているか（このブラウザに保存してある値を main.js が渡す）
  function createMenu(unlocked = false) {
    const [first, second = first] = active(); // はじめに選ばれているキャラ
    return {
      screen: SCREEN.TITLE,
      titleFrames: 0, // タイトル画面にいるフレーム数（夕日が沈む）
      unlocked, // 隠しキャラ（カゲ）を解禁したか
      unlockFlash: 0, // 「カゲが目覚めた」を出している残りフレーム
      modeCursor: 0,
      cursor: 0, // キャラ選択画面で選んでいる行
      // 前に選んだものを覚えておく（もどってきても選び直さなくてよい）
      picks: {
        versus: { type: 0, chars: [first, second], levels: [1, 1] },
        training: { chars: [first, second], partner: 0 },
      },
    };
  }

  const modeId = (menu) => MODES[menu.modeCursor].id;
  const picks = (menu) => menu.picks[modeId(menu)];
  // 今の画面の行（対戦は「対戦のしかた」で行が変わる）
  function rows(menu) {
    const id = modeId(menu);
    if (id === "versus") return ROWS[VS_TYPES[menu.picks.versus.type].id];
    return ROWS[id] || [];
  }

  // 試合を始めるのに必要なもの。levels は CPU が動かす側だけ数字、プレイヤーの側は null。
  // トレーニングで練習相手を選んだときは dummy に練習相手の動きの番号が入る（そのとき levels[1] は null）
  function matchConfig(menu) {
    const id = modeId(menu);
    if (id === "training") {
      const p = menu.picks.training;
      const partner = partners()[p.partner];
      return {
        mode: "training",
        chars: p.chars.slice(),
        levels: [null, partner.level !== undefined ? partner.level : null],
        dummy: partner.dummy !== undefined ? partner.dummy : null,
      };
    }
    const p = menu.picks.versus;
    const type = VS_TYPES[p.type].id;
    return {
      mode: type,
      chars: p.chars.slice(),
      levels: type === "pvc" ? [null, p.levels[1]] : p.levels.slice(),
    };
  }

  const wrap = (i, n) => (i + n) % n;

  // 操作を1つ受け取る。action は "up" "down" "left" "right" "ok" "back"
  // 試合を始めるときだけ { start: 設定 }、資料の画面を開くときは { library: true } を返す。それ以外は null
  function press(menu, action) {
    if (menu.screen === SCREEN.TITLE) {
      // 影が現れていれば、決定キーで解禁（もう一度押すとモード選択へ）
      if (action === "ok" && kageReady(menu)) {
        unlock(menu);
        return { unlock: true };
      }
      if (action === "ok") menu.screen = SCREEN.MODE;
      return null;
    }

    if (menu.screen === SCREEN.MODE) {
      if (action === "up" || action === "left") menu.modeCursor = wrap(menu.modeCursor - 1, MODES.length);
      else if (action === "down" || action === "right") menu.modeCursor = wrap(menu.modeCursor + 1, MODES.length);
      else if (action === "ok") {
        if (modeId(menu) === "library") return { library: true }; // 資料は別の画面
        menu.screen = SCREEN.SELECT;
        menu.cursor = 0;
      } else if (action === "back") menu.screen = SCREEN.TITLE;
      return null;
    }

    // キャラと強さの選択
    const list = rows(menu);
    const row = list[menu.cursor];
    const p = picks(menu);
    if (action === "up") menu.cursor = wrap(menu.cursor - 1, list.length);
    else if (action === "down") menu.cursor = wrap(menu.cursor + 1, list.length);
    else if (action === "left" || action === "right") {
      const d = action === "left" ? -1 : 1;
      if (row.kind === "char") {
        const ids = charIds(menu);
        p.chars[row.side] = ids[wrap(ids.indexOf(p.chars[row.side]) + d, ids.length)];
      } else if (row.kind === "level") {
        // 強さは端で止める（よわい←→つよいが一周すると分かりにくいため）
        p.levels[row.side] = SF.cpu.LEVELS.indexOf(levels()[Math.max(0, Math.min(levelCount() - 1, levelPlace(p.levels[row.side]) + d))]);
      } else if (row.kind === "vsType") {
        p.type = wrap(p.type + d, VS_TYPES.length);
      } else if (row.kind === "partner") {
        p.partner = Math.max(0, Math.min(partners().length - 1, p.partner + d));
      }
    } else if (action === "ok") {
      if (row.kind === "start") return { start: matchConfig(menu) };
      menu.cursor += 1; // 決定で次の行へ。最後は「はじめる」なので、Enterを続けて押すだけで始められる
    } else if (action === "back") menu.screen = SCREEN.MODE;
    return null;
  }

  SF.menu = { SCREEN, MODES, VS_TYPES, ROWS, SUNSET_FRAMES, createMenu, press, matchConfig, rows, picks, partners, levels, levelPlace, charIds, sunset, kageReady, unlock, tick };
})(globalThis);

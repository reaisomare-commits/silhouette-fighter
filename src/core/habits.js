// 癖の記録：相手が「どんな場面で」「何をしたか」を数える。癖読みAI（ai.js）が、これを見て戦い方を変える。
//
// しくみ：
//   1. 場面が来たら（起き上がった・ガードが終わった・近くでにらみ合っている など）、少しの間だけ相手を見張り、最初にしたことを1つ数える。
//   2. 数えた結果は、20フレームたってから使えるようになる（今している動きを、記録から先に知ることがないように）。
//   3. 場面ごとに合計が30回を超えたら古い分を薄めるので、癖が変われば覚え直す。
// 記録はただの数字の表なので、そのまま保存して次の試合でも使える。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const { CHARACTERS } = SF.characters;
  const G = SF.game;
  const { POSE } = G;
  const S = SF.constants.SCALE;

  // 場面。frames＝見張る長さ
  const SCENES = [
    { id: "wake", label: "起き上がり", frames: 14 },
    { id: "block", label: "ガードしたあと", frames: 14 },
    { id: "hit", label: "攻撃を受けたあと", frames: 14 },
    { id: "near", label: "近い距離", frames: 20 },
    { id: "far", label: "遠い距離", frames: 30 },
    { id: "air", label: "跳びこまれたとき", frames: 34 },
  ];
  // したこと
  const DEEDS = [
    { id: "stand", label: "立ちガード・下がる" },
    { id: "crouch", label: "しゃがむ" },
    { id: "forward", label: "前に出る" },
    { id: "jump", label: "跳ぶ" },
    { id: "normal", label: "通常技を出す" },
    { id: "throw", label: "投げ・投げ抜け" },
    { id: "special", label: "必殺技・ゲージ技を出す" },
    { id: "back", label: "バックステップ" },
  ];
  const D = Object.fromEntries(DEEDS.map((d, i) => [d.id, i]));
  const [WAKE, BLOCK, HIT, NEAR, FAR, AIR] = SCENES.map((_, i) => i);
  const LATE = 20; // 数えてから使えるようになるまで
  const MAX = 30; // 1つの場面で覚えておく回数
  const SIZE = 3 * (DEEDS.length + 1) + SCENES.length; // features の数

  const createTable = () => SCENES.map(() => new Array(DEEDS.length).fill(0));
  // 保存してあった表が正しい形か（こわれていたら新しくする）
  const isTable = (t) => Array.isArray(t) && t.length === SCENES.length && t.every((r) => Array.isArray(r) && r.length === DEEDS.length && r.every((v) => Number.isFinite(v) && v >= 0 && v <= MAX * 2));

  function createWatch(table) {
    return { table: table || createTable(), now: -1, scene: -1, left: 0, idle: 0, wasPose: "", wasAir: false, wait: [] };
  }
  function resetWatch(w) {
    w.now = w.scene = -1;
    w.left = w.idle = 0;
    w.wasPose = "";
    w.wasAir = false;
  }

  // その人が今している、はっきりした動き（なければ -1）
  function deedOf(f) {
    if (f.pose === POSE.BACKSTEP) return D.back;
    if (f.pose === POSE.THROW || f.pose === POSE.TECH) return D.throw;
    if (f.move) {
      const kind = CHARACTERS[f.charId].moves[f.move].kind;
      return kind === "throw" ? D.throw : kind === "special" || kind === "super" ? D.special : D.normal;
    }
    if (!f.onGround) return D.jump;
    return -1;
  }
  const STUNNED = new Set([POSE.HIT, POSE.BLOCK, POSE.DOWN, POSE.LAUNCH, POSE.AIR_HIT, POSE.THROWN]);

  // 毎フレーム呼ぶ。index＝見張られる人。戻り値＝今の場面（なければ -1）
  function watch(w, state, index) {
    while (w.wait.length && w.wait[0].at <= state.frame) {
      const { scene, deed } = w.wait.shift();
      const row = w.table[scene];
      row[deed] += 1;
      if (row.reduce((a, b) => a + b, 0) > MAX) for (let i = 0; i < row.length; i++) row[i] *= 0.9;
    }
    const f = state.fighters[index];
    const o = state.fighters[1 - index];
    const count = (deed) => {
      w.wait.push({ at: state.frame + LATE, scene: w.scene, deed });
      if (w.onCount) w.onCount(w.scene, deed, state.frame);
      w.scene = -1;
      w.idle = 0;
    };
    const stunned = STUNNED.has(f.pose);
    if (stunned) w.scene = -1; // 見張っている間に当たったら、数えない
    else if (w.scene >= 0) {
      const d = deedOf(f);
      if (d >= 0) count(d);
      else if (--w.left <= 0) count(f.pose === POSE.CROUCH || f.pose === POSE.GUARD_CROUCH ? D.crouch : f.pose === POSE.WALK_FORWARD || f.pose === POSE.STEP || f.pose === POSE.RUN || f.pose === POSE.DASH_RECOVERY ? D.forward : D.stand);
    }
    const open = (scene) => {
      w.scene = scene;
      w.left = SCENES[scene].frames;
    };
    const dist = Math.abs(f.x - o.x) / S;
    if (!stunned && w.wasPose === POSE.DOWN) open(WAKE);
    else if (!stunned && w.wasPose === POSE.BLOCK) open(BLOCK);
    else if (!stunned && w.wasPose === POSE.HIT) open(HIT);
    else if (!o.onGround && !w.wasAir && !STUNNED.has(o.pose) && f.onGround && !stunned && !f.move && dist < 280) open(AIR);
    else if (w.scene < 0) {
      // 自分から動けるようになったら、にらみ合いとして見張る（しおわった動きを二度数えないように、動けるようになってから始める）
      w.idle = G.isFree(f) && f.onGround && !STUNNED.has(o.pose) ? w.idle + 1 : 0;
      if (w.idle >= 1) open(!o.onGround && dist < 280 ? AIR : dist < 120 ? NEAR : FAR);
    }
    w.wasPose = stunned ? f.pose : "";
    w.wasAir = !o.onGround;
    w.now = f.pose === POSE.DOWN ? WAKE : f.pose === POSE.BLOCK ? BLOCK : f.pose === POSE.HIT ? HIT : w.scene;
    return w.now;
  }

  function sceneOf(w, state, index) {
    const f = state.fighters[index];
    const o = state.fighters[1 - index];
    return w.now >= 0 ? w.now : !o.onGround ? AIR : Math.abs(f.x - o.x) / S < 120 ? NEAR : FAR;
  }
  // 記録の1行から、どの癖の人らしいかを計算する（0番＝癖なし、d+1番＝dをくり返す人。合計1）。
  // rate（tools/ai/read-table.js が試合から測る）＝場面ごとに、癖のない人と、dをくり返す癖のある人が、それぞれ何をどれだけするか
  const KINDS = DEEDS.length + 1;
  // scene が -1 のときは、全部の場面の記録から「どこでも同じことをする人」かを計算する（table＝表の全部）
  function guess(table, rate, scene) {
    const p = [];
    let top = -Infinity;
    for (let h = 0; h < KINDS; h++) {
      let v = Math.log(h ? 0.7 / DEEDS.length : 0.3);
      for (let s = 0; s < SCENES.length; s++) {
        if (scene >= 0 && s !== scene) continue;
        for (let d = 0; d < DEEDS.length; d++) if (table[s][d]) v += 0.7 * table[s][d] * Math.log(Math.max(0.005, rate[(s * KINDS + h) * DEEDS.length + d]));
      }
      p.push(v);
      top = Math.max(top, v);
    }
    let sum = 0;
    for (let h = 0; h < KINDS; h++) sum += p[h] = Math.exp(p[h] - top);
    return p.map((v) => v / sum);
  }

  // scene＝見えている場面（ai.js が遅らせて渡す）。
  // AIに見せる数字：今の場面と、跳びこんだときに、相手がどの癖の人らしいか。どこでも同じことをする人か。それと、今がどの場面か
  function features(w, state, index, rate, out, at, scene = sceneOf(w, state, index)) {
    for (const s of [scene, AIR, -1]) {
      const p = guess(w.table, rate, s);
      for (let h = 1; h < KINDS; h++) out[at++] = p[h];
      out[at++] = p[0];
    }
    out[at + scene] = 1;
  }

  // 相手の種類。試合のあとの「読まれている癖」の表示と、学習の道具の専門のモデル（ai.js の opts.book）が使う
  const STYLES = [
    { id: "guard", label: "守ってばかり", deeds: [D.stand, D.crouch] },
    { id: "jump", label: "跳んでばかり", deeds: [D.jump] },
    { id: "normal", label: "通常技ばかり", deeds: [D.normal] },
    { id: "throw", label: "投げてばかり", deeds: [D.throw] },
    { id: "special", label: "必殺技ばかり", deeds: [D.special] },
  ];
  const ENOUGH = 6; // これだけ見るまでは決めつけない
  // 記録から、いちばん近い種類の id（はっきりしなければ ""）
  function styleOf(table, rate) {
    let sum = 0;
    for (const row of table) for (const v of row) sum += v;
    if (sum < ENOUGH) return "";
    const p = guess(table, rate, -1);
    const best = STYLES.map((x) => [x.deeds.reduce((a, d) => a + p[d + 1], 0), x.id]).sort((a, b) => b[0] - a[0])[0];
    return best[0] > 0.6 ? best[1] : "";
  }

  // いちばんはっきりした癖（画面に出す用）。3つに1つより多く、3回以上していることだけ
  function strongest(table, count = 2) {
    const list = [];
    table.forEach((row, s) => {
      const sum = row.reduce((a, b) => a + b, 0);
      row.forEach((v, d) => {
        if (v >= 3 && v / sum > 0.34 && !(d === D.stand && s !== WAKE && s !== BLOCK)) list.push({ scene: SCENES[s].label, deed: DEEDS[d].label, rate: v / sum, score: (v / sum) * (sum / (sum + 4)) });
      });
    });
    return list.sort((a, b) => b.score - a.score).slice(0, count);
  }

  SF.habits = { SCENES, DEEDS, SIZE, createTable, isTable, createWatch, resetWatch, watch, sceneOf, guess, features, STYLES, styleOf, strongest, AIR, NEAR, FAR };
})(globalThis);

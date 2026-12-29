// ゴウの SC4（四股踏み・大。ガードできない）を、見てから 44（バックステップ）で避けられるかを確かめる。
// 使い方: node tools/sc4-check.js [反応フレーム=18] [44|66|8]
// ゴウが SC4 を出したフレームを0として、相手は「反応フレーム」目から 44 を入れる。距離ごとに 避けた / 当たった を出す
for (const f of ["constants", "rng", "input", "characters", "game"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const G = SF.game;
const B = SF.input.BUTTON;
const S = SF.constants.SCALE;
const REACT = +(process.argv[2] || 18);
const m = SF.characters.CHARACTERS.gou4.moves.stompHeavy;
const HOW = process.argv[3] || "44"; // 44 / 66 / 8（垂直ジャンプ）
// 試しの数字：SC4_STARTUP=34 GOU_BACK=frames,speed,invincible,recovery
if (process.env.SC4_STARTUP) m.startup = +process.env.SC4_STARTUP;
if (process.env.GOU_BACK) {
  const [frames, speed, invincible, recovery] = process.env.GOU_BACK.split(",").map(Number);
  Object.assign(SF.characters.CHARACTERS.gou4.backDash, { frames, speed, invincible, recovery });
}
console.log(`SC4 発生${m.startup}F・届く ${m.hitbox.x2}px、反応 ${REACT}F で ${HOW}`);
for (const id of ["soma", "gou4", "genma4"]) {
  const row = [];
  for (let gap = 40; gap <= 150; gap += 10) {
    const st = G.createGame(1, ["gou4", id], { intro: false });
    const [a, d] = st.fighters;
    d.x = a.x + gap * S;
    const h = d.health;
    let r = "空振り";
    // まず届くか（相手が何もしないとき）
    const s0 = G.createGame(1, ["gou4", id], { intro: false });
    s0.fighters[1].x = s0.fighters[0].x + gap * S;
    for (let i = 0; i < 60; i++) G.step(s0, [i === 0 ? B.SPECIAL | B.LEFT | B.HEAVY : 0, 0]);
    if (s0.fighters[1].health === h) { row.push(`${gap}:-`); continue; }
    const back = d.facing === 1 ? B.LEFT : B.RIGHT;
    for (let i = 0; i < 70; i++) {
      const k = i - REACT;
      G.step(st, [i === 0 ? B.SPECIAL | B.LEFT | B.HEAVY : 0, HOW === "8" ? (k === 0 ? B.JUMP : 0) : HOW === "66" ? (k === 0 || k === 2 ? (back === B.LEFT ? B.RIGHT : B.LEFT) : 0) : k === 0 || k === 2 ? back : 0]);
    }
    r = d.health < h ? "×" : "○";
    row.push(`${gap}:${r}`);
  }
  console.log(`${id.padEnd(7)} ${row.join(" ")}`);
}
console.log("（- は何もしなくても届かない距離、○ は 44 で避けた、× は当たった）");

// 永久コンボのチェック（確認版の調整用）：「前ジャンプ → 上りの空中攻撃 → … 」をくり返して、ずっとつながるかを総当たりで調べる。
// 飛び込み強を当てたところから、同じ押し方（ジャンプのタイミング・空中技のボタンと間隔）を3周くり返して、
// 3周とも途切れずに当たり続けたら「ループ」と数える。相手はずっと立ちガードを押している。
// 使い方: node tools/loop-check.js [--char ソウマなどのid,…] [--where mid,corner] [--rule 名前=数字,…]
for (const f of ["constants", "rng", "input", "characters", "game", "combo"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const { BUTTON: B } = SF.input;
const G = SF.game;
const K = SF.combo;
const { POSE } = G;
const C = SF.constants;
const { CHARACTERS, BATTLE } = SF.characters;
const S = C.SCALE;
const argOf = (name) => (process.argv.indexOf(name) > 0 ? process.argv[process.argv.indexOf(name) + 1].split(",") : null);
for (const kv of argOf("--rule") || []) {
  const [k, v] = kv.split("=");
  if (!(k in BATTLE)) throw new Error(`--rule の ${k} がない`);
  BATTLE[k] = typeof BATTLE[k] === "boolean" ? v === "1" || v === "true" : Number(v);
}
const CHARS = argOf("--char") || ["soma", "gou4", "genma4"];
const PLACES = argOf("--where") || ["mid", "corner"];
const CYCLES = 6;

// 飛び込み強が当たったところ（攻めた側が着地して動けるようになった所）を作る
function opening(char, where) {
  let best = null;
  for (let h = 14; h <= 34; h++) {
    const st = G.createGame(1, [char, char], { intro: false, training: true });
    const [a, d] = st.fighters;
    const x = where === "corner" ? C.STAGE_WIDTH - C.STAGE_MARGIN - CHARACTERS[char].width / 2 : 480;
    d.x = Math.round(x * S);
    a.x = Math.round((x - 175) * S);
    const steps = [{ t: 2, act: "jumpF" }, { t: 2 + BATTLE.preJump + h, act: "nHeavy" }];
    const memo = {};
    for (let t = 0; t < 120; t++) {
      G.step(st, [K.inputAt(steps, t, a, memo), 0]);
      if (d.combo > 0 && a.onGround && ready(st, a)) {
        if (d.pose === POSE.HIT && (!best || d.stun > best.fighters[1].stun)) best = st;
        break;
      }
    }
  }
  return best;
}
const back = (d) => (d.facing === 1 ? B.LEFT : B.RIGHT);
const ready = (st, f) => st.hitstop === 0 && f.landingTimer === 0 && G.isFree(f) && f.onGround;

// 押し方の候補。act＝空中で押すもの、gaps＝前のボタンから何フレームあとに押すか
const BTN = { L: "nLight", M: "nMedium", H: "nHeavy", W: "sfLight", O: "sHeavy" };
function* plans(char) {
  const pats = ["LH", "LM", "LLH", "LLM", "LMH"];
  if (char === "soma") pats.push("LLLWLH");
  if (char === "genma4") pats.push("LLMO"); // 空中弱 → 空中弱 → 空中中 → 空異空間弾・遠
  const DEL = [3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23];
  const COARSE = [4, 8, 12];
  const MID = [4, 7, 10, 13, 16, 19];
  for (const pat of pats) {
    const dels = pat.length > 4 ? COARSE : pat.length > 3 ? MID : DEL;
    const n = pat.length - 1;
    const combos = [[]];
    for (let i = 0; i < n; i++) {
      const next = [];
      for (const c of combos) for (const d of dels) next.push([...c, d]);
      combos.splice(0, combos.length, ...next);
    }
    for (let a = 0; a <= 6; a++)
      for (let b = 1; b <= 6 + BATTLE.preJump; b++)
        for (const gaps of combos) {
          const steps = [{ t: a, act: "jumpF" }];
          let t = a + b;
          steps.push({ t, act: BTN[pat[0]] });
          for (let i = 0; i < n; i++) {
            t += gaps[i];
            steps.push({ t, act: BTN[pat[i + 1]] });
          }
          yield { pat, a, b, gaps, steps };
        }
  }
}

// 同じ押し方を CYCLES 周くり返す。全部の周で当たり続けたら true
function loops(start, plan) {
  const st = K.cloneState(start);
  const [a, d] = st.fighters;
  for (let c = 0; c < CYCLES; c++) {
    const before = d.combo;
    const memo = {};
    const len = plan.steps[plan.steps.length - 1].t + 1;
    // t は止まっていない（ヒットストップでない）フレームだけ数える
    let t = 0;
    for (let n = 0; n < 220; n++) {
      const frozen = st.hitstop > 0;
      G.step(st, [frozen ? 0 : K.inputAt(plan.steps, t, a, memo), back(d)]);
      if (!frozen) t += 1;
      if (d.combo === 0) return false;
      if (t > len && a.onGround && ready(st, a)) break;
    }
    if (!(t > len && a.onGround && ready(st, a)) || d.combo <= before) return false;
  }
  return true;
}

let total = 0;
for (const char of CHARS)
  for (const where of PLACES) {
    const start = opening(char, where);
    if (!start) {
      console.log(`${CHARACTERS[char].name} ${where}：飛び込みが当たらない`);
      continue;
    }
    let found = 0;
    let tried = 0;
    let example = null;
    const byPat = {};
    for (const plan of plans(char)) {
      tried += 1;
      if (loops(start, plan)) {
        found += 1;
        byPat[plan.pat] = (byPat[plan.pat] || 0) + 1;
        if (!example) example = plan;
      }
    }
    total += found;
    const ex = example && `${example.pat}（ジャンプ@${example.a}、1つ目はその${example.b}F後、間隔${example.gaps.join("/")}）`;
    console.log(`${CHARACTERS[char].name} ${where === "corner" ? "画面端" : "画面中央"}：${tried}通り中、ループ ${found}${ex ? `　例：${ex}` : ""}${found ? `　押し方ごと：${Object.entries(byPat).map(([k, v]) => `${k} ${v}`).join("、")}` : ""}`);
  }
console.log(`\nループの合計 ${total}（preJump=${BATTLE.preJump}、airGroundDown=${BATTLE.airGroundDown}）`);

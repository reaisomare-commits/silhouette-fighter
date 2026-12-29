// 起き攻めのガード不能チェック（確認版の調整用）：ゲンマの「呪縛陣・近 → 影渡り・天」「呪縛陣・近 → 前ジャンプ → 落とし爪」を
// 相手の起き上がりに重ね、立ちガードでもしゃがみガードでも当たる置き方を探す。見つかった置き方ごとに、
// 相手が「起き上がりの3F前〜3F後」に返し方（無敵技・ゲージ技・バースト・ステップ・ジャンプ・暴れ・投げ・ガードの切り替え）を
// 入れて、抜けられるかを確かめる。
// 使い方: node tools/wakeup-check.js [--rule 名前=数字,…]   例: --rule wakeupAct=0 で、調整前と同じ動きにして比べる
for (const f of ["constants", "rng", "input", "characters", "game", "combo", "combo-data", "setplay"]) require(`../src/core/${f}.js`);
const SF = globalThis.SF;
const { BUTTON: B } = SF.input;
const G = SF.game;
const K = SF.combo;
const P = SF.setplay;
const BATTLE = SF.characters.BATTLE;
const ruleAt = process.argv.indexOf("--rule");
if (ruleAt > 0)
  for (const kv of process.argv[ruleAt + 1].split(",")) {
    const [k, v] = kv.split("=");
    if (!(k in BATTLE)) throw new Error(`--rule の ${k} がない`);
    BATTLE[k] = typeof BATTLE[k] === "boolean" ? v === "1" || v === "true" : Number(v);
  }

const argOf = (name) => (process.argv.indexOf(name) > 0 ? process.argv[process.argv.indexOf(name) + 1].split(",") : null);
const DEFENDERS = argOf("--def") || ["soma", "gou4", "genma4"];
const PLACES = argOf("--where") || ["mid", "corner"];
const CAP = 24; // 1つの場面で、抜け方を確かめる置き方の数（見つかった中から等間隔に選ぶ）
const GAPS = [56, 72, 90];

// 攻め方の候補：呪縛陣・近を置くフレーム × 影渡り・天（または前ジャンプ→落とし爪）のフレーム。ref＝相手が起き上がるフレーム
function* attacks(ref) {
  for (let a1 = ref - 100; a1 <= ref - 18; a1 += 2) {
    for (let a2 = a1 + 37; a2 <= ref; a2++) if (a2 + 24 >= ref - 2 && a2 + 24 <= ref + 4) yield { kind: "影渡り・天", steps: [{ t: a1, act: "sbLight" }, { t: a2, act: "sfHeavy" }] };
    for (let a2 = a1 + 37; a2 <= ref; a2++)
      for (const h of [14, 18, 22, 26, 30])
        if (a2 + h + 10 >= ref - 2 && a2 + h + 10 <= ref + 6) yield { kind: "前ジャンプ→落とし爪", steps: [{ t: a1, act: "sbLight" }, { t: a2, act: "jumpF" }, { t: a2 + h, act: "nHeavy" }] };
  }
}

// 相手の入力。opt＝返し方、at＝押すフレーム
function defInput(d, t, opt) {
  const back = d.facing === 1 ? B.LEFT : B.RIGHT;
  const guard = (crouch) => back | (crouch ? B.DOWN : 0);
  if (opt.guard) return guard(opt.guard(t));
  const k = t - opt.at;
  if (k >= 0 && k < 3) {
    if (opt.act === "backdash") return k === 1 ? 0 : back;
    if (opt.act === "jumpB") return k === 0 ? B.JUMP | back : back;
    if (opt.act === "burst") return k === 0 ? B.LIGHT | B.MEDIUM | B.HEAVY : 0;
    if (k === 0) return K.inputOf(opt.act, 0, d.facing);
    return K.inputOf(opt.act, k, d.facing);
  }
  return t > opt.at ? 0 : guard(true);
}

// 1回戦わせる。返り値：相手が攻撃を受けたら true
function duel(sit, atk, opt) {
  const st = K.cloneState(sit.st);
  const [a, d] = st.fighters;
  a.gauge = d.gauge = 3 * G.GAUGE_FULL;
  const memo = {};
  const end = sit.ref + 70;
  for (let t = 0; t < end; t++) {
    G.step(st, [K.inputAt(atk.steps, t, a, memo), defInput(d, t, opt)]);
    if (d.combo > 0) return { hit: true, t };
    if (a.combo > 0) return { hit: false, t, reversed: true };
  }
  return { hit: false };
}

const ACTS = ["nLight", "cLight", "throw", "jumpN", "jumpF", "jumpB", "backdash", "dash", "super1", "super3"];
for (const p of ["Light", "Medium", "Heavy"]) for (const d of ["", "f", "d", "b"]) ACTS.push(`s${d}${p}`);

const summary = [];
const ways = {};
let checked = 0;
for (const defChar of DEFENDERS)
  for (const where of PLACES)
    for (const gap of GAPS) {
      const sit = P.wakeup({ chars: ["genma4", defChar], where, gap });
      // 罠を早めに置けるように、起き上がりまでを長くする
      sit.st.fighters[1].downTimer = sit.ref = 110;
      const ref = sit.ref;
      let found = 0;
      let stuck = 0;
      let noBurst = 0;
      let example = null;
      const list = [];
      for (const atk of attacks(ref)) {
        if (!duel(sit, atk, { guard: () => false }).hit) continue;
        if (!duel(sit, atk, { guard: () => true }).hit) continue;
        list.push(atk);
      }
      found = list.length;
      const tested = list.filter((_, i) => list.length <= CAP || i % Math.ceil(list.length / CAP) === 0);
      for (const atk of tested) {
        checked += 1;
        // 抜け方を探す
        let escape = null;
        for (const act of ACTS) {
          for (let o = -3; o <= 3 && !escape; o++) if (!duel(sit, atk, { act, at: ref + o }).hit) escape = `${act}@${o}`;
          if (escape) break;
        }
        // どの返し方で抜けられるかを全部数える（--all）
        if (process.argv.includes("--all"))
          for (const act of ACTS) {
            let ok = false;
            for (let o = -3; o <= 3 && !ok; o++) if (!duel(sit, atk, { act, at: ref + o }).hit) ok = true;
            ways[act] = (ways[act] || 0) + (ok ? 1 : 0);
          }
        // バースト（ゲージ2本）は別に数える
        let burst = false;
        for (let o = -3; o <= 3 && !burst; o++) if (!duel(sit, atk, { act: "burst", at: ref + o }).hit) burst = true;
        if (!burst) noBurst += 1;
        if (!escape)
          for (let k = -4; k <= 8 && !escape; k++) {
            if (!duel(sit, atk, { guard: (t) => t >= ref + k }).hit) escape = `立ち→しゃがみ@${k}`;
            else if (!duel(sit, atk, { guard: (t) => t < ref + k }).hit) escape = `しゃがみ→立ち@${k}`;
          }
        if (process.env.VERBOSE) console.log("  ", atk.kind, atk.steps.map((s) => `${s.act}@${s.t - ref}`).join(" "), "→", escape || "抜けられない");
        if (!escape) {
          stuck += 1;
          if (!example) example = atk;
        }
      }
      summary.push({ defChar, where, gap, found, stuck, example: example && `${example.kind} ${example.steps.map((s) => `${s.act}@${s.t - ref}`).join(" ")}` });
      console.log(`${defChar} ${where} 距離${gap}：ガード不能の置き方 ${found}（うち${tested.length}個で確かめた）、抜けられないもの ${stuck}（バーストでも抜けられないもの ${noBurst}）${example ? `（例：${summary[summary.length - 1].example}）` : ""}`);
    }
const total = summary.reduce((s, r) => s + r.stuck, 0);
if (process.argv.includes("--all")) console.log("返し方ごとの抜けられた数（" + checked + "個中）：" + Object.entries(ways).map(([k, v]) => `${k} ${v}`).join("、"));
console.log(`\n抜けられない置き方：合計 ${total}（wakeupAct=${BATTLE.wakeupAct}）`);

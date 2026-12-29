// ゲームの状態を見て画面に描くだけの部分。状態は書き換えない。
(function (root) {
  const SF = (root.SF = root.SF || {});
  const C = SF.constants;
  const { BUTTON, isDown } = SF.input;
  const { POSE, PHASE } = SF.game;
  const { CHARACTERS, BATTLE } = SF.characters;

  // 差し色：カゲツは刃が青、リンは鉢巻が赤。同じキャラ同士のときは右側を別の色にする
  const ACCENT = { soma: "#2fd6c0", kagetsu: "#4da6ff", rin: "#ff4d4d", genma: "#b25cff", genma4: "#b25cff", gou: "#ff8c2a", gou4: "#ff8c2a", mukuro: "#9ad84a", kage: "#b9b4d6" };
  const ACCENT_MIRROR = { soma: "#ffb03a", kagetsu: "#5cff8a", rin: "#ffd24d", genma: "#ff7ad9", genma4: "#ff7ad9", gou: "#5fe0d0", gou4: "#5fe0d0", mukuro: "#e0d24a", kage: "#f4f4f8" };
  // カゲ（隠しキャラ）の体の色：差し色はなく、完全なシルエット。黒よりうっすら明るい。同キャラ対戦の2Pは真っ白
  const KAGE_BODY = "#2e2a36";
  const KAGE_BODY_MIRROR = "#f4f4f6";
  const kageBody = (accent) => (accent === ACCENT_MIRROR.kage ? KAGE_BODY_MIRROR : KAGE_BODY);

  // 画面まわりの色と文字（墨と朱）。明朝は Windows・Mac・Linux それぞれにある書体を順に探す
  const SHU = "#c42c1e"; // 朱
  const PAPER = "#f3ead8"; // 和紙の白
  const INK = "#140a0e"; // 墨
  const FONT_SERIF = '"Yu Mincho", YuMincho, "Hiragino Mincho ProN", "Noto Serif JP", "Noto Serif CJK JP", "IPAMincho", serif';
  const FONT_SANS = '"Hiragino Sans", "Yu Gothic UI", "Meiryo", "Noto Sans JP", sans-serif';

  const POSE_LABEL = {
    [POSE.STAND]: "立ち",
    [POSE.WALK_FORWARD]: "前に歩く",
    [POSE.GUARD_STAND]: "立ちガード",
    [POSE.CROUCH]: "しゃがみ",
    [POSE.GUARD_CROUCH]: "しゃがみガード",
    [POSE.JUMP]: "ジャンプ",
    [POSE.LANDING]: "着地硬直",
    [POSE.STEP]: "ステップ",
    [POSE.RUN]: "ダッシュ",
    [POSE.BACKSTEP]: "バックステップ",
    [POSE.WARP]: "ワープ（消えている）",
    [POSE.DASH_RECOVERY]: "止まり際（動けない）",
    [POSE.ATTACK]: "攻撃",
    [POSE.HIT]: "のけぞり",
    [POSE.BLOCK]: "ガードで受け止めた",
    [POSE.AIR_HIT]: "空中でやられた（立ったまま着地）",
    [POSE.LAUNCH]: "空中でやられた",
    [POSE.DOWN]: "ダウン",
    [POSE.THROW]: "投げ",
    [POSE.THROWN]: "投げられている（弱＋中で投げ抜け）",
    [POSE.TECH]: "投げ抜け",
    [POSE.SHADOW]: "影潜り（無敵）",
  };

  const KC = SF.keyconfig;

  const lerp = (a, b, t) => a + (b - a) * t;

  // 技の進み具合。wind＝出す前の振りかぶり(0〜1)、ext＝伸びきり具合(0〜1)
  function attackProgress(f) {
    const m = SF.game.moveData(f);
    if (!m) return null;
    const k = f.moveFrame;
    if (k < m.startup) return { m, wind: k / m.startup, ext: 0, rec: false };
    if (k < m.startup + m.active) return { m, wind: 1, ext: 1, rec: false };
    if (m.recovery === null) return { m, wind: 1, ext: 0.6, rec: false }; // 空中攻撃は着地まで少し伸ばしたまま
    const r = (k - (m.startup + m.active - 1)) / m.recovery;
    return { m, wind: 1, ext: Math.max(0, 1 - r), rec: true };
  }

  function createRenderer(canvas) {
    const ctx = canvas.getContext("2d");
    // 今のキーの割り当て（押しているキーの表示と、キーコンフィグ画面で使う）
    let bindings = KC.defaults();
    const keyOf = (button) => KC.buttonLabel(bindings, button);
    const poseLabel = (pose) => (pose === POSE.THROWN ? `投げられている（${keyOf(BUTTON.LIGHT)}＋${keyOf(BUTTON.MEDIUM)}で投げ抜け）` : POSE_LABEL[pose]);
    canvas.width = C.STAGE_WIDTH;
    canvas.height = C.STAGE_HEIGHT;

    // 背景は毎回同じなので一度だけ作っておく
    const sky = ctx.createLinearGradient(0, 0, 0, C.GROUND_Y);
    sky.addColorStop(0, "#3b2a5c");
    sky.addColorStop(0.45, "#e0605a");
    sky.addColorStop(0.8, "#f6a95c");
    sky.addColorStop(1, "#fbd78a");

    // sun＝夕日の沈み具合（0〜1。タイトル画面だけ）。沈むほど太陽が地平線の下へ下がり、空と地面が暗くなる
    function drawBackground(sun = 0) {
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, C.STAGE_WIDTH, C.GROUND_Y);
      // 沈む太陽（地平線より下は見えない）
      const horizon = C.GROUND_Y - 20;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, C.STAGE_WIDTH, horizon);
      ctx.clip();
      ctx.fillStyle = "rgba(255, 236, 170, 0.85)";
      ctx.beginPath();
      ctx.arc(C.STAGE_WIDTH / 2, horizon + sun * 76, 70, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (sun > 0) {
        ctx.fillStyle = `rgba(12, 6, 26, ${0.78 * sun})`;
        ctx.fillRect(0, 0, C.STAGE_WIDTH, C.GROUND_Y);
      }
      // 地面
      ctx.fillStyle = "#2a1a1a";
      ctx.fillRect(0, C.GROUND_Y, C.STAGE_WIDTH, C.STAGE_HEIGHT - C.GROUND_Y);
      if (sun > 0) {
        ctx.fillStyle = `rgba(6, 3, 12, ${0.6 * sun})`;
        ctx.fillRect(0, C.GROUND_Y, C.STAGE_WIDTH, C.STAGE_HEIGHT - C.GROUND_Y);
      }
    }

    // 太さのある線（手足や刀）を描く
    function limb(x1, y1, x2, y2, width) {
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    function circle(x, y, r) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // カゲツの刀。hand から角度 angle（0＝前、マイナス＝上）に長さ len で描く
    function sword(hand, angle, len, accent) {
      const tip = { x: hand.x + Math.cos(angle) * len, y: hand.y + Math.sin(angle) * len };
      const gx = hand.x + (tip.x - hand.x) * 0.18;
      const gy = hand.y + (tip.y - hand.y) * 0.18;
      limb(hand.x, hand.y, gx, gy, 6);
      ctx.strokeStyle = accent;
      limb(gx, gy, tip.x, tip.y, 4);
      ctx.strokeStyle = "#000";
    }

    // 倒れている姿
    function drawDown(f, accent) {
      if (f.charId === "genma" || f.charId === "genma4") {
        // ゲンマ：衣を広げて倒れる。角と光る目
        const len = CHARACTERS.genma.height * 0.75;
        ctx.beginPath();
        ctx.moveTo(-len * 0.45, -24);
        ctx.lineTo(len * 0.6, -26);
        ctx.lineTo(len * 0.7, 0);
        ctx.lineTo(-len * 0.4, 0);
        ctx.closePath();
        ctx.fill();
        circle(-len * 0.45 - 12, -14, 13);
        limb(-len * 0.45 - 16, -24, -len * 0.45 - 34, -36, 4);
        ctx.fillStyle = accent;
        ctx.fillRect(-len * 0.45 - 20, -18, 5, 2);
        ctx.fillStyle = "#000";
        return;
      }
      if (f.charId === "gou" || f.charId === "gou4") {
        // ゴウ：大きな体をあお向けに投げ出す。差し色の帯
        const len = CHARACTERS.gou.height * 0.72;
        limb(-len * 0.42, -16, len * 0.12, -16, 34);
        circle(-len * 0.42 - 16, -16, 15);
        circle(-len * 0.42 - 26, -26, 7); // まげ
        limb(len * 0.12, -12, len * 0.55, -8, 18);
        limb(len * 0.12, -20, len * 0.5, -26, 18);
        ctx.fillStyle = accent;
        ctx.fillRect(len * 0.02, -34, 12, 34);
        ctx.fillStyle = "#000";
        return;
      }
      if (f.charId === "mukuro") {
        // ムクロ：うつ伏せに崩れ落ちる。頭が外れていれば首の切り口だけ
        const len = CHARACTERS.mukuro.height * 0.72;
        limb(-len * 0.42, -10, len * 0.12, -10, 16);
        if (!f.head) drawMukuroHead(-len * 0.42 - 14, -13, 14, accent, { dir: -1 });
        limb(len * 0.12, -8, len * 0.55, -4, 10);
        limb(len * 0.12, -12, len * 0.5, -16, 10);
        limb(-len * 0.3, -12, -len * 0.05, -30, 8);
        ctx.fillStyle = accent;
        ctx.fillRect(len * 0.02, -18, 10, 16);
        ctx.fillStyle = "#000";
        return;
      }
      if (f.charId === "kage") {
        // カゲ：細い体をあお向けに投げ出す。襟巻きの端が地面に流れる
        const len = CHARACTERS.kage.height * 0.75;
        ctx.fillStyle = kageBody(accent);
        ctx.strokeStyle = kageBody(accent);
        limb(-len * 0.45, -10, len * 0.15, -10, 18);
        circle(-len * 0.45 - 13, -12, 12);
        limb(len * 0.15, -8, len * 0.55, -5, 11);
        limb(len * 0.15, -12, len * 0.5, -16, 11);
        limb(-len * 0.4, -14, -len * 0.4 - 30, -4, 4);
        limb(-len * 0.38, -12, -len * 0.38 - 24, 2, 3);
        ctx.fillStyle = "#000";
        ctx.strokeStyle = "#000";
        return;
      }
      const isKagetsu = f.charId === "kagetsu";
      const len = CHARACTERS[f.charId].height * 0.75;
      // 頭が後ろ（相手と反対側）に来るように寝る
      limb(-len * 0.45, -12, len * 0.15, -12, 22);
      circle(-len * 0.45 - 14, -14, isKagetsu ? 13 : 12);
      limb(len * 0.15, -10, len * 0.55, -6, 12);
      limb(len * 0.15, -14, len * 0.5, -18, 12);
      if (isKagetsu) {
        sword({ x: -len * 0.1, y: -4 }, 0.02, 90, accent);
      } else if (f.charId === "soma") {
        // 結った髪が地面に流れ、帯だけ差し色
        limb(-len * 0.45 - 22, -16, -len * 0.45 - 46, -4, 8);
        ctx.fillStyle = accent;
        ctx.fillRect(len * 0.06, -23, 6, 22);
        ctx.fillStyle = "#000";
      } else {
        ctx.strokeStyle = accent;
        limb(-len * 0.45 - 14, -24, -len * 0.45 - 34, -20, 3);
        ctx.strokeStyle = "#000";
      }
    }

    // 異空間の門：縦長の楕円。open は開き具合（0〜1）
    function portal(x, y, rw, rh, open, accent) {
      if (open <= 0) return;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = "#12001f";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(x, y, rw * open, rh * open, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // ソウマ（蒼真）：高く結った髪と、二つに割れた長い羽織のすそ。前腕と帯が差し色。掌と蹴りで戦う
    function drawSoma(f, state, o) {
      const { p, crouching, guarding, hurt, throwFollow, atk, accent, airborne } = o;
      // 必殺技は種類（shot・rush・rise・feint）と強さ（1＝弱〜3＝強）に分けて、同じ種類は同じ形を大きさを変えて描く
      const sp = /^(?:air)?(shot|rush|rise|feint)(Light|Medium|Heavy)$/i.exec(o.move || "");
      const kind = sp ? sp[1].toLowerCase() : null;
      const power = sp ? { Light: 1, Medium: 2, Heavy: 3 }[sp[2]] : 0;
      // 斜め下へ飛び込む技は、体ごと前へ傾ける
      if (o.move === "airRushHeavy") {
        const tilt = 0.75 * Math.min(1, f.moveFrame / 10);
        ctx.translate(0, -o.h * 0.5);
        ctx.rotate(tilt);
        ctx.translate(0, o.h * 0.5);
      }
      // ゲージ技：何発目を打ってから何フレームたったかで、掌を交互に突き出す。last＝最後の1発（両の掌）
      const hits = atk && atk.m.hits;
      let palm = null;
      if (hits) {
        const k = f.moveFrame < hits[0].at ? -1 : hits.filter((q) => f.moveFrame >= q.at).length - 1;
        const next = hits[k + 1];
        const since = k < 0 ? 0 : f.moveFrame - hits[k].at;
        const last = k === hits.length - 1;
        // 最後の1発の前は、両の掌を引いてためる
        const charge = next && k + 1 === hits.length - 1 ? Math.max(0, 1 - (next.at - f.moveFrame) / 9) : 0;
        const out = k < 0 ? 0 : last ? (atk.rec ? atk.ext : 1) : Math.max(0, 1 - Math.max(0, since - 4) / 5);
        palm = { k, since, last, charge, out, big: false };
      }
      const bursting = o.move === "burst";
      const dash = o.move === "airRushLight"; // 空渡り：真横へすり抜ける
      const move = kind === "feint" ? { 1: "crouchMedium", 2: "mist", 3: "axe" }[power] : o.move;
      const h = o.h;
      const frame = state.frame;
      // 関節のある手足：付け根から先まで、bend だけ前（マイナスは後ろ）に曲がる
      const jointed = (x1, y1, x2, y2, bend, width) => {
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const mx = (x1 + x2) / 2 - ((y2 - y1) / len) * -bend;
        const my = (y1 + y2) / 2 + ((x2 - x1) / len) * -bend;
        limb(x1, y1, mx, my, width);
        limb(mx, my, x2, y2, width * 0.88);
        return { x: mx, y: my };
      };
      const ext = atk ? atk.ext : 0;
      const wind = atk ? atk.wind : 0;
      const rec = !!atk && atk.rec;
      // 出す前は構えから振りかぶり、当たる瞬間に伸びきり、戻りで縮む
      const reach = (from, back, to) => (ext > 0 || rec ? lerp(from, to, ext) : lerp(from, back, wind));
      const breath = p === POSE.STAND || p === POSE.CROUCH ? Math.sin(frame * 0.08) * 1.5 : 0;

      const headR = 12;
      const rise = kind === "rise" && !airborne ? [0, 4, 12, 26][power] * ext : 0;
      const sink = palm ? 16 * (atk.rec ? atk.ext : 1) : bursting ? 10 * (1 - ext) : kind === "rush" || move === "mist" ? 14 * Math.max(ext, wind * 0.8) : kind === "shot" ? 8 * Math.max(ext, wind) : 0;
      const headY = -h + headR + breath - rise + sink;
      const shoulderY = headY + headR + 7;
      const hipY = (airborne ? -h * 0.47 : crouching ? -h * 0.42 : -h * 0.5) + sink * 0.6 - rise * 0.5;
      const LEAN = { [POSE.GUARD_STAND]: -5, [POSE.GUARD_CROUCH]: -4, [POSE.BLOCK]: -8, [POSE.WALK_FORWARD]: 4, [POSE.STEP]: 14, [POSE.BACKSTEP]: -10, [POSE.HIT]: -15, [POSE.LAUNCH]: -10, [POSE.THROWN]: -12, [POSE.TECH]: -12, [POSE.THROW]: 12 };
      let lean = LEAN[p] !== undefined ? LEAN[p] : 3;
      if (atk) {
        const to = { standLight: 9, standMedium: -10, standHeavy: -14, crouchLight: -4, crouchMedium: -8, crouchHeavy: -10, airLight: 6, airMedium: -14, airHeavy: 8, shot: 12, rush: 24, rise: power === 2 ? 16 : 2, mist: 20, axe: -6, throw: 12 }[kind === "feint" ? move : kind || move] || 4;
        lean = dash ? 20 : palm ? lerp(4, 20, palm.out) - palm.charge * 14 : bursting ? 0 : reach(3, -5, to);
      }

      // 羽織のすそ：二つに割れて後ろへなびく（動きが速いほど大きく）
      const blow = Math.min(26, Math.abs(f.vx / C.SCALE) * 3.2) + (airborne ? 8 : 0);
      for (let k = 0; k < 2; k++) {
        const wave = Math.sin(frame * 0.13 + k * 1.4) * 4;
        const tipX = -20 - k * 12 - blow;
        const tipY = hipY + h * 0.3 - k * 9 - blow * 0.7 - (airborne ? 10 : 0) + wave;
        ctx.beginPath();
        ctx.moveTo(lean * 0.5 - 13, hipY - 22);
        ctx.quadraticCurveTo(-22 - blow * 0.4, hipY + 6, tipX, tipY);
        ctx.lineTo(tipX + 13, tipY + 5);
        ctx.quadraticCurveTo(-8, hipY + 14, 5, hipY + 2);
        ctx.closePath();
        ctx.fill();
      }

      // 蹴り：前の足（足元からの位置）と、膝の曲がり
      let kick = null;
      if (move === "standMedium") kick = { x: reach(18, 30, 84), y: reach(0, -72, -82), bend: ext > 0.6 ? 2 : 14 };
      else if (move === "standHeavy") kick = { x: reach(18, -8, 100), y: reach(0, -46, -104), bend: ext > 0.6 ? 2 : 18 };
      else if (move === "crouchLight") kick = { x: reach(22, 26, 66), y: -6, bend: ext > 0.6 ? 3 : 12 };
      else if (move === "crouchMedium") kick = { x: reach(22, 14, 90), y: reach(0, -14, -10), bend: ext > 0.6 ? 2 : 14 };
      else if (move === "crouchHeavy") kick = { x: reach(22, -36, 98), y: -5, bend: ext > 0.6 ? 2 : 8 };
      else if (move === "airLight") kick = { x: reach(14, 18, 26), y: reach(hipY + 36, hipY + 30, hipY + 26), bend: 28 };
      else if (move === "airMedium") kick = { x: reach(14, 20, 54), y: reach(hipY + 36, hipY + 20, -146), bend: ext > 0.5 ? 2 : 22 };
      else if (move === "airHeavy") kick = { x: reach(14, 34, 66), y: reach(hipY + 36, hipY - 20, -8), bend: ext > 0.5 ? 2 : 10 };
      else if (move === "axe") {
        // かかとを早めに頭の上まで振り上げて（中段の合図）、振り下ろす
        const up = Math.min(1, wind * 1.7);
        kick = ext > 0 || rec ? { x: lerp(18, 78, ext), y: lerp(0, -58, ext), bend: 2 } : { x: lerp(18, 48, up), y: lerp(0, -h - 14, up), bend: 6 };
      }

      const legW = 12;
      const hipB = -5;
      const hipF = 5;
      if (airborne && kind === "rush") {
        // 空中の突進：両足を後ろへ流す
        jointed(hipB, hipY, -40, hipY + 24, 6, legW);
        jointed(hipF, hipY, -22, hipY + 34, 12, legW);
      } else if (airborne) {
        jointed(hipB, hipY, -14, hipY + 40, 12, legW);
        if (kick) jointed(hipF, hipY, kick.x, kick.y, kick.bend, legW);
        else jointed(hipF, hipY, 14, hipY + 34, 18, legW);
      } else if (kick) {
        jointed(hipB, hipY, crouching ? -18 : -8, 0, crouching ? 16 : 5, legW);
        jointed(hipF, hipY, kick.x, kick.y, kick.bend, legW);
      } else if (kind === "rush" || move === "mist" || palm) {
        const s = Math.max(ext, wind);
        jointed(hipB, hipY, lerp(-18, -46, s), 0, 3, legW);
        jointed(hipF, hipY, lerp(20, 40, s), 0, 12, legW);
      } else if (crouching) {
        jointed(hipB, hipY, -20, 0, 18, legW);
        jointed(hipF, hipY, 22, 0, 16, legW);
      } else {
        const walk = p === POSE.WALK_FORWARD || p === POSE.GUARD_STAND ? Math.sin(frame * 0.24) * 10 : 0;
        const wide = p === POSE.STEP || p === POSE.BACKSTEP || kind === "shot" || move === "throw" ? 12 : 0;
        jointed(hipB, hipY, -18 - walk - wide, 0, 6, legW);
        jointed(hipF, hipY, 20 + walk + wide, 0, 7, legW);
      }

      // 胴体：肩が広く腰が細い。帯は差し色
      ctx.beginPath();
      ctx.moveTo(lean - 18, shoulderY - 1);
      ctx.lineTo(lean + 17, shoulderY - 1);
      ctx.lineTo(11, hipY + 5);
      ctx.lineTo(-12, hipY + 5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(-11, hipY - 9, 23, 6);
      ctx.fillStyle = "#000";
      limb(lean, shoulderY, lean + 1, headY, 9);
      circle(lean + 2, headY, headR);
      // 結った髪：頭の上から後ろへ長く垂れる
      const tail = Math.sin(frame * 0.12) * 5;
      const knot = { x: lean - 5, y: headY - headR + 1 };
      circle(knot.x, knot.y, 5);
      ctx.beginPath();
      ctx.moveTo(knot.x - 1, knot.y - 5);
      ctx.quadraticCurveTo(knot.x - 28 - blow * 0.4, knot.y - 10 + tail * 0.4, knot.x - 34 - blow * 0.6, knot.y + 26 - blow * 0.7 + tail);
      ctx.quadraticCurveTo(knot.x - 17, knot.y + 8, knot.x + 1, knot.y + 5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = accent;
      limb(knot.x - 4, knot.y - 4, knot.x - 4, knot.y + 4, 3);
      ctx.strokeStyle = "#000";

      // 腕：ふだんは開いた掌を前後に構える。hand は掌の位置、palm は掌の向き（ラジアン）
      let front = { x: lean + 34, y: shoulderY + 14 + breath, bend: -9, palm: -0.9 };
      let back = { x: lean + 14, y: shoulderY + 30 + breath, bend: -12, palm: -0.6 };
      if (guarding) {
        front = { x: lean + 25, y: shoulderY - 9, bend: -14, palm: -1.4 };
        back = { x: lean + 21, y: shoulderY + 9, bend: -14, palm: -1.4 };
      } else if (hurt) {
        front = { x: lean - 22, y: shoulderY - 6, bend: 8, palm: 2.6 };
        back = { x: lean + 14, y: shoulderY + 34, bend: 6, palm: 1 };
      } else if (f.grab && f.grab.back && f.grab.timer > SF.characters.BATTLE.throwTechWindow) {
        // 後ろ投げ：両手で相手を頭の上から後ろへ回す
        const th = Math.PI * Math.min(1, (f.grab.timer - SF.characters.BATTLE.throwTechWindow) / SF.characters.BATTLE.backThrowFrames);
        front = { x: lean + 46 * Math.cos(th), y: shoulderY - 44 * Math.sin(th) + 8, bend: -5, palm: -th };
        back = { x: lean + 40 * Math.cos(th), y: shoulderY - 40 * Math.sin(th) + 18, bend: 5, palm: -th };
      } else if (throwFollow || move === "throw") {
        const e = throwFollow ? 1 : Math.max(ext, wind * 0.5);
        front = { x: lean + lerp(34, 50, e), y: shoulderY + lerp(14, throwFollow ? 46 : 14, e), bend: -5, palm: 0.3 };
        back = { x: lean + lerp(14, 44, e), y: shoulderY + lerp(30, throwFollow ? 56 : 28, e), bend: -6, palm: 0.3 };
      } else if (move === "standLight" || move === "mist") {
        front = { x: lean + reach(34, 16, 52), y: shoulderY + reach(14, 16, 6), bend: ext > 0.5 ? 0 : -12, palm: -1.3 };
      } else if (kind === "shot") {
        // 環気：後ろに引いた掌を、体ごと前へ押し出して輪を放つ
        front = { x: lean + reach(20, -20, 48), y: shoulderY + reach(18, 26, 12), bend: ext > 0.3 ? -2 : 8, palm: -1.4 };
        back = { x: lean + reach(14, 26, -12), y: shoulderY + reach(30, 12, 32), bend: -8, palm: -0.6 };
      } else if (kind === "rush") {
        // 踏雷肘：前腕をたたんで、肘を先にぶつける（下で別に描く）
        back = { x: lean - 24, y: shoulderY + 26, bend: 6, palm: 2.4 };
      } else if (kind === "rise") {
        // 天衝掌：腰から両の掌を真上へ
        const e = rec ? ext : Math.max(ext, wind * 0.25);
        // 弱は片手で払う、中は斜め前へ、強は両手で真上へ
        const out = power === 2 ? 34 : 0;
        front = { x: lean + lerp(26, 24 + out, e), y: lerp(hipY, headY - (power === 1 ? 40 : 58) + out * 0.6, e), bend: -7, palm: power === 2 ? -1.1 : -1.6 };
        back = power === 1 ? { x: lean - 16, y: shoulderY + 26, bend: 8, palm: 2.4 } : { x: lean + lerp(12, 8 + out, e), y: lerp(hipY + 4, headY - 52 + out * 0.6, e), bend: 6, palm: power === 2 ? -1.1 : -1.6 };
      } else if (palm) {
        // 重環掌・天環雷轟：左右の掌を交互に、最後は両の掌をそろえて突き出す
        const thrust = { x: lean + lerp(8, 56, palm.out), y: shoulderY + lerp(24, 9, palm.out), bend: palm.out > 0.5 ? -1 : -10, palm: -1.35 };
        const pulled = { x: lean - 14 - palm.charge * 10, y: shoulderY + 24, bend: 9, palm: -0.6 };
        const both = palm.last || palm.k < 0;
        front = both || palm.k % 2 === 0 ? thrust : pulled;
        back = both ? { ...thrust, x: thrust.x - 4, y: thrust.y + 13 } : palm.k % 2 === 0 ? pulled : thrust;
        if (palm.charge > 0) front = { ...pulled, y: pulled.y - 10 };
      } else if (bursting) {
        // バースト：両腕を大きく開いて気を放つ
        const e = Math.max(ext, wind * 0.3);
        front = { x: lean + lerp(16, 48, e), y: shoulderY + lerp(26, -12, e), bend: -6, palm: -0.8 };
        back = { x: lean - lerp(10, 48, e), y: shoulderY + lerp(26, -12, e), bend: 6, palm: -2.3 };
      } else if (atk) {
        front = { x: lean + 24, y: shoulderY + 10, bend: -14, palm: -1.2 };
        back = { x: lean - 20, y: shoulderY + 22, bend: 8, palm: 2.4 };
      } else if (p === POSE.STEP) {
        front = { x: lean + 26, y: shoulderY + 20, bend: -12, palm: -0.4 };
        back = { x: lean - 22, y: shoulderY + 24, bend: 8, palm: 2.4 };
      }
      const arm = (from, a) => {
        const elbow = jointed(from.x, from.y, a.x, a.y, a.bend, 9);
        // 前腕に巻いた布（差し色）
        ctx.strokeStyle = accent;
        limb(lerp(elbow.x, a.x, 0.42), lerp(elbow.y, a.y, 0.42), lerp(elbow.x, a.x, 0.72), lerp(elbow.y, a.y, 0.72), 6);
        ctx.strokeStyle = "#000";
        limb(a.x, a.y, a.x + Math.cos(a.palm) * 9, a.y + Math.sin(a.palm) * 9, 7);
      };
      arm({ x: lean - 7, y: shoulderY + 6 }, back);
      if (kind === "rush") {
        const e = ext > 0 || rec ? ext : 0;
        const elbow = { x: lean + lerp(16, 48, e), y: shoulderY + lerp(20, 10, e) };
        limb(lean + 6, shoulderY + 6, elbow.x, elbow.y, 11);
        const hand = { x: elbow.x - lerp(4, 26, e), y: elbow.y - lerp(22, 10, e) };
        limb(elbow.x, elbow.y, hand.x, hand.y, 9);
        ctx.strokeStyle = accent;
        limb(lerp(elbow.x, hand.x, 0.3), lerp(elbow.y, hand.y, 0.3), lerp(elbow.x, hand.x, 0.7), lerp(elbow.y, hand.y, 0.7), 6);
        ctx.strokeStyle = "#000";
      } else arm({ x: lean + 6, y: shoulderY + 6 }, front);

      // 技の光（差し色）
      if (atk) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.fillStyle = accent;
        if (move === "standHeavy" && ext > 0) {
          ctx.globalAlpha = 0.55 * ext;
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.ellipse(8, -92, 94, 22, 0, 0.1, 1.9);
          ctx.stroke();
        } else if (move === "crouchHeavy" && ext > 0) {
          ctx.globalAlpha = 0.55 * ext;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.ellipse(0, -5, 98, 10, 0, 0.1, 2.6);
          ctx.stroke();
        } else if (kind === "shot" && !rec && ext === 0) {
          // 引いた掌に気が集まる
          ctx.globalAlpha = 0.8 * wind;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(front.x, front.y, 6 + 6 * wind, 10 + 8 * wind, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (kind === "rush" && !dash && !rec && f.moveFrame >= 5) {
          ctx.globalAlpha = 0.45;
          const trail = Math.min(f.moveFrame - 4, 11) * [0, 5, 9, 12][power];
          ctx.fillRect(-trail, shoulderY + 12, trail, 7);
          ctx.fillRect(-trail * 0.7, hipY + 8, trail * 0.7, 4);
          if (ext > 0) {
            ctx.globalAlpha = 0.85;
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(lean + 44, shoulderY + 10, 24, -1, 1);
            ctx.stroke();
          }
        } else if (kind === "rise" && ext > 0) {
          // 掌の上へ抜ける風（強いほど輪が多い）
          ctx.globalAlpha = 0.65 * ext;
          for (let k = 0; k < power + 1; k++) {
            ctx.lineWidth = 5 - k;
            ctx.beginPath();
            ctx.ellipse(lean + 16 + (power === 2 ? 34 - k * 14 : 0), headY - 40 + k * 34, 38 - k * 7, 10, 0, Math.PI * 1.05, Math.PI * 1.95);
            ctx.stroke();
          }
        }
        if (dash || (move === "mist" && !rec && f.moveFrame >= 5)) {
          // 霞抜け：通ったあとに薄い影が残る（飛び道具をすり抜けている間）
          for (let k = 1; k <= 3; k++) {
            ctx.globalAlpha = 0.32 - k * 0.08;
            ctx.beginPath();
            ctx.ellipse(-k * 26, -h * 0.48, 16, h * 0.44, 0.12, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (move === "axe" && !rec) {
          // 落雷踵：振り上げたかかとが光り、縦の弧で落ちる（中段の合図）
          ctx.globalAlpha = ext > 0 ? 0.7 : 0.8 * wind;
          if (ext > 0) {
            ctx.lineWidth = 7;
            ctx.beginPath();
            ctx.ellipse(8, -70, 72, 92, 0, -1.35, 0.1);
            ctx.stroke();
          } else {
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(kick.x, kick.y, 6 + 10 * wind, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (move === "airMedium" && ext > 0.9) {
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.ellipse(2, -78, 74, 84, 0, -1.45, -0.1);
          ctx.stroke();
        }
        if (palm) {
          // 掌から広がる輪。発ごとに大きくなり、最後の1発は何重にもなる
          const cx = lean + 62;
          const cy = shoulderY + 14;
          if (palm.k >= 0 && !atk.rec) {
            const t = Math.min(1, palm.since / (palm.last ? 14 : 8));
            const n = palm.last ? (palm.big ? 5 : 3) : 1;
            const size = palm.last ? (palm.big ? 96 : 62) : 30 + palm.k * 4;
            for (let k = 0; k < n; k++) {
              const u = Math.max(0, t - k * 0.09);
              ctx.globalAlpha = 0.95 * (1 - t * 0.8);
              ctx.lineWidth = (palm.last ? 9 : 5) - k;
              ctx.beginPath();
              ctx.ellipse(cx + u * (palm.last ? 46 : 18) - k * 15, cy, (10 + size * u) * 0.42, 12 + size * u, 0, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
          if (palm.charge > 0) {
            // 引いた掌に気が集まる
            ctx.globalAlpha = 0.9 * palm.charge;
            ctx.lineWidth = 4;
            for (let k = 0; k < 2; k++) {
              ctx.beginPath();
              ctx.arc(back.x + 4, back.y - 4, 10 + (1 - palm.charge) * 34 + k * 9, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
          if (palm.big && palm.last && !atk.rec) {
            // 天環雷轟の最後：前の地面から雷が立ちのぼる
            const seed = Math.floor(frame / 2);
            ctx.lineJoin = "round";
            for (let k = 0; k < 4; k++) {
              const bx = 34 + k * 30;
              ctx.globalAlpha = Math.max(0, 0.95 - palm.since * 0.05);
              ctx.beginPath();
              ctx.moveTo(bx, 0);
              for (let j = 1; j <= 6; j++) ctx.lineTo(bx + (((seed * 7 + k * 5 + j * 11) % 9) - 4) * 4, -j * 36);
              ctx.strokeStyle = accent;
              ctx.lineWidth = 7;
              ctx.stroke();
              ctx.strokeStyle = "#fff";
              ctx.lineWidth = 2.5;
              ctx.stroke();
            }
            ctx.strokeStyle = accent;
          }
        }
        if (bursting) {
          ctx.globalAlpha = 0.85;
          ctx.globalAlpha = f.moveFrame <= atk.m.invincible ? 0.85 : 0; // 光っている間は無敵
          ctx.strokeStyle = "#ffe08a";
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.ellipse(0, -h * 0.5, 44, h * 0.6, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = accent;
        }
        if ((kind === "rise" || palm) && f.moveFrame <= atk.m.emergeInvincible) {
          // 天衝掌：無敵の間は体のまわりが光る
          ctx.globalAlpha = 0.8;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.ellipse(lean * 0.5, -h * 0.5, 40, h * 0.58, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (guarding) {
        ctx.strokeStyle = p === POSE.BLOCK ? "rgba(160, 220, 255, 0.9)" : "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = p === POSE.BLOCK ? 5 : 3;
        ctx.beginPath();
        ctx.arc(o.w / 2 + 10, crouching ? -h * 0.45 : -h * 0.6, h * 0.45, -0.8, 0.8);
        ctx.stroke();
      }
      if (SF.game.gaugeGuarding(f)) {
        // ゲージガード：体の前に、差し色の輪が重なった大きな盾
        ctx.save();
        ctx.strokeStyle = accent;
        for (let k = 0; k < 3; k++) {
          ctx.globalAlpha = 0.85 - k * 0.22 + 0.1 * Math.sin(frame * 0.5 + k);
          ctx.lineWidth = 6 - k * 1.5;
          ctx.beginPath();
          ctx.ellipse(o.w / 2 + 12 + k * 9, -h * 0.5, 15, h * (0.6 - k * 0.09), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (Math.abs(f.inertia) > 100) {
        // キャンセルの勢いで滑っている：後ろに風の線が残る
        const back2 = -Math.sign(f.inertia) * f.facing;
        ctx.save();
        ctx.strokeStyle = "#d8f4ff";
        ctx.lineWidth = 3;
        ctx.globalAlpha = Math.min(0.8, Math.abs(f.inertia) / 700);
        for (let k = 0; k < 4; k++) {
          const y = -h * (0.18 + k * 0.2);
          ctx.beginPath();
          ctx.moveTo(back2 * 24, y);
          ctx.lineTo(back2 * (44 + Math.abs(f.inertia) / 14 - k * 6), y);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // ゲンマ（幻魔）：角のある頭巾と長い衣。足は衣に隠れ、地面から少し浮いている。差し色は目と爪と闇の術
    function drawGenma(f, state, o) {
      const { p, crouching, guarding, hurt, throwFollow, airborne, atk, move, accent } = o;
      let h = o.h;
      const frame = state.frame;
      const warping = p === POSE.WARP;
      const warpRec = p === POSE.DASH_RECOVERY && f.warpDir !== 0;
      // ワープ：消える（薄くなって門に吸い込まれる）・現れる（門から出てくる）
      if (warping || warpRec) {
        const dash = f.warpDir < 0 ? CHARACTERS.genma.backDash : CHARACTERS.genma.forwardDash;
        let alpha;
        if (warping) {
          const t = 1 - f.actionTimer / dash.frames; // 0〜1
          alpha = Math.max(0, 1 - t * 3);
          portal(0, -h * 0.5, 30, h * 0.55, Math.min(1, t * 3) * (1 - Math.max(0, t - 0.7) / 0.3), accent);
          // 出る先にも門が開く（向きは消えたときのまま）
          const dest = f.warpDir * dash.distance;
          portal(dest, -h * 0.5, 30, h * 0.55, Math.max(0, (t - 0.4) / 0.6), accent);
        } else {
          const t = 1 - f.actionTimer / dash.recovery;
          alpha = Math.min(1, 0.3 + t * 1.5);
          portal(0, -h * 0.5, 30, h * 0.55, Math.max(0, 1 - t * 2), accent);
        }
        if (alpha <= 0) return;
        ctx.globalAlpha = alpha;
      }
      if (f.floating) {
        // 浮いている：足元に紫の光
        ctx.save();
        ctx.globalAlpha = 0.5 + 0.2 * Math.sin(frame * 0.4);
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.ellipse(0, 4, 26, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (hurt) h = h * 0.95;
      const hover = airborne || crouching ? 0 : 4 + Math.sin(frame * 0.12) * 2; // 少し浮いて上下にゆれる
      ctx.translate(0, -hover);
      const headR = 13;
      const headY = -h + headR;
      const shoulderY = headY + headR + 4;
      const hemY = airborne ? -h * 0.2 : 0;
      let lean = { [POSE.GUARD_STAND]: -4, [POSE.GUARD_CROUCH]: -4, [POSE.BLOCK]: -6, [POSE.HIT]: -14, [POSE.LAUNCH]: -10, [POSE.THROWN]: -12, [POSE.TECH]: -12, [POSE.THROW]: 8, [POSE.WALK_FORWARD]: 3 }[p] || 0;
      if (atk) lean = lerp(-3 * atk.wind, move === "crouchSpecial" ? -4 : 8, atk.ext);

      // 後ろになびく衣のすそ
      const wave = Math.sin(frame * 0.15) * 6;
      ctx.beginPath();
      ctx.moveTo(lean - 10, shoulderY);
      ctx.quadraticCurveTo(-34, (shoulderY + hemY) / 2, -40 + wave, hemY - 2);
      ctx.lineTo(-10, hemY);
      ctx.closePath();
      ctx.fill();
      // 衣（肩から裾へ広がる）
      ctx.beginPath();
      ctx.moveTo(lean - 15, shoulderY);
      ctx.lineTo(lean + 15, shoulderY);
      ctx.lineTo(28, hemY);
      ctx.lineTo(-28, hemY);
      ctx.closePath();
      ctx.fill();
      // 頭巾と角
      circle(lean, headY, headR);
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(lean - 4, headY - headR + 3);
      ctx.quadraticCurveTo(lean - 14, headY - headR - 14, lean - 26, headY - headR - 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(lean + 4, headY - headR + 2);
      ctx.quadraticCurveTo(lean + 2, headY - headR - 16, lean - 10, headY - headR - 20);
      ctx.stroke();
      // 光る目
      ctx.fillStyle = accent;
      ctx.fillRect(lean + 4, headY - 2, 7, 3);
      ctx.fillStyle = "#000";

      // 腕と爪。hand は手の位置、claw は爪の向き（ラジアン）
      const armFrom = { x: lean + 4, y: shoulderY + 6 };
      let hand = { x: lean + 22, y: shoulderY + 30 };
      let back = { x: lean + 6, y: shoulderY + 36 };
      let claw = 0.3;
      if (guarding) {
        hand = { x: lean + 22, y: shoulderY + 2 };
        back = { x: lean + 20, y: shoulderY + 14 };
        claw = -1.2;
      } else if (hurt) {
        hand = { x: lean - 14, y: shoulderY - 6 };
        claw = -2.2;
      } else if (throwFollow || (atk && move === "throw")) {
        const e = throwFollow ? 1 : Math.max(atk.ext, atk.wind * 0.5);
        hand = { x: lean + lerp(22, 46, e), y: shoulderY + 22 };
        back = { x: lean + lerp(8, 38, e), y: shoulderY + 30 };
        claw = 0;
      } else if (atk) {
        const { wind, ext } = atk;
        if (move === "standLight") {
          hand = { x: lean + lerp(22, 62, ext), y: shoulderY + lerp(30, 20, ext) };
          claw = 0;
        } else if (move === "standHeavy" || move === "airHeavy" || move === "crouchHeavy") {
          hand = { x: lean + lerp(4, 34, ext), y: shoulderY + lerp(-10, 34, Math.max(ext, 0)) };
          claw = lerp(-1.4, 0.8, ext);
        } else if (move === "crouchLight" || move === "airLight") {
          hand = { x: lean + lerp(20, 50, ext), y: move === "airLight" ? shoulderY + lerp(30, 56, ext) : -lerp(30, 10, ext) };
          claw = 0.5;
        } else if (move === "special" || move === "airSpecial" || move === "super") {
          // 手を前にかざして門を開く
          hand = { x: lean + lerp(18, 40, Math.max(ext, wind)), y: shoulderY + 14 };
          claw = -0.2;
        } else if (move === "crouchSpecial") {
          // 手を振り上げて地面の門から柱を立てる
          hand = { x: lean + 26, y: shoulderY + lerp(30, -20, Math.max(ext, wind * 0.6)) };
          claw = -1.3;
        }
      }
      ctx.lineCap = "round";
      limb(armFrom.x, armFrom.y + 4, back.x, back.y, 8);
      limb(armFrom.x, armFrom.y, hand.x, hand.y, 8);
      ctx.strokeStyle = accent;
      for (let k = -1; k <= 1; k++) {
        const a = claw + k * 0.35;
        limb(hand.x, hand.y, hand.x + Math.cos(a) * 14, hand.y + Math.sin(a) * 14, 2.5);
      }
      ctx.strokeStyle = "#000";

      // 闇の術（技の当たる範囲あたりに差し色で描く）
      if (atk) {
        const m = atk.m;
        const e = atk.ext;
        ctx.save();
        ctx.translate(0, hover); // 術は足元を基準に描く
        ctx.globalAlpha *= 0.75;
        ctx.fillStyle = accent;
        ctx.strokeStyle = accent;
        if (move === "standHeavy" && e > 0) {
          // 影の鎌：前に大きな弧
          ctx.lineWidth = 8 * e;
          ctx.beginPath();
          ctx.arc(m.hitbox.x1 + 30, -105, 70, -1.1, 0.9 * e);
          ctx.stroke();
        } else if (move === "crouchHeavy" && e > 0) {
          // 闇溜まり：足元に広がる闇
          ctx.beginPath();
          ctx.ellipse((m.hitbox.x1 + m.hitbox.x2) / 2, -6, ((m.hitbox.x2 - m.hitbox.x1) / 2) * e, 10, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (move === "crouchSpecial") {
          // 闇柱：地面の門から柱が立つ
          const cx = (m.hitbox.x1 + m.hitbox.x2) / 2;
          const half = (m.hitbox.x2 - m.hitbox.x1) / 2;
          ctx.restore();
          ctx.save();
          ctx.translate(0, hover);
          portal(cx, -4, half + 6, 8, Math.max(atk.wind, e), accent);
          if (e > 0) {
            ctx.globalAlpha = 0.7;
            ctx.fillStyle = accent;
            ctx.fillRect(cx - half * 0.7, -m.hitbox.y2 * e, half * 1.4, m.hitbox.y2 * e);
            ctx.globalAlpha = 0.9;
            ctx.fillStyle = "#12001f";
            ctx.fillRect(cx - half * 0.3, -m.hitbox.y2 * e, half * 0.6, m.hitbox.y2 * e);
          }
        } else if ((move === "special" || move === "airSpecial" || move === "super") && !atk.rec && m.projectile) {
          // 異空間弾：門が先に開いてから弾が出る（弾が出たら門は効果として残る）
          const pr = m.projectile;
          ctx.restore();
          ctx.save();
          ctx.translate(0, hover);
          portal(pr.spawnX, -pr.y, pr.width * 0.6, pr.height, atk.wind, accent);
        }
        ctx.restore();
      }

      if (guarding) {
        ctx.strokeStyle = p === POSE.BLOCK ? "rgba(160, 220, 255, 0.9)" : "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = p === POSE.BLOCK ? 5 : 3;
        ctx.beginPath();
        const midY = crouching ? -h * 0.45 : -h * 0.6;
        ctx.arc(o.w / 2 + 10, midY, h * 0.45, -0.8, 0.8);
        ctx.stroke();
      }
    }

    // ゴウ（剛）：大きな体の力士風の大男。頭にまげ、腰に差し色の帯。太い腕で張り手と掴み
    function drawGou(f, state, o) {
      const { p, crouching, guarding, hurt, throwFollow, atk, move, accent } = o;
      const h = o.h;
      const frame = state.frame;
      const airborne = o.airborne;
      const m = atk && atk.m;
      // 踏ん張りの間は体のまわりが差し色に光る
      if (m && m.armor && !f.armorUsed && f.moveFrame >= m.armor.from && f.moveFrame <= m.armor.to) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.5 + 0.3 * Math.sin(frame * 0.9);
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.ellipse(0, -h * 0.5, o.w * 0.95, h * 0.58, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      // 大地落とし：突進中は後ろに差し色の土煙の帯
      if (move === "super" && !atk.rec && f.moveFrame >= 2 && !f.grab) {
        ctx.save();
        ctx.globalAlpha = 0.4;
        ctx.fillStyle = accent;
        const trail = Math.min(f.moveFrame - 1, 14) * 14;
        ctx.fillRect(-trail, -h * 0.5, trail, 12);
        ctx.fillRect(-trail * 0.8, -20, trail * 0.8, 10);
        ctx.restore();
      }
      const headR = 15;
      const stomp = move === "crouchHeavy";
      const headY = -h + headR;
      const shoulderY = headY + headR + 4;
      const hipY = airborne ? -h * 0.42 : crouching ? -h * 0.38 : -h * 0.42;
      let lean = { [POSE.GUARD_STAND]: -4, [POSE.GUARD_CROUCH]: -4, [POSE.BLOCK]: -6, [POSE.WALK_FORWARD]: 3, [POSE.STEP]: 12, [POSE.BACKSTEP]: -8, [POSE.HIT]: -12, [POSE.LAUNCH]: -10, [POSE.THROWN]: -12, [POSE.TECH]: -12, [POSE.THROW]: 6 }[p] || 0;
      if (atk) {
        const fwd = { headbutt: 26, standLight: 8, standHeavy: 14, crouchLight: 4, crouchHeavy: 2, special: 10, throw: 8, super: 22, crouchSpecial: -6, airHeavy: 14 }[move] || 4;
        lean = lerp(-4 * atk.wind, fwd, atk.ext);
        if (stomp && !atk.ext && !atk.rec) lean = -16 * atk.wind; // 足を振り上げる間は体を後ろへ反らす
      }
      if (f.grab) lean = -2;
      const legW = 18;
      // 足：がに股で太い。四股踏みは前の足を高く上げてから踏み下ろす
      if (airborne) {
        if (move === "airHeavy") {
          // ボディプレス：体を前に倒し、足を後ろへ
          limb(-8, hipY, -34, hipY + 14, legW);
          limb(8, hipY, -20, hipY + 26, legW);
        } else {
          limb(-10, hipY, -20, hipY + 24, legW);
          limb(-20, hipY + 24, -10, hipY + 42, legW);
          limb(10, hipY, 22, hipY + 22, legW);
          limb(22, hipY + 22, 14, hipY + 40, legW);
        }
      } else if (stomp) {
        // 四股踏み：前の足を頭の高さまでゆっくり振り上げてから、地面に叩きつける
        // 振りかぶりの前の6割で上げきり、踏み下ろすまで上げたまま止める（いつ落ちてくるか見やすいように）
        const raise = atk.ext > 0 || atk.rec ? 0 : Math.min(1, atk.wind / 0.6);
        limb(-10, hipY, -26, 0, legW);
        limb(10, hipY, lerp(30, 62, raise), lerp(0, headY + 10, raise), legW);
      } else if (crouching) {
        limb(-10, hipY, -30, -26, legW);
        limb(-30, -26, -24, 0, legW);
        if (move === "crouchLight") {
          limb(10, hipY, lerp(30, 96, atk.ext), lerp(-26, -10, atk.ext), legW);
        } else {
          limb(10, hipY, 30, -26, legW);
          limb(30, -26, 26, 0, legW);
        }
      } else {
        const s = p === POSE.WALK_FORWARD || p === POSE.GUARD_STAND ? Math.sin(frame * 0.18) * 6 : 0;
        const wide = p === POSE.STEP || (atk && (move === "standHeavy" || move === "super" || move === "special")) ? 10 : 0;
        limb(-10, hipY, -24 - s - wide, 0, legW);
        limb(10, hipY, 24 + s + wide, 0, legW);
      }
      // 胴体：肩幅が広く、腹が出ている
      const bodyW = o.w * 0.9;
      ctx.beginPath();
      ctx.moveTo(lean - bodyW / 2, shoulderY);
      ctx.lineTo(lean + bodyW / 2, shoulderY);
      ctx.lineTo(bodyW / 2 + 2, hipY + 6);
      ctx.lineTo(-bodyW / 2 + 2, hipY + 6);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(lean * 0.6 + 6, (shoulderY + hipY) / 2 + 12, bodyW * 0.48, (hipY - shoulderY) * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      // 帯（差し色）
      ctx.fillStyle = accent;
      ctx.fillRect(-bodyW / 2 + 1, hipY - 6, bodyW, 12);
      ctx.fillStyle = "#000";
      // 頭とまげ
      circle(lean, headY, headR);
      ctx.beginPath();
      ctx.ellipse(lean - 4, headY - headR - 2, 9, 5, -0.3, 0, Math.PI * 2);
      ctx.fill();

      // 腕：太い腕と大きな手のひら
      const sh = { x: lean + 8, y: shoulderY + 8 };
      const sh2 = { x: lean - 6, y: shoulderY + 10 };
      let front = { x: lean + 30, y: shoulderY + 40 };
      let back = { x: lean + 14, y: shoulderY + 48 };
      let palm = 9;
      if (f.grab) {
        // 掴んだ相手を頭の上に持ち上げる
        front = { x: lean + 10, y: headY - 34 };
        back = { x: lean - 10, y: headY - 34 };
      } else if (guarding) {
        front = { x: lean + 32, y: shoulderY + 4 };
        back = { x: lean + 30, y: shoulderY + 22 };
      } else if (hurt) {
        front = { x: lean - 20, y: shoulderY - 8 };
        back = { x: lean - 24, y: shoulderY + 20 };
      } else if (throwFollow) {
        front = { x: lean + 44, y: shoulderY + 50 };
        back = { x: lean + 36, y: shoulderY + 58 };
      } else if (atk) {
        const { wind, ext } = atk;
        if (move === "standLight") {
          front = { x: lean + lerp(30, m.hitbox.x2 - 10, ext), y: shoulderY + lerp(40, 18, ext) };
          palm = 12;
        } else if (move === "standHeavy") {
          front = ext > 0 || atk.rec ? { x: lean + lerp(30, m.hitbox.x2 - 12, ext), y: shoulderY + lerp(30, 14, ext) } : { x: lean - lerp(0, 26, wind), y: shoulderY + lerp(30, -10, wind) };
          back = { x: lean + 6, y: shoulderY + 40 };
          palm = 15;
        } else if (move === "special" || move === "throw" || move === "super") {
          // 掴みかかる：両手を前に大きく広げる
          const e = Math.max(ext, wind * 0.6);
          front = { x: lean + lerp(30, 70, e), y: shoulderY + 22 };
          back = { x: lean + lerp(14, 62, e), y: shoulderY + 44 };
          palm = 11;
        } else if (move === "crouchSpecial") {
          // つかみ上げ：両手を頭の上へ伸ばす
          const e = Math.max(ext, wind);
          front = { x: lean + lerp(30, 40, e), y: lerp(shoulderY + 40, headY - 70, e) };
          back = { x: lean + lerp(14, 20, e), y: lerp(shoulderY + 48, headY - 62, e) };
          palm = 11;
        } else if (move === "headbutt") {
          // 頭突き（4ボタンのゴウ）：両手で相手の肩をつかむように前へ出し、頭から突っ込む
          front = { x: lean + lerp(26, 40, ext), y: shoulderY + lerp(26, 12, ext) };
          back = { x: lean + lerp(14, 32, ext), y: shoulderY + lerp(36, 24, ext) };
        } else if (move === "airLight") {
          front = { x: lean + lerp(20, 40, ext), y: shoulderY + lerp(30, 64, ext) };
        } else if (move === "airHeavy") {
          front = { x: lean + 44, y: shoulderY + 30 };
          back = { x: lean + 34, y: shoulderY + 44 };
        } else if (move === "crouchLight" || move === "crouchHeavy") {
          front = { x: lean + 30, y: shoulderY + 30 };
          back = { x: lean + 6, y: shoulderY + 34 };
        }
      }
      limb(sh2.x, sh2.y, back.x, back.y, 14);
      circle(back.x, back.y, 9);
      limb(sh.x, sh.y, front.x, front.y, 15);
      circle(front.x, front.y, palm);
      // 四股踏み：踏み下ろした所から地面に差し色の衝撃
      if (stomp && atk.ext > 0) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.8 * atk.ext;
        ctx.lineWidth = 4;
        for (let k = 0; k < 3; k++) {
          ctx.beginPath();
          ctx.ellipse(70 + k * 18, -2, 30 + k * 16, 8 + k * 3, 0, Math.PI, 0);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (guarding) {
        ctx.strokeStyle = p === POSE.BLOCK ? "rgba(160, 220, 255, 0.9)" : "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = p === POSE.BLOCK ? 5 : 3;
        ctx.beginPath();
        const midY = crouching ? -h * 0.45 : -h * 0.6;
        ctx.arc(o.w / 2 + 10, midY, h * 0.45, -0.8, 0.8);
        ctx.stroke();
      }
    }

    // ムクロ：前かがみのゾンビ。細い手足を前に垂らし、ぼろ布（差し色）を腰に巻く。頭が外れていれば首の切り口だけ
    function drawMukuro(f, state, o) {
      const { p, crouching, guarding, hurt, throwFollow, atk, move, accent } = o;
      const h = o.h;
      const frame = state.frame;
      const airborne = o.airborne;
      const m = atk && atk.m;
      const headless = !!f.head;
      const headR = 14;
      // 首伸ばしは首が上に伸びる。頭突きは頭を前へ突き出す
      const neckUp = move === "crouchSpecial" ? 90 * Math.max(atk.ext, atk.rec ? 0 : atk.wind * 0.3) : 0;
      const sway = Math.sin(frame * 0.12) * 3; // ふらふら揺れる
      let lean = { [POSE.GUARD_STAND]: 2, [POSE.GUARD_CROUCH]: 2, [POSE.BLOCK]: 0, [POSE.WALK_FORWARD]: 14, [POSE.STEP]: 34, [POSE.BACKSTEP]: -4, [POSE.HIT]: -10, [POSE.LAUNCH]: -10, [POSE.THROWN]: -12, [POSE.TECH]: -10, [POSE.THROW]: 14 }[p];
      if (lean === undefined) lean = 10 + sway;
      if (atk) {
        const fwd = { standLight: 18, standHeavy: 8, headlessHeavy: 20, crouchLight: 14, crouchHeavy: 24, special: 12, crouchSpecial: 0, throw: 16, super: -8, headBite: 14, headHop: 6 }[move] || 10;
        lean = lerp(6 - 6 * atk.wind, fwd, atk.ext);
        if (move === "headlessHeavy" && !atk.ext && !atk.rec) lean = -8 * atk.wind; // 両腕を振りかぶる間は反る
        if (move === "standHeavy" && !atk.ext && !atk.rec) lean = 34 * atk.wind; // 頭突き：前に深くかがんで頭を低く構える
      }
      if (f.grab) lean = 18;
      const topY = -h; // 体のいちばん上（頭があれば頭のてっぺん）
      const shoulderY = headless ? topY + 14 : topY + headR * 2 + 4;
      const hipY = airborne ? -h * 0.42 : crouching ? -h * 0.36 : p === POSE.STEP ? -h * 0.34 : -h * 0.45;
      const legW = 11;
      // 足：引きずるように歩く。這い寄りは低く前へ伸びる
      if (airborne) {
        limb(-6, hipY, -16, hipY + 22, legW);
        limb(-16, hipY + 22, -6, hipY + 40, legW);
        limb(6, hipY, 18, hipY + 20, legW);
        limb(18, hipY + 20, 12, hipY + 38, legW);
      } else if (crouching) {
        limb(-6, hipY, -22, -18, legW);
        limb(-22, -18, -16, 0, legW);
        limb(6, hipY, 22, -22, legW);
        limb(22, -22, 20, 0, legW);
      } else if (p === POSE.STEP) {
        limb(-6, hipY, -40, -6, legW);
        limb(6, hipY, 26, -18, legW);
        limb(26, -18, 30, 0, legW);
      } else {
        const s = p === POSE.WALK_FORWARD || p === POSE.GUARD_STAND ? Math.sin(frame * 0.12) * 7 : 0;
        limb(-6, hipY, -12 - s, -h * 0.22, legW);
        limb(-12 - s, -h * 0.22, -16 - s, 0, legW);
        limb(6, hipY, 12 + s, -h * 0.22, legW);
        limb(12 + s, -h * 0.22, 18 + s * 0.5, 0, legW);
      }
      // 胴体：細く、前に曲がっている
      const bodyW = o.w * 0.5;
      ctx.beginPath();
      ctx.moveTo(lean - bodyW / 2, shoulderY);
      ctx.lineTo(lean + bodyW / 2, shoulderY);
      ctx.lineTo(bodyW / 2, hipY + 4);
      ctx.lineTo(-bodyW / 2, hipY + 4);
      ctx.closePath();
      ctx.fill();
      // 腰のぼろ布（差し色）：垂れた布が揺れる
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(-bodyW / 2 - 2, hipY - 4);
      ctx.lineTo(bodyW / 2 + 2, hipY - 4);
      ctx.lineTo(bodyW / 2, hipY + 6);
      ctx.lineTo(-4 + Math.sin(frame * 0.2) * 3, hipY + 26);
      ctx.lineTo(-8, hipY + 8);
      ctx.lineTo(-bodyW / 2 - 6 + Math.sin(frame * 0.17) * 3, hipY + 20);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#000";
      // 頭（付いているとき）。頭突きは前へ、首伸ばしは上へ
      if (!headless) {
        // 頭突き：構えで頭を低く下げ、当たるときは胸の高さの前へ振り上げ、硬直の間に元の高さへ戻る
        let butt = { x: 0, y: 0 };
        if (move === "standHeavy" && atk) butt = !atk.ext && !atk.rec ? { x: 14 * atk.wind, y: 72 * atk.wind } : { x: 40 * atk.ext, y: 46 * atk.ext };
        const hx = lean + 6 + butt.x + (move === "crouchSpecial" ? 18 * (neckUp / 90) : 0);
        const hy = topY + headR - neckUp + butt.y;
        if (neckUp > 4 || butt.y > 12) limb(lean + 2, shoulderY, hx, hy + headR * (butt.y > 12 ? 0 : 1), 9);
        drawMukuroHead(hx, hy, headR, accent, { open: move === "crouchSpecial" || move === "throw" || f.grab ? 1 : 0, dir: 1, frame });
      } else {
        // 首の切り口：短い首と、差し色の筋
        limb(lean - 4, shoulderY + 2, lean + 4, shoulderY - 8, 10);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(lean - 6, shoulderY - 6);
        ctx.lineTo(lean + 8, shoulderY - 10);
        ctx.stroke();
        ctx.strokeStyle = "#000";
      }
      // 腕：細長い腕を前に垂らす（ゾンビの手つき）
      const sh = { x: lean + 6, y: shoulderY + 8 };
      const sh2 = { x: lean - 6, y: shoulderY + 10 };
      let front = { x: lean + 44, y: shoulderY + 24 + sway };
      let back = { x: lean + 36, y: shoulderY + 34 - sway };
      if (f.grab) {
        front = { x: lean + 46, y: shoulderY + 20 };
        back = { x: lean + 40, y: shoulderY + 34 };
      } else if (guarding) {
        front = { x: lean + 24, y: shoulderY - 10 };
        back = { x: lean + 30, y: shoulderY + 10 };
      } else if (hurt) {
        front = { x: lean - 22, y: shoulderY - 6 };
        back = { x: lean - 26, y: shoulderY + 22 };
      } else if (throwFollow) {
        front = { x: lean + 50, y: shoulderY + 40 };
        back = { x: lean + 44, y: shoulderY + 48 };
      } else if (atk) {
        const { wind, ext } = atk;
        if (move === "standLight") {
          front = { x: lean + lerp(40, m.hitbox.x2 - 6, ext), y: lerp(shoulderY + 24, -110, ext) };
        } else if (move === "headlessHeavy") {
          // 振り下ろし：両腕を頭の上に振り上げてから、前へ叩き下ろす
          const up = { x: lean + 6, y: topY - 50 };
          const down = { x: lean + m.hitbox.x2 - 14, y: -82 };
          front = ext > 0 || atk.rec ? { x: lerp(up.x, down.x, Math.max(ext, atk.rec ? 1 : 0)), y: lerp(up.y, down.y, Math.max(ext, atk.rec ? 1 : 0)) } : { x: lerp(lean + 44, up.x, wind), y: lerp(shoulderY + 24, up.y, wind) };
          back = { x: front.x - 10, y: front.y + 10 };
        } else if (move === "crouchLight") {
          front = { x: lean + lerp(40, m.hitbox.x2 - 6, ext), y: lerp(shoulderY + 30, -16, ext) };
        } else if (move === "crouchHeavy") {
          // 屍転がし：両腕を地面すれすれに伸ばして、相手の足元を薙ぎ払う
          front = { x: lean + lerp(30, m.hitbox.x2 - 4, ext), y: lerp(shoulderY + 30, -8, ext) };
          back = { x: lean + lerp(22, m.hitbox.x2 - 24, ext), y: lerp(shoulderY + 36, -12, ext) };
        } else if (move === "special") {
          // 頭転がし：下手で後ろから前へ振る（発生で頭が手から離れる）
          const t = ext > 0 || atk.rec ? 1 : wind;
          front = { x: lean + lerp(-34, 46, t), y: lerp(shoulderY + 30, -24, t) };
        } else if (move === "headBite" || move === "headHop" || move === "super") {
          // 頭に合図する：腕を前へ突き出す（大口は両腕を広げて吠える）
          front = move === "super" ? { x: lean + 30, y: topY - 20 } : { x: lean + 52, y: shoulderY + 4 };
          back = move === "super" ? { x: lean - 20, y: topY - 10 } : back;
        } else if (move === "throw") {
          front = { x: lean + 50, y: shoulderY + 18 };
          back = { x: lean + 44, y: shoulderY + 30 };
        } else if (move === "airLight" || move === "airHeavy") {
          front = { x: lean + lerp(30, move === "airHeavy" ? 80 : 60, ext), y: shoulderY + lerp(20, 54, ext) };
        }
      }
      limb(sh2.x, sh2.y, back.x, back.y, 8);
      limb(sh.x, sh.y, front.x, front.y, 9);
      // 指（爪）
      ctx.strokeStyle = "#000";
      for (const hand of [front, back]) {
        limb(hand.x, hand.y, hand.x + 8, hand.y + 4, 3);
        limb(hand.x, hand.y, hand.x + 7, hand.y + 9, 3);
      }
      if (guarding) {
        ctx.strokeStyle = p === POSE.BLOCK ? "rgba(160, 220, 255, 0.9)" : "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = p === POSE.BLOCK ? 5 : 3;
        ctx.beginPath();
        const midY = crouching ? -h * 0.45 : -h * 0.6;
        ctx.arc(o.w / 2 + 10, midY, h * 0.45, -0.8, 0.8);
        ctx.stroke();
      }
    }

    // ムクロの頭（体に付いていても外れていても同じ描き方）。open＝口の開き具合（0〜1）、dir＝向き、dizzy＝目が×（転がって動けない）
    function drawMukuroHead(x, y, r, accent, { open = 0, dir = 1, frame = 0, dizzy = false, spin = 0 } = {}) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(spin);
      ctx.scale(dir, 1);
      ctx.fillStyle = "#000";
      // 頭（少しいびつな丸）と、開く下あご
      const jaw = open * 0.9;
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI * 0.85 + jaw * 0.3, Math.PI * 0.15 - jaw * 0.5);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r, Math.PI * 0.15 + jaw * 0.25, Math.PI * 1.15);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      // 乱れた髪
      limb(-r * 0.6, -r * 0.8, -r * 1.3, -r * 1.2 + Math.sin(frame * 0.2) * 2, 3);
      limb(-r * 0.2, -r, -r * 0.7, -r * 1.6, 3);
      // 口を開けたら歯
      if (jaw > 0.2) {
        ctx.fillStyle = "#f3ead8";
        for (let k = 0; k < 3; k++) {
          ctx.beginPath();
          ctx.moveTo(r * (0.35 + k * 0.2), r * 0.05);
          ctx.lineTo(r * (0.42 + k * 0.2), r * 0.3);
          ctx.lineTo(r * (0.49 + k * 0.2), r * 0.05);
          ctx.fill();
        }
      }
      // 目：差し色に光る。転がって動けないときは×
      ctx.strokeStyle = accent;
      ctx.fillStyle = accent;
      if (dizzy) {
        ctx.lineWidth = 2;
        limb(r * 0.2, -r * 0.5, r * 0.6, -r * 0.1, 2);
        limb(r * 0.6, -r * 0.5, r * 0.2, -r * 0.1, 2);
      } else {
        ctx.beginPath();
        ctx.arc(r * 0.45, -r * 0.3, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.fillStyle = "#000";
      ctx.strokeStyle = "#000";
    }

    // 外れているムクロの頭を描く（体とは別に、地面の上・空中に）
    // カゲ（隠しキャラ）：差し色のない完全なシルエット。頭巾の先と襟巻きが後ろへなびく細身の忍び。手刀・蹴り・影の刃で戦う
    //   影潜りの間は地面の影（足元の黒い溜まり）になり、潜り始めは体が地面へ沈んでいく
    function drawKage(f, state, o) {
      const body = kageBody(o.accent);
      ctx.fillStyle = body;
      ctx.strokeStyle = body;
      if (o.p === POSE.SHADOW) {
        const sd = CHARACTERS.kage.shadowDive;
        const t = f.dive ? f.dive.t : sd.sink;
        const sink = Math.min(1, t / sd.sink);
        // 地面の影の溜まり（揺らめく）
        ctx.save();
        ctx.globalAlpha *= 0.9;
        ctx.beginPath();
        ctx.ellipse(0, -2, 26 + 18 * sink, 5 + 1.5 * Math.sin(state.frame * 0.3), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        if (sink < 1) {
          // 沈んでいく体：足元へつぶれていく
          ctx.save();
          ctx.scale(1, 1 - sink);
          drawKageFigure(f, state, { ...o, p: POSE.CROUCH, crouching: true, atk: null, move: null, guarding: false, hurt: false });
          ctx.restore();
        } else {
          // 潜っている間は、影の中に目だけ光る（相手の方を向いている）
          ctx.save();
          ctx.fillStyle = o.accent;
          ctx.globalAlpha *= 0.5 + 0.3 * Math.sin(state.frame * 0.2);
          ctx.fillRect(8, -5, 5, 2);
          ctx.fillRect(16, -5, 5, 2);
          ctx.restore();
        }
        return;
      }
      drawKageFigure(f, state, o);
    }

    function drawKageFigure(f, state, o) {
      const { p, crouching, guarding, hurt, throwFollow, atk, move, airborne } = o;
      const h = o.h;
      const frame = state.frame;
      const m = atk && atk.m;
      const ext = atk ? atk.ext : 0;
      const wind = atk ? atk.wind : 0;
      const headR = 12;
      // 影落ち：体を前へ倒して斜め下へ飛び込む
      if (move === "airCrouchSpecial" && f.moveFrame >= m.startup) {
        ctx.translate(0, -h * 0.45);
        ctx.rotate(0.9);
        ctx.translate(0, h * 0.45);
      }
      // 朧月：伸び上がる
      const rise = move === "crouchSpecial" ? 22 * Math.max(ext, atk.rec ? 0.3 : 0) : 0;
      ctx.translate(0, -rise);
      const headY = -h + headR;
      const shoulderY = headY + headR + 5;
      const hipY = airborne ? -h * 0.46 : crouching ? -h * 0.4 : -h * 0.48;
      const LEAN = { [POSE.GUARD_STAND]: -4, [POSE.GUARD_CROUCH]: -4, [POSE.BLOCK]: -6, [POSE.WALK_FORWARD]: 6, [POSE.STEP]: 18, [POSE.BACKSTEP]: -10, [POSE.HIT]: -14, [POSE.LAUNCH]: -10, [POSE.THROWN]: -12, [POSE.TECH]: -12, [POSE.THROW]: 10, [POSE.DASH_RECOVERY]: 4 };
      let lean = LEAN[p] || 2;
      if (atk) {
        const fwd = { headbutt: 26, standLight: 8, standHeavy: 14, crouchLight: 10, crouchHeavy: 6, special: 10, airSpecial: 6, crouchSpecial: 2, throw: 10, super: -2, airLight: 4, airHeavy: 4, airCrouchSpecial: 0 }[move] || 4;
        lean = lerp(-4 * wind, fwd, ext);
      }
      if (f.grab) lean = 12;
      const legW = 10;
      // 足
      let kickFoot = null;
      if (atk) {
        if (move === "crouchHeavy") kickFoot = { x: lerp(18, m.hitbox.x2 - 6, ext), y: -6 };
        if (move === "airHeavy") kickFoot = { x: lerp(16, 82, ext), y: lerp(hipY + 38, hipY + 72, ext) };
        if (move === "airCrouchSpecial") kickFoot = { x: 34, y: hipY + 66 };
      }
      const stride = Math.sin(frame * 0.3) * 9;
      if (airborne) {
        limb(-5, hipY, -14, hipY + 22, legW);
        limb(-14, hipY + 22, -4, hipY + 40, legW);
        if (kickFoot) limb(5, hipY, kickFoot.x, kickFoot.y, legW);
        else {
          limb(5, hipY, 16, hipY + 18, legW);
          limb(16, hipY + 18, 10, hipY + 38, legW);
        }
      } else if (crouching) {
        limb(-5, hipY, -22, -16, legW);
        limb(-22, -16, -16, 0, legW);
        if (kickFoot) limb(5, hipY, kickFoot.x, kickFoot.y, legW);
        else {
          limb(5, hipY, 20, -20, legW);
          limb(20, -20, 18, 0, legW);
        }
      } else if (p === POSE.STEP || p === POSE.BACKSTEP || (atk && (move === "standHeavy" || move === "special" || move === "throw"))) {
        limb(-5, hipY, -28, 0, legW);
        limb(5, hipY, 24, 0, legW);
      } else {
        const s2 = p === POSE.WALK_FORWARD || p === POSE.GUARD_STAND ? stride : 0;
        limb(-5, hipY, -12 - s2, 0, legW);
        limb(5, hipY, 12 + s2, 0, legW);
      }
      // 胴体
      const bodyW = o.w * 0.5;
      ctx.beginPath();
      ctx.moveTo(lean - bodyW / 2, shoulderY);
      ctx.lineTo(lean + bodyW / 2, shoulderY);
      ctx.lineTo(bodyW / 2 - 3, hipY + 4);
      ctx.lineTo(-bodyW / 2 + 3, hipY + 4);
      ctx.closePath();
      ctx.fill();
      // 頭と頭巾の先（後ろへ尖る）
      circle(lean, headY, headR);
      ctx.beginPath();
      ctx.moveTo(lean - headR + 2, headY - 7);
      ctx.lineTo(lean - headR - 14, headY - 13 + Math.sin(frame * 0.25) * 2);
      ctx.lineTo(lean - headR + 4, headY + 4);
      ctx.closePath();
      ctx.fill();
      // 襟巻き：首から後ろへ2本なびく
      const wave = Math.sin(frame * 0.3) * 5;
      const flap = airborne || p === POSE.STEP ? 10 : 0;
      limb(lean - 4, shoulderY - 2, lean - 30, shoulderY + 4 + wave - flap, 4);
      limb(lean - 4, shoulderY, lean - 24, shoulderY + 14 - wave - flap, 3);
      // 腕：手刀（指先が尖る）
      const sh = { x: lean + 2, y: shoulderY + 6 };
      let front = { x: lean + 24, y: shoulderY + 22 };
      let back = { x: lean + 14, y: shoulderY + 30 };
      let blade = null; // 影の刃（弧）：{ cx, cy, r, a0, a1 }
      if (guarding) {
        front = { x: lean + 20, y: shoulderY - 4 };
        back = { x: lean + 18, y: shoulderY + 8 };
      } else if (hurt) {
        front = { x: lean - 20, y: shoulderY - 8 };
        back = { x: lean - 6, y: shoulderY + 30 };
      } else if (throwFollow || (atk && move === "throw") || f.grab) {
        const e = throwFollow || f.grab ? 1 : Math.max(ext, wind * 0.5);
        front = { x: lean + lerp(24, 46, e), y: shoulderY + 10 };
        back = { x: lean + lerp(14, 40, e), y: shoulderY + 20 };
      } else if (atk) {
        if (move === "standLight") front = { x: lean + lerp(24, m.hitbox.x2 - 6, ext), y: shoulderY + lerp(22, 12, ext) };
        else if (move === "standHeavy") {
          // 影薙ぎ：腕を後ろから前へ大きく振り、影の刃を弧に描く
          front = ext > 0 || atk.rec ? { x: lean + lerp(40, 56, ext), y: shoulderY + 18 } : { x: lean + lerp(24, -26, wind), y: shoulderY + lerp(22, -16, wind) };
          if (ext > 0) blade = { cx: lean, cy: shoulderY + 24, r: m.hitbox.x2 - 22, a0: -0.9, a1: 0.5 };
        } else if (move === "crouchLight") front = { x: lean + lerp(24, m.hitbox.x2 - 6, ext), y: lerp(shoulderY + 22, -18, ext) };
        else if (move === "airLight") {
          // 月牙：斜め上前へ弧を描いて斬り上げる
          front = { x: lean + lerp(20, 30, ext), y: shoulderY + lerp(20, -40, Math.max(ext, wind * 0.4)) };
          if (ext > 0) blade = { cx: lean + 8, cy: shoulderY + 10, r: 92, a0: -2.1, a1: -0.25 };
        } else if (move === "airHeavy") front = { x: lean + 22, y: shoulderY + 30 };
        else if (move === "special" || move === "airSpecial") {
          // 苦無・影球を投げる：腕を後ろへ引いてから前へ振り抜く
          const t = ext > 0 || atk.rec ? 1 : wind;
          front = { x: lean + lerp(-20, 50, t), y: shoulderY + (move === "airSpecial" ? lerp(4, 34, t) : lerp(4, 14, t)) };
        } else if (move === "crouchSpecial") {
          // 朧月：下から真上へ斬り上げ、三日月の刃を描く
          front = { x: lean + lerp(22, 16, ext), y: shoulderY + lerp(26, -60, Math.max(ext, wind * 0.3)) };
          if (ext > 0) blade = { cx: lean + 20, cy: shoulderY + 30, r: 110, a0: -1.9, a1: -0.5 };
        } else if (move === "airCrouchSpecial") {
          front = { x: lean + 30, y: shoulderY + 34 };
          back = { x: lean - 20, y: shoulderY + 10 };
        } else if (move === "super") {
          // 分身：胸の前で印を結ぶ
          front = { x: lean + 18, y: shoulderY + 4 };
          back = { x: lean + 16, y: shoulderY + 12 };
        }
      } else if (airborne) {
        front = { x: lean + 26, y: shoulderY + 10 };
      }
      limb(sh.x - 6, sh.y + 2, back.x, back.y, 7);
      limb(sh.x, sh.y, front.x, front.y, 8);
      for (const hand of [front, back]) {
        ctx.beginPath();
        ctx.moveTo(hand.x - 3, hand.y - 4);
        ctx.lineTo(hand.x + 12, hand.y);
        ctx.lineTo(hand.x - 3, hand.y + 4);
        ctx.closePath();
        ctx.fill();
      }
      if (blade) {
        // 影の刃：体と同じ色の三日月（少し透ける）
        ctx.save();
        ctx.globalAlpha *= 0.75;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.arc(blade.cx, blade.cy, blade.r, blade.a0, blade.a1);
        ctx.stroke();
        ctx.globalAlpha *= 0.45;
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.arc(blade.cx, blade.cy, blade.r - 10, blade.a0 + 0.15, blade.a1 - 0.1);
        ctx.stroke();
        ctx.restore();
      }
      // 影落ち：飛び込む後ろに残像
      if (move === "airCrouchSpecial" && f.moveFrame >= m.startup) {
        ctx.save();
        ctx.globalAlpha *= 0.3;
        ctx.fillRect(-60, hipY - 20, 50, 8);
        ctx.fillRect(-48, hipY - 4, 40, 6);
        ctx.restore();
      }
      if (guarding) {
        ctx.strokeStyle = p === POSE.BLOCK ? "rgba(160, 220, 255, 0.9)" : "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = p === POSE.BLOCK ? 5 : 3;
        ctx.beginPath();
        const midY = crouching ? -h * 0.45 : -h * 0.6;
        ctx.arc(o.w / 2 + 10, midY, h * 0.45, -0.8, 0.8);
        ctx.stroke();
      }
    }

    function drawHeads(state) {
      state.fighters.forEach((f, index) => {
        const h = f.head;
        if (!h || h.state === "super") return;
        const other = state.fighters[1 - index];
        const accent = index === 1 && other.charId === f.charId ? ACCENT_MIRROR[f.charId] : ACCENT[f.charId];
        const size = CHARACTERS[f.charId].head.size;
        const r = size / 2;
        const x = h.x / C.SCALE;
        const y = h.y / C.SCALE - r;
        let opts = { dir: h.dir || f.facing, frame: state.frame };
        if (h.state === "roll") opts.spin = (x / r) * (h.vx >= 0 ? 1 : -1);
        if (h.state === "bite") opts = { ...opts, open: 1, spin: Math.atan2(h.vy, Math.abs(h.vx) || 1) * (h.dir || 1) };
        if (h.state === "hop") opts = { ...opts, open: 1, spin: -0.9 * (h.dir || 1) };
        if (h.state === "stunned") opts = { ...opts, dizzy: true, spin: Math.sin(state.frame * 0.3) * 0.4 + Math.PI * 0.5 };
        // 地面の影
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = "#000";
        ctx.beginPath();
        ctx.ellipse(x, C.GROUND_Y - 1, r * 1.1, 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        // 跳ね戻りの間は差し色の輪
        if (h.state === "hop") {
          ctx.save();
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.6;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(x, y, r + 8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        // 転がって動けない間は、頭の上に回る星
        if (h.state === "stunned") {
          ctx.save();
          ctx.fillStyle = "#ffd24d";
          for (let k = 0; k < 3; k++) {
            const a = state.frame * 0.15 + (k * Math.PI * 2) / 3;
            ctx.beginPath();
            ctx.arc(x + Math.cos(a) * 18, y - r - 8 + Math.sin(a) * 5, 3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
        // 噛んだあとで動けない間は少し薄く
        if (h.state === "recover") ctx.globalAlpha = 0.85;
        drawMukuroHead(x, y, r, accent, opts);
        ctx.globalAlpha = 1;
      });
    }

    // キャラのシルエットを描く。
    // 足元を(0,0)、前（相手の方）を+x、上を-yとした向きで描き、左向きのときは左右反転する
    // 4ボタンのゴウの技 → 前のゴウの描き方（似た動きの技）
    const GOU4_POSE = { standMedium: "headbutt", crouchMedium: "crouchLight", crouchHeavy: "crouchLight", airMedium: "airLight", throw: "throw", super1: "super" };
    function gou4Pose(move) {
      if (!move) return move;
      if (GOU4_POSE[move]) return GOU4_POSE[move];
      if (/^(grab|airGrab)/.test(move)) return "special";
      if (/^lift/.test(move)) return "crouchSpecial";
      if (/^stomp/.test(move)) return "crouchHeavy";
      if (/^rush/.test(move)) return "super";
      if (/^airDive/.test(move)) return "airHeavy";
      return move;
    }
    // 4ボタンのゲンマの技 → 前のゲンマの描き方（似た動きの技）
    const GENMA4_POSE = { standMedium: "standLight", crouchMedium: "crouchLight", airMedium: "airHeavy", throw: "throw", super1: "super", super3: "super" };
    function genma4Pose(move) {
      if (!move) return move;
      if (GENMA4_POSE[move]) return GENMA4_POSE[move];
      if (/^(orb|airOrb|trap)/.test(move)) return "special";
      if (/^pillar/.test(move)) return "crouchSpecial";
      if (/^walk/.test(move)) return "standHeavy"; // 現れたところで鎌を振る
      if (/^(airWalk|airDrop)/.test(move)) return null;
      return move;
    }
    // 技の途中で消えている（影渡り・空渡り・影落とし）
    function teleporting(f) {
      const m = f.move && CHARACTERS[f.charId].moves[f.move];
      return !!(m && m.teleport && f.moveFrame > m.teleport.mark && f.moveFrame <= m.teleport.at);
    }
    // 4ボタンのキャラに共通の、ゲージを使ったときの見た目（ゲージガードの盾・キャンセルの勢い・金剛の光・バースト）
    function drawGauge4Fx(f, state, o) {
      const { h, accent } = o;
      const frame = state.frame;
      if (f.kongo > 0) {
        // 金剛：体のまわりが差し色に光り、両脇から炎が立ちのぼる
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.55 + 0.25 * Math.sin(frame * 0.4);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(0, -h * 0.5, o.w * 0.95, h * 0.6, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = accent;
        for (let k = 0; k < 6; k++) {
          const ph = (frame * 0.06 + k * 0.29) % 1;
          const side = k % 2 ? 1 : -1;
          ctx.globalAlpha = 0.8 * (1 - ph);
          ctx.beginPath();
          ctx.ellipse(side * (o.w * 0.75 + (k % 3) * 6), -h * (0.1 + ph * 0.9), 8 - ph * 5, 16 - ph * 8, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (f.move === "burst") {
        const m = CHARACTERS[f.charId].moves.burst;
        ctx.save();
        ctx.globalAlpha = f.moveFrame <= m.invincible ? 0.85 : 0;
        ctx.strokeStyle = "#ffe08a";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(0, -h * 0.5, 52, h * 0.6, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (SF.game.gaugeGuarding(f)) {
        ctx.save();
        ctx.strokeStyle = accent;
        for (let k = 0; k < 3; k++) {
          ctx.globalAlpha = 0.85 - k * 0.22 + 0.1 * Math.sin(frame * 0.5 + k);
          ctx.lineWidth = 6 - k * 1.5;
          ctx.beginPath();
          ctx.ellipse(o.w / 2 + 12 + k * 9, -h * 0.5, 15, h * (0.6 - k * 0.09), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (Math.abs(f.inertia) > 100) {
        const back2 = -Math.sign(f.inertia) * f.facing;
        ctx.save();
        ctx.strokeStyle = "#d8f4ff";
        ctx.lineWidth = 3;
        ctx.globalAlpha = Math.min(0.8, Math.abs(f.inertia) / 700);
        for (let k = 0; k < 4; k++) {
          const y = -h * (0.18 + k * 0.2);
          ctx.beginPath();
          ctx.moveTo(back2 * 24, y);
          ctx.lineTo(back2 * (44 + Math.abs(f.inertia) / 14 - k * 6), y);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    function drawFighter(f, index, state) {
      const c = CHARACTERS[f.charId];
      const other = state.fighters[1 - index];
      const accent =
        index === 1 && other.charId === f.charId ? ACCENT_MIRROR[f.charId] : ACCENT[f.charId];
      let h = SF.game.fighterHeight(f);
      const w = c.width;
      const p = f.pose;
      let crouching = f.crouching || !!(f.move && c.moves[f.move] && c.moves[f.move].low);
      if (f.move && c.moves[f.move] && c.moves[f.move].shockwave) crouching = false; // 四股踏みは立って足を振り上げる
      const guarding =
        p === POSE.GUARD_STAND || p === POSE.GUARD_CROUCH || p === POSE.BLOCK;
      let hurt = p === POSE.HIT || p === POSE.LAUNCH || p === POSE.AIR_HIT || p === POSE.THROWN || p === POSE.TECH;
      // 投げきったあとの、腕を振り抜いた姿
      const throwFollow = p === POSE.THROW && !f.move;
      const airborne = !f.onGround;
      const isKagetsu = f.charId === "kagetsu";
      const atk = attackProgress(f);
      const move = atk ? f.move : null;

      if (f.hold) {
        // 闇柱・極に縛られている：地面から相手の体まで、相手（ゲンマ）の差し色の柱が巻きつく
        const oa = index === 0 && other.charId === f.charId ? ACCENT_MIRROR[other.charId] : ACCENT[other.charId];
        const fx = f.x / C.SCALE;
        const top = f.y / C.SCALE - h;
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = oa;
        ctx.fillRect(fx - 24, top, 48, C.GROUND_Y - top);
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = oa;
        ctx.lineWidth = 3;
        for (let k = 0; k < 3; k++) {
          const yy = top + h * (0.25 + k * 0.25) + Math.sin(state.frame * 0.4 + k) * 4;
          ctx.beginPath();
          ctx.ellipse(fx, yy, 30, 7, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.save();
      ctx.translate(f.x / C.SCALE, f.y / C.SCALE);
      ctx.scale(f.facing, 1);
      ctx.fillStyle = "#000";
      ctx.strokeStyle = "#000";
      ctx.lineCap = "round";

      if (p === POSE.DOWN) {
        // ダウンの流れ：倒れる → 地面でバウンド → 寝ている → 起き上がる
        const e = f.downFrame; // 倒れてからのフレーム
        const FALL = 6;
        const GETUP = 18;
        let lie = 0; // 0＝立っている 〜 1＝寝ている
        if (e < FALL) {
          lie = (e + 1) / FALL;
          hurt = true;
        } else if (f.downTimer > GETUP || f.health === 0) {
          // 寝ている。最初に大きく1回、小さく1回バウンドする
          let bounce = 0;
          if (e < FALL + 12) bounce = Math.sin(((e - FALL) / 12) * Math.PI) * 18;
          else if (e < FALL + 20) bounce = Math.sin(((e - FALL - 12) / 8) * Math.PI) * 5;
          ctx.translate(0, -bounce);
          drawDown(f, accent);
          ctx.restore();
          return;
        } else {
          // 起き上がり：手をついて体を起こし、しゃがみから立ち上がる
          const t = 1 - f.downTimer / GETUP;
          lie = Math.max(0, 1 - t / 0.6);
          crouching = t < 0.8;
        }
        h = crouching ? c.crouchHeight : c.height;
        // 足元を軸に後ろへ倒す。倒れた体が足元の中心に来るよう少し前にずらす
        ctx.translate(h * 0.4 * lie, 0);
        ctx.rotate((-Math.PI / 2) * lie);
      }
      if (p === POSE.LAUNCH) {
        // 空中でやられたら後ろにのけぞって回る
        ctx.translate(0, -h * 0.5);
        ctx.rotate(-0.7);
        ctx.translate(0, h * 0.5);
      }

      // 頭の上に持ち上げられている（ゴウの投げ）：体を横にして、頭の上に寝かせる
      if (p === POSE.THROWN && f.y < (C.GROUND_Y - 20) * C.SCALE) {
        const lift = Math.min(1, (C.GROUND_Y * C.SCALE - f.y) / (120 * C.SCALE));
        ctx.translate(0, -15 * lift);
        ctx.rotate((-Math.PI / 2) * lift);
        ctx.translate(0, (h / 2) * lift);
      }

      if (f.charId === "soma") {
        drawSoma(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move, accent });
        ctx.restore();
        return;
      }
      if (f.charId === "genma") {
        drawGenma(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move, accent });
        ctx.restore();
        return;
      }
      if (f.charId === "gou") {
        drawGou(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move, accent });
        ctx.restore();
        return;
      }
      if (f.charId === "genma4") {
        // 4ボタンのゲンマ：前のゲンマの体で描く。消えている間は何も描かない（門だけが残る）
        if (teleporting(f)) {
          ctx.restore();
          return;
        }
        drawGenma(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move: genma4Pose(move), accent });
        drawGauge4Fx(f, state, { h, w, accent });
        ctx.restore();
        return;
      }
      if (f.charId === "gou4") {
        // 4ボタンのゴウ：前のゴウの体で、技の名前を前のゴウの似た技に置き換えて描く
        drawGou(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move: gou4Pose(move), accent });
        drawGauge4Fx(f, state, { h, w, accent });
        ctx.restore();
        return;
      }
      if (f.charId === "mukuro") {
        drawMukuro(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move, accent });
        ctx.restore();
        return;
      }
      if (f.charId === "kage") {
        drawKage(f, state, { h, w, p, crouching, guarding, hurt, throwFollow, airborne, atk, move, accent });
        ctx.restore();
        return;
      }

      const headR = isKagetsu ? 13 : 12;
      // しゃがみ足払いは少し低く構える
      const sweepDrop = move === "crouchHeavy" ? 10 * (atk.ext || atk.wind * 0.5) : 0;
      // 対空技は伸び上がる（見た目だけ）
      const rise = move === "crouchSpecial" ? 14 * atk.ext : 0;
      ctx.translate(0, -rise);
      const headY = -h + headR + sweepDrop;
      const shoulderY = headY + headR + 6;
      const hipY = airborne ? -h * 0.45 : crouching ? -h * 0.42 : -h * 0.47;
      // 体の傾き：構えやバックステップは後ろに、歩き・ステップ・ダッシュは前に
      const LEAN = {
        [POSE.GUARD_STAND]: -4,
        [POSE.GUARD_CROUCH]: -4,
        [POSE.BLOCK]: -6,
        [POSE.WALK_FORWARD]: 3,
        [POSE.STEP]: 10,
        [POSE.RUN]: 14,
        [POSE.BACKSTEP]: -10,
        [POSE.HIT]: -14,
        [POSE.LAUNCH]: -10,
        [POSE.THROWN]: -12,
        [POSE.TECH]: -12,
        [POSE.THROW]: 8,
      };
      let lean = LEAN[p] || 0;
      if (atk) {
        // 攻撃は振りかぶりで少し後ろ、当たる瞬間に前へ
        const forwardLean = { standHeavy: 10, standLight: 6, crouchLight: 6, crouchHeavy: 8, special: isKagetsu ? 8 : 16, crouchSpecial: -2, throw: 8, super: isKagetsu ? 18 : -6 }[move] || 4;
        const kickBack = !isKagetsu && (move === "standHeavy") ? -10 : 0;
        lean = lerp(-3 * atk.wind, forwardLean, atk.ext) + kickBack * atk.ext;
      }
      const bodyW = w * 0.55;

      // リンの蹴り：前の足を伸ばす先（足元からの位置）
      let kickFoot = null;
      if (!isKagetsu && atk) {
        const e = atk.ext;
        // かかと落とし：前の足を頭の上まで振り上げてから、相手の頭へ叩き下ろす
        //   振りかぶりの前の7割で頭の上まで上げ、残りで前へ振り下ろし始める。当たる瞬間は相手の肩の高さ、戻りで地面へ下ろす
        if (move === "standHeavy") {
          const up = { x: 30, y: -h - 34 };
          const hitAt = { x: 82, y: -74 };
          if (e > 0 || atk.rec) kickFoot = { x: lerp(24, hitAt.x, e), y: lerp(0, hitAt.y, e) };
          else if (atk.wind < 0.7) kickFoot = { x: lerp(14, up.x, atk.wind / 0.7), y: lerp(0, up.y, atk.wind / 0.7) };
          else kickFoot = { x: lerp(up.x, 74, (atk.wind - 0.7) / 0.3), y: lerp(up.y, -122, (atk.wind - 0.7) / 0.3) };
        }
        if (move === "crouchLight") kickFoot = { x: lerp(20, 72, e), y: -6 };
        if (move === "crouchHeavy") kickFoot = { x: lerp(20, 92, e), y: -4 };
        if (move === "airHeavy") kickFoot = { x: lerp(16, 72, e), y: lerp(hipY + 38, hipY + 70, e) };
        // 跳び蹴り上げ：前の足を真上へ蹴り上げる
        if (move === "crouchSpecial") kickFoot = { x: lerp(20, 36, e), y: lerp(-10, -h - 40, e) };
      }

      // 足
      const legW = isKagetsu ? 13 : 12;
      const stride = Math.sin(state.frame * 0.25) * 8;
      if (airborne) {
        // 膝をたたむ
        limb(-6, hipY, -14, hipY + 22, legW);
        limb(-14, hipY + 22, -4, hipY + 40, legW);
        if (kickFoot) {
          limb(6, hipY, kickFoot.x, kickFoot.y, legW);
        } else {
          limb(6, hipY, 16, hipY + 18, legW);
          limb(16, hipY + 18, 10, hipY + 38, legW);
        }
      } else if (crouching) {
        limb(-6, hipY, -20, -18, legW);
        limb(-20, -18, -14, 0, legW);
        if (kickFoot) {
          limb(6, hipY, kickFoot.x, kickFoot.y, legW);
        } else {
          limb(6, hipY, 20, -22, legW);
          limb(20, -22, 18, 0, legW);
        }
      } else if (kickFoot) {
        // かかと落とし：後ろ足で立って前の足を高く上げる
        limb(-5, hipY, -14, 0, legW);
        limb(5, hipY, kickFoot.x, kickFoot.y, legW);
      } else if (p === POSE.RUN) {
        // 大きく足を開いて走る
        const r = Math.sin(state.frame * 0.5) * 18;
        limb(-5, hipY, -10 - r, 0, legW);
        limb(5, hipY, 10 + r, 0, legW);
      } else if (p === POSE.STEP || p === POSE.BACKSTEP || (atk && (move === "standHeavy" || move === "special" || move === "super"))) {
        // 足を前後に開く
        limb(-5, hipY, -24, 0, legW);
        limb(5, hipY, 22, 0, legW);
      } else {
        const s = p === POSE.WALK_FORWARD || p === POSE.GUARD_STAND ? stride : 0;
        limb(-5, hipY, -12 - s, 0, legW);
        limb(5, hipY, 12 + s, 0, legW);
      }

      // 胴体と頭
      ctx.beginPath();
      ctx.moveTo(lean - bodyW / 2, shoulderY);
      ctx.lineTo(lean + bodyW / 2, shoulderY);
      ctx.lineTo(bodyW / 2 - 2, hipY + 4);
      ctx.lineTo(-bodyW / 2 + 2, hipY + 4);
      ctx.closePath();
      ctx.fill();
      circle(lean, headY, headR);

      const handY = shoulderY + 10;
      if (isKagetsu) {
        // カゲツ：長い刀。構えると刀を立てて体の前に出す
        const shoulder = { x: lean, y: shoulderY + 4 };
        let hand = { x: lean + 20, y: handY + 14 };
        let angle = -0.55;
        let len = 84;
        if (guarding) {
          hand = { x: lean + 16, y: handY + 6 };
          angle = -1.45;
        } else if (hurt) {
          hand = { x: lean + 6, y: handY + 18 };
          angle = 0.9;
        } else if (throwFollow || (atk && move === "throw")) {
          // 投げ：刀を後ろに下げ、空いた手で掴む
          const e = throwFollow ? 1 : Math.max(atk.ext, atk.wind * 0.5);
          limb(lean, shoulderY + 8, lean + lerp(14, 44, e), handY + lerp(12, 4, e), 10);
          circle(lean + lerp(14, 46, e), handY + lerp(12, 4, e), 6);
          hand = { x: lean - 4, y: handY + 16 };
          angle = 2.4;
        } else if (atk) {
          const { wind, ext, rec } = atk;
          if (move === "standLight") {
            // 柄打ち：刀を立てたまま柄で突く
            hand = { x: lean + 20 + 34 * ext, y: handY + 14 - 10 * ext };
            angle = lerp(-1.2, -1.75, ext);
          } else if (move === "standHeavy") {
            // 大振り斬り：頭の後ろまで振りかぶって、前へ水平に振る
            hand = { x: lean + lerp(8, 36, ext), y: handY + lerp(-6, 16, ext) };
            // 戻りは振り抜いた所から元の構えへ
            angle = rec ? lerp(-0.55, 0.05, ext) : ext > 0 ? 0.05 : lerp(-0.55, -2.5, wind);
            len = ext > 0 ? lerp(84, 112, ext) : 84;
          } else if (move === "crouchLight") {
            // 足元突き：しゃがんで足元へ突く
            hand = { x: lean + 18 + 14 * ext, y: handY + 18 };
            angle = 0.35;
            len = lerp(70, 88, ext);
          } else if (move === "crouchHeavy") {
            // 足払い斬り：後ろから地面すれすれを払う
            hand = { x: lean + lerp(4, 28, ext), y: handY + 22 };
            angle = rec ? lerp(0.4, 0.3, ext) : ext > 0 ? 0.3 : lerp(0.4, 2.6, wind);
            len = 96;
          } else if (move === "airLight") {
            hand = { x: lean + 22, y: handY + 16 };
            angle = lerp(-0.4, 0.75, Math.max(ext, wind * 0.3));
            len = 80;
          } else if (move === "airHeavy") {
            hand = { x: lean + 18 + 8 * ext, y: handY + 10 };
            angle = ext > 0 ? lerp(-0.4, 0.95, ext) : lerp(-0.5, -2.2, wind);
            len = 94;
          } else if (move === "special") {
            // 飛刃：腰から前へ水平に振り抜いて、斬撃を飛ばす
            hand = { x: lean + lerp(10, 34, Math.max(ext, rec ? 0.8 : 0)), y: handY + 12 };
            angle = rec ? 0.05 : wind < 1 ? lerp(-0.55, 2.4, wind) : 0.05;
            len = 100;
          } else if (move === "super") {
            // 月影斬：刀を腰に構えて駆け抜け、前へ水平に斬り抜く
            hand = { x: lean + lerp(4, 36, ext), y: handY + lerp(16, 10, ext) };
            angle = rec ? lerp(-0.55, 0.1, ext) : ext > 0 ? 0.1 : lerp(-0.55, 2.6, wind);
            len = ext > 0 ? 118 : 90;
          } else if (move === "crouchSpecial") {
            // 昇り斬り：下から真上へ斬り上げる
            hand = { x: lean + lerp(22, 14, ext), y: handY + lerp(20, -26, ext) };
            angle = rec ? lerp(-0.55, -1.55, ext) : lerp(0.6, -1.55, Math.max(ext, wind * 0.3));
            len = 104;
          }
        } else if (airborne) {
          angle = -0.4;
          len = 76;
        }
        limb(shoulder.x, shoulder.y, hand.x, hand.y, 10);
        sword(hand, angle, len, accent);
      } else {
        // リン：拳法の構え。ガードでは両腕を顔の前にそろえる
        if (guarding) {
          limb(lean, shoulderY + 4, lean + 18, shoulderY - 4, 9);
          limb(lean, shoulderY + 10, lean + 20, shoulderY + 4, 9);
          circle(lean + 20, shoulderY - 6, 6);
          circle(lean + 22, shoulderY + 3, 6);
        } else if (hurt) {
          limb(lean, shoulderY + 4, lean - 16, shoulderY - 10, 9);
          circle(lean - 18, shoulderY - 12, 6);
          limb(lean, shoulderY + 6, lean + 6, handY + 18, 9);
        } else {
          let front = { x: lean + 24, y: handY };
          // 後ろの手（ふだんは胸の前で構える）
          let back = { from: shoulderY + 6, x: lean + 12, y: handY + 12 };
          if (atk && move === "standLight") front = { x: lean + lerp(24, 54, atk.ext), y: handY - 6 * atk.ext };
          if (atk && move === "special") front = { x: lean + lerp(24, 62, atk.ext), y: handY - 4 * atk.ext };
          if (atk && move === "super") {
            // 練気：両の拳を腰に引いて気をためる
            front = { x: lean + 10, y: handY + 18 };
            back = { from: shoulderY + 8, x: lean - 4, y: handY + 20 };
          }
          if ((atk && move === "throw") || throwFollow) {
            // 投げ：両手を前に出して掴む（後ろの手も前へ伸ばす。腕は2本のまま）
            const e = throwFollow ? 1 : Math.max(atk.ext, atk.wind * 0.5);
            front = { x: lean + lerp(24, 44, e), y: handY - 4 };
            back = { from: shoulderY + 10, x: lean + lerp(14, 40, e), y: handY + 8 };
          }
          if (atk && move === "airLight") front = { x: lean + lerp(24, 44, atk.ext), y: handY + 26 * atk.ext };
          limb(lean, shoulderY + 4, front.x - 2, front.y, 9);
          circle(front.x, front.y, 6);
          limb(lean, back.from, back.x - 2, back.y, 9);
          circle(back.x, back.y, 6);
        }
        // 鉢巻（差し色）。後ろの端が風になびく
        ctx.strokeStyle = accent;
        limb(lean - headR, headY - 3, lean + headR, headY - 5, 4);
        const wave = Math.sin(state.frame * 0.3) * 5;
        const flap = airborne ? 10 : 0;
        limb(lean - headR, headY - 3, lean - headR - 18, headY + 2 + wave - flap, 3);
        limb(lean - headR, headY - 2, lean - headR - 14, headY + 9 - wave - flap, 3);
        ctx.strokeStyle = "#000";
      }

      // 月影斬：駆け抜けた跡に、差し色の残像の帯を残す
      if (isKagetsu && atk && move === "super" && !atk.rec && f.moveFrame >= 4) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = accent;
        const trail = Math.min(f.moveFrame - 3, 14) * 17;
        ctx.fillRect(-trail, -h * 0.62, trail, 10);
        ctx.fillRect(-trail * 0.7, -h * 0.4, trail * 0.7, 6);
        ctx.restore();
      }
      // 練気（リン）：強くなっている間、体のまわりに差し色の気がゆらめく。出した瞬間は大きく広がる
      if (f.buffTimer > 0) {
        ctx.save();
        ctx.strokeStyle = accent;
        // 出した直後の20Fは大きく広がる（暗転の間も広がったまま）
        const sup = c.moves.super;
        const burst = state.superFreeze > 0 && state.superOwner === index ? 1 : Math.max(0, (f.buffTimer - (sup.buff.frames - 20)) / 20);
        ctx.globalAlpha = 0.45 + 0.25 * Math.sin(state.frame * 0.5) + burst * 0.3;
        ctx.lineWidth = 3 + burst * 4;
        for (let k = 0; k < 3; k++) {
          const flick = Math.sin(state.frame * 0.35 + k * 2) * 6;
          ctx.beginPath();
          ctx.ellipse(0, -h * 0.5, w * (0.75 + k * 0.18 + burst * 0.8) + flick, h * (0.55 + k * 0.06 + burst * 0.4), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      // 最大までためた突進拳：飛び道具をすり抜ける間、体のまわりが差し色に光る
      if (SF.game.fullCharge(f)) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.55 + 0.25 * Math.sin(state.frame * 0.8);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(0, -h * 0.5, w * 0.9, h * 0.6, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // ガード中だとわかるよう、体の前に薄い光の弧を出す
      if (guarding) {
        ctx.strokeStyle = p === POSE.BLOCK ? "rgba(160, 220, 255, 0.9)" : "rgba(255, 255, 255, 0.55)";
        ctx.lineWidth = p === POSE.BLOCK ? 5 : 3;
        ctx.beginPath();
        const midY = crouching ? -h * 0.45 : -h * 0.6;
        ctx.arc(w / 2 + 10, midY, h * 0.45, -0.8, 0.8);
        ctx.stroke();
      }

      ctx.restore();
    }

    // 立ち眩み（カゲの影縛りを受けた）：頭の上に回る星
    function drawDizzy(state) {
      for (const f of state.fighters) {
        if (!f.dizzy) continue;
        const x = f.x / C.SCALE;
        const y = f.y / C.SCALE - SF.game.fighterHeight(f) - 14;
        ctx.save();
        ctx.fillStyle = "#ffd24d";
        for (let k = 0; k < 3; k++) {
          const a = state.frame * 0.18 + (k * Math.PI * 2) / 3;
          circle(x + Math.cos(a) * 22, y + Math.sin(a) * 6, 4);
        }
        ctx.restore();
      }
    }

    // 飛び道具（飛刃）：差し色の三日月
    function drawProjectiles(state) {
      for (const p of state.projectiles) {
        const owner = state.fighters[p.owner];
        const other = state.fighters[1 - p.owner];
        const accent = p.owner === 1 && other.charId === owner.charId ? ACCENT_MIRROR[owner.charId] : ACCENT[owner.charId];
        const x = p.x / C.SCALE;
        const y = p.y / C.SCALE;
        if (p.headSuper) {
          // 大口（ムクロ）：床から天井まで届く大きな口。上あごと下あごが開いたり閉じたりする
          const bite = (Math.sin(p.age * 0.9) + 1) / 2;
          ctx.save();
          ctx.translate(x, y);
          // いつも相手の方を向く
          ctx.scale(Math.sign(other.x - p.x) || p.facing, 1);
          const hw = p.w / 2;
          const hh = p.h / 2;
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = "#000";
          // 上あご
          ctx.beginPath();
          ctx.moveTo(-hw, -hh * 0.1 - bite * hh * 0.25);
          ctx.quadraticCurveTo(-hw * 0.6, -hh * 1.05, hw, -hh * 0.7 - bite * hh * 0.25);
          ctx.lineTo(hw * 0.9, -hh * 0.05 - bite * hh * 0.25);
          ctx.closePath();
          ctx.fill();
          // 下あご
          ctx.beginPath();
          ctx.moveTo(-hw, hh * 0.1 + bite * hh * 0.25);
          ctx.quadraticCurveTo(-hw * 0.6, hh * 1.0, hw, hh * 0.95);
          ctx.lineTo(hw * 0.9, hh * 0.05 + bite * hh * 0.25);
          ctx.closePath();
          ctx.fill();
          // 歯
          ctx.fillStyle = "#f3ead8";
          for (let k = 0; k < 5; k++) {
            const tx = -hw * 0.5 + k * hw * 0.32;
            const top = -hh * 0.1 - bite * hh * 0.25 + k * 6;
            const bot = hh * 0.1 + bite * hh * 0.25 - k * 4;
            ctx.beginPath();
            ctx.moveTo(tx, top);
            ctx.lineTo(tx + 8, top + 26);
            ctx.lineTo(tx + 16, top);
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(tx, bot);
            ctx.lineTo(tx + 8, bot - 22);
            ctx.lineTo(tx + 16, bot);
            ctx.fill();
          }
          // 差し色の目と、口の中の光
          ctx.fillStyle = accent;
          ctx.beginPath();
          ctx.arc(-hw * 0.2, -hh * 0.62, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 0.25 + 0.2 * bite;
          ctx.beginPath();
          ctx.ellipse(hw * 0.1, 0, hw * 0.7, hh * 0.08 + bite * hh * 0.2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }
        if (owner.charId === "kage") {
          // カゲ：影苦無（細い刃）と影球（斜め下へ飛ぶ影の玉）。体と同じ色で、縁だけ淡く光る。分身の飛び道具は少し透ける
          const body = kageBody(accent);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.atan2(p.vy || 0, Math.abs(p.vx) || 1) * Math.sign(p.vx || 1));
          ctx.scale(Math.sign(p.vx) || p.facing, 1);
          ctx.globalAlpha = p.clone ? 0.6 : 1;
          ctx.fillStyle = body;
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          if (p.move === "special") {
            ctx.moveTo(p.w / 2, 0);
            ctx.lineTo(-p.w / 6, -p.h / 2);
            ctx.lineTo(-p.w / 2, 0);
            ctx.lineTo(-p.w / 6, p.h / 2);
          } else {
            ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.globalAlpha *= 0.35;
          ctx.fillRect(-p.w / 2 - 24, -2, 24, 4);
          ctx.restore();
          continue;
        }
        if (owner.charId === "soma") {
          // 環気：進む向きに薄い輪が、広がったり縮んだりしながら飛ぶ。速いものほど輪の間が長くのびる
          const gap = 8 + Math.abs(p.vx / C.SCALE) * 1.7;
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(p.facing, 1);
          if (p.vy) ctx.rotate(Math.atan2(p.vy, Math.abs(p.vx))); // 空中から撃った球は斜め下を向く
          ctx.strokeStyle = accent;
          for (let k = 0; k < 3; k++) {
            const beat = Math.sin(p.age * 0.45 - k * 0.9) * 3;
            ctx.globalAlpha = [0.95, 0.5, 0.25][k];
            ctx.lineWidth = 6 - k * 1.5;
            ctx.beginPath();
            ctx.ellipse(4 - k * gap, 0, 9 - k, p.h / 2 + beat - k * 5, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
          continue;
        }
        if (p.trap) {
          // 呪縛陣：地面に描かれた、差し色の陣。消える前は点滅する
          ctx.save();
          ctx.translate(x, y + p.h / 2);
          ctx.globalAlpha = p.life < 40 && Math.floor(p.age / 4) % 2 ? 0.3 : 0.85;
          ctx.strokeStyle = accent;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(0, -3, p.w / 2, 7, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let k = 0; k < 5; k++) {
            const a = (k * 4 * Math.PI) / 5 + p.age * 0.05;
            ctx[k ? "lineTo" : "moveTo"](Math.cos(a) * p.w * 0.4, -3 + Math.sin(a) * 5.5);
          }
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
          continue;
        }
        if (owner.charId === "genma" || owner.charId === "genma4") {
          // 異空間弾：差し色に光る闇の玉。動く向きに尾を引く
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.atan2(p.vy || 0, p.vx));
          ctx.globalAlpha = 0.35;
          ctx.fillStyle = accent;
          ctx.beginPath();
          ctx.ellipse(-p.w * 0.6, 0, p.w * 0.8, p.h * 0.3, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#12001f";
          ctx.beginPath();
          ctx.arc(0, 0, p.w / 2 - 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          continue;
        }
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(p.facing, 1);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.w / 2, p.h / 2 + 6, 0, -Math.PI / 2, Math.PI / 2);
        ctx.ellipse(-8, 0, p.w / 2 - 6, p.h / 2, 0, Math.PI / 2, -Math.PI / 2, true);
        ctx.fill();
        // 尾
        ctx.globalAlpha = 0.35;
        ctx.fillRect(-p.w / 2 - 26, -3, 30, 6);
        ctx.restore();
      }
    }

    // 当たった火花（白とオレンジ）、ガードの火花（青白）、文字（投げ抜け）
    // キャンセルで止まっている間に押した方向の矢印
    function drawCancelAim(state) {
      for (const f of state.fighters) {
        const c = f.cancelling;
        if (!c || (!c.x && (!c.y || f.onGround))) continue;
        const dy = f.onGround ? 0 : c.y;
        ctx.save();
        ctx.translate(f.x / C.SCALE, f.y / C.SCALE - 80);
        ctx.rotate(Math.atan2(dy, c.x));
        ctx.fillStyle = "#fff";
        ctx.globalAlpha = 0.9;
        for (let k = 0; k < 2; k++) {
          const x = 52 + k * 20 + (state.cancelFreeze % 6);
          ctx.beginPath();
          ctx.moveTo(x, -14);
          ctx.lineTo(x + 16, 0);
          ctx.lineTo(x, 14);
          ctx.lineTo(x + 5, 0);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    }

    function drawEffects(state) {
      for (const e of state.effects) {
        if (e.kind === "smoke") {
          // 分身（カゲ）が出る・消える：影の煙が広がって消える
          const t = 1 - e.life / 20;
          const owner = state.fighters[e.owner];
          const other = state.fighters[1 - e.owner];
          const body = owner && other && e.owner === 1 && other.charId === owner.charId ? KAGE_BODY_MIRROR : KAGE_BODY;
          ctx.save();
          ctx.fillStyle = body;
          ctx.globalAlpha = 0.6 * (1 - t);
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + t;
            circle(e.x + Math.cos(a) * 30 * t, e.y + Math.sin(a) * 50 * t, 16 + 14 * t);
          }
          ctx.restore();
          continue;
        }
        if (e.kind === "cancel" || e.kind === "burst") {
          // キャンセル：細い輪が1つ広がる。バースト：太い輪がいくつも広がり、光があふれる
          const t = 1 - e.life / e.max;
          const big = e.kind === "burst";
          ctx.save();
          if (big) {
            const r = 40 + 190 * Math.min(1, t * 1.6);
            const g = ctx.createRadialGradient(e.x, e.y, 6, e.x, e.y, r);
            g.addColorStop(0, `rgba(255, 246, 214, ${0.9 * (1 - t)})`);
            g.addColorStop(0.6, `rgba(255, 176, 74, ${0.45 * (1 - t)})`);
            g.addColorStop(1, "rgba(255, 120, 40, 0)");
            ctx.fillStyle = g;
            ctx.fillRect(e.x - r, e.y - r, r * 2, r * 2);
          }
          ctx.strokeStyle = big ? "#fff1c4" : "#d8f4ff";
          for (let k = 0; k < (big ? 3 : 1); k++) {
            const u = Math.max(0, Math.min(1, t * 1.5 - k * 0.18));
            if (u <= 0) continue;
            ctx.globalAlpha = 1 - u;
            ctx.lineWidth = (big ? 12 : 7) * (1 - u) + 1;
            ctx.beginPath();
            ctx.arc(e.x, e.y, 24 + (big ? 170 : 80) * u, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
          if (big) {
            ctx.save();
            ctx.globalAlpha = Math.min(1, e.life / 12);
            outlined("バースト！", Math.max(80, Math.min(C.STAGE_WIDTH - 80, e.x)), e.y - 115, 26, "#ffe08a", "center", true);
            ctx.restore();
          }
          continue;
        }
        if (e.kind === "swap") {
          // 入れ替え（カゲ）：入れ替わった2か所が一瞬光り、細い線で結ばれる
          const t = e.life / 14;
          ctx.save();
          ctx.globalAlpha = t;
          ctx.strokeStyle = "#e8e4ff";
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.moveTo(e.x1, e.y);
          ctx.lineTo(e.x2, e.y);
          ctx.stroke();
          ctx.setLineDash([]);
          for (const x of [e.x1, e.x2]) {
            const g = ctx.createRadialGradient(x, e.y, 4, x, e.y, 90);
            g.addColorStop(0, "rgba(232, 228, 255, 0.9)");
            g.addColorStop(1, "rgba(232, 228, 255, 0)");
            ctx.fillStyle = g;
            ctx.fillRect(x - 90, e.y - 90, 180, 180);
          }
          ctx.restore();
          continue;
        }
        if (e.kind === "portal") {
          // 飛び道具が出てきた門が、少しの間残って閉じる
          const c = ACCENT[e.charId] || "#b25cff";
          ctx.save();
          ctx.globalAlpha = Math.min(1, e.life / 10);
          portal(e.x, e.y, 22, e.h / 2 + 10, Math.min(1, e.life / 14), e.mirror ? ACCENT_MIRROR[e.charId] : c);
          ctx.restore();
          continue;
        }
        if (e.kind === "quake") {
          // 四股踏みの衝撃：踏み下ろした所から、地響きが届く所まで（前は reach、後ろは back ピクセル）地面を伝わる
          const t = 1 - e.life / e.max;
          const f = state.fighters[e.owner];
          const c = ACCENT[f.charId] || "#ffb347";
          const gy = C.GROUND_Y;
          const grow = Math.min(1, t * 2.5); // 最初の4割の時間で届く所まで広がる
          ctx.save();
          ctx.strokeStyle = c;
          ctx.lineWidth = 5;
          for (const [dir, len] of [[e.facing, e.reach], [-e.facing, e.back]]) {
            for (let k = 0; k < 3; k++) {
              const r = Math.max(0, grow * len - k * 30);
              const x = e.x + dir * r;
              ctx.globalAlpha = 0.85 * (1 - t);
              ctx.beginPath();
              ctx.moveTo(x - 22, gy);
              ctx.lineTo(x, gy - 14 + k * 4);
              ctx.lineTo(x + 22, gy);
              ctx.stroke();
            }
          }
          // 地響きが届く範囲の地面を光らせる
          ctx.fillStyle = c;
          ctx.globalAlpha = 0.3 * (1 - t);
          const x1 = e.x - e.facing * e.back;
          const x2 = e.x + e.facing * e.reach * grow;
          ctx.fillRect(Math.min(x1, x2), gy - 6, Math.abs(x2 - x1), 6);
          ctx.restore();
          continue;
        }
        if (e.kind === "superName") {
          // ゲージ技の名前：出した側の頭の上に大きく
          const f = state.fighters[e.owner];
          const other = state.fighters[1 - e.owner];
          const c = e.owner === 1 && other.charId === f.charId ? ACCENT_MIRROR[f.charId] : ACCENT[f.charId];
          ctx.save();
          ctx.globalAlpha = Math.min(1, e.life / 15);
          ctx.font = `bold 44px ${FONT_SERIF}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 8;
          ctx.strokeStyle = "rgba(0,0,0,0.85)";
          const x = Math.max(120, Math.min(C.STAGE_WIDTH - 120, f.x / C.SCALE));
          const y = f.y / C.SCALE - SF.game.fighterHeight(f) - 60;
          ctx.strokeText(e.text, x, y);
          ctx.fillStyle = c;
          ctx.fillText(e.text, x, y);
          ctx.restore();
          continue;
        }
        if (e.kind === "text") {
          ctx.save();
          ctx.globalAlpha = Math.min(1, e.life / 15);
          ctx.font = `bold 28px ${FONT_SERIF}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 6;
          ctx.strokeStyle = "rgba(0,0,0,0.8)";
          // 画面の端で文字が切れないように、横の位置を内側に寄せる
          const half = ctx.measureText(e.text).width / 2 + 8;
          const tx = Math.max(half, Math.min(C.STAGE_WIDTH - half, e.x));
          ctx.strokeText(e.text, tx, e.y - (45 - e.life) * 0.5);
          ctx.fillStyle = e.counter ? "#ff9a4a" : "#bfe6ff";
          ctx.fillText(e.text, tx, e.y - (45 - e.life) * 0.5);
          ctx.restore();
          continue;
        }
        const t = e.life / 14;
        const r = (e.kind === "hit" ? (e.counter ? 44 : 26) : 20) * (1.3 - t * 0.5);
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.globalAlpha = Math.min(1, t * 1.5);
        ctx.fillStyle = e.kind === "hit" ? "#fff3c4" : "#bfe6ff";
        ctx.strokeStyle = e.kind === "hit" ? "#ff8a2a" : "#4da6ff";
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          const rr = i % 2 === 0 ? r : r * 0.4;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 当たり判定を見えるようにする（Hキー）。青＝やられる範囲、赤＝当たる範囲、緑＝投げの掴める範囲、黄色の点線＝影縫い範囲
    function drawBoxes(state) {
      for (const f of [...state.fighters, ...state.fighters.map((x) => x.clone).filter(Boolean), ...state.fighters.map((x) => x.echo && x.echo.now).filter(Boolean)]) {
        const shadow = f.echoKey !== undefined; // 影重ねの影には、やられる範囲がない
        for (const body of [SF.game.hurtbox(f), SF.game.limbHurtbox(f)]) {
          if (!body || shadow) continue;
          ctx.fillStyle = "rgba(60, 140, 255, 0.25)";
          ctx.strokeStyle = "rgba(60, 140, 255, 0.9)";
          ctx.lineWidth = 1;
          ctx.fillRect(body.left, body.top, body.right - body.left, body.bottom - body.top);
          ctx.strokeRect(body.left, body.top, body.right - body.left, body.bottom - body.top);
        }
        const zone = SF.game.shadowStitchBox(f);
        if (zone) {
          // 影縫い範囲（黄色の点線）
          ctx.strokeStyle = "rgba(255, 220, 40, 0.95)";
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(zone.left, zone.top, zone.right - zone.left, zone.bottom - zone.top);
          ctx.setLineDash([]);
        }
        const box = SF.game.hitbox(f);
        if (box) {
          ctx.fillStyle = "rgba(255, 40, 40, 0.35)";
          ctx.strokeStyle = "rgba(255, 40, 40, 1)";
          ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
          ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
        }
        const grab = SF.game.grabBox(f);
        if (grab) {
          // 投げの掴める範囲（緑）
          ctx.fillStyle = "rgba(60, 230, 120, 0.3)";
          ctx.strokeStyle = "rgba(60, 230, 120, 1)";
          ctx.fillRect(grab.left, grab.top, grab.right - grab.left, grab.bottom - grab.top);
          ctx.strokeRect(grab.left, grab.top, grab.right - grab.left, grab.bottom - grab.top);
        }
      }
      for (const f of state.fighters) {
        // 外れている頭（ムクロ）：やられる範囲（青）と当たる範囲（赤）
        const hb = SF.game.headHurtbox(f);
        if (hb) {
          ctx.fillStyle = "rgba(60, 140, 255, 0.25)";
          ctx.strokeStyle = "rgba(60, 140, 255, 0.9)";
          ctx.fillRect(hb.left, hb.top, hb.right - hb.left, hb.bottom - hb.top);
          ctx.strokeRect(hb.left, hb.top, hb.right - hb.left, hb.bottom - hb.top);
        }
        const ha = SF.game.headHitbox(f);
        if (ha) {
          ctx.fillStyle = "rgba(255, 40, 40, 0.35)";
          ctx.strokeStyle = "rgba(255, 40, 40, 1)";
          ctx.fillRect(ha.left, ha.top, ha.right - ha.left, ha.bottom - ha.top);
          ctx.strokeRect(ha.left, ha.top, ha.right - ha.left, ha.bottom - ha.top);
        }
      }
      for (const p of state.projectiles) {
        const box = SF.game.projectileBox(p);
        ctx.fillStyle = "rgba(255, 40, 40, 0.35)";
        ctx.strokeStyle = "rgba(255, 40, 40, 1)";
        ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
        ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      }
    }

    // ---- 見た目の共通部品（墨と朱）----

    // 文字の太さ・大きさを決める。serif＝明朝（見出し・名前）、そうでなければゴシック（説明文）
    function setFont(size, weight = "bold", serif = true) {
      ctx.font = `${weight} ${size}px ${serif ? FONT_SERIF : FONT_SANS}`;
    }
    function text(str, x, y, size, color, align = "center", weight = "bold", serif = false) {
      setFont(size, weight, serif);
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      ctx.fillText(str, x, y);
    }
    // 縁取りのある明朝の文字（背景の上でも読める）
    function outlined(str, x, y, size, color, align = "center", serif = true) {
      setFont(size, "bold", serif);
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(3, size / 7);
      ctx.strokeStyle = "rgba(10, 5, 8, 0.85)";
      ctx.strokeText(str, x, y);
      ctx.fillStyle = color;
      ctx.fillText(str, x, y);
    }
    // 筆で引いたような形（左右の端が斜めに細くなる帯）。dir＝-1 で左右反転
    function brushPath(x, y, w, h, dir = 1) {
      const pts = [
        [0, h * 0.3],
        [w, 0],
        [w - h * 0.5, h],
        [h * 0.25, h * 0.88],
      ];
      ctx.beginPath();
      pts.forEach(([px, py], k) => {
        const xx = dir === 1 ? x + px : x + w - px;
        if (k === 0) ctx.moveTo(xx, y + py);
        else ctx.lineTo(xx, y + py);
      });
      ctx.closePath();
    }
    // 朱の筆跡（見出しの後ろや、選んでいる項目に敷く）
    function shuStroke(x, y, w, h, alpha = 0.9) {
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, `rgba(196, 44, 30, ${alpha})`);
      g.addColorStop(0.75, `rgba(196, 44, 30, ${alpha * 0.85})`);
      g.addColorStop(1, "rgba(196, 44, 30, 0)");
      ctx.fillStyle = g;
      brushPath(x, y, w, h);
      ctx.fill();
    }
    // 落款（赤い四角の判子）。filled＝false なら枠だけ
    function seal(x, y, size, ch, filled = true) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-0.06);
      if (filled) {
        ctx.fillStyle = SHU;
        ctx.fillRect(-size / 2, -size / 2, size, size);
        text(ch, 0, 1, size * 0.68, PAPER, "center", "bold", true);
      } else {
        ctx.fillStyle = "rgba(10, 5, 8, 0.55)";
        ctx.fillRect(-size / 2, -size / 2, size, size);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "rgba(243, 234, 216, 0.5)";
        ctx.strokeRect(-size / 2 + 1, -size / 2 + 1, size - 2, size - 2);
      }
      ctx.restore();
    }
    // 墨の板（メニューの下地）。上下に細い線を引いて巻物のように
    function inkPanel(x, y, w, h, alpha = 0.72) {
      ctx.fillStyle = `rgba(12, 6, 10, ${alpha})`;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "rgba(243, 234, 216, 0.35)";
      ctx.fillRect(x, y, w, 1);
      ctx.fillRect(x, y + h - 1, w, 1);
    }
    // メニューの1行。選んでいる行は朱の筆跡を敷いて、左に小さな菱形を置く
    function menuRow(x, y, w, h, sel) {
      ctx.fillStyle = "rgba(12, 6, 10, 0.6)";
      ctx.fillRect(x, y, w, h);
      if (sel) {
        shuStroke(x - 6, y + 2, w + 6, h - 4, 0.95);
        ctx.fillStyle = PAPER;
        ctx.save();
        ctx.translate(x + 14, y + h / 2);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-4, -4, 8, 8);
        ctx.restore();
      }
    }
    function dim(alpha) {
      ctx.fillStyle = `rgba(8, 4, 10, ${alpha})`;
      ctx.fillRect(0, 0, C.STAGE_WIDTH, C.STAGE_HEIGHT);
    }
    // 画面のいちばん下の操作のヒント
    function hint(str) {
      text(str, C.STAGE_WIDTH / 2, C.STAGE_HEIGHT - 22, 14, "rgba(243, 234, 216, 0.75)", "center", "normal");
    }
    // 見出し：明朝の大きな文字の下に朱の筆跡
    function heading(str, y, size = 32) {
      setFont(size, "bold", true);
      const w = ctx.measureText(str).width;
      shuStroke(C.STAGE_WIDTH / 2 - w / 2 - 20, y + size * 0.18, w + 60, size * 0.42, 0.85);
      outlined(str, C.STAGE_WIDTH / 2, y, size, PAPER);
    }
    // キーの札（白い角丸の板に黒い文字）。幅を返す
    function keyChip(label, x, y, size = 15) {
      setFont(size, "bold", false);
      const w = Math.max(size * 1.6, ctx.measureText(label).width + size * 0.9);
      const h = size * 1.6;
      ctx.fillStyle = PAPER;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y - h / 2, w, h, 4);
      else ctx.rect(x, y - h / 2, w, h);
      ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(x + 2, y + h / 2 - 2, w - 4, 2);
      text(label, x + w / 2, y + 1, size, INK, "center", "bold", false);
      return w;
    }
    // 「{DOWN}＋{LIGHT}」のような書き方を、キーの札と文字に分けて描く。幅を返す（draw＝false なら測るだけ）
    function keyLine(spec, x, y, size = 15, draw = true) {
      let cx = x;
      spec.split(/(\{[A-Z]+\})/).forEach((part) => {
        if (!part) return;
        const m = part.match(/^\{([A-Z]+)\}$/);
        if (m) {
          const label = KC.keyLabel(bindings[m[1]]);
          if (draw) cx += keyChip(label, cx, y, size) + 3;
          else {
            setFont(size, "bold", false);
            cx += Math.max(size * 1.6, ctx.measureText(label).width + size * 0.9) + 3;
          }
        } else {
          setFont(size, "bold", false);
          if (draw) text(part, cx, y, size, PAPER, "left", "bold", false);
          cx += ctx.measureText(part).width + 3;
        }
      });
      return cx - x;
    }
    // 決まった幅で折り返して書く。書いた行数を返す
    function wrapText(str, x, y, maxW, size, color, lineH = size * 1.5) {
      setFont(size, "normal", false);
      const lines = [];
      let line = "";
      for (const ch of str) {
        if (ctx.measureText(line + ch).width > maxW && line) {
          lines.push(line);
          line = ch;
        } else line += ch;
      }
      if (line) lines.push(line);
      lines.forEach((l, k) => text(l, x, y + k * lineH, size, color, "left", "normal", false));
      return lines.length;
    }

    // ---- 試合の表示 ----

    // 連続技の表示：何発つながったかと合計ダメージ（2発以上のとき）
    function drawCombo(state) {
      state.comboInfo.forEach((info, i) => {
        if (!info || info.hits < 2) return;
        ctx.save();
        ctx.globalAlpha = Math.min(1, info.timer / 20);
        const x = i === 0 ? 40 : C.STAGE_WIDTH - 40;
        const align = i === 0 ? "left" : "right";
        outlined(`${info.hits}`, x, 132, 48, PAPER, align);
        setFont(48, "bold", true);
        const nw = ctx.measureText(`${info.hits}`).width;
        outlined("ヒット", i === 0 ? x + nw + 8 : x - nw - 8, 140, 22, "#ffcf6b", align);
        outlined(`${info.damage} ダメージ`, x, 172, 16, PAPER, align, false);
        ctx.restore();
      });
    }

    // 4ボタンのキャラのゲージ：3本に分かれた帯。たまった本数を判子の中に数字で出し、その本数で使えるものを帯の上に書く
    function drawGauge4(state, f, i) {
      const w = 300;
      const h = 16;
      const y = C.GROUND_Y + 26;
      const x = i === 0 ? 40 : C.STAGE_WIDTH - 40 - w;
      const left = i === 0;
      const bars = SF.characters.BATTLE.gauge4.bars;
      const count = Math.floor(f.gauge / SF.game.GAUGE_FULL);
      const max = count >= bars;
      seal(left ? x + 13 : x + w - 13, y + h / 2, 26, String(count), f.gauge > 0);
      const bx = left ? x + 32 : x;
      const bw = w - 32;
      const gap = 5;
      const cell = (bw - gap * (bars - 1)) / bars;
      const pulse = 0.5 + 0.5 * Math.sin(state.frame / 5);
      const guard = SF.game.gaugeGuarding(f);
      for (let k = 0; k < bars; k++) {
        const cx = left ? bx + k * (cell + gap) : bx + bw - cell - k * (cell + gap);
        const rate = Math.max(0, Math.min(1, f.gauge / SF.game.GAUGE_FULL - k));
        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        ctx.fillRect(cx, y, cell, h);
        // 1本たまった帯は金色、たまっている途中は朱色。ゲージガード中は水色
        ctx.fillStyle = guard ? "#7fd8ff" : rate >= 1 ? (max ? `rgb(255, ${190 + 50 * pulse}, ${90 + 100 * pulse})` : "#f0b84a") : SHU;
        const fw = cell * rate;
        ctx.fillRect(left ? cx : cx + cell - fw, y, fw, h);
        // 半分の印（キャンセル1回分）
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        ctx.fillRect(cx + cell / 2 - 1, y, 2, h);
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(243, 234, 216, 0.5)";
        ctx.strokeRect(cx, y, cell, h);
      }
      if (f.echo) {
        // 影重ねの残り時間：白い線
        const tw = Math.round((bw * f.echo.timer) / SF.characters.BATTLE.echo.frames);
        ctx.fillStyle = PAPER;
        ctx.fillRect(left ? bx : bx + bw - tw, y + h + 3, tw, 3);
      }
      const note = f.echo ? `影重ね のこり${Math.ceil(f.echo.timer / C.FPS)}秒` : guard ? "ゲージガード" : SF.game.canBurst(f) ? `バースト ${keyOf(BUTTON.LIGHT)}＋${keyOf(BUTTON.MEDIUM)}＋${keyOf(BUTTON.HEAVY)}` : max ? `3ゲージ技 ${keyOf(BUTTON.SPECIAL)}＋${keyOf(BUTTON.MEDIUM)}＋${keyOf(BUTTON.HEAVY)}` : null;
      if (note) outlined(note, left ? x : x + w, y - 12, 15, guard ? "#bfeaff" : "#ffcf6b", left ? "left" : "right", false);
    }

    // ゲージ：画面の下（地面の上）に左右それぞれ。満タンになると金色に脈打って「ゲージ技 I＋O」と出る。
    // リンの練気で強くなっている間は残り時間を白い線で出す
    function drawGauge(state, f, i) {
      if (CHARACTERS[f.charId].buttons === 4) {
        drawGauge4(state, f, i);
        return;
      }
      const w = 280;
      const h = 14;
      const y = C.GROUND_Y + 26;
      const x = i === 0 ? 40 : C.STAGE_WIDTH - 40 - w;
      const rate = f.gauge / SF.game.GAUGE_FULL;
      const full = SF.game.gaugeFull(f);
      // 名札「気」
      seal(i === 0 ? x + 11 : x + w - 11, y + h / 2, 22, "気", full || rate > 0);
      const bx = i === 0 ? x + 28 : x;
      const bw = w - 28;
      ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
      brushPath(bx, y, bw, h, i === 0 ? 1 : -1);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(243, 234, 216, 0.35)";
      ctx.stroke();
      // 中身は外側（画面の端）から溜まっていく
      const fillW = Math.round(bw * rate);
      ctx.save();
      brushPath(bx, y, bw, h, i === 0 ? 1 : -1);
      ctx.clip();
      if (full) {
        const pulse = 0.5 + 0.5 * Math.sin(state.frame / 5);
        ctx.fillStyle = `rgb(${232 + 23 * pulse}, ${176 + 60 * pulse}, ${74 + 100 * pulse})`;
      } else ctx.fillStyle = SHU;
      ctx.fillRect(i === 0 ? bx : bx + bw - fillW, y, fillW, h);
      // 4つの区切り
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      for (let k = 1; k < 4; k++) ctx.fillRect(bx + (bw * k) / 4, y, 2, h);
      const sup = CHARACTERS[f.charId].moves.super;
      if (f.buffTimer > 0 && sup && sup.buff) {
        const tw = Math.round((bw * f.buffTimer) / sup.buff.frames);
        ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
        ctx.fillRect(i === 0 ? bx : bx + bw - tw, y + h - 4, tw, 4);
      }
      ctx.restore();
      let note = null;
      if (f.buffTimer > 0 && sup && sup.buff) note = `${sup.name} のこり${Math.ceil(f.buffTimer / C.FPS)}秒`;
      else if (full) note = `ゲージ技 ${keyOf(BUTTON.HEAVY)}＋${keyOf(BUTTON.SPECIAL)}`;
      if (note) outlined(note, i === 0 ? x : x + w, y - 12, 15, full ? "#ffcf6b" : PAPER, i === 0 ? "left" : "right", false);
      // ムクロの頭の様子（ゲージの下）
      if (CHARACTERS[f.charId].head) {
        const hd = f.head;
        const label = !hd ? "頭：付いている" : hd.state === "stunned" ? `頭：転がっている（あと${Math.ceil(hd.timer / C.FPS)}秒）` : hd.state === "recover" ? "頭：外れている（少し動けない）" : "頭：外れている";
        outlined(label, i === 0 ? x + 28 : x + w - 28, y + h + 12, 12, hd && hd.state === "stunned" ? "#ff9a7a" : hd ? "#d8f0a0" : "rgba(243,234,216,0.7)", i === 0 ? "left" : "right", false);
      }
    }

    // 体力の「減ったばかりの分」を朱で少し残してから縮める（どれだけ減ったか目で追えるように）
    const trail = [0, 0];
    const trailWait = [0, 0];
    const lastHealth = [0, 0];
    function updateTrail(state) {
      state.fighters.forEach((f, i) => {
        const max = CHARACTERS[f.charId].health;
        if (f.health < lastHealth[i]) trailWait[i] = 0; // 減ったばかりなら少し待つ
        lastHealth[i] = f.health;
        if (f.health >= trail[i] || trail[i] > max) trail[i] = f.health; // 回復（次のラウンド）や最初はそろえる
        else if (trailWait[i] < 30) trailWait[i] += 1;
        else trail[i] = Math.max(f.health, trail[i] - max * 0.008);
      });
    }

    // 画面上部：体力バー（筆の帯）、名前、だれが動かしているか、取ったラウンド（判子）、残り時間
    function drawHud(state, sideLabels) {
      const r = state.round;
      const barW = 370;
      const barH = 22;
      const top = 22;
      updateTrail(state);
      state.fighters.forEach((f, i) => {
        const c = CHARACTERS[f.charId];
        const x = i === 0 ? 40 : C.STAGE_WIDTH - 40 - barW;
        const dir = i === 0 ? -1 : 1; // 太い側を真ん中（時計の側）に
        const rate = f.health / c.health;
        const trailRate = trail[i] / c.health;
        // 下地
        ctx.fillStyle = "rgba(10, 5, 8, 0.75)";
        brushPath(x - 4, top - 4, barW + 8, barH + 8, dir);
        ctx.fill();
        ctx.save();
        brushPath(x, top, barW, barH, dir);
        ctx.clip();
        ctx.fillStyle = "#3a0c0c";
        ctx.fillRect(x, top, barW, barH);
        // 体力は真ん中（時計の側）から減っていく
        const tW = Math.round(barW * trailRate);
        ctx.fillStyle = SHU;
        ctx.fillRect(i === 0 ? x + barW - tW : x, top, tW, barH);
        const fillW = Math.round(barW * rate);
        ctx.fillStyle = rate > 0.3 ? PAPER : "#ff9a5a";
        ctx.fillRect(i === 0 ? x + barW - fillW : x, top, fillW, barH);
        // 上半分を少し明るく（つや）
        ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
        ctx.fillRect(x, top, barW, barH * 0.35);
        ctx.restore();

        // 名前とだれが動かしているか
        const lx = i === 0 ? x : x + barW;
        const align = i === 0 ? "left" : "right";
        outlined(c.name, lx, top + barH + 20, 22, PAPER, align);
        if (sideLabels && sideLabels[i]) {
          setFont(22, "bold", true);
          const nw = ctx.measureText(c.name).width;
          const you = sideLabels[i] === "あなた";
          outlined(sideLabels[i], i === 0 ? lx + nw + 12 : lx - nw - 12, top + barH + 22, 13, you ? "#ffcf6b" : "#cfe3ff", align, false);
        }

        // 取ったラウンド（判子「勝」）
        for (let k = 0; k < BATTLE.winsToMatch; k++) {
          const cx = i === 0 ? x + barW - 12 - k * 26 : x + 12 + k * 26;
          seal(cx, top + barH + 20, 20, "勝", k < r.wins[i]);
        }
      });
      // 残り時間：墨の丸に明朝の数字
      const sec = state.training ? "∞" : Math.ceil(r.timer / C.FPS);
      const cx = C.STAGE_WIDTH / 2;
      ctx.fillStyle = "rgba(10, 5, 8, 0.85)";
      circle(cx, 38, 32);
      ctx.lineWidth = 2;
      ctx.strokeStyle = sec <= 10 ? SHU : "rgba(243, 234, 216, 0.6)";
      ctx.beginPath();
      ctx.arc(cx, 38, 28, 0, Math.PI * 2);
      ctx.stroke();
      text(String(sec), cx, 40, 32, sec <= 10 ? "#ff7a5a" : PAPER, "center", "bold", true);
      ctx.textAlign = "left";
    }

    function bigText(str, y, size, color) {
      outlined(str, C.STAGE_WIDTH / 2, y, size, color);
      ctx.textAlign = "left";
    }
    // 筆跡を敷いた大きな文字（ラウンド開始など）
    function bannerText(str, y, size, color) {
      setFont(size, "bold", true);
      const w = ctx.measureText(str).width;
      shuStroke(C.STAGE_WIDTH / 2 - (w + 120) / 2, y - size * 0.32, w + 120, size * 0.7, 0.85);
      outlined(str, C.STAGE_WIDTH / 2, y, size, color);
    }

    // 画面の真ん中の大きな文字（ラウンド開始、KO、勝敗）
    function drawMessages(state) {
      const r = state.round;
      const name = (i) => CHARACTERS[state.fighters[i].charId].name;
      if (r.phase === PHASE.INTRO) {
        if (r.phaseTimer > 35) bannerText(`第${r.number}戦`, 200, 60, PAPER);
        else bannerText("勝負！", 200, 72, PAPER);
      } else if (r.phase === PHASE.ROUND_END || r.phase === PHASE.MATCH_END) {
        bigText(r.reason === "ko" ? "KO" : "時間切れ", 176, 80, r.reason === "ko" ? "#ff5a3c" : PAPER);
        const result = r.winner === "draw" ? "引き分け" : `${name(r.winner)}の勝ち`;
        bigText(result, 250, 34, PAPER);
        if (r.phase === PHASE.MATCH_END) {
          const m = r.matchWinner === "draw" ? "試合は引き分け" : `${name(r.matchWinner)}の勝利！`;
          bannerText(m, 310, 34, "#ffcf6b");
        }
      }
    }

    // 確認モード（Hキー）のときだけ、地面の真ん中に確認用の情報を小さく出す
    let lastMove = null; // トレーニング：あなたが最後に出した技
    function drawTraining(state, info) {
      const me = state.fighters[0];
      const m = SF.game.moveData(me);
      if (m) lastMove = { m, key: me.move };
      const x = 40;
      const y = 196;
      if (lastMove) {
        const t = lastMove.m;
        inkPanel(x, y, 250, 76, 0.7);
        text(t.name, x + 12, y + 16, 16, PAPER, "left", "bold", true);
        const rows = [
          t.echo ? "少し遅れて同じ動きをする影が付く" : `発生 ${t.buff ? "−" : t.startup + "F"}　持続 ${t.buff || t.projectile ? "−" : t.active + "F"}　硬直 ${t.recovery === null ? "着地まで" : t.recovery + "F"}`,
          t.kind === "throw" ? `投げ　${t.noTech ? "投げ抜けできない" : "投げ抜けできる"}` : `当てて ${adv(t.hitAdv)}　ガードされて ${adv(t.blockAdv)}`,
        ];
        rows.forEach((r, k) => text(r, x + 12, y + 40 + k * 20, 12, "rgba(243,234,216,0.85)", "left", "normal"));
      }
      ctx.fillStyle = "rgba(10, 5, 8, 0.7)";
      ctx.fillRect(0, C.STAGE_HEIGHT - 24, C.STAGE_WIDTH, 24);
      text(
        `トレーニング　H：当たり判定（${info.showBoxes ? "表示中" : "なし"}）${CHARACTERS[me.charId].moves.super || CHARACTERS[me.charId].buttons === 4 ? `　G：ゲージ満タン（${info.fullGauge ? "オン" : "オフ"}）` : ""}　3：相手の動きを変える　4：CPUにする　Esc：一時停止`,
        C.STAGE_WIDTH / 2,
        C.STAGE_HEIGHT - 12,
        12,
        "rgba(243, 234, 216, 0.85)",
        "center",
        "normal",
      );
    }

    function drawDebug(state, info) {
      if (info.training) {
        drawTraining(state, info);
        return;
      }
      if (!info.showBoxes) {
        text(`Esc：一時停止　M：音のオン／オフ`, C.STAGE_WIDTH / 2, C.STAGE_HEIGHT - 16, 12, "rgba(243, 234, 216, 0.5)", "center", "normal");
        return;
      }
      const me = state.fighters[0];
      const pressed = KC.ACTIONS.filter((a) => isDown(info.input, a.button)).map((a) => keyOf(a.button));
      const m = SF.game.moveData(me);
      const now = poseLabel(me.pose) + (m ? `（${m.name}）` : "");
      ctx.fillStyle = "rgba(10, 5, 8, 0.7)";
      ctx.fillRect(0, C.STAGE_HEIGHT - 26, C.STAGE_WIDTH, 26);
      text(
        `確認モード（H で閉じる）　計算 ${info.updatesPerSec}回/秒　描画 ${info.drawsPerSec}回/秒　押しているキー: ${pressed.length ? pressed.join(" ") : "なし"}　いまの動き: ${now}`,
        C.STAGE_WIDTH / 2,
        C.STAGE_HEIGHT - 13,
        12,
        "rgba(255, 255, 255, 0.85)",
        "center",
        "normal",
      );
    }

    // ---- メニュー（タイトル・モード選択・キャラ選択）と、試合の上に出す小さなメニュー ----

    const CHAR_NOTE = { soma: "掌と蹴りで戦う標準型の体術使い", kagetsu: "リーチが長く一撃が重い剣士", rin: "速くて手数で攻める拳法家", genma: "ワープと術で翻弄する悪役", genma4: "ワープと術で翻弄する悪役", gou: "近づいて投げる力自慢の大男", gou4: "近づいて投げる力自慢の大男", mukuro: "頭を外して挟み撃つゾンビ", kage: "影に潜り分身で挟む隠しキャラ" };
    // キャラ一覧に出す短い説明
    const CHAR_SHORT = { soma: "何でもできる標準型", kagetsu: "飛び道具と対空", rin: "速さで攻める", genma: "離れて術で戦う", genma4: "門から現れて術で翻弄", gou: "投げで大ダメージ", gou4: "投げで大ダメージ", mukuro: "頭で有利を取る", kage: "分身で表裏" };
    // 判子に使う1文字
    const CHAR_SEAL = { soma: "蒼", kagetsu: "影", rin: "拳", genma: "冥", genma4: "冥", gou: "剛", gou4: "剛", mukuro: "骸", kage: "朧" };
    const LEVEL_NOTE = ["はじめての人に", "慣れてきたら", "腕に自信がある人に", "対戦から学んだCPU", "あなたの癖を覚えて、突いてくる"];
    const HINT_MENU = "↑↓：えらぶ　Enter：決定　Esc：もどる";
    const HINT_SELECT = "↑↓：項目をえらぶ　←→：変える　Enter：決定　Esc：もどる";
    const SIDE_COLOR = [SHU, "#3d6fb5"]; // あなた（左）＝朱、相手（右）＝藍

    // 見本のキャラは、試合と同じ描き方で描く。キャラの組み合わせごとに状態を作っておく
    const previews = {};
    function previewState(chars, xs) {
      const key = chars.join("-") + xs.join("-");
      if (!previews[key]) {
        const st = SF.game.createGame(1, chars);
        st.fighters.forEach((f, i) => (f.x = xs[i] * C.SCALE));
        previews[key] = st;
      }
      return previews[key];
    }
    // タイトルとモード選択に立たせる2人（選べるキャラの先頭から。1人だけなら同キャラ）
    const titlePair = () => {
      const [first, second = first] = SF.characters.roster.active;
      return [first, second];
    };
    function drawPreview(chars, xs, tick) {
      const st = previewState(chars, xs);
      st.frame = tick; // 鉢巻をなびかせる
      st.fighters.forEach((f, i) => drawFighter(f, i, st));
      return st;
    }

    // タイトル画面の真ん中に現れる影（隠しキャラ）。クリックできる範囲は main.js も使う
    const TITLE_KAGE_BOX = { left: C.STAGE_WIDTH / 2 - 50, right: C.STAGE_WIDTH / 2 + 50, top: C.GROUND_Y - 190, bottom: C.GROUND_Y + 10 };
    let titleKage = null;
    function drawTitleKage(menu, sun, tick) {
      // 日が半分ほど沈んだ頃から、うっすら浮かび上がる
      const appear = Math.max(0, Math.min(1, (sun - 0.4) / 0.6));
      if (appear <= 0) return;
      if (!titleKage) {
        titleKage = SF.game.createGame(1, ["kage", "kagetsu"]);
        titleKage.fighters[0].x = (C.STAGE_WIDTH / 2) * C.SCALE;
      }
      titleKage.frame = tick;
      const ready = SF.menu.kageReady(menu);
      ctx.save();
      ctx.globalAlpha = ready ? 0.5 + 0.15 * Math.sin(tick / 12) : menu.unlocked ? 0.6 * appear : 0.45 * appear * appear;
      drawFighter(titleKage.fighters[0], 0, titleKage);
      ctx.restore();
      if (ready) {
        ctx.save();
        ctx.globalAlpha = 0.6 + 0.4 * Math.sin(tick / 12);
        outlined("影をクリック（または Enter）", C.STAGE_WIDTH / 2, C.GROUND_Y + 30, 16, "#e8e4ff", "center", false);
        ctx.restore();
      }
    }

    function drawTitle(tick, menu) {
      const sun = menu && SF.characters.roster.active.includes("kage") ? SF.menu.sunset(menu) : 0;
      drawBackground(sun);
      drawPreview(titlePair(), [C.STAGE_WIDTH * 0.3, C.STAGE_WIDTH * 0.7], tick);
      if (menu && SF.characters.roster.active.includes("kage")) drawTitleKage(menu, sun, tick);
      // 上を暗くして文字を読みやすく
      const shade = ctx.createLinearGradient(0, 0, 0, 290);
      shade.addColorStop(0, "rgba(10, 5, 20, 0.8)");
      shade.addColorStop(1, "rgba(10, 5, 20, 0)");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, C.STAGE_WIDTH, 290);
      // 題字「DUSK DUEL」：上の段に白で DUSK、下の段は朱の筆跡の上に金色で DUEL。横に判子「影」（字間の分だけ右に寄せて真ん中に）
      ctx.save();
      if ("letterSpacing" in ctx) ctx.letterSpacing = "10px";
      setFont(76, "bold", true);
      const tw = ctx.measureText("DUSK").width;
      outlined("DUSK", C.STAGE_WIDTH / 2 + 5, 84, 76, PAPER);
      ctx.restore();
      ctx.save();
      if ("letterSpacing" in ctx) ctx.letterSpacing = "10px";
      shuStroke(C.STAGE_WIDTH / 2 - 190, 150, 420, 36, 0.9);
      outlined("DUEL", C.STAGE_WIDTH / 2 + 5, 162, 76, "#ffcf6b");
      ctx.restore();
      seal(C.STAGE_WIDTH / 2 + tw / 2 + 40, 50, 40, "影");
      // ゆっくり明滅する「スタート」
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.45 * Math.sin(tick / 14);
      outlined("Enter キーで はじめる", C.STAGE_WIDTH / 2, 240, 26, "#ffcf6b");
      ctx.restore();
      text(`ver ${C.VERSION}`, C.STAGE_WIDTH - 16, C.STAGE_HEIGHT - 22, 13, "rgba(243, 234, 216, 0.7)", "right", "normal");
      hint("（画面をクリックしてから操作してください）");
      // 解禁した直後のお知らせ
      if (menu && menu.unlockFlash > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, menu.unlockFlash / 30);
        inkPanel(C.STAGE_WIDTH / 2 - 210, 262, 420, 64, 0.85);
        outlined("カゲが目覚めた", C.STAGE_WIDTH / 2, 284, 26, "#e8e4ff");
        text("キャラ選択で 隠しキャラ「カゲ」を選べます", C.STAGE_WIDTH / 2, 312, 13, "#ffd8a0", "center", "normal");
        ctx.restore();
      }
    }

    function drawModeSelect(menu, tick) {
      drawBackground();
      drawPreview(titlePair(), [C.STAGE_WIDTH * 0.66, C.STAGE_WIDTH * 0.86], tick);
      // 左側を墨で暗く
      const shade = ctx.createLinearGradient(0, 0, C.STAGE_WIDTH * 0.62, 0);
      shade.addColorStop(0, "rgba(8, 4, 10, 0.85)");
      shade.addColorStop(0.8, "rgba(8, 4, 10, 0.6)");
      shade.addColorStop(1, "rgba(8, 4, 10, 0)");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, C.STAGE_WIDTH, C.STAGE_HEIGHT);
      outlined("モードをえらぶ", 70, 56, 34, PAPER, "left");
      shuStroke(60, 72, 260, 12, 0.85);
      const x = 70;
      const w = 400;
      const h = 46;
      const top = 100;
      SF.menu.MODES.forEach((m, i) => {
        const y = top + i * (h + 8);
        const sel = i === menu.modeCursor;
        menuRow(x, y, w, h, sel);
        text(m.label, x + 34, y + h / 2 + 1, 24, sel ? PAPER : "rgba(243, 234, 216, 0.6)", "left", "bold", true);
      });
      // 選んでいるモードの説明（一か所にまとめて出す）
      const note = SF.menu.MODES[menu.modeCursor].note;
      const ny = top + SF.menu.MODES.length * (h + 8) + 8;
      inkPanel(x, ny, w, 40, 0.6);
      text(note, x + 14, ny + 20, 14, "#ffd8a0", "left", "normal");
      hint(HINT_MENU);
    }

    function drawCharSelect(menu, tick) {
      const mode = SF.menu.MODES[menu.modeCursor];
      const p = SF.menu.picks(menu);
      const rows = SF.menu.rows(menu);
      const xs = [118, C.STAGE_WIDTH - 118];

      drawBackground();
      dim(0.35);
      drawPreview(p.chars, xs, tick);

      // 左右のキャラの名前と説明、だれが動かすか
      [0, 1].forEach((i) => {
        const id = p.chars[i];
        const cfg = SF.menu.matchConfig(menu);
        const you = cfg.levels[i] === null && !(i === 1 && cfg.dummy !== null && cfg.dummy !== undefined);
        let who = you ? "あなた" : `CPU ${SF.cpu.LEVELS[cfg.levels[i]] ? SF.cpu.LEVELS[cfg.levels[i]].label : ""}`;
        if (i === 1 && cfg.dummy !== null && cfg.dummy !== undefined) who = "練習相手";
        seal(xs[i], 118, 44, CHAR_SEAL[id] || "影");
        outlined(who, xs[i], 158, 15, you ? "#ffcf6b" : "#cfe3ff", "center", false);
        outlined(CHARACTERS[id].name, xs[i], 190, 32, PAPER);
        outlined(CHAR_NOTE[id] || "", xs[i], 222, 12, "#ffd8a0", "center", false);
        if (i === 1 && p.chars[0] === p.chars[1]) outlined("（同キャラ：差し色が変わります）", xs[i], 242, 11, "#ddd", "center", false);
      });

      heading("キャラと強さをえらぶ", 36, 28);
      text(mode.id === "training" ? "トレーニング" : `対戦：${SF.menu.VS_TYPES[p.type].label}`, C.STAGE_WIDTH / 2, 70, 13, "#ffd8a0", "center", "normal");

      drawRoster(mode.id === "versus" && SF.menu.VS_TYPES[p.type].id === "cvc" ? "cvc" : "pvc", p, rows[menu.cursor], tick, 86, SF.menu.charIds(menu));

      const w = 480;
      const x = (C.STAGE_WIDTH - w) / 2;
      const rowH = rows.length > 5 ? 34 : 38;
      const top = rows.length > 5 ? 230 : 240;
      rows.forEach((row, r) => {
        const y = top + r * (rowH + 6);
        const sel = r === menu.cursor;
        if (row.kind === "start") {
          ctx.fillStyle = sel ? SHU : "rgba(12, 6, 10, 0.7)";
          brushPath(x + 40, y + 2, w - 80, rowH, 1);
          ctx.fill();
          if (!sel) {
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = "rgba(196, 44, 30, 0.9)";
            ctx.stroke();
          }
          text(row.label, C.STAGE_WIDTH / 2, y + rowH / 2 + 3, 24, sel ? PAPER : "rgba(243, 234, 216, 0.7)", "center", "bold", true);
          return;
        }
        let value;
        let note = "";
        let off = false; // 今は使われない行（薄く描く）
        if (row.kind === "char") value = CHARACTERS[p.chars[row.side]].name;
        else if (row.kind === "vsType") value = SF.menu.VS_TYPES[p.type].label;
        else if (row.kind === "partner") {
          value = SF.menu.partners()[p.partner].label;
          note = p.partner < SF.dummy.MODES.length ? "決まった動きをくり返す" : "CPUが本気で戦う";
        } else {
          const lv = p.levels[row.side];
          value = SF.cpu.LEVELS[lv].label;
          note = LEVEL_NOTE[lv] || "";
        }
        const under = row.kind === "level" || row.kind === "partner"; // 説明を値の下に書く行
        menuRow(x, y, w, rowH, sel && !off);
        if (sel && off) {
          ctx.lineWidth = 1;
          ctx.strokeStyle = "rgba(243, 234, 216, 0.4)";
          ctx.strokeRect(x + 0.5, y + 0.5, w - 1, rowH - 1);
        }
        text(row.label, x + 28, y + rowH / 2, 13, sel ? PAPER : "rgba(243, 234, 216, 0.55)", "left", "normal");
        const vx = x + 260;
        text(value, vx, y + rowH / 2 + (under ? -4 : 1), 20, off ? "rgba(243,234,216,0.3)" : sel ? PAPER : "rgba(243, 234, 216, 0.75)", "center", "bold", true);
        if (row.kind === "level" && SF.cpu.LEVELS[p.levels[row.side]].learned) note = "どの試合からも学ぶCPU";
        if (row.kind === "level") {
          // 強さを判子の数でも見せる
          const lv = SF.menu.levelPlace(p.levels[row.side]);
          for (let k = 0; k < SF.menu.levels().length; k++) {
            ctx.fillStyle = k <= lv ? (sel ? PAPER : "#e07a4a") : "rgba(243,234,216,0.2)";
            ctx.fillRect(x + w - 70 + k * 14, y + rowH / 2 - 4, 9, 9);
          }
        }
        if (note && !under) text(note, x + w - 12, y + rowH / 2, 11, sel ? "rgba(243,234,216,0.85)" : "rgba(243,234,216,0.4)", "right", "normal");
        if (under) text(note, vx, y + rowH - 7, 10, sel ? "rgba(243,234,216,0.8)" : "rgba(243,234,216,0)", "center", "normal");
        if (sel && !off) {
          // 左右で変えられることを示す矢印（端の強さでは、それ以上いけない側を薄く）
          const lv = row.kind === "level" ? SF.menu.levelPlace(p.levels[row.side]) : 0;
          let canL = row.kind !== "level" || lv > 0;
          let canR = row.kind !== "level" || lv < SF.menu.levels().length - 1;
          if (row.kind === "partner") {
            canL = p.partner > 0;
            canR = p.partner < SF.menu.partners().length - 1;
          }
          text("◀", vx - 110, y + rowH / 2, 15, canL ? PAPER : "rgba(243,234,216,0.25)");
          text("▶", vx + 110, y + rowH / 2, 15, canR ? PAPER : "rgba(243,234,216,0.25)");
        }
      });
      hint(HINT_SELECT);
    }

    // キャラ一覧：4人を大きなカードで並べて、今だれを選んでいるか（左右）を札で見せる。キャラの行を選んでいるときは、その側の枠を光らせる
    const rosterStates = {};
    function drawRoster(kind, p, row, tick, top, ids) {
      // 5人・6人並んでも左右の名前と重ならない幅
      const cw = ids.length > 5 ? 84 : ids.length > 4 ? 98 : 116;
      const ch = 136;
      const gap = ids.length > 5 ? 5 : ids.length > 4 ? 6 : 10;
      const left = (C.STAGE_WIDTH - (ids.length * cw + (ids.length - 1) * gap)) / 2;
      const sideLabel = kind === "pvc" ? ["あなた", "相手"] : ["左", "右"];
      ids.forEach((id, k) => {
        const cx = left + k * (cw + gap);
        const picked = [0, 1].filter((side) => p.chars[side] === id);
        const focus = row && row.kind === "char" && p.chars[row.side] === id ? row.side : -1;
        // カードの下地：夕焼けを切り取ったような色
        const g = ctx.createLinearGradient(0, top, 0, top + ch);
        g.addColorStop(0, picked.length ? "rgba(90, 30, 40, 0.9)" : "rgba(30, 16, 24, 0.75)");
        g.addColorStop(1, picked.length ? "rgba(200, 90, 60, 0.85)" : "rgba(60, 30, 30, 0.7)");
        ctx.fillStyle = g;
        ctx.fillRect(cx, top, cw, ch);
        ctx.fillStyle = "rgba(10, 5, 8, 0.85)";
        ctx.fillRect(cx, top + ch - 38, cw, 38);
        ctx.lineWidth = focus >= 0 ? 4 : 1;
        ctx.strokeStyle = focus >= 0 ? (focus === 0 ? "#ff6a4a" : "#6fa0ff") : picked.length ? "rgba(243, 234, 216, 0.6)" : "rgba(243, 234, 216, 0.2)";
        ctx.strokeRect(cx + ctx.lineWidth / 2, top + ctx.lineWidth / 2, cw - ctx.lineWidth, ch - ctx.lineWidth);
        // シルエット（試合と同じ描き方）
        if (!rosterStates[id]) {
          const st = SF.game.createGame(1, [id, id]);
          st.fighters[0].x = 0;
          st.fighters[0].y = 0;
          rosterStates[id] = st;
        }
        const st = rosterStates[id];
        st.frame = tick;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, top, cw, ch - 38);
        ctx.clip();
        ctx.globalAlpha = picked.length ? 1 : 0.55;
        ctx.translate(cx + cw / 2, top + ch - 40);
        ctx.scale(0.42, 0.42);
        drawFighter(st.fighters[0], 0, st);
        ctx.restore();
        text(CHARACTERS[id].name, cx + cw / 2, top + ch - 25, 17, picked.length ? PAPER : "rgba(243,234,216,0.6)", "center", "bold", true);
        text(CHAR_SHORT[id] || "", cx + cw / 2, top + ch - 9, 10, picked.length ? "#ffd8a0" : "rgba(255,216,160,0.5)", "center", "normal");
        // 選んでいる側の札（同じキャラ同士なら2つ）
        picked.forEach((side) => {
          setFont(12, "bold", false);
          const tw = ctx.measureText(sideLabel[side]).width + 10;
          const bx = side === 0 ? cx + 4 : cx + cw - 4 - tw;
          ctx.fillStyle = SIDE_COLOR[side];
          ctx.fillRect(bx, top + 4, tw, 18);
          text(sideLabel[side], bx + tw / 2, top + 13, 12, PAPER);
        });
      });
    }

    function drawMenu(menu, tick) {
      ctx.textAlign = "left";
      if (menu.screen === SF.menu.SCREEN.TITLE) drawTitle(tick, menu);
      else if (menu.screen === SF.menu.SCREEN.MODE) drawModeSelect(menu, tick);
      else drawCharSelect(menu, tick);
      ctx.textAlign = "left";
    }

    // キーコンフィグ画面。左に操作の名前、右に今のキー（札）
    // キーの割り当ての表。左の列が移動と攻撃、右の列が同時押しの操作。each(操作, 番号, x, y, 幅, 高さ) を1つずつ呼ぶ
    function keyColumns(top, rowH, gap, each) {
      const left = 330;
      const right = 480;
      const space = 20;
      const x0 = (C.STAGE_WIDTH - left - space - right) / 2;
      text("移動と攻撃", x0 + 4, top, 14, "#ffcf6b", "left", "bold", true);
      text("同時押しを1つのキーで出す（決めなくてもよい）", x0 + left + space + 4, top, 14, "#ffcf6b", "left", "bold", true);
      KC.ACTIONS.forEach((a, r) => {
        const row = a.how ? r - KC.BASIC : r;
        each(a, r, a.how ? x0 + left + space : x0, top + 14 + row * (rowH + gap), a.how ? right : left, rowH);
      });
    }
    // 1行の中身：操作の名前、もとの押し方、今のキー
    function keyRow(a, x, y, w, h, color, waiting, tick) {
      const mid = y + h / 2;
      text(a.label, x + 28, mid + 1, 17, color, "left", "bold", true);
      if (a.how) text(a.how, x + 160, mid + 1, 13, "rgba(243,234,216,0.6)", "left", "normal");
      if (waiting) {
        if (Math.floor(tick / 20) % 2 === 0) text("キーを押してください", x + w - 14, mid, 15, "#ffcf6b", "right");
        return;
      }
      const label = KC.keyLabel(bindings[a.id]);
      if (!bindings[a.id]) {
        text(label, x + w - 18, mid + 1, 14, "rgba(243,234,216,0.5)", "right", "normal");
        return;
      }
      setFont(15, "bold", false);
      const cw = Math.max(24, ctx.measureText(label).width + 13.5);
      keyChip(label, x + w - 14 - cw, mid, 15);
    }

    function drawKeyConfig(screen, tick) {
      drawBackground();
      dim(0.65);
      heading("キーコンフィグ", 38, 30);
      text("操作をえらんで Enter を押し、使いたいキーを押してください（ほかの操作と同じキーなら入れ替わります）", C.STAGE_WIDTH / 2, 74, 13, "#ffd8a0", "center", "normal");
      keyColumns(98, 32, 3, (a, r, x, y, w, h) => {
        const sel = r === screen.cursor;
        menuRow(x, y, w, h, sel);
        keyRow(a, x, y, w, h, sel ? PAPER : "rgba(243,234,216,0.75)", sel && screen.waiting, tick);
      });
      KC.ROWS.forEach((row, r) => {
        if (row.kind === "action") return;
        const w = 240;
        const x = C.STAGE_WIDTH / 2 + (row.kind === "reset" ? -w - 10 : 10);
        const sel = r === screen.cursor;
        menuRow(x, 438, w, 32, sel);
        text(row.label, x + w / 2, 455, 17, sel ? PAPER : "rgba(243,234,216,0.6)", "center", "bold", true);
      });
      if (screen.message) text(screen.message, C.STAGE_WIDTH / 2, C.STAGE_HEIGHT - 46, 14, "#cfe3ff", "center", "normal");
      const row = KC.ROWS[screen.cursor];
      hint(screen.waiting ? `使いたいキーを押す　Esc：やめる${row.how ? "　Delete：キーをなしにする" : ""}` : "↑↓←→：えらぶ　Enter：キーを変える　Esc：もどる");
      ctx.textAlign = "left";
    }

    // ---- 資料（操作・ルール・キャラごとの技とフレーム）----
    // 行は [キーの書き方, 説明]。キーの書き方の {LIGHT} などは、今の割り当てのキーの札になる
    const CHAR_IDS = Object.keys(CHARACTERS);
    const LIBRARY_PAGES = [
      {
        title: "基本の動き",
        rows: [
          ["{LEFT} {RIGHT}", "左右に移動"],
          ["相手と反対", "立ちガード。跳んでいる間も押せば空中ガード（防げない技もある）"],
          ["{DOWN}", "しゃがむ（{DOWN}＋相手と反対でしゃがみガード）"],
          ["{JUMP}", "ジャンプ（{LEFT} か {RIGHT} と一緒で斜めジャンプ）"],
          ["前を2回", "ステップ（素早く前に出る）"],
          ["後ろを2回", "バックステップ（下がり始めは攻撃が当たらない）"],
        ],
        tip: "下段は しゃがみガード、中段と空中攻撃は 立ちガードでしか防げません。",
      },
      {
        title: "攻撃",
        rows: [
          ["{LIGHT} {MEDIUM} {HEAVY}", "弱・中・強攻撃（強いほど長くて痛いが、遅い）"],
          ["{DOWN}＋{LIGHT} {MEDIUM} {HEAVY}", "しゃがみ攻撃（下段。強はダウン）"],
          ["空中 {LIGHT} {MEDIUM} {HEAVY}", "空中攻撃（弱＝速い、中＝上に強い、強＝飛び込み）"],
          ["{SPECIAL}＋{LIGHT} {MEDIUM} {HEAVY}", "必殺技。方向（なし・前・下・後ろ）で種類が変わる。空中でも出る"],
          ["カウンターヒット", "相手の技の出だしに当てると、ダメージ1.2倍＋技ごとの効果"],
          ["{LIGHT}＋{MEDIUM}", "投げ（後ろを押しながらで後ろ投げ。8F以内に同じ押し方で投げ抜け）"],
        ],
        tip: "ガードを固める相手には投げ、投げようとする相手には攻撃が勝ちます。",
      },
      {
        title: "つなぎ",
        rows: [
          ["{LIGHT} → {MEDIUM} → {HEAVY}", "当たるかガードされたら、強い方へつながる（弱は2回まで）"],
          ["→ 必殺技", "弱と中の途中で必殺技を出せる（強からは出せない）"],
          ["基本の連続技", "{LIGHT} → {LIGHT} → {MEDIUM} → 前＋{SPECIAL}＋{MEDIUM}"],
          ["下段の連続技", "{DOWN} を押したまま {LIGHT} → {MEDIUM} → {HEAVY}"],
          ["空中コンボ", "{MEDIUM} → {DOWN}＋{SPECIAL}＋{HEAVY} → {JUMP} → {LIGHT} → {LIGHT} → {MEDIUM} → 必殺技"],
          ["ダウンする技", "倒れるまで少し当たり判定が残る。キャンセルや飛び道具なら続く"],
          ["コンボ補正", "1発ごとに10%下がる。投げのあとは−20%、キャンセル1回ごとに−10%"],
        ],
        tip: "体力バーの朱色は今減った分です。連続技の途中や最後に、ゲージの技も使えます（次のページ）。",
      },
      {
        title: "ゲージ",
        rows: [
          ["{MEDIUM}＋{HEAVY}", "キャンセル（0.5本）：いつでも動きを止める。停止中に押した方向へ勢いがつく"],
          ["{SPECIAL}＋{LIGHT}＋{MEDIUM}", "1ゲージ技：打ち終わるまで無敵。連続技の締めや切り返しに。必殺技からも出せる"],
          ["{SPECIAL}＋{MEDIUM}＋{HEAVY}", "3ゲージ技：6秒間、少し遅れて同じ動きをする影が付く"],
          ["{LIGHT}＋{MEDIUM}＋{HEAVY}", "バースト（2本）：やられ中・投げられ中・ダウン中に吹き飛ばす。ガードできる"],
          ["{SPECIAL}＋ガード", "ゲージガード：押している間ゲージが減る。相手と大きく離れ、削られない"],
          ["ゲージの溜まり方", "攻撃を当てる・受ける・防ぐ・前に出ると溜まる。最大3本。下がり続けると減る"],
        ],
        tip: "1ゲージ技を受けている間と、相手に影が付いている間は、バーストを出せません。",
      },
      // 4ボタンのキャラは技が多いので、通常技と必殺技の2ページ
      ...CHAR_IDS.flatMap((id) =>
        CHARACTERS[id].buttons === 4
          ? [{ title: `${CHARACTERS[id].name}：通常技`, char: id, part: "normal" }, { title: `${CHARACTERS[id].name}：必殺技`, char: id, part: "special" }, { title: "空中必殺技", char: id, part: "air" }]
          : [{ title: CHARACTERS[id].name, char: id }]
      ),
      {
        title: "便利なキー",
        rows: [
          ["Esc", "一時停止（音量・資料を見る・キャラ選択・タイトルへ）"],
          ["M", "音のオン／オフ（どの画面でも）"],
          ["H", "当たり判定と、押しているキーなどを表示"],
          ["3", "相手を練習相手に（押すたびに動きが変わる）"],
          ["4", "練習相手からCPUにもどす"],
        ],
        tip: "3・4 は あなた VS CPU とトレーニングで使えます。試合の操作に割り当てたキーでは働きません。",
      },
      { title: "キーの変更", keys: true },
    ];

    // キャラのページの説明（技の表の下に出す）
    const CHAR_TIPS = {
      kagetsu: "リーチの長い剣士。飛刃で牽制し、跳んできたら昇り斬り。前2回でステップ。ゲージ技の月影斬は出だし10F無敵で、暗転前からガードしていないと防げない。",
      rin: "速い拳法家。突進拳は押してためて離す（最大ためで飛び道具をすり抜け、ガードされても+1）。前2回でダッシュ。練気は6秒間すべての攻撃がキャンセルできる。",
      genma: "術で戦う悪役。異空間弾は離れた所に開く門から出て、空中でも撃てる。前2回でワープ。ジャンプの頂上から押し続けると浮く。冥府球はガードされても押し続ける。",
      gou: "体力1300の投げの大男。張り手はリーチが長い。大張り手は1発だけ攻撃を受け止める（踏ん張り）。岩落とし・つかみ上げ・大地落としは投げ抜けできない。",
      kage: "隠しキャラ。S＋O を押している間は地面の影に潜り（3F目から無敵・左右に動けて相手もすり抜ける）、O を離すと朧月、S を離すと攻撃せずに出る。投げの影縛りはダメージなしで立ち眩み（18F有利で連続技へ）。分身は6秒、相手をはさんだ鏡写しの位置で同じ行動をする（ダメージ半分）。分身がいる間に I＋O で入れ替え（ガード中は不可）。",
      mukuro: "体力700のゾンビ。O で頭を転がし（下段）、相手の後ろに置く。頭が外れたら O で噛みつき（頭1つ分だけ飛ぶ。ガードされて+10）、S＋O で跳ね戻り（どちらも本人は止まらない）、I は中段の振り下ろし。自分が頭に重なると拾う。前2回の這い寄りは後ろでガード。大口は頭が離れていれば攻撃を受けている間も出せる。",
    };
    // 技の表に並べる順番と、出し方
    const MOVE_ORDER = [
      ["standLight", "{LIGHT}"],
      ["standHeavy", "{HEAVY}"],
      ["crouchLight", "{DOWN}＋{LIGHT}"],
      ["crouchHeavy", "{DOWN}＋{HEAVY}"],
      ["airLight", "空中 {LIGHT}"],
      ["airHeavy", "空中 {HEAVY}"],
      ["special", "{SPECIAL}"],
      ["airSpecial", "空中 {SPECIAL}"],
      ["crouchSpecial", "{DOWN}＋{SPECIAL}"],
      ["airCrouchSpecial", "空中 {DOWN}＋{SPECIAL}"],
      ["throw", "{LIGHT}＋{HEAVY}"],
      ["headlessHeavy", "頭なし {HEAVY}"],
      ["headBite", "頭なし {SPECIAL}"],
      ["headHop", "頭なし {DOWN}＋{SPECIAL}"],
      ["super", "{HEAVY}＋{SPECIAL}"],
    ];
    const MOVE_ORDER4 = [
      ["standLight", "{LIGHT}"],
      ["standMedium", "{MEDIUM}"],
      ["standHeavy", "{HEAVY}"],
      ["crouchLight", "{DOWN}＋{LIGHT}"],
      ["crouchMedium", "{DOWN}＋{MEDIUM}"],
      ["crouchHeavy", "{DOWN}＋{HEAVY}"],
      ["airLight", "空中 {LIGHT}"],
      ["airMedium", "空中 {MEDIUM}"],
      ["airHeavy", "空中 {HEAVY}"],
      ["throw", "{LIGHT}＋{MEDIUM}"],
      ["super1", "{SPECIAL}＋{LIGHT}＋{MEDIUM}"],
      ["super3", "{SPECIAL}＋{MEDIUM}＋{HEAVY}"],
    ];
    const SPECIAL_ORDER4 = [["neutral", ""], ["forward", "前＋"], ["down", "{DOWN}＋"], ["back", "後ろ＋"]].flatMap(([dir, how]) =>
      [["Light", "{LIGHT}"], ["Medium", "{MEDIUM}"], ["Heavy", "{HEAVY}"]].map(([power, key]) => [dir, power, `${how}{SPECIAL}＋${key}`])
    );
    // 4ボタンのキャラの技の役割（ひとこと）
    const MOVE_ROLE = {
      soma: {
        standLight: "近くの最速", standMedium: "牽制と連続技", standHeavy: "長い一発", crouchLight: "最速の下段", crouchMedium: "長い下段", crouchHeavy: "ダウンさせる下段",
        airLight: "速い。中・強にも", airMedium: "上の相手を落とす", airHeavy: "飛び込み", throw: "ガードを崩す", super1: "無敵。締めと切り返し", super3: "遅れて動く影が付く",
        shotLight: "遅い球について行く", shotMedium: "ふつうの速さ", shotHeavy: "速い球で刺す",
        rushLight: "防がれても有利", rushMedium: "当てて端へ運ぶ", rushHeavy: "当てて入れ替わる",
        riseLight: "無敵。最速", riseMedium: "無敵。遠めの跳び", riseHeavy: "無敵。空中コンボへ",
        airShotLight: "急な角度で下へ", airShotMedium: "45度くらい", airShotHeavy: "浅い角度で遠くへ",
        airRushLight: "すり抜けて裏へ", airRushMedium: "真横に突進・運ぶ", airRushHeavy: "斜め下へ飛び込む",
        airRiseLight: "無敵。最速", airRiseMedium: "無敵。前へ伸びる", airRiseHeavy: "無敵。高く昇る",
        feintLight: "下がって下段", feintMedium: "球をすり抜ける", feintHeavy: "中段で崩す",
      },
      gou4: {
        standLight: "弱なのに長い", standMedium: "近くの連続技", standHeavy: "1発受け止める", crouchLight: "最速の下段", crouchMedium: "長めの下段", crouchHeavy: "ダウンさせる下段",
        airLight: "速い。弱へ2発", airMedium: "上の相手を落とす", airHeavy: "飛び込み", throw: "広めに掴む", super1: "無敵。連続技から掴む", super3: "投げが強くなる",
        grabLight: "近くを速く掴む", grabMedium: "ふつうの距離", grabHeavy: "踏み込んで遠くまで",
        rushLight: "球をすり抜ける", rushMedium: "当てて端へ運ぶ", rushHeavy: "1発受け止める",
        liftLight: "近い跳びを掴む", liftMedium: "遠めの跳びを掴む", liftHeavy: "高い所を掴む",
        stompLight: "地震で崩す", stompMedium: "地震でダウン", stompHeavy: "ガードできない",
        airGrabLight: "空中の相手を掴む", airGrabMedium: "空中の相手を掴む", airGrabHeavy: "広く掴む",
        airDiveLight: "真下へ落ちる", airDiveMedium: "斜め前へ落ちる", airDiveHeavy: "遠くへ落ちる",
      },
      genma4: {
        standLight: "近くの最速", standMedium: "門から伸びる腕", standHeavy: "長い一発", crouchLight: "最速の下段", crouchMedium: "遠くまで届く下段", crouchHeavy: "ダウンさせる下段",
        airLight: "速い。浮いて何度も", airMedium: "上の相手を落とす", airHeavy: "飛び込み", throw: "ガードを崩す", super1: "無敵。押し続ける球", super3: "門が開いて球が出続ける",
        orbLight: "近くの門から遅い球", orbMedium: "相手を追う球", orbHeavy: "遠くの門から速い球",
        walkLight: "相手の前に現れる", walkMedium: "相手の裏に現れる", walkHeavy: "真上から落ちる（中段）",
        pillarLight: "無敵。最速の対空", pillarMedium: "無敵。離れた所に柱", pillarHeavy: "無敵。縛って叩きつける",
        trapLight: "近くに罠", trapMedium: "中くらいの所に罠", trapHeavy: "遠くに罠",
        airOrbLight: "真下へ近い角度", airOrbMedium: "斜め下へ", airOrbHeavy: "浅い角度で遠くへ",
        airWalkLight: "前へ消えて現れる", airWalkMedium: "上へ消えて現れる", airWalkHeavy: "相手の真上へ",
        airDropLight: "真下の地面へ", airDropMedium: "前の地面へ", airDropHeavy: "後ろの地面へ",
      },
    };
    // キャラごとのページの説明（なければソウマのもの）
    const PAGE_TIPS4_CHAR = {
      genma4: {
        normal: "体力800の術使い。影手と足元の門は離れた所に門を開いて届く。ジャンプの頂上から押し続けると浮き、浮いている間は空中攻撃と空中の必殺技を何度でも出せる。前2回でワープ。",
        special: "異空間弾は離れた所に開く門から出る。影渡りは消えて相手の前・裏・真上に現れる。闇柱は出だし無敵で、極は相手を縛って持ち上げ、叩きつける。呪縛陣は地面に罠を置き、踏んだ相手を縛る（1つまで）。",
        air: "空中異空間弾は斜め下へ撃つ。空渡りは消えて前・上・相手の真上へ。影落としは地面へ現れる。百鬼門は発動中、ゲンマが倒れていても門が開き続けて球が出る。",
      },
      gou4: {
        normal: "体力1300の投げの大男。張り手はリーチが長いが、腕にも攻撃が当たる。大張り手は出だしに1発だけ攻撃を受け止める（踏ん張り）。投げは掴める距離が広く、ダメージも大きい。",
        special: "岩落としとつかみ上げは、ガードも投げ抜けもできないが、のけぞっている相手は掴めない。四股踏みの小・中は地上の相手に画面のどこでも当たる（跳んでいれば当たらない）。四股踏み・大はガードできない。",
        air: "1回のジャンプで1回。方向なしと後ろは、空中の相手を掴んで一緒に落ちる空岩落とし。前と下は急降下の岩落。",
      },
    };
    const PAGE_TIPS4 = {
      normal: "つなぎ○の技は、当たるかガードされたら必殺技や強い方の通常技へつながる。空G＝空中ガードできるか。空中HIT＝跳んでいる相手に当てたときの落ち方。",
      special: "天衝掌はどれも、出だしから当たり始めまで無敵。極が当たったら、ジャンプで追いかけて空中コンボ。退き払い・霞抜け・落雷踵は、退く間やられる範囲が後ろ半分になる。",
      air: "1回のジャンプで1回。空中の弱・中が当たったあとにも出せる。空渡りは攻撃しないが、相手をすり抜けて終わると相手の方を向き、続けて空中攻撃を出せる。",
    };
    const counterLabel = (c) => (!c ? "−" : c.adv ? `有利+${c.adv}` : c.crumple ? "よろけ" : c.float ? "浮かせる" : c.down ? "長いダウン" : "−");
    const GUARD_LABEL = { mid: "上下どちらでも", high: "中段（立ち）", low: "下段（しゃがみ）", air: "立ちガード" };
    const adv = (v) => (v === undefined || v === null ? "−" : v === "down" ? "ダウン" : v === "launch" ? "浮かせ" : v > 0 ? `+${v}` : String(v));

    // 4ボタンのキャラの技の表。part＝"normal"（通常技と投げ）・"special"（必殺技）・"air"（空中の必殺技）
    function drawCharPage4(id, part, top) {
      const c = CHARACTERS[id];
      const x = 40;
      const w = C.STAGE_WIDTH - 80;
      const normal = part === "normal";
      seal(x + 18, top + 16, 28, CHAR_SEAL[id] || "影");
      text(c.name, x + 42, top + 17, 24, PAPER, "left", "bold", true);
      text(`体力 ${c.health}　${CHAR_NOTE[id] || ""}`, x + 42 + 24 * c.name.length + 12, top + 18, 13, "#ffd8a0", "left", "normal");
      const cols = [
        { label: "出し方", x: x + 8, align: "left" },
        { label: "技", x: x + 140, align: "left" },
        { label: "発生", x: x + 292, align: "right" },
        { label: "硬直", x: x + 346, align: "right" },
        { label: "当てて", x: x + 400, align: "right" },
        { label: "防がれて", x: x + 460, align: "right" },
        { label: "ダメージ", x: x + 520, align: "right" },
        { label: normal ? "つなぎ" : "防ぎ方", x: x + 550, align: "center" },
        { label: "空G", x: x + 592, align: "center" },
        { label: "空中HIT", x: x + 640, align: "center" },
        { label: "カウンター", x: x + 702, align: "center" },
        { label: "役割", x: x + 744, align: "left" },
      ];
      const ty = top + 44;
      inkPanel(x, ty, w, 24, 0.85);
      cols.forEach((col) => text(col.label, col.x, ty + 12, 11, "#ffcf6b", col.align, "bold"));
      const rowH = 24;
      const rows = normal
        ? MOVE_ORDER4
        : part === "air"
          ? SPECIAL_ORDER4.filter(([dir]) => dir !== "back").map(([dir, power, how]) => [c.airSpecials[c.specials[dir]] + power, how])
          : SPECIAL_ORDER4.map(([dir, power, how]) => [c.specials[dir] + power, how]);
      let y = ty + 26;
      rows.forEach(([key, how], r) => {
        const m = c.moves[key];
        // 必殺技は3つずつ（弱中強）で、下地の濃さを変える
        const isSuper = m.kind === "super";
        ctx.fillStyle = isSuper ? "rgba(196, 44, 30, 0.35)" : !normal && Math.floor(r / 3) % 2 ? "rgba(70, 30, 24, 0.6)" : "rgba(12, 6, 10, 0.55)";
        ctx.fillRect(x, y, w, rowH - 2);
        const cy = y + rowH / 2 - 1;
        keyLine(how, x + 8, cy, 11);
        const isThrow = m.kind === "throw" || !m.damage; // 投げと、攻撃しない技（空渡り）
        const chain = isSuper ? `${m.cost}本` : m.airChain ? "○" : key === "airMedium" ? "必殺" : key.startsWith("air") || isThrow ? "−" : m.noCancel ? "×" : "○";
        const vals = [
          m.name,
          m.echo ? "−" : `${m.startup}F`,
          m.echo ? "−" : m.airTotal ? `計${m.airTotal}F` : m.recovery === null ? (m.landingLag ? `着地${m.landingLag}F` : "着地") : `${m.recovery}F`,
          isThrow ? "−" : adv(m.hitAdv),
          isThrow ? "−" : adv(m.blockAdv),
          m.damage ? String(m.damage) : "−",
          normal ? chain : isThrow ? "−" : { mid: "上下", low: "下段", high: "中段", air: "立ち" }[m.guard],
          isThrow ? "−" : m.airBlock === false ? "×" : "○",
          isThrow ? "−" : m.airHit === "stand" ? "立ち" : "ダウン",
          counterLabel(m.counter),
          (MOVE_ROLE[id] || {})[key] || "",
        ];
        vals.forEach((v, k) => {
          const col = cols[k + 1];
          let color = "rgba(243,234,216,0.9)";
          if ((k === 3 || k === 4) && /^[+]/.test(v)) color = "#8fe08a";
          if (((k === 3 || k === 4) && /^-/.test(v)) || v === "×") color = "#ff9a7a";
          if (k === 10) color = "#ffd8a0";
          text(v, col.x, cy, k === 0 ? 13 : k === 10 ? 11 : 12, color, col.align, k === 0 ? "bold" : "normal", k === 0);
        });
        y += rowH;
      });
      wrapText((PAGE_TIPS4_CHAR[id] || PAGE_TIPS4)[part], x + 4, y + 18, w - 8, 13, "#ffd8a0", 19);
    }

    function drawCharPage(id, top) {
      const c = CHARACTERS[id];
      const x = 40;
      const w = C.STAGE_WIDTH - 80;
      seal(x + 18, top + 16, 28, CHAR_SEAL[id] || "影");
      text(c.name, x + 42, top + 17, 24, PAPER, "left", "bold", true);
      text(`体力 ${c.health}　${CHAR_NOTE[id] || ""}`, x + 42 + 24 * c.name.length + 12, top + 18, 13, "#ffd8a0", "left", "normal");
      // 列：出し方・技・発生・持続・硬直・当てて・ガードされて・ダメージ・防ぎ方
      const cols = [
        { label: "出し方", x: x + 8, align: "left" },
        { label: "技", x: x + 150, align: "left" },
        { label: "発生", x: x + 350, align: "right" },
        { label: "持続", x: x + 405, align: "right" },
        { label: "硬直", x: x + 470, align: "right" },
        { label: "当てて", x: x + 545, align: "right" },
        { label: "ガードされて", x: x + 640, align: "right" },
        { label: "ダメージ", x: x + 715, align: "right" },
        { label: "防ぎ方", x: x + 735, align: "left" },
      ];
      const ty = top + 44;
      inkPanel(x, ty, w, 24, 0.85);
      cols.forEach((col) => text(col.label, col.x, ty + 12, 12, "#ffcf6b", col.align, "bold"));
      const rowH = 23;
      let y = ty + 26;
      MOVE_ORDER.forEach(([key, how]) => {
        const m = c.moves[key];
        if (!m) return;
        ctx.fillStyle = key === "super" ? "rgba(196, 44, 30, 0.35)" : "rgba(12, 6, 10, 0.55)";
        ctx.fillRect(x, y, w, rowH - 2);
        const cy = y + rowH / 2 - 1;
        keyLine(how, x + 8, cy, 11);
        const isThrow = m.kind === "throw";
        const name = m.name + (key === "super" ? "（ゲージ技）" : "");
        const vals = [
          name,
          (m.buff || m.clone || m.echo) ? "−" : `${m.startup}F`,
          (m.buff || m.clone || m.echo) || m.projectile ? "−" : `${m.active}F`,
          m.recovery === null ? "着地まで" : `${m.recovery}F`,
          isThrow || (m.buff || m.clone || m.echo) ? "−" : adv(m.hitAdv),
          isThrow || (m.buff || m.clone || m.echo) ? "−" : adv(m.blockAdv),
          m.damage ? String(m.damage) : "−",
          isThrow ? (m.noTech ? "投げ抜け不可" : "投げ抜け") : (m.buff || m.clone || m.echo) ? "−" : GUARD_LABEL[m.guard] || "",
        ];
        vals.forEach((v, k) => {
          const col = cols[k + 1];
          let color = "rgba(243,234,216,0.9)";
          if ((k === 4 || k === 5) && /^[+]/.test(v)) color = "#8fe08a";
          if ((k === 4 || k === 5) && /^-/.test(v)) color = "#ff9a7a";
          text(v, col.x, cy, k === 0 ? 13 : 12, color, col.align, k === 0 ? "bold" : "normal", k === 0);
        });
        y += rowH;
      });
      wrapText(CHAR_TIPS[id] || "", x + 4, y + 16, w - 8, 13, "#ffd8a0", 19);
    }

    function drawKeysPage(top) {
      keyColumns(top + 8, 32, 3, (a, r, x, y, w, h) => {
        inkPanel(x, y, w, h, 0.55);
        keyRow(a, x, y, w, h, PAPER, false, 0);
      });
      const w = 420;
      const by = top + 8 + 14 + (KC.ACTIONS.length - KC.BASIC) * 35 + 8;
      menuRow((C.STAGE_WIDTH - w) / 2, by, w, 38, true);
      text("Enter：キーを変える", C.STAGE_WIDTH / 2, by + 20, 18, PAPER, "center", "bold", true);
    }

    // 資料のページ。隠しキャラのページは解禁してから出す
    let unlocked = false;
    const libraryPages = () => LIBRARY_PAGES.filter((pg) => !pg.char || (SF.characters.roster.active.includes(pg.char) && (!CHARACTERS[pg.char].hidden || unlocked)));

    function drawLibrary(page, tick) {
      drawBackground();
      dim(0.75);
      heading("資料", 30, 26);
      // ページの見出し（いま見ているページを朱で）
      const pages = libraryPages();
      setFont(13, "bold", true);
      const widths = pages.map((pg) => ctx.measureText(pg.title).width + 20);
      const total = widths.reduce((a, b) => a + b, 0) + (pages.length - 1) * 4;
      let tx = (C.STAGE_WIDTH - total) / 2;
      pages.forEach((pg, k) => {
        const sel = k === page;
        ctx.fillStyle = sel ? SHU : "rgba(12, 6, 10, 0.65)";
        ctx.fillRect(tx, 56, widths[k], 24);
        text(pg.title, tx + widths[k] / 2, 69, 13, sel ? PAPER : "rgba(243,234,216,0.55)", "center", "bold", true);
        tx += widths[k] + 4;
      });
      const pg = pages[page];
      if (pg.part) drawCharPage4(pg.char, pg.part, 92);
      else if (pg.char) drawCharPage(pg.char, 92);
      else if (pg.keys) drawKeysPage(92);
      else {
        const x = 90;
        const w = C.STAGE_WIDTH - 180;
        const rowH = 40;
        pg.rows.forEach(([keys, desc], r) => {
          const y = 100 + r * (rowH + 4);
          inkPanel(x, y, w, rowH, 0.55);
          if (/\{/.test(keys)) keyLine(keys, x + 14, y + rowH / 2, 15);
          else text(keys, x + 14, y + rowH / 2, 15, "#ffcf6b", "left", "bold");
          keyLine(desc, x + 230, y + rowH / 2, 14);
        });
        if (pg.tip) {
          const y = 100 + pg.rows.length * (rowH + 4) + 12;
          seal(x + 12, y + 14, 22, "要");
          text(pg.tip, x + 32, y + 14, 14, "#ffd8a0", "left", "normal");
        }
      }
      // 左右の矢印
      const pulse = 0.5 + 0.5 * Math.sin(tick / 10);
      text("◀", 20, 290, 20, `rgba(243,234,216,${0.3 + 0.5 * pulse})`);
      text("▶", C.STAGE_WIDTH - 20, 290, 20, `rgba(243,234,216,${0.3 + 0.5 * pulse})`);
      hint(`←→：ページ（${page + 1} / ${pages.length}）　Esc：もどる`);
      ctx.textAlign = "left";
    }

    // 試合の上に出す小さなメニュー（一時停止・試合終了）
    function drawOverlay(o) {
      const w = 320;
      const itemH = 40;
      const h = o.items.length * (itemH + 4) + 12;
      const x = (C.STAGE_WIDTH - w) / 2;
      let y;
      if (o.kind === "pause") {
        dim(0.6);
        heading("一時停止", 150, 40);
        y = 196;
      } else {
        y = C.GROUND_Y - h + 30; // 決着の文字の下
      }
      inkPanel(x - 16, y, w + 32, h, 0.75);
      o.items.forEach((item, i) => {
        const iy = y + 8 + i * (itemH + 4);
        const sel = i === o.cursor;
        if (sel) menuRow(x, iy, w, itemH, true);
        text(item, C.STAGE_WIDTH / 2, iy + itemH / 2 + 1, 20, sel ? PAPER : "rgba(243,234,216,0.6)", "center", "bold", true);
      });
      ctx.textAlign = "left";
    }

    return {
      draw(state, info) {
        drawBackground();
        // ゲージ技を出した瞬間（暗転）：背景を暗くして、出した側を前に描く
        if (state.superFreeze > 0) {
          ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.65, state.superFreeze * 0.05)})`;
          ctx.fillRect(0, 0, C.STAGE_WIDTH, C.STAGE_HEIGHT);
        }
        // キャンセルで止まっている間：少しだけ暗くして、使った側の勢いの向きを矢印で出す
        if (state.cancelFreeze > 0) {
          ctx.fillStyle = `rgba(6, 14, 34, ${Math.min(0.4, state.cancelFreeze * 0.06)})`;
          ctx.fillRect(0, 0, C.STAGE_WIDTH, C.STAGE_HEIGHT);
        }
        const order = state.superFreeze > 0 && state.superOwner >= 0 ? [1 - state.superOwner, state.superOwner] : [0, 1];
        // 影重ね（ソウマ）の影：本人より先に、透けて描く。立ち止まっているときも見えるように、少し後ろへずらす（当たる場所は変わらない）
        order.forEach((i) => {
          const e = state.fighters[i].echo;
          const c = e && e.now;
          if (!c) return;
          const back = 14 * Math.max(0, c.move ? 1 - c.moveFrame / 4 : 1);
          ctx.save();
          ctx.translate(-c.facing * back, 0);
          ctx.globalAlpha = e.timer < 60 && e.timer % 8 < 4 ? 0.2 : 0.5; // 消える前は点滅
          drawFighter(c, i, state);
          ctx.restore();
        });
        // 分身（カゲ）は本人より先に、少し透けて描く
        order.forEach((i) => {
          const c = state.fighters[i].clone;
          if (!c) return;
          ctx.save();
          ctx.globalAlpha = c.timer < 60 && c.timer % 8 < 4 ? 0.3 : 0.6; // 消える前は点滅
          drawFighter(c, i, state);
          ctx.restore();
          // 画面の外にいる分身は、画面の端に向きの印（三角）を出す
          const cx = c.x / C.SCALE;
          if (cx < 0 || cx > C.STAGE_WIDTH) {
            const other = state.fighters[1 - i];
            const accent = i === 1 && other.charId === c.charId ? ACCENT_MIRROR[c.charId] : ACCENT[c.charId];
            const edge = cx < 0 ? 6 : C.STAGE_WIDTH - 6;
            const dir = cx < 0 ? -1 : 1;
            const y = c.y / C.SCALE - 90;
            ctx.save();
            ctx.globalAlpha = 0.75;
            ctx.fillStyle = accent;
            ctx.beginPath();
            ctx.moveTo(edge, y);
            ctx.lineTo(edge - dir * 16, y - 12);
            ctx.lineTo(edge - dir * 16, y + 12);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
        });
        order.forEach((i) => drawFighter(state.fighters[i], i, state));
        drawDizzy(state);
        drawHeads(state);
        drawProjectiles(state);
        if (info.showBoxes) drawBoxes(state);
        drawEffects(state);
        drawCancelAim(state);
        drawHud(state, info.sideLabels);
        state.fighters.forEach((f, i) => drawGauge(state, f, i));
        drawCombo(state);
        drawMessages(state);
        drawDebug(state, info);
        if (info.overlay) drawOverlay(info.overlay);
      },
      drawMenu,
      drawKeyConfig,
      drawLibrary,
      libraryPageCount: () => libraryPages().length,
      TITLE_KAGE_BOX,
      // 隠しキャラ（カゲ）を解禁したか（資料のページに出すか）
      setUnlocked(v) {
        unlocked = !!v;
      },
      setBindings(b) {
        bindings = Object.assign({}, b);
      },
    };
  }

  SF.renderer = { createRenderer, POSE_LABEL };
})(globalThis);

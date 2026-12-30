// 動画の中身（場面の並び）。書き方は studio.js の先頭。
// 用語はプロジェクトの決まり：A・B・C＝弱・中・強、S＝必殺技、方向はテンキー（右向き基準）、J＝空中、T＝投げ、RC・1G・3G・BU・GG。
(function (root) {
  const SF = root.SF;
  const S = SF.constants.SCALE;
  const G = SF.game;
  const { track, comboTrack, notation } = SF.studio;
  const { CHARACTERS } = SF.characters;
  const sec = (s) => Math.round(s * 60);

  // 2人の立ち位置（ピクセル）。gap＝間の距離、mid＝真ん中
  const place = (gap, mid = 480) => (st) => {
    st.fighters[0].x = Math.round((mid - gap / 2) * S);
    st.fighters[1].x = Math.round((mid + gap / 2) * S);
  };
  const full = (st, i = 0) => (st.fighters[i].gauge = G.gaugeMax(st.fighters[i]));
  const card = (frames, c) => ({ card: c, frames });

  // ある技を出す場面（相手は立っているだけ）。chain は画面に出す書き方の並び
  function show(chars, gap, items, o = {}) {
    const p1 = track(items);
    return {
      chars,
      p1,
      p2: o.p2 || null,
      ...o,
      setup: (st) => {
        place(gap, o.mid)(st);
        if (o.gauge) full(st);
        if (o.setup) o.setup(st);
      },
      frames: o.frames || p1.length_ + sec(o.tail === undefined ? 1.2 : o.tail),
    };
  }

  // ---- 操作チュートリアル ----
  function tutorial() {
    const VS = ["soma", "soma"];
    const list = [];
    list.push(
      card(sec(4.5), {
        kicker: "DUSK DUEL ver 0.17.0",
        title: "操作チュートリアル",
        sub: "ボタンと方向の書き方",
        lines: ["弱・中・強攻撃＝A・B・C　必殺技＝S", "方向はテンキーの配置（右向きのとき）", "7 8 9 ／ 4 5 6 ／ 1 2 3 　（6＝前、4＝後ろ、2＝下、8＝上、5＝何も押さない）"],
      }),
      card(sec(5), {
        title: "キーの割り当て（初めの設定）",
        lines: ["攻撃　A＝Uキー　B＝Iキー　C＝Oキー　S（必殺技）＝Pキー", "移動　左右＝A・Dキー　しゃがみ＝Sキー　ジャンプ＝スペース", "左のキャラが右を向いているとき、Dキーが 6（前）", "「資料」と「キーの変更」は、タイトル画面や一時停止（Esc）から"],
      }),
    );

    // 1. 動き
    list.push(
      show(VS, 300, [["6", 50], ["w", 20], ["4", 50]], { title: "歩く　6・4", sub: "相手のほうへ 6、離れるほうへ 4", chain: ["6", "4"], chainNow: (t) => (t < 60 ? 0 : 1) }),
      show(VS, 320, [["66", 3], ["w", 40], ["44", 3], ["w", 10]], { title: "ステップ　66・44", sub: ["前を2回で前ステップ、後ろを2回でバックステップ", "バックステップの下がり始めは攻撃が当たらない"], chain: ["66", "44"], chainNow: (t) => (t < 43 ? 0 : 1) }),
      show(VS, 320, [["8", 6], ["w", 50], ["9", 6], ["w", 50], ["7", 6], ["w", 50]], {
        title: "ジャンプ　8・9・7",
        sub: ["8＝垂直、9＝前、7＝後ろ。押してから3Fは地上にいる（踏み切り）", "踏み切りの間は、地上の攻撃と投げが当たる"],
        chain: ["8", "9", "7"],
        chainNow: (t) => (t < 56 ? 0 : t < 112 ? 1 : 2),
        tail: 0.6,
      }),
      show(VS, 320, [["2", 60]], { title: "しゃがむ　2", sub: "しゃがんでいる間は、しゃがみの技が出る", chain: ["2"], tail: 0.5 }),
    );

    // 2. ガード
    const guard = (p1, p2, o) => show(VS, o.gap || 90, p1, { p2: track(p2), history2: true, nameOf: 1, ...o });
    list.push(
      guard([["4", 80]], [["w", 20], "B", ["w", 40]], { gap: 60, title: "立ちガード　4", sub: "相手と反対（4）を押すとガード", chain: ["4"], frames: sec(1.6) }),
      guard([["1", 80]], [["w", 20], "B2", ["w", 40]], { gap: 60, title: "しゃがみガード　1", sub: "下段（しゃがみ攻撃）は、しゃがみガードでしか防げない", chain: ["1"], frames: sec(1.6) }),
      guard([["4", 90]], [["w", 10], "SC4", ["w", 60]], { gap: 75, title: "中段は立ちガード", sub: ["SC4（落雷踵）は中段。しゃがみガードでは防げない", "空中攻撃も立ちガードで防ぐ"], chain: ["4"], frames: sec(1.9) }),
      guard([["8", 4], ["4", 60]], [["w", 10], "A", ["w", 50]], { gap: 70, title: "空中ガード", sub: "跳んでいる間も 4 でガードできる（防げない技もある）", chain: ["8", "4"], chainNow: (t) => (t < 4 ? 0 : 1), frames: sec(1.6) }),
    );

    // 3. 通常技
    list.push(
      show(VS, 75, [["A", 1], ["w", 30], ["B", 1], ["w", 36], ["C", 1], ["w", 50]], {
        title: "立ちの通常技　A・B・C",
        sub: "強いほど遠くまで届いて痛いが、出るのが遅い",
        chain: ["A", "B", "C"],
        marks: [0, 31, 68],
        tail: 0.4,
      }),
      show(VS, 75, [["A2", 1], ["2", 30], ["B2", 1], ["2", 36], ["C2", 1], ["w", 60]], {
        title: "しゃがみの通常技　A2・B2・C2",
        sub: "2 を押しながら攻撃。下段（しゃがみガードでしか防げない）。C2 はダウン",
        chain: ["A2", "B2", "C2"],
        marks: [0, 31, 68],
        tail: 0.4,
      }),
      show(VS, 160, [["8", 4], ["w", 8], "A", ["w", 50], ["8", 4], ["w", 8], "B", ["w", 50], ["9", 4], ["w", 16], "C", ["w", 40]], {
        title: "空中の通常技　JA・JB・JC",
        sub: "ジャンプ中に攻撃。JA＝速い、JB＝上に強い、JC＝飛び込み",
        chain: ["JA", "JB", "JC"],
        marks: [0, 63, 126],
        tail: 0.6,
      }),
    );

    // 4. 必殺技
    list.push(
      show(VS, 320, [["SA5", 1], ["w", 95], ["SC5", 1], ["w", 60]], { title: "必殺技　S＋A・B・C", sub: ["S を押しながら A・B・C。ボタンで強さが変わる", "SA5＝遅い球、SC5＝速い球（ソウマの環気）"], chain: ["SA5", "SC5"], marks: [0, 96], tail: 0.8 }),
      show(VS, 150, [["SB6", 1], ["w", 70]], { title: "方向で種類が変わる　SB6", sub: "6（前）＋S＋B。ソウマは踏み込んで肘（踏雷肘）", chain: ["SB6"], marks: [0], tail: 0.5 }),
      show(VS, 220, [["w", 26], ["SA2", 1], ["w", 70]], { title: "SA2", sub: "2（下）＋S＋A。ソウマは無敵の対空（天衝掌）", p2: track([["9", 4], ["w", 60]]), history2: true, chain: ["SA2"], marks: [26], tail: 0.3 }),
      show(VS, 120, [["SC4", 1], ["w", 70]], { title: "SC4", sub: "4（後ろ）＋S＋C。ソウマは中段のかかと落とし（落雷踵）", chain: ["SC4"], marks: [0], tail: 0.5 }),
      show(VS, 260, [["9", 4], ["w", 14], "SB5", ["w", 60]], { title: "空中の必殺技　JSB5", sub: "ジャンプ中も出る。ふつうは1回のジャンプで1回", chain: ["9", "JSB5"], marks: [0, 18], tail: 0.5 }),
    );

    // 5. 投げ
    list.push(
      show(VS, 56, ["T", ["w", 100]], { title: "投げ　T（A＋B）", sub: ["A と B を同時に押す。ガードしている相手も掴める", "4 を押しながらだと後ろへ投げる（T4）"], chain: ["T"], marks: [0], tail: 0.5 }),
      show(VS, 56, [["w", 6], "T", ["w", 60]], {
        title: "投げ抜け",
        sub: "掴まれてから8F以内に、同じ T を押すと抜けられる",
        p2: track(["T", ["w", 70]]),
        history2: true,
        chain: ["T抜け"],
        marks: [6],
        tail: 0.5,
      }),
    );

    // 6. つなぎとカウンター
    list.push(
      show(VS, 62, [["A", 1], ["w", 9], ["A", 1], ["w", 10], ["B", 1], ["w", 13], ["SB6", 1], ["w", 70]], {
        title: "つなぎ　A > A > B > SB6",
        sub: ["当たるかガードされたら、強い方の通常技へつながる（A は2回まで）", "A と B からは必殺技へつながる。C からは出せない"],
        chain: ["A", "A", "B", "SB6"],
        marks: [0, 10, 21, 35],
        tail: 0.4,
      }),
      show(VS, 85, [["w", 2], ["B", 1], ["w", 80]], {
        title: "カウンターヒット（CH）",
        sub: ["相手の技の出始めに当てると CH。ダメージ1.2倍と、技ごとの効果がつく", "相手の C が出る前に、こちらの B が当たった"],
        p2: track(["C", ["w", 60]]),
        history2: true,
        chain: ["B"],
        marks: [2],
        tail: 0.3,
      }),
    );

    // 7. ゲージ
    list.push(
      card(sec(5.5), {
        title: "ゲージ（最大3本）",
        lines: ["攻撃を当てる・受ける・防ぐ・前に出ると溜まる。下がり続けると減る", "RC（キャンセル）＝1本　1G＝1本　3G＝3本　BU（バースト）＝2本", "GG（ゲージガード）＝押している間だけ少しずつ減る"],
      }),
      show(VS, 62, [["B", 1], ["w", 13], ["RC6", 20], ["w", 2], ["B", 1], ["w", 13], ["SB6", 1], ["w", 70]], {
        title: "RC（キャンセル）　B＋C",
        sub: ["技・ステップ・ジャンプなど、自分の動きを止めてすぐ動ける（1本）", "止まっている間に押した方向へ滑る。RC6＝前へ"],
        chain: ["B", "RC6", "B", "SB6"],
        marks: [0, 14, 36, 50],
        gauge: true,
        tail: 0.3,
      }),
      show(VS, 62, [["A", 1], ["w", 10], ["B", 1], ["w", 12], ["1G", 1], ["w", 120]], {
        title: "1G（1ゲージ技）　S＋A＋B",
        sub: ["キャラごとの大技（1本）。連続技の締めや切り返しに", "ソウマの 1G（重環掌）は打ち終わるまで無敵"],
        chain: ["A", "B", "1G"],
        marks: [0, 11, 24],
        gauge: true,
        tail: 0.2,
      }),
      show(VS, 120, [["3G", 1], ["w", 50], ["6", 20], ["A", 1], ["w", 10], ["B", 1], ["w", 13], ["SB6", 1], ["w", 70]], {
        title: "3G（3ゲージ技）　S＋B＋C",
        sub: "キャラごとに違う。ソウマは6秒間、少し遅れて同じ動きをする影が付く",
        chain: ["3G", "A", "B", "SB6"],
        marks: [0, 71, 82, 96],
        gauge: true,
        tail: 0.2,
      }),
      show(VS, 62, [["w", 30], ["BU", 1], ["w", 80]], {
        title: "BU（バースト）　A＋B＋C",
        sub: ["攻撃を受けている間・掴まれている間・ダウン中に出せる（2本）", "相手を吹き飛ばして、連続技から抜け出す"],
        p2: track([["A", 1], ["w", 9], ["A", 1], ["w", 10], ["B", 1], ["w", 13], ["SB6", 1], ["w", 60]]),
        setup: (st) => full(st, 0),
        history2: true,
        chain: ["BU"],
        marks: [30],
        tail: 0.2,
      }),
      show(VS, 70, [["S+4", 100]], {
        title: "GG（ゲージガード）　S＋4",
        sub: "S を押しながらガード。ふつうより大きく離れ、削られない",
        p2: track([["w", 10], ["SA6", 1], ["w", 24], ["B", 1], ["w", 20], ["SA6", 1], ["w", 30]]),
        gauge: true,
        history2: true,
        nameOf: 1,
        chain: ["S+4"],
        marks: [0],
        tail: 0.2,
      }),
    );

    list.push(
      card(sec(5), {
        title: "あとはトレーニングで",
        lines: ["技の数字は「資料」で見られます（一時停止の Esc からも）", "次の動画：キャラ紹介と、入門・最難関のコンボ"],
      }),
    );
    return list;
  }

  // ---- キャラ紹介とコンボ ----
  // 技の役割（ゲームの「資料」と同じ言葉）
  const ROLE = {
    soma: {
      shotLight: "遅い球について行く", shotMedium: "ふつうの速さ", shotHeavy: "速い球で刺す",
      rushLight: "防がれても有利", rushMedium: "当てて端へ運ぶ", rushHeavy: "当てて入れ替わる",
      riseLight: "無敵。最速の対空", riseMedium: "無敵。遠めの跳びを落とす", riseHeavy: "無敵。高く浮かせて空中コンボへ",
      feintLight: "下がって下段", feintMedium: "球をすり抜ける", feintHeavy: "中段で崩す",
      airShotLight: "急な角度で下へ", airShotMedium: "45度くらい", airShotHeavy: "浅い角度で遠くへ",
      airRushLight: "攻撃せずにすり抜けて裏へ", airRushMedium: "真横に突進・運ぶ", airRushHeavy: "斜め下へ飛び込む",
      airRiseLight: "無敵。最速", airRiseMedium: "無敵。前へ伸びる", airRiseHeavy: "無敵。高く昇る",
      throw: "120ダメージ。T4 なら後ろへ", super1: "打ち終わるまで無敵。締めと切り返し", super3: "6秒間、少し遅れて同じ動きをする影が付く",
    },
    gou4: {
      grabLight: "近くを速く掴む", grabMedium: "ふつうの距離", grabHeavy: "踏み込んで遠くまで",
      rushLight: "球をすり抜ける", rushMedium: "当てて端へ運ぶ", rushHeavy: "1発受け止める",
      liftLight: "近い跳びを掴む", liftMedium: "遠めの跳びを掴む", liftHeavy: "高い所を掴む",
      stompLight: "地震で崩す（地上ならどこでも当たる）", stompMedium: "地震でダウン", stompHeavy: "ガードできない。跳べば当たらない",
      airGrabLight: "空中の相手を掴む", airGrabMedium: "空中の相手を掴む", airGrabHeavy: "広く掴む",
      airDiveLight: "真下へ落ちる", airDiveMedium: "斜め前へ落ちる", airDiveHeavy: "遠くへ落ちる",
      throw: "150ダメージ。掴める距離が広い", super1: "掴むまで無敵。のけぞっている相手も掴むので連続技の締めに", super3: "6秒間、投げが伸びて投げ抜けされない。66 が速くなる",
    },
    genma4: {
      orbLight: "近くの門から遅い球", orbMedium: "相手を追う球", orbHeavy: "遠くの門から速い球",
      walkLight: "相手の前に現れる", walkMedium: "相手の裏に現れる", walkHeavy: "真上から落ちる（中段）",
      pillarLight: "無敵（空中の攻撃に）。最速の対空", pillarMedium: "離れた所に柱", pillarHeavy: "縛って持ち上げ、叩きつける",
      trapLight: "近くに罠", trapMedium: "中くらいの所に罠", trapHeavy: "遠くに罠",
      airOrbLight: "真下へ近い角度", airOrbMedium: "斜め下へ", airOrbHeavy: "浅い角度で遠くへ",
      airWalkLight: "前へ消えて現れる", airWalkMedium: "上へ消えて現れる", airWalkHeavy: "相手の真上へ",
      airDropLight: "真下の地面へ", airDropMedium: "前の地面へ", airDropHeavy: "後ろの地面へ",
      throw: "120ダメージ", super1: "出だし無敵。8回当たる大きな球を押し出す", super3: "6秒間、あちこちに門が開いて球が飛ぶ",
    },
  };
  const INFO = {
    soma: { lines: ["体力 1000。飛び道具・踏み込み・対空がそろった標準型の体術使い", "まずはこのキャラで、全部の操作を覚えるのがおすすめ"] },
    gou4: { lines: ["体力 1300。飛び道具はなく、投げが4種類ある投げの大男", "SA5・SA2 は、ガードも投げ抜けもできない投げ。1G も投げ抜けできない", "そのかわり、のけぞっている相手は掴めない（1G は掴める）"] },
    genma4: { lines: ["体力 800。離れた所に門を開いて戦う術使い", "66 は前ワープ。ジャンプの頂上で 8 を押し続けると浮く", "浮いている間は、空中攻撃と空中の必殺技を何度でも出せる"] },
  };
  const DIR_NAME = { 5: "方向なし", 6: "6（前）", 2: "2（下）", 4: "4（後ろ）" };
  const POWER = { A: "Light", B: "Medium", C: "Heavy" };
  // 書き方（SA5・JSB6・T・1G）から、技のキー（shotLight など）
  function moveKey(char, spec) {
    const ch = CHARACTERS[char];
    if (spec === "T") return "throw";
    if (spec === "1G") return "super1";
    const m = /^(J?)S([ABC])([5624])$/.exec(spec);
    const kind = ch.specials[{ 5: "neutral", 6: "forward", 2: "down", 4: "back" }[m[3]]];
    return (m[1] ? ch.airSpecials[kind] : kind) + POWER[m[2]];
  }
  // 技の見本の場面（置き方は pick.js が探したもの）
  function moveScene(char, d, o = {}) {
    const key = moveKey(char, d.spec);
    const m = CHARACTERS[char].moves[key];
    const p1 = track(d.p1);
    const press = d.p1.slice(0, -1).reduce((n, it) => n + (Array.isArray(it) ? it[1] : 1), 0) - (d.spec.startsWith("J") ? 0 : 0);
    const chain = d.spec.startsWith("J") ? [d.p1[0][0], d.spec] : [d.spec];
    const marks = d.spec.startsWith("J") ? [0, d.p1[0][1] + d.p1[1][1]] : [d.p1[0][1]];
    const end = Math.max(d.hit >= 0 ? d.hit + (m.kind === "throw" ? 100 : 55) : 0, marks[marks.length - 1] + 55);
    return {
      chars: [char, "soma"],
      setup: (st) => {
        place(d.gap)(st);
        full(st);
      },
      p1,
      p2: d.p2 && d.p2.length ? track(d.p2) : null,
      frames: Math.min(o.max || 150, end),
      title: `${d.spec}　${m.name}`,
      sub: o.sub || ROLE[char][key] || "",
      chain,
      marks,
      history: false,
      log: `${char} ${d.spec}`,
      ...o,
    };
  }

  // コンボの場面。c は pick.js が選んだもの
  function comboScene(char, c, o = {}) {
    const setup = { chars: [char, char], starter: c.starter, place: c.place, gauge: c.bars === "echo" ? 0 : c.bars * G.GAUGE_FULL, echo: c.bars === "echo" };
    const steps = c.steps;
    // 空中の技か（書き方の J を付けるため）。本当に出た技の名前（コンボ探しの names）で決める
    const moves = CHARACTERS[char].moves;
    const air = (name) => name.startsWith("空中") || Object.keys(moves).some((k) => k.startsWith("air") && moves[k].name === name);
    const chain = steps.map((s, i) => notation(s.act, /^(n|c|s)/.test(s.act) && air(c.names[i] || "")));
    const s0 = SF.combo.starterOf(setup);
    const last = steps[steps.length - 1].t;
    let begun = false;
    return {
      make: () => {
        begun = false;
        return SF.combo.start(setup);
      },
      p1: comboTrack(steps),
      p2: (t, f, st) => {
        const d = st.fighters[1];
        if (d.combo > 0 || d.pose === G.POSE.THROWN) begun = true;
        return !begun && s0.def ? s0.def(t) : 0;
      },
      frames: last + 130,
      chain,
      marks: steps.map((s) => s.t),
      log: `${char} ${c.kind} ${c.starter} ${c.damage}`,
      ...o,
    };
  }
  const barsLabel = (b) => (b === 0 ? "ゲージなし" : `ゲージ${b}本`);

  function character(char) {
    return (data) => {
      const ch = CHARACTERS[char];
      const mv = data.moves[char];
      const list = [];
      list.push(card(sec(6), { kicker: "DUSK DUEL ver 0.17.0　キャラ紹介", title: ch.name, sub: "必殺技と、入門・最難関のコンボ", lines: INFO[char].lines }));
      // 地上の必殺技
      for (const d of ["5", "6", "2", "4"]) {
        const kind = ch.specials[{ 5: "neutral", 6: "forward", 2: "down", 4: "back" }[d]];
        list.push(card(sec(2.2), { title: `${DIR_NAME[d]}＋S`, sub: `${ch.moves[kind + "Light"].name.split("・")[0]}（S${"A"}${d}・SB${d}・SC${d}）` }));
        for (const b of ["A", "B", "C"]) list.push(moveScene(char, mv[`S${b}${d}`]));
      }
      // 空中の必殺技
      const airDirs = char === "gou4" ? ["5", "6"] : ["5", "6", "2"]; // ゴウの JS2 は JS6 と同じ
      list.push(card(sec(2.2), { title: "空中の必殺技", sub: "ジャンプ中に S。ふつうは1回のジャンプで1回", lines: char === "gou4" ? ["ゴウは JS4 が JS5 と、JS2 が JS6 と同じ技"] : char === "genma4" ? ["JS4 は JS5 と同じ技"] : ["JS4 は JS5 と同じ技"] }));
      for (const d of airDirs) for (const b of ["A", "B", "C"]) list.push(moveScene(char, mv[`JS${b}${d}`]));
      // 投げとゲージ技
      list.push(card(sec(2.2), { title: "投げとゲージ技", sub: "T＝A＋B　1G＝S＋A＋B　3G＝S＋B＋C" }));
      list.push(moveScene(char, mv.T), moveScene(char, mv["1G"], { max: 200 }));
      list.push(...(EXTRA[char] || (() => []))());
      // コンボ
      const cs = data.combos[char];
      if (cs) {
        list.push(card(sec(3), { title: "入門コンボ", sub: "押すタイミングの幅が広い、まず覚えたいもの", lines: ["幅＝そこを何フレームずらしてもつながるか（1F＝1/60秒）"] }));
        cs.intro.forEach((c, i) => {
          const sub = [`${c.starter === "any" ? "相手の大きな隙への反撃" : c.starterLabel + "から"}・${barsLabel(c.bars)}・${c.hits}ヒット ${c.damage}ダメージ`, `いちばん狭い所でも幅 ${c.window}F`];
          list.push(comboScene(char, c, { title: `入門 ${i + 1}`, sub }));
          list.push(comboScene(char, c, { title: `入門 ${i + 1}（ゆっくり）`, sub, slow: 2 }));
        });
        const tight = cs.hard.some((c) => c.window <= 2);
        list.push(card(sec(3), { title: "最難関コンボ", sub: "コンボ探しが見つけた、いちばんダメージの大きいもの", lines: [tight ? "押すタイミングの幅が 1〜2F の所がある。人にはほぼ無理なものも" : `幅はどれも ${Math.min(...cs.hard.map((c) => c.window))}F 以上。難しいのは、始めの当て方と手順を覚えること`] }));
        cs.hard.forEach((c, i) => {
          const sub = [`${c.starter === "any" ? "相手の大きな隙への反撃" : c.starterLabel + "から"}・${barsLabel(c.bars)}・${c.place === "corner" ? "画面端" : "画面中央"}・${c.hits}ヒット ${c.damage}ダメージ`, `入力 ${c.steps.length}個・いちばん狭い所は幅 ${c.window}F`];
          list.push(comboScene(char, c, { title: `最難関 ${i + 1}`, sub }));
          // 短いものだけ、もう一度ゆっくり（長いものは2倍にすると長すぎる）
          if (c.steps[c.steps.length - 1].t < 420) list.push(comboScene(char, c, { title: `最難関 ${i + 1}（ゆっくり）`, sub, slow: 2 }));
        });
      }
      list.push(card(sec(3.5), { title: ch.name, sub: "コンボの数字は ver 0.17.0 のもの", lines: ["技の数字はゲームの「資料」で見られます"] }));
      return list;
    };
  }

  // キャラだけの場面（3G と、動きの特徴）
  const EXTRA = {
    soma: () => [
      show(["soma", "soma"], 110, [["3G", 1], ["w", 40], ["6", 16], ["A", 1], ["w", 10], ["B", 1], ["w", 13], ["SB6", 1], ["w", 70]], {
        title: "3G　影重ね", sub: ROLE.soma.super3, chain: ["3G", "A", "B", "SB6"], marks: [0, 57, 68, 82], gauge: true, history: false, tail: 0.2,
      }),
    ],
    gou4: () => [
      show(["gou4", "soma"], 130, [["3G", 1], ["w", 40], ["66", 3], ["w", 8], ["T", 1], ["w", 90]], {
        title: "3G　金剛", sub: ROLE.gou4.super3, chain: ["3G", "66", "T"], marks: [0, 41, 52], gauge: true, history: false, tail: 0.2,
      }),
      show(["gou4", "soma"], 100, [["w", 4], ["SC4", 1], ["w", 70]], {
        title: "SC4 はガードできない", sub: "相手がガードしていても当たる。見てから 44 か跳べば避けられる", p2: track([["4", 90]]), chain: ["SC4"], marks: [4], history: false, tail: 0.2,
      }),
    ],
    genma4: () => [
      show(["genma4", "soma"], 120, [["3G", 1], ["w", 200]], { title: "3G　百鬼門", sub: ROLE.genma4.super3, chain: ["3G"], marks: [0], gauge: true, history: false, tail: 0 }),
      show(["genma4", "soma"], 380, [["66", 3], ["w", 50], ["44", 3], ["w", 30]], { title: "66　前ワープ", sub: "消えて前に現れる。消えている間は何も当たらない", chain: ["66", "44"], marks: [0, 53], history: false, tail: 0.3 }),
      show(["genma4", "soma"], 160, [["8", 22], ["8+A", 1], ["8", 16], ["8+A", 1], ["8", 16], ["8+SA5", 1], ["8", 40]], {
        title: "浮遊", sub: "ジャンプの頂上で 8 を押し続けると浮く。空中の技を何度でも出せる", chain: ["8（押し続ける）", "JA", "JA", "JSA5"], marks: [0, 22, 39, 56], history: false, tail: 0.6,
      }),
    ],
  };

  SF.videos = { tutorial, soma: character("soma"), gou4: character("gou4"), genma4: character("genma4") };
  SF.videoKit = { place, full, card, show, sec };
})(globalThis);

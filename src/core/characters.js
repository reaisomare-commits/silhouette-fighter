// キャラごとの数値をまとめた表。調整するときはこのファイルだけ書き換えればよい。
// 速さや高さはピクセル（1フレームあたり）で書き、計算するときに整数（×100）に直す。
(function (root) {
  const SF = (root.SF = root.SF || {});

  const CHARACTERS = {
    kagetsu: {
      name: "カゲツ",
      // 体の大きさ（ピクセル）
      width: 56, // 体の幅（ぶつかり判定にも使う）
      height: 170, // 立っているときの高さ
      crouchHeight: 105, // しゃがんでいるときの高さ
      // 歩き（1フレームに何ピクセル進むか）
      walkForward: 2.75, // 相手に向かって歩く
      walkBack: 2.2, // 下がる（立ちガードしながら）
      // ジャンプ
      // ver 0.9.0 で鋭くした（低く速く、前に大きく進む。飛び道具を見てから跳び込めるように）
      jumpVelocity: 14.4, // 跳んだ瞬間の上向きの速さ
      jumpForward: 4.4, // 斜めジャンプの横の速さ
      gravity: 0.8, // 毎フレーム下向きに加わる速さ
      // → 高さ約130ピクセル、滞空約36フレーム（0.6秒）。前ジャンプで約160ピクセル進む
      landingLag: 3, // 着地してから動けない時間（フレーム）
      // 前を素早く2回：ステップ（決まった距離だけ踏み込む）
      forwardDash: {
        type: "step",
        frames: 16, // 動いている時間（フレーム）
        speed: 5.75, // 1フレームに進むピクセル → 約92ピクセル
        recovery: 5, // 止まってから動けるまで（フレーム）
      },
      // 後ろを素早く2回：バックステップ
      // 後ろを素早く2回：バックステップ。下がっている間は投げられない。
      // 初めの invincible フレームは攻撃も当たらない（無敵）。止まり際（recovery）に攻撃や投げを受けるとダメージが増える
      backDash: { frames: 14, speed: 5.2, recovery: 12, invincible: 8 }, // 約73ピクセル下がる
      health: 1000, // 体力
      // 技の表。時間はフレーム（1F＝1/60秒）。
      //   startup: 発生（ボタンを押したフレームを1として、何F目に当たり始めるか）
      //   active: 当たる時間の長さ（F）
      //   recovery: 硬直（当たる時間が終わってから動けるまで）。空中攻撃は null＝着地まで
      //   hitAdv / blockAdv: 硬直差（当たった／ガードされたあと、攻めた側が何F先に動けるか）。"down" はダウンさせる
      //     空中攻撃は「攻めた側が着地して着地硬直が終わったとき」から数え、下りの低い所（着地の airHitLow フレーム前より下）で
      //     当てたときの値。それより高い所で当てると、そのフレーム数だけ有利が減る（ジャンプして最速で出しても連続技にならない）
      //   damage: ダメージ
      //   guard: "mid"＝立ち・しゃがみどちらでも防げる、"low"＝しゃがみガードだけ、"high"＝立ちガードだけ（地上の中段技）、"air"＝立ちガードだけ（空中攻撃）
      //   hitbox: 当たる範囲（ピクセル）。x は体の中心から前へ、y は足元から上へ（マイナスは足元より下）
      //   push: 当たったときに相手を押し返す距離（ピクセル）。ガードされたときは自分がこの距離だけ下がる
      //   kind: "normal"＝通常技、"special"＝必殺技（ガードされても削りダメージ）、"throw"＝投げ（ガードできない）
      //   projectile: 飛び道具の大きさと速さ（ピクセル）。spawnX は体の中心から前へ、y は足元から上へ（飛び道具の中心）。
      //     fall は1フレームに下へ進む速さ（斜め下に飛ぶ）、portal: true なら出た所に門を描く。
      //     homing があれば、相手の体の真ん中の高さに向かって上下の速さを1フレームに turn ずつ変える（上下の速さは max まで）
      //   lunge: 技の途中で前に進む（from〜to フレーム目に、1フレーム speed ピクセル）
      //   noCancel: true なら当たっても必殺技キャンセルできない
      //   charge: ボタンを押している間ためて、離すと出る技（max フレームまで。ためた分 lunge の速さが speedPerFrame ずつ増える）。
      //     full は最大までためたときだけの性質（projectileInvincible: 飛び道具をすり抜ける、blockAdv: ガードされたときの硬直差）
      //   hurtExtend: 技を出している間に伸びるやられる範囲（書かなければ hitbox と同じ）。
      //     当たる時間はこの範囲まで、発生前と硬直中はその半分の長さまで伸びる
      //   投げの hitbox は掴める範囲。recovery は空振りしたときの硬直
      //   ゲージ技（super）：ゲージが満タンのとき 強＋必殺技の同時押し（I＋O）で出る。出すとゲージを全部使い、画面が一瞬止まる（暗転）
      //     invincible: 出してから何フレーム目まで攻撃も投げも飛び道具も当たらないか（無敵）
      //     guardBeforeFreeze: true なら、暗転する前からガード（後ろ）を押していた相手しかガードできない
      //     buff: 当たる技ではなく、出すと buff.frames フレームの間、強くなる（cancelAll: すべての攻撃が、当たるかガードされたら別の攻撃でキャンセルできる）
      //     projectile.multi: 何回も当たる飛び道具（hits 回まで、interval フレームごと）。最後の1発より前は hitAdv をこちらの値にする。
      //       当たってもガードされても消えずに進み、相手を push ピクセルずつ押していく（ガードしている相手も押し出す）。
      //       空中の相手に当たったら、上向きに airLift（1フレームのピクセル）だけ浮かせて球と同じ速さで運ぶので、空中でも最後まで当たり続ける
      // 1回の連続技で弱攻撃（U）を何回までつなげられるか（そのあと I や必殺技につなげられる）
      lightChainMax: 1,
      moves: {
        standLight: { name: "柄打ち", startup: 6, active: 2, recovery: 10, hitAdv: 3, blockAdv: 1, damage: 40, guard: "mid", hitbox: { x1: 15, x2: 78, y1: 75, y2: 135 }, push: 18 },
        standHeavy: { name: "大振り斬り", startup: 12, active: 3, recovery: 24, hitAdv: 2, blockAdv: -8, damage: 100, guard: "mid", hitbox: { x1: 25, x2: 150, y1: 55, y2: 120 }, push: 28 },
        crouchLight: { name: "足元突き", startup: 7, active: 2, recovery: 11, hitAdv: 2, blockAdv: 0, damage: 35, guard: "low", hitbox: { x1: 20, x2: 112, y1: 0, y2: 40 }, push: 18 },
        crouchHeavy: { name: "足払い斬り", startup: 14, active: 3, recovery: 24, hitAdv: "down", blockAdv: -10, damage: 90, guard: "low", hitbox: { x1: 20, x2: 132, y1: 0, y2: 35 }, push: 24, noCancel: true },
        airLight: { name: "空中攻撃（弱）", startup: 7, active: 6, recovery: null, hitAdv: 10, blockAdv: 3, damage: 35, guard: "air", hitbox: { x1: 0, x2: 72, y1: -15, y2: 55 }, push: 10 },
        airHeavy: { name: "空中攻撃（強）", startup: 11, active: 6, recovery: null, hitAdv: 14, blockAdv: 4, damage: 85, guard: "air", hitbox: { x1: -5, x2: 95, y1: -25, y2: 50 }, push: 14 },
        // 飛刃：飛び道具。画面に1つまで。硬直差は目の前で当てたときの値（離れて当てるほど攻めた側が有利）
        special: { name: "飛刃", kind: "special", startup: 16, active: 1, recovery: 25, hitAdv: 4, blockAdv: -8, damage: 80, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 70, y1: 60, y2: 120 }, push: 14, projectile: { speed: 7, width: 44, height: 30, spawnX: 50, y: 75 } },
        // 昇り斬り：対空。頭の上まで届く。外すと大きな隙
        // 上に伸びるやられる範囲は頭の高さまで（上から来る相手に負けにくい）
        crouchSpecial: { name: "昇り斬り", kind: "special", startup: 8, active: 5, recovery: 35, hitAdv: "down", blockAdv: -25, damage: 100, guard: "mid", hitbox: { x1: 0, x2: 85, y1: 40, y2: 240 }, hurtExtend: { x1: 0, x2: 70, y1: 40, y2: 170 }, push: 20 },
        // 投げ：空振りすると、同じくらいの発生の柄打ち（硬直10F）よりずっと長く動けない
        throw: { name: "投げ", kind: "throw", startup: 5, active: 2, recovery: 22, damage: 100, hitbox: { x1: 0, x2: 55, y1: 0, y2: 160 } },
        // ゲージ技「月影斬」：画面の半分くらいを一瞬で駆け抜けて斬る。出だしは無敵（当たる時間の始めまで）なので切り返しにも使える。
        //   暗転する前からガードを押していないとガードできない。ガードされても −2 だけ
        super: { name: "月影斬", kind: "special", startup: 6, active: 12, recovery: 30, hitAdv: "down", blockAdv: -2, damage: 250, guard: "mid", hitbox: { x1: 0, x2: 105, y1: 30, y2: 150 }, push: 30, lunge: { from: 4, to: 17, speed: 17 }, invincible: 10, guardBeforeFreeze: true },
      },
    },
    rin: {
      name: "リン",
      width: 50,
      height: 135,
      crouchHeight: 85,
      walkForward: 4.15,
      walkBack: 3.2,
      // ジャンプはカゲツと同じ
      jumpVelocity: 14.4,
      jumpForward: 4.4,
      gravity: 0.8,
      // → 高さ約130ピクセル、滞空約36フレーム（0.6秒）
      landingLag: 3,
      // 前を素早く2回：ダッシュ（押している間ずっと走る）
      forwardDash: {
        type: "run",
        speed: 7.5, // 走る速さ（1フレームに進むピクセル）
        minFrames: 8, // すぐ離しても最低これだけは走る
        recovery: 6, // 離してから止まるまでのブレーキ（フレーム）
      },
      backDash: { frames: 12, speed: 5.75, recovery: 10, invincible: 8 }, // 約69ピクセル下がる
      health: 900,
      lightChainMax: 2, // リンはUを2回つないでからIにもつなげられる
      moves: {
        standLight: { name: "ジャブ", startup: 4, active: 2, recovery: 8, hitAdv: 4, blockAdv: 2, damage: 30, guard: "mid", hitbox: { x1: 15, x2: 68, y1: 70, y2: 112 }, push: 16 },
        // かかと落とし：中段（立ちガードでしか防げない）。足を高く振り上げてから落とすので遅く（18F）、見てから立ちガードできる。当たるとダウン
        standHeavy: { name: "かかと落とし", startup: 18, active: 3, recovery: 16, hitAdv: "down", blockAdv: -2, damage: 90, guard: "high", hitbox: { x1: 15, x2: 98, y1: 60, y2: 125 }, push: 26 },
        crouchLight: { name: "小足", startup: 4, active: 2, recovery: 9, hitAdv: 3, blockAdv: 1, damage: 25, guard: "low", hitbox: { x1: 15, x2: 78, y1: 0, y2: 30 }, push: 16 },
        crouchHeavy: { name: "足払い", startup: 10, active: 3, recovery: 20, hitAdv: "down", blockAdv: -8, damage: 70, guard: "low", hitbox: { x1: 15, x2: 98, y1: 0, y2: 30 }, push: 22, noCancel: true },
        airLight: { name: "空中攻撃（弱）", startup: 5, active: 6, recovery: null, hitAdv: 9, blockAdv: 2, damage: 25, guard: "air", hitbox: { x1: 0, x2: 58, y1: -15, y2: 50 }, push: 10 },
        airHeavy: { name: "空中攻撃（強）", startup: 9, active: 6, recovery: null, hitAdv: 12, blockAdv: 3, damage: 70, guard: "air", hitbox: { x1: -5, x2: 78, y1: -20, y2: 45 }, push: 14 },
        // 突進拳：素早く前に突っ込む。当たるとダウン。ガードされても少し不利なだけ
        //   ためる技：O を押している間は構えてため、離すと出る（発生は離してから数える）。
        //   ためたフレーム数×speedPerFrame だけ進む速さが増える（最大 max フレーム。ためなし約99px、最大約198px）
        //   最大までためると（full）：技が終わるまで飛び道具をすり抜ける（ふつうの攻撃は当たる）、ガードされたときの硬直差が blockAdv になる
        special: { name: "突進拳", kind: "special", startup: 10, active: 3, recovery: 24, hitAdv: "down", blockAdv: -2, damage: 80, guard: "mid", hitbox: { x1: 15, x2: 75, y1: 65, y2: 115 }, push: 24, lunge: { from: 2, to: 12, speed: 9 }, charge: { max: 30, speedPerFrame: 0.3, full: { projectileInvincible: true, blockAdv: 1 } } },
        // 跳び蹴り上げ：対空。ガードされたときに下がる距離（push）は小さい
        crouchSpecial: { name: "跳び蹴り上げ", kind: "special", startup: 6, active: 4, recovery: 36, hitAdv: "down", blockAdv: -28, damage: 85, guard: "mid", hitbox: { x1: -20, x2: 90, y1: 50, y2: 210 }, hurtExtend: { x1: -5, x2: 55, y1: 50, y2: 135 }, push: 8 },
        // 投げ：掴める範囲がカゲツより少し広い。空振りすると、同じくらいの発生のジャブ（硬直8F）よりずっと長く動けない
        throw: { name: "投げ", kind: "throw", startup: 5, active: 2, recovery: 21, damage: 130, hitbox: { x1: 0, x2: 65, y1: 0, y2: 130 } },
        // ゲージ技「練気」：6秒（360F）の間、すべての攻撃（足払いや必殺技も）が当たるかガードされたら別の攻撃でキャンセルできる
        //   構えはなく、暗転が終わったらすぐ動ける（出しかけの技やためは取り消す。startup などの数字は使わない）
        super: { name: "練気", kind: "special", startup: 1, active: 0, recovery: 20, hitAdv: 0, blockAdv: 0, damage: 0, guard: "mid", hitbox: null, push: 0, buff: { frames: 360, cancelAll: true } },
      },
    },
    // ゲンマ（幻魔）：体力が少ない悪役。ワープで消えて間合いを変え、空中で浮いて止まり、異空間の門から飛び道具を出す
    genma: {
      name: "ゲンマ",
      width: 50,
      height: 165,
      crouchHeight: 100,
      walkForward: 2.3,
      walkBack: 2.3,
      // カゲツ・リンより少しふわっと跳ぶ
      jumpVelocity: 13.4,
      jumpForward: 3.6,
      gravity: 0.65,
      // → 高さ約130ピクセル、滞空約40フレーム。前ジャンプで約145ピクセル進む
      landingLag: 4,
      // 浮遊：ジャンプの頂上を過ぎてからジャンプのキーを押し続けると、落ちずに浮いて止まる（1回のジャンプで1回）。
      //   frames: 浮いていられる最大のフレーム数、speed: 浮いている間に左右のキーで動く速さ（1フレームに何ピクセル）
      //   離すとそこから（そのときの横の速さのまま）落ち始め、もう浮けない
      //   hurtCut: 浮いている間は、やられる範囲の下側をこのピクセルだけ小さくする（衣のすそには当たらない）
      float: { frames: 40, speed: 2.5, hurtCut: 50 },
      // 前を素早く2回：ワープ（消えて、distance ピクセル先に現れる）。消えている frames の間は攻撃も投げも当たらない。
      // 相手をすり抜けて裏に回れる。recovery は現れてから動けるまで
      forwardDash: { type: "warp", frames: 12, distance: 190, recovery: 18 },
      // 後ろを素早く2回：後ろへワープ。現れたあとの recovery に攻撃や投げを受けると隙狩り（バックステップと同じ）
      backDash: { type: "warp", frames: 12, distance: 190, recovery: 20, invincible: 12 },
      health: 500,
      lightChainMax: 1,
      moves: {
        standLight: { name: "闇爪", startup: 5, active: 2, recovery: 10, hitAdv: 3, blockAdv: 1, damage: 50, guard: "mid", hitbox: { x1: 15, x2: 75, y1: 80, y2: 140 }, push: 16 },
        standHeavy: { name: "影の鎌", startup: 11, active: 4, recovery: 20, hitAdv: 2, blockAdv: -5, damage: 125, guard: "mid", hitbox: { x1: 20, x2: 130, y1: 60, y2: 120 }, push: 26 },
        crouchLight: { name: "影這い", startup: 6, active: 2, recovery: 10, hitAdv: 2, blockAdv: 0, damage: 45, guard: "low", hitbox: { x1: 15, x2: 90, y1: 0, y2: 35 }, push: 16 },
        crouchHeavy: { name: "闇溜まり", startup: 13, active: 4, recovery: 22, hitAdv: "down", blockAdv: -10, damage: 115, guard: "low", hitbox: { x1: 20, x2: 125, y1: 0, y2: 30 }, push: 22, noCancel: true },
        airLight: { name: "空中攻撃（弱）", startup: 6, active: 6, recovery: null, hitAdv: 9, blockAdv: 2, damage: 45, guard: "air", hitbox: { x1: 0, x2: 60, y1: -15, y2: 50 }, push: 10 },
        airHeavy: { name: "空中攻撃（強）", startup: 10, active: 6, recovery: null, hitAdv: 12, blockAdv: 3, damage: 110, guard: "air", hitbox: { x1: -5, x2: 85, y1: -20, y2: 45 }, push: 14 },
        // 異空間弾：少し先（spawnX）に開いた門から飛び道具が出て、相手の高さへ曲がっていく（ホーミング）。画面に1つまで（空中のものと合わせて）。
        //   homing.turnBack：出てから turnBackFrames フレームの間に、相手が門より内側（自分と門の間）にいたら、横の速さを1フレームに turnBack ずつ変えて
        //   向きを反対に変え、内側の相手に向かって飛ぶ（1回だけ）。
        //   vanishOnHit: true なら、ゲンマが攻撃を受けたら（のけぞり・空中やられ・掴まれ）弾は消える
        // 硬直差は門の目の前で当てたときの値
        special: { name: "異空間弾", kind: "special", startup: 20, active: 1, recovery: 22, hitAdv: 4, blockAdv: -6, damage: 105, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 45, y1: 80, y2: 130 }, push: 14, projectile: { speed: 5, width: 36, height: 36, spawnX: 220, y: 90, portal: true, vanishOnHit: true, homing: { turn: 0.25, max: 4, turnBack: 0.5, turnBackFrames: 6 } } },
        // 異空間弾（空中）：空中で O。前の門から斜め下へ飛び、相手の高さへ曲がっていく（fall＝はじめに1フレームに下へ進むピクセル）。1回のジャンプで空中攻撃とどちらか1回。
        // 硬直差は「自分が低い所で出して、すぐ着地したとき」の値
        airSpecial: { name: "異空間弾（空中）", kind: "special", startup: 12, active: 1, recovery: null, hitAdv: 6, blockAdv: 1, damage: 90, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 40, y2: 100 }, push: 10, projectile: { speed: 5, fall: 5, width: 32, height: 32, spawnX: 60, y: 40, portal: true, homing: { turn: 0.25, max: 5 } } },
        // 闇柱：対空。少し前の地面の門から、頭の上まで太い闇の柱が立つ（自分の少し後ろから前へ130pxまで）。柱は門から出るので、伸びるやられる範囲は小さい
        crouchSpecial: { name: "闇柱", kind: "special", startup: 9, active: 6, recovery: 22, hitAdv: "down", blockAdv: -14, damage: 120, guard: "mid", hitbox: { x1: -10, x2: 130, y1: 0, y2: 230 }, hurtExtend: { x1: 0, x2: 30, y1: 40, y2: 160 }, push: 16 },
        throw: { name: "闇引き", kind: "throw", startup: 5, active: 2, recovery: 22, damage: 135, hitbox: { x1: 0, x2: 55, y1: 0, y2: 160 } },
        // ゲージ技「冥府球」：目の前に大きな闇の球を出し、ゆっくり進ませる。当たると8回まで連続で当たり（最後の1発でダウン）、
        //   ガードされても消えずに、相手を押し出しながら連続でガードさせる。相手の飛び道具は消して進む
        //   1発40ダメージ（コンボ補正で 40＋36＋32＋28＋24＋20＋16＋12＝合計約210）
        super: { name: "冥府球", kind: "special", startup: 18, active: 1, recovery: 26, hitAdv: "down", blockAdv: -4, damage: 40, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 50, y1: 70, y2: 140 }, push: 40, projectile: { speed: 2.5, width: 120, height: 120, spawnX: 90, y: 85, portal: true, multi: { hits: 8, interval: 8, hitAdv: 0, push: 20, airLift: 3 } } },
      },
    },
    // ゴウ（剛）：投げの大男。体力が多くて大きいが遅い。近づけば、投げ抜けできないコマンド投げで一気に大ダメージを取る
    gou: {
      name: "ゴウ",
      width: 70,
      height: 185,
      crouchHeight: 120,
      walkForward: 1.95,
      walkBack: 1.6,
      // 低く重いジャンプ
      jumpVelocity: 13.6,
      jumpForward: 3.5,
      gravity: 0.8,
      // → 高さ約115ピクセル、滞空約34フレーム。前ジャンプで約120ピクセル進む
      landingLag: 5,
      // 前を素早く2回：踏み込み（約58ピクセル）。出だしの invincible フレームは攻撃も投げも当たらない（無敵）。
      //   踏み込んでいる間（projectileInvincible フレーム）はずっと飛び道具が当たらない（すり抜ける）
      forwardDash: { type: "step", frames: 14, speed: 4.15, recovery: 8, invincible: 10, projectileInvincible: 14 },
      backDash: { frames: 10, speed: 4.6, recovery: 14, invincible: 6 }, // 約46ピクセル下がる
      health: 1300,
      lightChainMax: 1,
      // 空振りでもキャンセルして出せる技：from の技（step＝踏み込み）の最中に to を出せる
      whiffCancel: { from: ["standLight", "crouchLight", "step"], to: "crouchHeavy" },
      // ゴウだけの性質：
      //   armor: 踏ん張り。from〜to フレーム目に攻撃を受けても、1発だけは技が止まらない（ダメージは受ける。ゲージ技は受け止められない）
      //   投げ（kind: "throw"）の noTech: true は投げ抜けできない投げ。掴んだら hold フレームかけて投げ、投げたあと finish フレーム動けない
      //   antiAir: true は空中の相手だけを掴む投げ（地上の相手は掴めない）。airInvincible: 出してからそのフレームまで、空中の相手の攻撃が当たらない
      //   projectileInvincible: 出してからそのフレームまで飛び道具が当たらない
      moves: {
        // 張り手：弱攻撃なのにリーチが長い（強攻撃なみ）。そのかわり腕のやられる範囲も同じだけ前に出るので、強攻撃を合わされると負ける。
        // 張り手・大張り手は当たる範囲の上側が低め（頭の上の相手には当たりにくい）。弱強の技は硬直が長く、ガードされると不利が大きい
        //   ver 0.9.0：硬直を短く（小回りが効く）、当たったら+5
        standLight: { name: "張り手", startup: 7, active: 3, recovery: 11, hitAdv: 5, blockAdv: -1, damage: 60, guard: "mid", hitbox: { x1: 20, x2: 125, y1: 95, y2: 135 }, hurtExtend: { x1: 0, x2: 125, y1: 95, y2: 150 }, push: 20 },
        // 大振りだが、出だしから発生の直前（発生の2F前）まで1発だけ攻撃を受け止める（踏ん張り）。当たる時間には踏ん張りがない
        standHeavy: { name: "大張り手", startup: 18, active: 4, recovery: 25, hitAdv: 3, blockAdv: -9, damage: 130, guard: "mid", hitbox: { x1: 25, x2: 125, y1: 80, y2: 140 }, push: 30, armor: { from: 1, to: 16 } },
        crouchLight: { name: "すね蹴り", startup: 8, active: 2, recovery: 15, hitAdv: 5, blockAdv: -4, damage: 50, guard: "low", hitbox: { x1: 20, x2: 100, y1: 0, y2: 35 }, push: 18 },
        // 四股踏み：足を高く振り上げて地面に叩きつけ、地面全体を揺らす。地面にいる相手には画面のどこにいても当たる（shockwave）。
        //   立ち・しゃがみどちらでもガードできる。空中の相手（跳んだ瞬間から）には当たらない。発生が遅いので見てから跳べる。
        //   張り手・すね蹴り（空振りでも）と踏み込みからキャンセルして出せる（whiffCancel）
        crouchHeavy: { name: "四股踏み", startup: 24, active: 4, recovery: 32, hitAdv: "down", blockAdv: -16, damage: 100, guard: "mid", hitbox: { x1: 10, x2: 125, y1: 0, y2: 25 }, shockwave: true, push: 24, noCancel: true },
        airLight: { name: "肘落とし", startup: 7, active: 6, recovery: null, hitAdv: 10, blockAdv: 2, damage: 50, guard: "air", hitbox: { x1: 0, x2: 68, y1: -15, y2: 55 }, push: 10 },
        // ボディプレス：体ごと落ちてくる。下向きに広い
        airHeavy: { name: "ボディプレス", startup: 10, active: 8, recovery: null, hitAdv: 13, blockAdv: 3, damage: 110, guard: "air", hitbox: { x1: -25, x2: 72, y1: -35, y2: 40 }, push: 14 },
        // 岩落とし：コマンド投げ。普通の投げより遠くから掴めて、投げ抜けできない。空振りすると大きな隙
        special: { name: "岩落とし", kind: "throw", noTech: true, startup: 8, active: 2, recovery: 40, damage: 200, hitbox: { x1: 0, x2: 85, y1: 0, y2: 175 }, hurtExtend: { x1: 0, x2: 50, y1: 70, y2: 150 }, hold: 24, finish: 28 },
        // つかみ上げ：対空投げ。頭の上の空中の相手だけを掴んで叩きつける。出だしは空中の相手の攻撃が当たらない
        crouchSpecial: { name: "つかみ上げ", kind: "throw", noTech: true, antiAir: true, startup: 5, active: 8, recovery: 30, damage: 150, hitbox: { x1: -20, x2: 90, y1: 110, y2: 300 }, hurtExtend: { x1: 0, x2: 40, y1: 110, y2: 200 }, airInvincible: 12, hold: 20, finish: 24 },
        // 投げ：掴める範囲が広め、ダメージも普通の投げより大きい
        throw: { name: "ベアハッグ", kind: "throw", startup: 5, active: 2, recovery: 24, damage: 160, hitbox: { x1: 0, x2: 65, y1: 0, y2: 175 } },
        // ゲージ技「大地落とし」：約250ピクセル先まで突進して掴み、高く跳んで叩きつける。ガードも投げ抜けもできない。
        //   出だし（invincible フレーム）は攻撃も投げも飛び道具も当たらない（無敵。暗転のあとに相手の技が重なっていても止まらない）。catchAfterFreeze: 暗転したときに地上にいた相手は、暗転のあとで跳んでも
        //   バックステップやワープをしても掴む（カゲツの月影斬と同じく、暗転を見てからでは対応できない）。
        //   暗転する前から跳んでいた相手や、届かない距離の相手には空振りして、大きな隙（70F）
        super: { name: "大地落とし", kind: "throw", noTech: true, catchAfterFreeze: true, startup: 3, active: 13, recovery: 70, damage: 320, hitbox: { x1: 0, x2: 70, y1: 0, y2: 180 }, lunge: { from: 2, to: 15, speed: 14 }, invincible: 16, projectileInvincible: 16, hold: 50, finish: 30 },
      },
    },
    // ムクロ（骸）：頭を外して転がし、離れた頭と体の2か所から攻めるゾンビ。体力が少なく歩きも遅いが、這い寄り（前ステップ）がとても長い。
    //   頭で攻撃をガードさせて有利を取り、中段（振り下ろし）・下段・投げの択で崩す
    mukuro: {
      name: "ムクロ",
      width: 58,
      height: 175,
      crouchHeight: 108,
      // 歩きはとても遅い（ゴウより遅い）
      walkForward: 1.8,
      walkBack: 1.5,
      jumpVelocity: 13.4,
      jumpForward: 3.6,
      gravity: 0.8,
      // → 高さ約112ピクセル。前ジャンプで約120ピクセル進む
      landingLag: 4,
      // 前を素早く2回：這い寄り（約160ピクセル）。guardCancel: 進んでいる間に後ろを押すと、その場で止まってガードになる
      forwardDash: { type: "step", frames: 20, speed: 8, recovery: 6, guardCancel: true },
      backDash: { frames: 12, speed: 5, recovery: 12, invincible: 6 }, // 約60ピクセル下がる
      health: 700,
      lightChainMax: 1,
      // 頭が外れているときの体：背が低く（頭の分）、少し速く歩ける。投げのダメージが減る
      headless: { height: 150, crouchHeight: 92, walkForward: 2.1, walkBack: 1.7, throwDamage: 110, throwName: "締めつけ" },
      // 頭（本体とは別に動く2体目）の数値（ピクセル・フレーム）
      //   size: 頭の大きさ（転がる頭の当たる範囲の一辺）／hurtSize: 離れた頭のやられる範囲の一辺（ver 0.11.7 で頭より大きく）
      //   rollSpeed / rollDistance: 頭転がしの速さと、何にも当たらなかったときに転がる距離
      //   behind / passBoost: 頭転がしが相手に当たる（ガードされる）と、passBoost 倍の速さで相手の足の下をすり抜け、背中からこの距離だけ後ろで止まる
      //   biteSpeed / biteRange / biteSize / biteRecover: 噛みつきの飛ぶ速さ・届く距離（ver 0.11.7 で頭1つ分）・当たる範囲の大きさ・噛んだあと動けない時間
      //   hopVelocity / hopDistance / hopSize / hopReach / hopRecover: 跳ね戻りの跳ぶ速さ・ムクロの方へ寄る距離・当たる範囲の大きさ・当たる範囲が頭の上に伸びる長さ・着地してから動けない時間
      //   stunFrames / knockback: 頭が攻撃を受けたら転がって動けない時間と、飛ばされる距離
      //   pickup: ムクロ本人の体の端から、これだけの距離に頭があれば拾う（体に戻る）
      head: { size: 30, hurtSize: 46, rollSpeed: 8, rollDistance: 300, behind: 10, passBoost: 2, biteSpeed: 14, biteRange: 30, biteSize: 40, biteRecover: 60, hopVelocity: 13, hopDistance: 100, hopSize: 56, hopReach: 80, hopRecover: 45, stunFrames: 180, knockback: 40, pickup: 12 },
      // ムクロだけの性質：
      //   headRoll / headBite / headHop: 発生のフレームに、頭が転がる・噛みつく・跳ね戻る（体の技は合図だけで、当たる範囲を持たない）
      //   頭の技の硬直差（hitAdv / blockAdv）は、ムクロ本人が動けるようになったときから数える（頭転がしは、頭が相手の後ろで止まったときから）
      //   headSuper: ゲージ技は頭から出る飛び道具（頭が離れていれば、本人が攻撃を受けている間も倒れている間も出せる）
      moves: {
        standLight: { name: "腐れ爪", startup: 6, active: 2, recovery: 10, hitAdv: 3, blockAdv: 1, damage: 45, guard: "mid", hitbox: { x1: 15, x2: 80, y1: 80, y2: 135 }, push: 16 },
        // 頭突き（頭が付いているときだけ）：低く構えた頭を、下から前へ振り上げる（しゃがんだ相手にも当たる）
        standHeavy: { name: "頭突き", startup: 13, active: 3, recovery: 22, hitAdv: 2, blockAdv: -7, damage: 110, guard: "mid", hitbox: { x1: 20, x2: 100, y1: 30, y2: 150 }, push: 26 },
        crouchLight: { name: "足元引っかき", startup: 7, active: 2, recovery: 11, hitAdv: 2, blockAdv: 0, damage: 40, guard: "low", hitbox: { x1: 15, x2: 95, y1: 0, y2: 35 }, push: 16 },
        crouchHeavy: { name: "屍転がし", startup: 14, active: 3, recovery: 24, hitAdv: "down", blockAdv: -11, damage: 100, guard: "low", hitbox: { x1: 20, x2: 125, y1: 0, y2: 30 }, push: 22, noCancel: true },
        airLight: { name: "空中攻撃（弱）", startup: 7, active: 6, recovery: null, hitAdv: 10, blockAdv: 3, damage: 35, guard: "air", hitbox: { x1: 0, x2: 70, y1: -15, y2: 55 }, push: 10 },
        airHeavy: { name: "空中攻撃（強）", startup: 11, active: 6, recovery: null, hitAdv: 14, blockAdv: 4, damage: 90, guard: "air", hitbox: { x1: -5, x2: 92, y1: -25, y2: 50 }, push: 14 },
        // 頭転がし（頭が付いているとき O）：頭を下手で地面に転がす。下段。当たってもガードされても、頭は相手をすり抜けて背中の後ろで止まる
        special: { name: "頭転がし", kind: "special", startup: 12, active: 1, recovery: 16, hitAdv: 12, blockAdv: 8, damage: 50, guard: "low", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 60, y2: 120 }, push: 0, headRoll: true },
        // 首伸ばし（頭が付いているとき S＋O）：首が上に伸びて噛みつく対空技
        crouchSpecial: { name: "首伸ばし", kind: "special", startup: 9, active: 5, recovery: 26, hitAdv: "down", blockAdv: -20, damage: 90, guard: "mid", hitbox: { x1: -10, x2: 60, y1: 120, y2: 265 }, hurtExtend: { x1: 0, x2: 40, y1: 120, y2: 230 }, push: 14 },
        // 投げ：噛みちぎり（頭が外れているときは締めつけ、ダメージは headless.throwDamage）
        throw: { name: "噛みちぎり", kind: "throw", startup: 5, active: 2, recovery: 22, damage: 125, hitbox: { x1: 0, x2: 55, y1: 0, y2: 160 } },
        // ---- 頭が外れているときの技 ----
        // 振り下ろし（I）：頭のない体で両腕を振り下ろす中段
        headlessHeavy: { name: "振り下ろし", startup: 14, active: 3, recovery: 20, hitAdv: 2, blockAdv: -6, damage: 90, guard: "high", hitbox: { x1: 15, x2: 100, y1: 60, y2: 150 }, push: 24 },
        // 噛みつき（O）：頭がいる所から相手に飛びかかって噛む。ガードさせて大きく有利
        headBite: { name: "噛みつき", kind: "special", startup: 3, active: 1, recovery: 8, hitAdv: 14, blockAdv: 10, damage: 60, guard: "mid", hitbox: null, push: 0, headBite: true },
        // 跳ね戻り（S＋O）：頭がその場で跳ねながらムクロの方へ寄る対空技（ver 0.11.7 で無敵をなくした）
        headHop: { name: "跳ね戻り", kind: "special", startup: 3, active: 1, recovery: 10, hitAdv: "down", blockAdv: 2, damage: 70, guard: "mid", hitbox: null, push: 0, headHop: true },
        // ゲージ技「大口」：頭が大きく膨らみ、床から天井まで届く大きな口で相手に向かって進み、6回噛みつく（ジャンプでかわせない）。
        //   頭が付いていれば体の前から、外れていれば頭のいる所から出る
        super: { name: "大口", kind: "special", startup: 1, active: 1, recovery: 30, hitAdv: "down", blockAdv: -12, damage: 52, guard: "mid", hitbox: null, push: 10, headSuper: true, projectile: { speed: 6, width: 110, height: 330, multi: { hits: 6, interval: 7, hitAdv: 0, push: 12, airLift: 2 } } },
      },
    },
    // カゲ（影）：隠しキャラ。タイトル画面で夕日が沈み切るまで待ち、真ん中に出てくる影をクリックすると使える。
    //   姿は完全なシルエット（黒よりうっすら明るい。同キャラ対戦の2Pは真っ白）。
    //   速い通常技、地面の影に潜って無敵で動き回る「影潜り」、投げから連続技につなぐ「影縛り」、
    //   ゲージ技は相手の後ろに出る分身（同じ行動をして、いつでも入れ替えられる）
    kage: {
      name: "カゲ",
      hidden: true, // 隠しキャラ（解禁するまでキャラ選択・資料に出ない）
      width: 54,
      height: 168,
      crouchHeight: 102,
      walkForward: 3.4,
      walkBack: 2.8,
      jumpVelocity: 14.8,
      jumpForward: 4.6,
      gravity: 0.85,
      // → 高さ約129ピクセル、滞空約35フレーム。前ジャンプで約160ピクセル進む
      landingLag: 3,
      // 前を素早く2回：影走り（約110ピクセル踏み込む）
      forwardDash: { type: "step", frames: 14, speed: 7.85, recovery: 4 },
      backDash: { frames: 12, speed: 5.4, recovery: 10, invincible: 10 }, // 約65ピクセル下がる。初めの10Fは無敵
      health: 1000,
      lightChainMax: 2, // 弱攻撃は1回の連続技で2回までつながる
      // 影潜り（S＋O を押している間）：地面の影に潜る。
      //   sink: 潜り始めの長さ（F）。invincibleFrom フレーム目から無敵（攻撃・投げ・飛び道具すべて当たらない）
      //   speed: 潜っている間に前後に動ける速さ（1Fのピクセル）。相手もすり抜ける
      //   maxFrames: 潜っていられる長さ（潜り終わってから。過ぎると自動で朧月）
      //   O を離すと朧月（crouchSpecial）で飛び出す。S を離すと攻撃せずに出る（emerge フレームのあいだ動けず、攻撃は当たる）
      shadowDive: { sink: 6, invincibleFrom: 3, speed: 4.5, maxFrames: 90, emerge: 8 },
      // 分身（ゲージ技）の数値
      //   frames: 分身がいる時間、damageRate: 分身の攻撃のダメージ（影の何%）、swapCooldown: 入れ替えたあと次に入れ替えられるまで（F）
      clone: { frames: 360, damageRate: 50, swapCooldown: 15 },
      // カゲだけの性質：
      //   emergeInvincible: 朧月を出してからそのフレームまで、攻撃も投げも飛び道具も当たらない（影から飛び出す間）
      //   dive: 空中から斜め下へ飛び込む技（1Fに前へ forward ピクセル・下へ fall ピクセル）。発生から着地まで当たり、着地すると landingLag フレーム動けない
      //   stagger: 投げで相手を立ち眩みにする（ダメージなし）。相手は stagger フレーム動けず、投げた側は finish フレームで動ける
      moves: {
        standLight: { name: "影突き", startup: 5, active: 2, recovery: 9, hitAdv: 3, blockAdv: 1, damage: 35, guard: "mid", hitbox: { x1: 15, x2: 72, y1: 80, y2: 128 }, push: 16 },
        standHeavy: { name: "影薙ぎ", startup: 11, active: 3, recovery: 20, hitAdv: 3, blockAdv: -5, damage: 95, guard: "mid", hitbox: { x1: 20, x2: 132, y1: 60, y2: 122 }, push: 26 },
        crouchLight: { name: "影這い", startup: 5, active: 2, recovery: 10, hitAdv: 2, blockAdv: 0, damage: 30, guard: "low", hitbox: { x1: 15, x2: 88, y1: 0, y2: 32 }, push: 16 },
        crouchHeavy: { name: "影払い", startup: 12, active: 3, recovery: 22, hitAdv: "down", blockAdv: -9, damage: 85, guard: "low", hitbox: { x1: 20, x2: 128, y1: 0, y2: 30 }, push: 22, noCancel: true },
        // 月牙（ジャンプ中 U）：斜め上前へ弧を描く斬撃。頭の上と前に強く、空中の相手を落とす対空（地上の相手には、立ちガードで防がれる空中攻撃として当たる）
        airLight: { name: "月牙", startup: 6, active: 6, recovery: null, hitAdv: 8, blockAdv: 2, damage: 60, guard: "air", hitbox: { x1: -10, x2: 85, y1: 60, y2: 200 }, push: 10 },
        airHeavy: { name: "空中攻撃（強）", startup: 10, active: 6, recovery: null, hitAdv: 13, blockAdv: 3, damage: 85, guard: "air", hitbox: { x1: -5, x2: 92, y1: -25, y2: 50 }, push: 14 },
        // 影苦無（O）：速くて小さい飛び道具。画面に1つまで（分身の苦無は別に数える）
        special: { name: "影苦無", kind: "special", startup: 13, active: 1, recovery: 20, hitAdv: 4, blockAdv: -4, damage: 60, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 55, y1: 90, y2: 125 }, push: 12, projectile: { speed: 9, width: 34, height: 14, spawnX: 45, y: 105 } },
        // 影球（ジャンプ中 O）：斜め下（45度）に撃つ球。追いかけない代わりに速い
        airSpecial: { name: "影球", kind: "special", startup: 12, active: 1, recovery: null, hitAdv: 6, blockAdv: 1, damage: 70, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 40, y2: 100 }, push: 10, projectile: { speed: 7, fall: 7, width: 30, height: 30, spawnX: 45, y: 40 } },
        // 影潜り → 朧月（S＋O を押して潜り、O を離すと飛び出す昇り技）。発生は離してから数える
        crouchSpecial: { name: "朧月", kind: "special", startup: 5, active: 5, recovery: 34, hitAdv: "down", blockAdv: -28, damage: 110, guard: "mid", hitbox: { x1: -10, x2: 85, y1: 40, y2: 240 }, hurtExtend: { x1: 0, x2: 60, y1: 40, y2: 170 }, push: 14, emergeInvincible: 4 },
        // 影落ち（ジャンプ中 S＋O）：影になって斜め下へ飛び込む。飛んでいる間は飛び道具をすり抜ける。外すと着地後16F動けない
        airCrouchSpecial: { name: "影落ち", kind: "special", startup: 8, active: 60, recovery: null, hitAdv: "down", blockAdv: -6, damage: 90, guard: "air", hitbox: { x1: -10, x2: 62, y1: -30, y2: 60 }, push: 14, dive: { forward: 10, fall: 7.07 }, landingLag: 16, projectileInvincible: 99 },
        // 影縛り（投げ）：ダメージはなく、相手を立ち眩みにする。投げた側が先に動けて、連続技を入れられる（続く技は連続技の2発目として数える）
        throw: { name: "影縛り", kind: "throw", startup: 5, active: 2, recovery: 22, damage: 0, hitbox: { x1: 0, x2: 55, y1: 0, y2: 160 }, stagger: 30, finish: 12 },
        // ゲージ技「分身」：相手の後ろ（今の影と相手の距離と同じだけ後ろ）に分身を出す。分身は影と同じ入力で動き、攻撃は影の半分のダメージ。
        //   分身がいる間に I＋O で影と分身の位置を入れ替える（ガード中・攻撃を受けている間は入れ替えられない）
        super: { name: "分身", kind: "special", startup: 1, active: 0, recovery: 20, hitAdv: 0, blockAdv: 0, damage: 0, guard: "mid", hitbox: null, push: 0, clone: true },
      },
    },
    // ソウマ（蒼真）：4ボタン操作（弱・中・強＋必殺技）で作り直した最初のキャラ。飛び道具・踏み込み・対空がそろった標準型の体術使い。
    //   buttons: 4 のキャラは、必殺技ボタン＋弱・中・強で必殺技。そのとき押している方向で種類が変わる（specials）。
    //     技の名前は「種類＋強さ」（方向なし＋弱＝shotLight）。投げは弱＋中
    //   技の数字（4ボタンのキャラだけが使うもの）：
    //   noCancel: 必殺技や次の通常技につなげられない
    //   airBlock: false なら空中ガードできない
    //   airHit: 空中の相手に当てたとき "stand"＝立ったまま着地する、"down"＝落ちてダウン
    //   counter: 相手が技を出している最中（出だし〜当たる時間）に当てたとき（カウンターヒット）
    //     adv＝有利が増えるフレーム、crumple＝よろけ（この有利フレームになる。連続技が入る）、
    //     float＝浮かせる（上への速さ。落ちるまでにもう1発当たる）、down＝ダウンの時間が増えるフレーム
    //   airChain: 空中の弱。当たるかガードされたら、もう一度弱（1回のジャンプで airChain 発まで）か、空中の中・強が出せる
    //   launch・juggle: 当たると上への速さ launch で浮かせ、落ちるまでに juggle 発まで当たる。jumpCancel: 当たったらジャンプで追いかけられる
    //   空中の必殺技：stall＝出る前は空中で止まる（"stop"。"drift" は横の速さを残す）、fly＝真横に進む、lift＝当たり始めに上へ伸びる、
    //     dive＝斜め下へ飛び込む、airTotal＝空中で終わってまた動ける、pass＝相手をすり抜ける
    //   fall: ダウンする技の倒れ方。"slow"＝ゆっくり落ちる、なし＝地面で1回はねる（どちらも、浮いている間に少し当たり判定が残る）
    //   retreat: 出だしに下がる動き、low: 姿勢が低い（しゃがみと同じ高さ）
    //   carry: 当てた相手を push 運び、自分は後ろについて行く、swap: 当てた相手と位置が入れ替わる
    soma: {
      name: "ソウマ",
      buttons: 4,
      width: 54,
      height: 158,
      crouchHeight: 100,
      walkForward: 3.2,
      walkBack: 2.5,
      jumpVelocity: 14.4,
      jumpForward: 4.4,
      gravity: 0.8,
      landingLag: 3,
      forwardDash: { type: "step", frames: 15, speed: 6.2, recovery: 4 }, // 約93ピクセル
      backDash: { frames: 13, speed: 5.4, recovery: 11, invincible: 8 }, // 約70ピクセル
      health: 1000,
      lightChainMax: 2, // 弱は2回までつながる。そのあと 弱 → 中 → 強、弱・中 → 必殺技
      specials: { neutral: "shot", forward: "rush", down: "rise", back: "feint" }, // 必殺技ボタンと一緒に押す方向 → 種類（斜め下は「下」）
      airSpecials: { shot: "airShot", rush: "airRush", rise: "airRise", feint: "airShot" }, // 空中で押したときに出る種類
      moves: {
        standLight: { name: "掌打", startup: 5, active: 2, recovery: 9, hitAdv: 4, blockAdv: 2, damage: 30, guard: "mid", hitbox: { x1: 15, x2: 66, y1: 90, y2: 128 }, push: 14, airHit: "stand", counter: { adv: 4 } },
        standMedium: { name: "前蹴り", startup: 8, active: 3, recovery: 15, hitAdv: 4, blockAdv: -2, damage: 60, guard: "mid", hitbox: { x1: 15, x2: 88, y1: 60, y2: 102 }, push: 18, airHit: "stand", counter: { adv: 6 } },
        standHeavy: { name: "回し蹴り", startup: 12, active: 3, recovery: 22, hitAdv: 2, blockAdv: -7, damage: 95, guard: "mid", hitbox: { x1: 15, x2: 104, y1: 78, y2: 126 }, push: 24, noCancel: true, airBlock: false, airHit: "down", counter: { crumple: 24 } },
        crouchLight: { name: "足先蹴り", startup: 5, active: 2, recovery: 9, hitAdv: 3, blockAdv: 1, damage: 25, guard: "low", hitbox: { x1: 15, x2: 70, y1: 0, y2: 30 }, push: 14, airHit: "stand", counter: { adv: 4 } },
        crouchMedium: { name: "すね払い", startup: 8, active: 3, recovery: 16, hitAdv: 3, blockAdv: -4, damage: 55, guard: "low", hitbox: { x1: 15, x2: 94, y1: 0, y2: 32 }, push: 18, airHit: "down", counter: { adv: 6 } },
        crouchHeavy: { name: "地回し", startup: 11, active: 3, recovery: 25, hitAdv: "down", blockAdv: -12, damage: 85, guard: "low", hitbox: { x1: 15, x2: 102, y1: 0, y2: 32 }, push: 22, noCancel: true, airBlock: false, fall: "slow", airHit: "down", counter: { down: 20 } },
        // 空中：弱＝速い（弱へ3発まで）、中＝上の相手を落とす、強＝飛び込み。どれも足元より下には当たらない
        airLight: { name: "跳び膝", startup: 4, active: 8, recovery: null, hitAdv: 9, blockAdv: 4, damage: 30, guard: "air", hitbox: { x1: -5, x2: 48, y1: 18, y2: 64 }, push: 6, airChain: 3, airHit: "stand", counter: { adv: 4 } },
        airMedium: { name: "昇り蹴り", startup: 6, active: 6, recovery: null, hitAdv: 8, blockAdv: 1, damage: 60, guard: "air", hitbox: { x1: -5, x2: 68, y1: 56, y2: 152 }, push: 12, airHit: "down", counter: { float: 9 } },
        airHeavy: { name: "落とし蹴り", startup: 9, active: 7, recovery: null, hitAdv: 13, blockAdv: 5, damage: 85, guard: "air", hitbox: { x1: 0, x2: 76, y1: 4, y2: 50 }, push: 14, airHit: "down", counter: { adv: 8 } },
        // 方向なし：環気。輪の形の衝撃波（画面に1つまで）。強いボタンほど速い
        shotLight: { name: "環気・緩", kind: "special", startup: 14, active: 1, recovery: 28, hitAdv: 3, blockAdv: -4, damage: 60, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 60, y1: 75, y2: 120 }, push: 14, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 3.8, width: 30, height: 46, spawnX: 60, y: 94 } },
        shotMedium: { name: "環気", kind: "special", startup: 14, active: 1, recovery: 28, hitAdv: 3, blockAdv: -6, damage: 65, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 60, y1: 75, y2: 120 }, push: 14, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 6.5, width: 30, height: 46, spawnX: 60, y: 94 } },
        shotHeavy: { name: "環気・迅", kind: "special", startup: 14, active: 1, recovery: 30, hitAdv: 3, blockAdv: -8, damage: 70, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 60, y1: 75, y2: 120 }, push: 14, airHit: "down", counter: { adv: 6 }, projectile: { speed: 10.5, width: 30, height: 46, spawnX: 60, y: 94 } },
        // 前：踏雷肘。弱＝防がれても有利な牽制、中＝相手を端へ運ぶ、強＝当てると位置が入れ替わる（中・強は防がれると反撃される）
        rushLight: { name: "踏雷肘・刻", kind: "special", startup: 14, active: 3, recovery: 14, hitAdv: 5, blockAdv: 2, damage: 60, guard: "mid", hitbox: { x1: 10, x2: 68, y1: 65, y2: 122 }, push: 22, lunge: { from: 7, to: 14, speed: 7 }, airHit: "stand", counter: { adv: 8 } },
        rushMedium: { name: "踏雷肘・運", kind: "special", startup: 16, active: 4, recovery: 24, hitAdv: "down", blockAdv: -11, damage: 90, guard: "mid", hitbox: { x1: 10, x2: 68, y1: 65, y2: 122 }, push: 16, lunge: { from: 7, to: 17, speed: 10 }, carry: { push: 190 }, fall: "slow", airHit: "down", counter: { down: 15 } },
        rushHeavy: { name: "踏雷肘・転", kind: "special", startup: 20, active: 4, recovery: 26, hitAdv: "down", blockAdv: -15, damage: 100, guard: "mid", hitbox: { x1: 10, x2: 68, y1: 65, y2: 122 }, push: 16, lunge: { from: 8, to: 21, speed: 11 }, swap: true, airBlock: false, airHit: "down", counter: { crumple: 22 } },
        // 下：天衝掌。全部、出だしから当たり始めまで無敵。弱＝速い、中＝前へ出て遠めの跳びを落とす、強＝遅いが中攻撃からつながり、高く浮かせる（当たったらジャンプで追いかけて空中コンボ）
        riseLight: { name: "天衝掌・払", kind: "special", startup: 5, active: 5, recovery: 21, hitAdv: 0, blockAdv: -12, damage: 75, guard: "mid", hitbox: { x1: -12, x2: 54, y1: 70, y2: 200 }, hurtExtend: { x1: 0, x2: 40, y1: 60, y2: 140 }, push: 18, emergeInvincible: 6, airBlock: false, airHit: "stand", counter: { float: 14.5 } },
        riseMedium: { name: "天衝掌・追", kind: "special", startup: 8, active: 6, recovery: 28, hitAdv: "down", blockAdv: -18, damage: 100, guard: "mid", hitbox: { x1: 0, x2: 84, y1: 75, y2: 232 }, hurtExtend: { x1: 0, x2: 60, y1: 60, y2: 158 }, push: 18, lunge: { from: 3, to: 12, speed: 9 }, emergeInvincible: 9, airBlock: false, fall: "slow", airHit: "down", counter: { down: 15 } },
        riseHeavy: { name: "天衝掌・極", kind: "special", startup: 16, active: 6, recovery: 36, hitAdv: "launch", blockAdv: -30, damage: 100, guard: "mid", hitbox: { x1: -12, x2: 64, y1: 50, y2: 240 }, hurtExtend: { x1: 0, x2: 45, y1: 60, y2: 158 }, push: 18, emergeInvincible: 17, airBlock: false, airHit: "down", counter: { down: 20 }, lunge: { from: 9, to: 16, speed: 4 }, launch: 15, juggle: 4, jumpCancel: true },
        // 後ろ：退いてから返す技。退いている間は、やられる範囲が体の後ろ半分だけになる。弱＝下がって下段、中＝飛び道具をすり抜けて踏み込む、強＝中段（立ちガードだけで防げる）
        feintLight: { name: "退き払い", kind: "special", startup: 19, active: 3, recovery: 20, hitAdv: 3, blockAdv: -5, damage: 60, guard: "low", hitbox: { x1: 15, x2: 94, y1: 0, y2: 32 }, push: 18, low: true, retreat: { from: 1, to: 11, speed: 6 }, lunge: { from: 14, to: 20, speed: 7 }, airHit: "stand", counter: { adv: 8 } },
        feintMedium: { name: "霞抜け", kind: "special", startup: 24, active: 3, recovery: 22, hitAdv: 2, blockAdv: -8, damage: 75, guard: "mid", hitbox: { x1: 15, x2: 70, y1: 80, y2: 130 }, push: 20, retreat: { from: 1, to: 8, speed: 5 }, lunge: { from: 10, to: 24, speed: 10 }, projectileInvincible: 24, airHit: "down", counter: { crumple: 20 } },
        feintHeavy: { name: "落雷踵", kind: "special", startup: 26, active: 3, recovery: 22, hitAdv: 2, blockAdv: -8, damage: 85, guard: "high", hitbox: { x1: 10, x2: 82, y1: 40, y2: 150 }, push: 18, retreat: { from: 1, to: 11, speed: 4 }, lunge: { from: 15, to: 26, speed: 7 }, airBlock: false, airHit: "down", counter: { crumple: 22 } },
        // ---- 空中の必殺技（1回のジャンプで1回。後ろ＋必殺技は方向なしと同じ） ----
        // 方向なし：斜め下へ撃つ。弱＝急な角度、中＝45度くらい、強＝浅い角度で遠くまで
        //   reuse＝撃ってから次の空環気を出せるまでのフレーム（ver 0.17.1：低いジャンプからの連打を防ぐ。連続技で2発使うときは79F以上空くので変わらない）
        airShotLight: { name: "空環気・落", kind: "special", startup: 10, active: 1, recovery: null, hitAdv: 6, blockAdv: 0, damage: 55, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 45, y1: 40, y2: 100 }, push: 10, stall: "drift", landingLag: 6, reuse: 45, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 3.8, fall: 7.2, width: 34, height: 34, spawnX: 34, y: 50 } },
        airShotMedium: { name: "空環気", kind: "special", startup: 10, active: 1, recovery: null, hitAdv: 6, blockAdv: 0, damage: 60, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 45, y1: 40, y2: 100 }, push: 10, stall: "drift", landingLag: 6, reuse: 45, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 6, fall: 5.6, width: 34, height: 34, spawnX: 40, y: 58 } },
        airShotHeavy: { name: "空環気・遠", kind: "special", startup: 10, active: 1, recovery: null, hitAdv: 6, blockAdv: 0, damage: 65, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 45, y1: 40, y2: 100 }, push: 10, stall: "drift", landingLag: 6, reuse: 45, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 8, fall: 3.3, width: 34, height: 34, spawnX: 46, y: 66 } },
        // 前：弱＝攻撃しないで素早く真横へ（相手をすり抜けて裏に回れる。終わると相手の方を向き、空中攻撃を出せる）、中＝真横に突進、強＝斜め下へ突進
        airRushLight: { name: "空渡り", kind: "special", startup: 3, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, fly: { from: 3, to: 12, speed: 15 }, airTotal: 14, pass: true },
        airRushMedium: { name: "空雷肘・運", kind: "special", startup: 14, active: 7, recovery: null, hitAdv: "down", blockAdv: -10, damage: 80, guard: "mid", hitbox: { x1: 5, x2: 66, y1: 55, y2: 115 }, push: 14, fly: { from: 8, to: 20, speed: 11 }, landingLag: 14, carry: { push: 150 }, fall: "slow", airHit: "down", counter: { down: 15 } },
        airRushHeavy: { name: "空雷肘・墜", kind: "special", startup: 13, active: 60, recovery: null, hitAdv: "down", blockAdv: -12, damage: 90, guard: "air", hitbox: { x1: 0, x2: 64, y1: 0, y2: 72 }, push: 16, stall: "stop", dive: { forward: 9, fall: 9 }, landingLag: 18, airBlock: false, airHit: "down", counter: { down: 15 } },
        // 下：空中の対空。どれも出だしから当たり始めまで無敵で、上へ伸びる。外すと着地の隙が大きい
        airRiseLight: { name: "空衝掌・払", kind: "special", startup: 5, active: 6, recovery: null, hitAdv: "down", blockAdv: -14, damage: 70, guard: "mid", hitbox: { x1: -12, x2: 54, y1: 50, y2: 190 }, push: 14, stall: "stop", lift: { up: 5, forward: 1 }, emergeInvincible: 6, landingLag: 16, airBlock: false, airHit: "down", counter: { down: 10 } },
        airRiseMedium: { name: "空衝掌・追", kind: "special", startup: 7, active: 7, recovery: null, hitAdv: "down", blockAdv: -18, damage: 85, guard: "mid", hitbox: { x1: 0, x2: 78, y1: 50, y2: 205 }, push: 14, stall: "stop", lift: { up: 7, forward: 5 }, emergeInvincible: 8, landingLag: 20, airBlock: false, airHit: "down", counter: { down: 15 } },
        airRiseHeavy: { name: "空衝掌・極", kind: "special", startup: 10, active: 9, recovery: null, hitAdv: "down", blockAdv: -26, damage: 110, guard: "mid", hitbox: { x1: -12, x2: 64, y1: 40, y2: 220 }, push: 14, stall: "stop", lift: { up: 11, forward: 1.5 }, emergeInvincible: 11, landingLag: 26, airBlock: false, airHit: "down", counter: { down: 20 } },
        throw: { name: "巻き投げ", kind: "throw", startup: 5, active: 2, recovery: 22, damage: 120, hitbox: { x1: 0, x2: 52, y1: 0, y2: 150 }, fall: "slow", toss: { up: 6.6, forward: 1.6 } },
        // ---- ゲージ技（地上だけ）。hits＝何フレーム目に何ダメージの攻撃が当たるか。最後の1発で blow の速さで吹き飛ばす。minRate＝コンボ補正でこれより下がらない（%） ----
        // 1ゲージ：出だしが無敵の、連続技の締め・切り返し
        super1: { name: "重環掌", kind: "super", cost: 1, freeze: 24, startup: 7, active: 22, recovery: 28, hitAdv: "down", blockAdv: -22, damage: 210, guard: "mid", hitbox: { x1: 0, x2: 96, y1: 40, y2: 150 }, push: 20, lunge: { from: 3, to: 26, speed: 6 }, emergeInvincible: 28, airBlock: false, airHit: "down", hits: [{ at: 7, damage: 50 }, { at: 16, damage: 50 }, { at: 25, damage: 110 }], minRate: 30, blow: { up: 8, forward: 7 } },
        // 3ゲージ：自分を強化する。少し遅れて同じ動きをする影（数字は BATTLE.echo）が付く。暗転が終わればすぐ動ける
        super3: { name: "影重ね", kind: "super", cost: 3, freeze: 40, startup: 1, active: 1, recovery: 0, hitAdv: 0, blockAdv: 0, damage: 0, guard: "mid", hitbox: null, push: 0, echo: true },
        // バースト（共通）：のけぞり・ダウンから出す。ダメージはなく、area に入った相手を吹き飛ばす。
        //   無敵は invincible フレーム目まで。ガードされると、相手は blockStun フレームで動けるので反撃される。ゲージ技を受けている間は出せず、ゲージ技を出している相手には効かない。
        //   発生は、弱攻撃を当てた側が次を出さずに待てばガードが間に合い、中・強攻撃や連続技の続きを出していると当たる長さ
        burst: { name: "バースト", kind: "burst", cost: 2, startup: 16, active: 6, recovery: 22, invincible: 21, blockStun: 12, damage: 0, guard: "mid", hitbox: null, area: { x1: -130, x2: 130, y1: -60, y2: 220 }, blow: { up: 9, forward: 10 } },
      },
    },
    // ゴウ（4ボタンで作り直した版）：近づいて投げる大男。飛び道具はなく、投げが4種類（ふつう・コマンド投げ・対空投げ・空中投げ）。
    //   コマンド投げ（grab）と対空投げ（lift）はガードも投げ抜けもできないが、のけぞっている相手は掴めない（連続技には入らない）
    //   unblockable: true はガードできない打撃。hitstunGrab: true は、のけぞっている相手も掴む投げ（大地落とし）
    //   kongoArmor: true の技は、3ゲージ技「金剛」の間だけ、出だしから発生の直前まで1発受け止める（踏ん張り）
    //   airSlam: true は空中で掴んで、一緒に落ちて叩きつける投げ。leap: true は掴んだら高く跳んで叩きつける投げ
    gou4: {
      name: "ゴウ",
      buttons: 4,
      look: "gou", // 見た目は前のゴウと同じ体で描く
      width: 70,
      height: 185,
      crouchHeight: 120,
      walkForward: 2.2,
      walkBack: 1.8,
      jumpVelocity: 13.6,
      jumpForward: 3.5,
      gravity: 0.8,
      landingLag: 5,
      // 踏み込み（約58ピクセル）。踏み込んでいる間は飛び道具に当たらない
      forwardDash: { type: "step", frames: 14, speed: 4.15, recovery: 8, invincible: 14, projectileInvincible: 14, cancelAny: true, cancelScale: 50 }, // ver 0.17.0：14Fすべて無敵、いつでもキャンセル（踏み込みをもう一度は不可）、キャンセルから出した技は補正50%から
      backDash: { frames: 14, speed: 5.2, recovery: 12, invincible: 14 }, // 約73ピクセル。ver 0.17.0：前は 10F・約46ピクセル・無敵6F（SC4を見てから44で避けられるように）
      health: 1300,
      lightChainMax: 1,
      specials: { neutral: "grab", forward: "rush", down: "lift", back: "stomp" },
      airSpecials: { grab: "airGrab", rush: "airDive", lift: "airDive", stomp: "airGrab" },
      moves: {
        // 張り手：弱なのにリーチが長い。そのかわり腕のやられる範囲も同じだけ前に出る
        standLight: { name: "張り手", startup: 8, active: 3, recovery: 11, hitAdv: 4, blockAdv: -1, damage: 45, guard: "mid", hitbox: { x1: 20, x2: 120, y1: 95, y2: 135 }, hurtExtend: { x1: 0, x2: 120, y1: 95, y2: 150 }, push: 20, airHit: "stand", counter: { adv: 4 } },
        standMedium: { name: "頭突き", startup: 12, active: 3, recovery: 16, hitAdv: 3, blockAdv: -3, damage: 75, guard: "mid", hitbox: { x1: 20, x2: 78, y1: 120, y2: 180 }, push: 18, airHit: "stand", kongoArmor: true, counter: { crumple: 20 } },
        // 大張り手：出だしから発生の2F前まで1発だけ受け止める（踏ん張り）
        standHeavy: { name: "大張り手", startup: 21, active: 4, recovery: 24, hitAdv: 2, blockAdv: -8, damage: 120, guard: "mid", hitbox: { x1: 25, x2: 125, y1: 80, y2: 140 }, push: 30, armor: { from: 1, to: 19 }, noCancel: true, airBlock: false, airHit: "down", counter: { crumple: 26 } },
        crouchLight: { name: "すね蹴り", startup: 8, active: 2, recovery: 12, hitAdv: 3, blockAdv: -2, damage: 35, guard: "low", hitbox: { x1: 20, x2: 92, y1: 0, y2: 35 }, push: 16, airHit: "stand", counter: { adv: 4 } },
        crouchMedium: { name: "膝払い", startup: 12, active: 3, recovery: 18, hitAdv: 2, blockAdv: -5, damage: 65, guard: "low", hitbox: { x1: 20, x2: 108, y1: 0, y2: 38 }, push: 18, airHit: "down", counter: { adv: 6 } },
        crouchHeavy: { name: "大足払い", startup: 16, active: 3, recovery: 26, hitAdv: "down", blockAdv: -13, damage: 95, guard: "low", hitbox: { x1: 20, x2: 118, y1: 0, y2: 34 }, push: 22, noCancel: true, airBlock: false, fall: "slow", airHit: "down", counter: { down: 20 } },
        // 空中：弱＝速い（弱へ2発まで）、中＝上の相手を落とす、強＝飛び込み。どれも足元より下には当たらない
        airLight: { name: "肘落とし", startup: 6, active: 6, recovery: null, hitAdv: 9, blockAdv: 3, damage: 40, guard: "air", hitbox: { x1: 0, x2: 62, y1: 10, y2: 62 }, push: 8, airChain: 2, airHit: "stand", counter: { adv: 4 } },
        airMedium: { name: "頭上げ", startup: 7, active: 5, recovery: null, hitAdv: 7, blockAdv: 0, damage: 65, guard: "air", hitbox: { x1: -10, x2: 64, y1: 70, y2: 175 }, push: 12, airHit: "down", counter: { float: 9 } },
        airHeavy: { name: "ボディプレス", startup: 10, active: 8, recovery: null, hitAdv: 10, blockAdv: 4, damage: 105, guard: "air", hitbox: { x1: -20, x2: 76, y1: 4, y2: 52 }, push: 14, airHit: "down", counter: { adv: 8 } },
        // ---- 必殺技 ----
        // 方向なし：岩落とし（コマンド投げ）。強いボタンほど遠くまで掴むが遅く、空振りの隙が大きい
        grabLight: { name: "岩落とし・小", kind: "throw", noTech: true, startup: 5, active: 2, recovery: 34, damage: 210, hitbox: { x1: 0, x2: 70, y1: 0, y2: 175 }, hurtExtend: { x1: 0, x2: 45, y1: 70, y2: 150 }, hold: 22, finish: 22, fall: "slow", toss: { up: 4, forward: 1 } },
        grabMedium: { name: "岩落とし", kind: "throw", noTech: true, startup: 8, active: 2, recovery: 40, damage: 240, hitbox: { x1: 0, x2: 85, y1: 0, y2: 175 }, hurtExtend: { x1: 0, x2: 50, y1: 70, y2: 150 }, hold: 24, finish: 24, fall: "slow", toss: { up: 4, forward: 1 } },
        grabHeavy: { name: "岩落とし・大", kind: "throw", noTech: true, startup: 12, active: 3, recovery: 48, damage: 270, hitbox: { x1: 0, x2: 80, y1: 0, y2: 175 }, hurtExtend: { x1: 0, x2: 55, y1: 70, y2: 150 }, lunge: { from: 4, to: 12, speed: 4 }, hold: 26, finish: 26, fall: "slow", toss: { up: 4, forward: 1 } },
        // 前：ぶちかまし。弱＝飛び道具をすり抜ける、中＝運ぶ、強＝1発だけ受け止めて、当たると大きくよろけさせる
        rushLight: { name: "ぶちかまし・弾", kind: "special", startup: 16, active: 4, recovery: 18, hitAdv: 2, blockAdv: -6, damage: 80, guard: "mid", hitbox: { x1: 10, x2: 80, y1: 60, y2: 150 }, push: 22, lunge: { from: 6, to: 18, speed: 7 }, projectileInvincible: 19, airHit: "stand", counter: { adv: 8 } },
        rushMedium: { name: "ぶちかまし・運", kind: "special", startup: 18, active: 4, recovery: 26, hitAdv: "down", blockAdv: -10, damage: 100, guard: "mid", hitbox: { x1: 10, x2: 80, y1: 60, y2: 150 }, push: 16, lunge: { from: 6, to: 21, speed: 10 }, carry: { push: 190 }, fall: "slow", airHit: "down", kongoArmor: true, counter: { down: 15 } },
        rushHeavy: { name: "ぶちかまし・堅", kind: "special", startup: 22, active: 4, recovery: 26, hitAdv: 22, blockAdv: -12, damage: 120, guard: "mid", hitbox: { x1: 10, x2: 84, y1: 60, y2: 155 }, push: 14, lunge: { from: 10, to: 25, speed: 8 }, armor: { from: 1, to: 20 }, airBlock: false, airHit: "down", counter: { crumple: 30 } },
        // 下：つかみ上げ（対空投げ）。頭の上の空中の相手だけを掴む。出だしは空中の相手の攻撃が当たらない
        liftLight: { name: "つかみ上げ・速", kind: "throw", noTech: true, antiAir: true, startup: 4, active: 7, recovery: 28, damage: 180, hitbox: { x1: -20, x2: 70, y1: 100, y2: 280 }, hurtExtend: { x1: 0, x2: 40, y1: 110, y2: 200 }, airInvincible: 10, hold: 20, finish: 24, fall: "slow", toss: { up: 4, forward: 1 } },
        liftMedium: { name: "つかみ上げ", kind: "throw", noTech: true, antiAir: true, startup: 6, active: 8, recovery: 32, damage: 200, hitbox: { x1: 0, x2: 120, y1: 90, y2: 270 }, hurtExtend: { x1: 0, x2: 50, y1: 110, y2: 200 }, airInvincible: 12, hold: 20, finish: 24, fall: "slow", toss: { up: 4, forward: 1 } },
        liftHeavy: { name: "つかみ上げ・跳", kind: "throw", noTech: true, antiAir: true, startup: 8, active: 10, recovery: 40, damage: 220, hitbox: { x1: -20, x2: 90, y1: 150, y2: 360 }, hurtExtend: { x1: 0, x2: 50, y1: 110, y2: 230 }, airInvincible: 16, hold: 24, finish: 26, fall: "slow", toss: { up: 4, forward: 1 } },
        // 後ろ：四股踏み。弱・中は地面を揺らし、地上の相手には画面のどこでも当たる（shockwave。跳んでいれば当たらない）。強は足元だけで、ガードできない
        stompLight: { name: "四股踏み・小", kind: "special", startup: 20, active: 3, recovery: 22, hitAdv: 8, blockAdv: -6, damage: 50, guard: "mid", hitbox: { x1: 10, x2: 125, y1: 0, y2: 25 }, shockwave: true, push: 10, noCancel: true, airHit: "stand", counter: { adv: 6 } },
        stompMedium: { name: "四股踏み", kind: "special", startup: 24, active: 4, recovery: 30, hitAdv: "down", blockAdv: -14, damage: 100, guard: "mid", hitbox: { x1: 10, x2: 125, y1: 0, y2: 25 }, shockwave: true, push: 24, noCancel: true, fall: "slow", airHit: "down", counter: { down: 15 } },
        stompHeavy: { name: "四股踏み・大", kind: "special", unblockable: true, groundOnly: true, startup: 34, active: 4, recovery: 30, hitAdv: "down", blockAdv: 0, damage: 110, guard: "mid", hitbox: { x1: 0, x2: 100, y1: 0, y2: 40 }, push: 10, noCancel: true, airBlock: false, airHit: "down", counter: { adv: 8 } },
        // ---- 空中の必殺技（1回のジャンプで1回）。方向なし・後ろ＝空中投げ、前・下＝急降下 ----
        airGrabLight: { name: "空岩落とし・小", kind: "throw", noTech: true, antiAir: true, airSlam: true, startup: 5, active: 4, recovery: null, damage: 170, hitbox: { x1: 0, x2: 62, y1: 20, y2: 150 }, landingLag: 14, hold: 18, finish: 20, fall: "slow", toss: { up: 4, forward: 1 } },
        airGrabMedium: { name: "空岩落とし", kind: "throw", noTech: true, antiAir: true, airSlam: true, startup: 7, active: 5, recovery: null, damage: 190, hitbox: { x1: 0, x2: 78, y1: 10, y2: 160 }, landingLag: 16, hold: 20, finish: 20, fall: "slow", toss: { up: 4, forward: 1 } },
        airGrabHeavy: { name: "空岩落とし・大", kind: "throw", noTech: true, antiAir: true, airSlam: true, startup: 9, active: 6, recovery: null, damage: 210, hitbox: { x1: -10, x2: 96, y1: 0, y2: 180 }, landingLag: 20, hold: 22, finish: 22, fall: "slow", toss: { up: 4, forward: 1 } },
        airDiveLight: { name: "岩落・真", kind: "special", startup: 8, active: 60, recovery: null, hitAdv: "down", blockAdv: -4, damage: 70, guard: "air", hitbox: { x1: -20, x2: 60, y1: -10, y2: 50 }, push: 14, stall: "stop", dive: { forward: 0.5, fall: 12 }, landingLag: 10, airBlock: false, airHit: "down", counter: { down: 10 } },
        airDiveMedium: { name: "岩落", kind: "special", startup: 10, active: 60, recovery: null, hitAdv: "down", blockAdv: -8, damage: 85, guard: "air", hitbox: { x1: -20, x2: 66, y1: -10, y2: 52 }, push: 14, stall: "stop", dive: { forward: 4, fall: 10 }, landingLag: 14, airBlock: false, airHit: "down", counter: { down: 12 } },
        airDiveHeavy: { name: "岩落・遠", kind: "special", startup: 12, active: 60, recovery: null, hitAdv: "down", blockAdv: -12, damage: 100, guard: "air", hitbox: { x1: -20, x2: 72, y1: -10, y2: 54 }, push: 16, stall: "stop", dive: { forward: 8, fall: 8 }, landingLag: 18, airBlock: false, airHit: "down", counter: { down: 15 } },
        throw: { name: "ベアハッグ", kind: "throw", startup: 5, active: 2, recovery: 24, damage: 150, hitbox: { x1: 0, x2: 65, y1: 0, y2: 175 }, fall: "slow", toss: { up: 6.2, forward: 1.4 } },
        // ---- ゲージ技 ----
        // 1ゲージ：大地落とし。暗転のあと約250ピクセル突進して掴み、高く跳んで叩きつける。掴むまで無敵。のけぞっている相手も掴むので連続技の締めになる
        super1: { name: "大地落とし", kind: "throw", super: true, cost: 1, freeze: 24, noTech: true, hitstunGrab: true, leap: true, startup: 3, active: 13, recovery: 70, damage: 280, minRate: 30, hitbox: { x1: 0, x2: 70, y1: 0, y2: 180 }, lunge: { from: 2, to: 15, speed: 14 }, emergeInvincible: 16, projectileInvincible: 16, hold: 50, finish: 30, fall: "slow", toss: { up: 5, forward: 1.5 } },
        // 3ゲージ：金剛。6秒間、投げが強くなる（数字は BATTLE.kongo）。暗転が終わればすぐ動ける
        super3: { name: "金剛", kind: "super", cost: 3, freeze: 40, startup: 1, active: 1, recovery: 0, hitAdv: 0, blockAdv: 0, damage: 0, guard: "mid", hitbox: null, push: 0, kongo: true },
        burst: { name: "バースト", kind: "burst", cost: 2, startup: 16, active: 6, recovery: 22, invincible: 21, blockStun: 12, damage: 0, guard: "mid", hitbox: null, area: { x1: -140, x2: 140, y1: -60, y2: 235 }, blow: { up: 9, forward: 10 } },
      },
    },
    // ゲンマ（4ボタンで作り直した版）：門とワープで間合いと位置を決める、体力の少ない術師。
    //   teleport: 技の途中で消えて、別の場所に現れる。mark フレーム目に行き先を決めて、そこに門を見せる。at フレーム目にそこへ現れる。
    //     to＝行き先（front＝相手の目の前、back＝相手の後ろ、above＝相手の頭の上、airForward＝空中で前へ、airUp＝空中で真上へ、ground＝真下の地面（dx だけ前後にずらす））
    //     消えている間（mark の次のフレームから at まで）は攻撃も投げも当たらない
    //   trap: true の飛び道具は動かない罠。life フレームで消える。1つまで（新しく置くと古い方は消える）。ほかの飛び道具の数には数えない
    //   bind: 当てた地上の相手を、そのフレーム数だけ動けなくする（縛り）
    //   hold: 当てた相手をその場で frames フレーム縛り（rise ずつ浮かせる）、そのあと slam の速さで地面へ叩き落とす
    //   浮遊（float）の recover：浮いている間は、空中の技が当たる時間のあと recover フレームで終わり、また空中の技を出せる（何度でも）
    genma4: {
      name: "ゲンマ",
      buttons: 4,
      look: "genma", // 見た目は前のゲンマと同じ体で描く
      width: 50,
      height: 165,
      crouchHeight: 100,
      walkForward: 2.4,
      walkBack: 2.4,
      jumpVelocity: 13.4,
      jumpForward: 3.6,
      gravity: 0.65,
      // → 高さ約130ピクセル、滞空約40フレーム
      landingLag: 4,
      float: { frames: 40, speed: 2.5, hurtCut: 50, recover: 6 },
      forwardDash: { type: "warp", frames: 12, distance: 190, recovery: 18 },
      backDash: { type: "warp", frames: 12, distance: 190, recovery: 20, invincible: 12 },
      health: 800,
      lightChainMax: 1,
      specials: { neutral: "orb", forward: "walk", down: "pillar", back: "trap" },
      airSpecials: { orb: "airOrb", walk: "airWalk", pillar: "airDrop", trap: "airOrb" },
      moves: {
        standLight: { name: "闇爪", startup: 5, active: 2, recovery: 9, hitAdv: 3, blockAdv: 1, damage: 28, guard: "mid", hitbox: { x1: 15, x2: 62, y1: 85, y2: 125 }, push: 14, airHit: "stand", counter: { adv: 4 } },
        // 影手：少し先の門から腕が出る。腕はゲンマの体から離れているので、伸びたやられる範囲はほとんどない
        standMedium: { name: "影手", startup: 9, active: 3, recovery: 15, hitAdv: 3, blockAdv: -3, damage: 55, guard: "mid", hitbox: { x1: 40, x2: 95, y1: 70, y2: 115 }, hurtExtend: { x1: 0, x2: 28, y1: 80, y2: 120 }, push: 18, airHit: "stand", counter: { adv: 6 } },
        standHeavy: { name: "影の鎌", startup: 13, active: 4, recovery: 22, hitAdv: "down", blockAdv: -8, damage: 90, guard: "mid", hitbox: { x1: 15, x2: 100, y1: 60, y2: 130 }, push: 24, noCancel: true, airBlock: false, fall: "slow", airHit: "down", counter: { crumple: 22 } },
        crouchLight: { name: "影這い", startup: 6, active: 2, recovery: 10, hitAdv: 2, blockAdv: 0, damage: 25, guard: "low", hitbox: { x1: 15, x2: 68, y1: 0, y2: 30 }, push: 14, airHit: "stand", counter: { adv: 4 } },
        // 足元の門：60〜110ピクセル先の地面から手が出る。近すぎる相手には当たらない
        crouchMedium: { name: "足元の門", startup: 10, active: 4, recovery: 16, hitAdv: 2, blockAdv: -5, damage: 55, guard: "low", hitbox: { x1: 60, x2: 110, y1: 0, y2: 45 }, hurtExtend: { x1: 0, x2: 20, y1: 0, y2: 30 }, push: 18, airHit: "down", counter: { adv: 6 } },
        crouchHeavy: { name: "闇溜まり", startup: 12, active: 3, recovery: 25, hitAdv: "down", blockAdv: -12, damage: 85, guard: "low", hitbox: { x1: 15, x2: 100, y1: 0, y2: 30 }, push: 22, noCancel: true, airBlock: false, fall: "slow", airHit: "down", counter: { down: 20 } },
        // 空中：弱＝速い（弱へ2発まで）、中＝上の相手を落とす、強＝飛び込み
        airLight: { name: "跳び爪", startup: 4, active: 7, recovery: null, hitAdv: 8, blockAdv: 3, damage: 28, guard: "air", hitbox: { x1: -5, x2: 48, y1: 20, y2: 66 }, push: 6, airChain: 2, airHit: "stand", counter: { adv: 4 } },
        airMedium: { name: "昇り鎌", startup: 7, active: 6, recovery: null, hitAdv: 7, blockAdv: 0, damage: 55, guard: "air", hitbox: { x1: -5, x2: 66, y1: 60, y2: 150 }, push: 12, airHit: "down", counter: { float: 9 } },
        airHeavy: { name: "落とし爪", startup: 10, active: 7, recovery: null, hitAdv: 8, blockAdv: 4, damage: 80, guard: "air", hitbox: { x1: 0, x2: 74, y1: 4, y2: 50 }, push: 14, airHit: "down", counter: { adv: 8 } },
        // ---- 必殺技 ----
        // 方向なし：異空間弾。強いボタンほど遠くに門が開き、速い弾が出る。中だけ相手の高さへ少し曲がる。ゲンマが攻撃を受けたら消える
        orbLight: { name: "異空間弾・近", kind: "special", startup: 16, active: 1, recovery: 26, hitAdv: 4, blockAdv: -4, damage: 55, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 80, y2: 125 }, push: 14, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 3.2, width: 34, height: 34, spawnX: 120, y: 90, portal: true, vanishOnHit: true, homing: { turn: 0.25, max: 4 } } },
        orbMedium: { name: "異空間弾", kind: "special", startup: 18, active: 1, recovery: 28, hitAdv: 4, blockAdv: -6, damage: 60, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 80, y2: 125 }, push: 14, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 5, width: 34, height: 34, spawnX: 220, y: 90, portal: true, vanishOnHit: true, homing: { turn: 0.25, max: 4 } } },
        orbHeavy: { name: "異空間弾・遠", kind: "special", startup: 22, active: 1, recovery: 30, hitAdv: 4, blockAdv: -8, damage: 65, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 80, y2: 125 }, push: 14, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 8, width: 34, height: 34, spawnX: 340, y: 40, portal: true, vanishOnHit: true, homing: { turn: 0.25, max: 4 } } },
        // 前：影渡り。消えて、弱＝相手の目の前、中＝相手の後ろ、強＝相手の頭の上 に現れて攻撃する。現れる場所には先に門が見える
        walkLight: { name: "影渡り・前", kind: "special", startup: 15, active: 3, recovery: 12, hitAdv: 2, blockAdv: 1, damage: 60, guard: "mid", hitbox: { x1: 10, x2: 62, y1: 70, y2: 125 }, push: 18, teleport: { to: "front", mark: 2, at: 11 }, airHit: "stand", counter: { adv: 6 } },
        walkMedium: { name: "影渡り・裏", kind: "special", startup: 20, active: 3, recovery: 24, hitAdv: "down", blockAdv: -10, damage: 80, guard: "mid", hitbox: { x1: 10, x2: 80, y1: 60, y2: 130 }, push: 16, teleport: { to: "back", mark: 2, at: 14 }, fall: "slow", airHit: "down", counter: { down: 15 } },
        walkHeavy: { name: "影渡り・天", kind: "special", startup: 24, active: 60, recovery: null, hitAdv: "down", blockAdv: -12, damage: 90, guard: "high", hitbox: { x1: -10, x2: 60, y1: -10, y2: 50 }, push: 16, teleport: { to: "above", mark: 2, at: 16 }, stall: "stop", dive: { forward: 0, fall: 11 }, landingLag: 18, airBlock: false, airHit: "down", counter: { down: 15 } },
        // 下：闇柱。出だしから当たり始めまで、空中の相手の攻撃が当たらない（ver 0.17.0：前は全部に無敵）。弱＝目の前、中＝少し先の門から、強＝遅いが中からつながり、当てた相手を縛って地面へ叩き落とす
        pillarLight: { name: "闇柱・速", kind: "special", startup: 5, active: 5, recovery: 22, hitAdv: "down", blockAdv: -14, damage: 70, guard: "mid", hitbox: { x1: -10, x2: 60, y1: 60, y2: 210 }, hurtExtend: { x1: 0, x2: 30, y1: 40, y2: 150 }, push: 16, airInvincible: 6, airBlock: false, fall: "slow", airHit: "down", counter: { down: 10 } },
        pillarMedium: { name: "闇柱・遠", kind: "special", startup: 9, active: 6, recovery: 28, hitAdv: "down", blockAdv: -18, damage: 90, guard: "mid", hitbox: { x1: 50, x2: 130, y1: 0, y2: 230 }, hurtExtend: { x1: 0, x2: 30, y1: 40, y2: 160 }, push: 16, airInvincible: 10, airBlock: false, fall: "slow", airHit: "down", counter: { down: 15 } },
        pillarHeavy: { name: "闇柱・極", kind: "special", startup: 15, active: 6, recovery: 36, hitAdv: "down", blockAdv: -28, damage: 100, guard: "mid", hitbox: { x1: -10, x2: 70, y1: 0, y2: 240 }, hurtExtend: { x1: 0, x2: 40, y1: 60, y2: 160 }, push: 10, airInvincible: 16, airBlock: false, airHit: "down", hold: { frames: 60, rise: 1, slam: 16 }, counter: { down: 20 } }, // ver 0.17.0：縛り 24F→60F（同じ高さ）。ゲンマが動けるようになってから約15F縛ったまま。縛っている間に追撃が当たる（BATTLE.holdFollowUp）
        // 後ろ：呪縛陣。地面に罠を置く（3秒・1つまで）。踏んだ相手は少しの間動けない。跳べば避けられ、しゃがみガードで防げる
        trapLight: { name: "呪縛陣・近", kind: "special", startup: 18, active: 1, recovery: 18, hitAdv: 0, blockAdv: -6, damage: 30, guard: "low", hitbox: null, push: 0, bind: 40, groundOnly: true, airHit: "stand", projectile: { speed: 0, width: 64, height: 16, spawnX: 70, y: 8, trap: true, life: 180 } },
        trapMedium: { name: "呪縛陣", kind: "special", startup: 20, active: 1, recovery: 18, hitAdv: 0, blockAdv: -6, damage: 30, guard: "low", hitbox: null, push: 0, bind: 40, groundOnly: true, airHit: "stand", projectile: { speed: 0, width: 64, height: 16, spawnX: 150, y: 8, trap: true, life: 180 } },
        trapHeavy: { name: "呪縛陣・遠", kind: "special", startup: 24, active: 1, recovery: 18, hitAdv: 0, blockAdv: -6, damage: 30, guard: "low", hitbox: null, push: 0, bind: 40, groundOnly: true, airHit: "stand", projectile: { speed: 0, width: 64, height: 16, spawnX: 260, y: 8, trap: true, life: 180 } },
        // ---- 空中の必殺技（ふつうは1回のジャンプで1回。浮いている間は何度でも。後ろ＋必殺技は方向なしと同じ） ----
        airOrbLight: { name: "空異空間弾・落", kind: "special", startup: 10, active: 1, recovery: null, hitAdv: 6, blockAdv: 0, damage: 50, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 40, y2: 100 }, push: 10, stall: "drift", landingLag: 6, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 3.8, fall: 7.2, width: 32, height: 32, spawnX: 40, y: 50, portal: true, vanishOnHit: true } },
        airOrbMedium: { name: "空異空間弾", kind: "special", startup: 10, active: 1, recovery: null, hitAdv: 6, blockAdv: 0, damage: 55, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 40, y2: 100 }, push: 10, stall: "drift", landingLag: 6, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 6, fall: 5.6, width: 32, height: 32, spawnX: 46, y: 58, portal: true, vanishOnHit: true } },
        airOrbHeavy: { name: "空異空間弾・遠", kind: "special", startup: 10, active: 1, recovery: null, hitAdv: 6, blockAdv: 0, damage: 60, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 40, y1: 40, y2: 100 }, push: 10, stall: "drift", landingLag: 6, airHit: "stand", counter: { adv: 6 }, projectile: { speed: 8, fall: 3.3, width: 32, height: 32, spawnX: 52, y: 66, portal: true, vanishOnHit: true } },
        // 前：空渡り。攻撃しないワープ。弱＝前へ、中＝真上の高い所へ、強＝相手の真上へ。現れたあと、相手の方を向いて空中攻撃を出せる
        airWalkLight: { name: "空渡り・前", kind: "special", startup: 4, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, stall: "stop", teleport: { to: "airForward", mark: 2, at: 8 }, airTotal: 10, pass: true },
        airWalkMedium: { name: "空渡り・昇", kind: "special", startup: 4, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, stall: "stop", teleport: { to: "airUp", mark: 2, at: 8 }, airTotal: 10, pass: true },
        airWalkHeavy: { name: "空渡り・天", kind: "special", startup: 4, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, stall: "stop", teleport: { to: "above", mark: 2, at: 10 }, airTotal: 12, pass: true },
        // 下：影落とし。消えて地面に現れる。弱＝真下、中＝少し前、強＝少し後ろ
        airDropLight: { name: "影落とし", kind: "special", startup: 6, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, stall: "stop", teleport: { to: "ground", dx: 0, mark: 2, at: 9 }, landingLag: 8, pass: true },
        airDropMedium: { name: "影落とし・前", kind: "special", startup: 6, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, stall: "stop", teleport: { to: "ground", dx: 60, mark: 2, at: 9 }, landingLag: 8, pass: true },
        airDropHeavy: { name: "影落とし・後", kind: "special", startup: 6, active: 0, recovery: null, damage: 0, guard: "mid", hitbox: null, push: 0, stall: "stop", teleport: { to: "ground", dx: -60, mark: 2, at: 9 }, landingLag: 8, pass: true },
        throw: { name: "闇引き", kind: "throw", startup: 5, active: 2, recovery: 22, damage: 120, hitbox: { x1: 0, x2: 52, y1: 0, y2: 155 }, fall: "slow", toss: { up: 6.6, forward: 1.6 } },
        // ---- ゲージ技 ----
        // 1ゲージ：冥府球。目の前に大きな闇の球を出す。8回当たって最後にダウン。出だしから球が出るまで無敵。ガードされても消えずに押し続け、相手の飛び道具を消す
        super1: { name: "冥府球", kind: "super", cost: 1, freeze: 24, startup: 14, active: 1, recovery: 30, hitAdv: "down", blockAdv: -4, damage: 40, guard: "mid", hitbox: null, hurtExtend: { x1: 0, x2: 50, y1: 70, y2: 140 }, push: 40, emergeInvincible: 14, airBlock: false, airHit: "down", projectile: { speed: 3, width: 110, height: 110, spawnX: 80, y: 85, portal: true, multi: { hits: 8, interval: 8, hitAdv: 0, push: 20, airLift: 3 } } },
        // 3ゲージ：百鬼門。6秒間、画面のあちこちにランダムで門が開き、少しあとに相手へ向かって球が出る（数字は BATTLE.hyakki）。
        //   ゲンマがダウンなどで動けない間も門は開き続ける。暗転が終わればすぐ動ける
        super3: { name: "百鬼門", kind: "super", cost: 3, freeze: 40, startup: 1, active: 1, recovery: 0, hitAdv: 0, blockAdv: 0, damage: 0, guard: "mid", hitbox: null, push: 0, gates: true },
        // 百鬼門の門から出る球（ボタンでは出せない）
        gateOrb: { name: "百鬼門の球", kind: "special", super: true, startup: 1, active: 1, recovery: 20, hitAdv: 6, blockAdv: -6, damage: 40, guard: "mid", hitbox: null, push: 10, airHit: "stand", projectile: { speed: 6, width: 30, height: 30 } },
        burst: { name: "バースト", kind: "burst", cost: 2, startup: 16, active: 6, recovery: 22, invincible: 21, blockStun: 12, damage: 0, guard: "mid", hitbox: null, area: { x1: -130, x2: 130, y1: -60, y2: 220 }, blow: { up: 9, forward: 10 } },
      },
    },
  };

  // 方向キーを2回押したとみなす間隔（1回目を押してから何フレーム以内に2回目を押すか）
  const DOUBLE_TAP_WINDOW = 12;

  // 共通の戦闘ルールの数値
  const BATTLE = {
    roundSeconds: 60, // 1ラウンドの時間（秒）
    winsToMatch: 2, // 何ラウンド先取で勝ちか
    // 影縫い：相手が技を出してから当たる時間が終わるまで、その技の当たる範囲をこれだけ広げた範囲に
    // 体が入っていると、後ろを押しても下がらずその場で立ちガードの構えになる（ピクセル）
    shadowStitchX: 30, // 前後に広げる幅
    shadowStitchY: 15, // 上下に広げる幅
    // コンボ補正：1発目100%、そこから1発ごとに comboScaleStep %ずつ下がり、comboScaleMin %より下がらない
    comboScaleStep: 10,
    comboScaleMin: 10,
    // 4ボタンのキャラだけの補正：上の割合から、さらに引く（%）。その連続技が終わるまで続く。合わせても comboScaleMin より下がらない
    throwScale: 20, // 投げのあとの追撃
    cancelScale: 10, // 連続技の途中でキャンセルを使うたびに
    chipRate: 10, // 必殺技をガードしたときに減る体力（ダメージの何%か）
    backstepPunishRate: 125, // バックステップの止まり際に攻撃・投げを受けたときのダメージ（%。連続技の1発目だけ）
    throwInputWindow: 2, // 弱と強（4ボタンのキャラは弱と中）をこのフレーム数以内のずれで押せば「同時押し」とみなす
    untechableThrowGuard: 4, // 投げ抜けできない投げは、のけぞり・ガード硬直・起き上がりのあと、このフレーム数のあいだ掴めない
    throwTechWindow: 8, // 投げが決まってから何フレーム以内にU＋Iを押せば投げ抜けできるか
    throwFinish: 30, // 投げきったあと、投げた側が動けるまで（F）
    backThrowFrames: 12, // 後ろ投げ（4ボタンのキャラ）：投げ抜けの受付のあと、相手を後ろへ回すのにかかる時間
    throwBroken: 10, // 掴んだ相手にバーストを出されたとき、投げようとした側が動けない時間
    throwTechStun: 14, // 投げ抜けしたあと、両方が動けるまで（F）
    throwTechPush: 40, // 投げ抜けで離れる距離（ピクセル、それぞれ）
    airHitLow: 12, // 空中攻撃が表どおりの有利になる高さ（着地の何フレーム前より下で当てたか）
    hitstopHit: 8, // 当たった瞬間に止まる時間（F）
    hitstopBlock: 5, // ガードした瞬間に止まる時間（F）
    // 4ボタンのキャラの攻撃は長めに止める。[弱, 中, 強]・必殺技。カウンターヒットはさらに counter だけ長い（F）
    hitstop4: { hit: [10, 13, 16], hitSpecial: 15, block: [7, 9, 11], blockSpecial: 10, counter: 8 },
    counterRate: 120, // カウンターヒットのダメージ（%）
    glideFrames: 16, // 相手を運ぶ技・位置が入れ替わる技の、動ききるまでの時間（F）
    // ---- ver 0.17.0 の調整（false / 0 で ver 0.16.0 と同じ） ----
    wakeupAct: true, // 起き上がったフレームから、すべての行動を出せる
    airGroundDown: 3, // 1つの連続技で、地上にいるときに空中攻撃をこの回数受けたら、その1発でダウン（永久コンボ対策）。0 で前と同じ
    airDropInPlace: true, // 空中投げ（ゴウの空岩落とし）は、一緒に落ちて叩きつけずに、掴んだ所で相手を真下へ落とす
    holdFollowUp: true, // 闇柱・極（ゲンマ）で縛っている間も攻撃が当たる（当たると縛りが解けて落ちる）
    holdOnce: true, // 縛られている相手に闇柱・極が当たっても縛り直さない（SC2 > SC2 > … で浮かせ続けないように）。縛っている間にRCを使えば縛り直せる。false で前と同じ
    preJumpDodge: true, // 投げ抜けできない投げ（岩落とし・金剛中の投げなど）は、踏み切り中の相手を掴めない。false で踏み切り中も掴む
    preJumpThrowDodge: true, // ver 0.17.5：ふつうの投げ（T・T4）も、踏み切り中の相手を掴めない。false で前と同じ（踏み切り中も掴む）
    preFreezeJumpDodge: true, // ver 0.17.5：大地落とし（ゴウの1G）の暗転より前に押したジャンプは、ガード硬直中の先行入力でも避けられる。false で前と同じ
    trapMid: true, // 罠（呪縛陣）を、しゃがみガードだけでなく立ちガードでも防げるようにする。false で前と同じ下段
    preJump: 3, // ジャンプの踏み切り（F）。この間は地上の立ち状態（投げは掴めない）で、そのあと空中へ。0 で前と同じ（押したフレームに跳ぶ）
    downFrames: 50, // ダウンしてから起き上がるまで（F、この間は攻撃が当たらない）
    introFrames: 100, // ラウンド開始の表示の時間（F）
    roundEndFrames: 150, // KO・時間切れの表示の時間（F）
    // ゲージ：満タン（max）でゲージ技を1回出せる。次のラウンドに持ち越す。
    //   溜まる量は「相手（自分）の体力をぜんぶ減らしたら」の値。1割減らせばその1割だけ溜まる
    gauge: {
      max: 100,
      dealt: 50, // 相手の体力を減らしたとき（攻めた側）
      taken: 40, // 自分の体力を減らされたとき（守った側）
      blocked: 15, // 技をガードさせたとき（攻めた側。技のダメージで数える）
      guarded: 20, // 技をガードしたとき（守った側。技のダメージで数える）
      guardedProjectile: 40, // 飛び道具をガードしたとき（守った側。食らったときと同じ）
    },
    // 4ボタンのキャラのゲージ：最大 bars 本（1本＝max）。使い道が多いので溜まる量も多い。数字の意味は gauge と同じ
    gauge4: {
      bars: 3,
      dealt: 150,
      taken: 120,
      blocked: 45,
      guarded: 60,
      guardedProjectile: 120,
      gain: 3, // 前に出たときに増える量（aggressive.gain の代わり）
      cancelledRate: 50, // キャンセルしたあと、その連続技が終わるまでの、攻めた側の溜まり方（%）
    },
    // キャンセル（共通）：0.5本で、攻撃・ステップ・ジャンプを途中で止める（何もしていないときも使える）。freeze の間は画面が止まり、押した方向に勢いがつく
    cancel: { cost: 1, freeze: 20, slide: 9, airForward: 7, airUp: 9, airDown: 14, cool: 30, mash: 20, apart: 8 },
    //   cool＝使ったあと、次の攻撃が当たらなければ何フレーム使えないか。mash＝その間に連打したら、最後に押してから何フレーム使えないか。
    //   apart＝中か強を押したあと、何フレーム空けないと同時押しと数えないか（別々に連打したときの暴発を防ぐ）
    // ダウンする技（4ボタンのキャラ）：すぐ倒れず、低く浮いて（slow＝ゆっくり落ちる・それ以外＝地面で1回はねる）から倒れる。
    //   その間、当てた側が動けない時間＋ extra フレームだけ当たり判定が残る（飛び道具なら projectile ＋ extra。長くても limit）。1つの連続技で max 回まで
    tumble: { slowUp: 5.2, slowGravity: 0.4, hopUp: 3, bounceUp: 7.2, extra: 3, projectile: 30, limit: 45, max: 3, cancelTime: 40, downCut: 20 },
    // ゲージガード（共通）：必殺技ボタンを押したままガード。始めに start、そのあと1フレームに drain（1本＝10000）減る。離れる距離が push %＋ pushAdd ピクセルになり、削られない
    // 影重ね（3ゲージ技）：frames の間、delay フレーム前の自分と同じ動きをする影が付く。影の攻撃は damageRate %のダメージで、止まる時間は hitstop。
    //   lift＝影の攻撃が、浮いている相手に届く高さをどれだけ足すか（ダウンする技のあとを追撃できるように）。gaugeRate＝その間に自分のゲージが溜まる割合（%）
    //   影がいる間、相手はバーストを出せない
    //   mixup＝影か本人の下段（中段）を防いでから何フレーム以内に、もう片方の中段（下段）が来たらガードできないか
    // 金剛（ゴウの3ゲージ技）：frames の間、すべての投げの掴める距離が reach ピクセル伸び、ふつうの投げも投げ抜けできなくなる。
    //   kongoArmor の技に踏ん張りが付く。付いている間は相手がバーストを出せず、自分のゲージは gaugeRate %しか溜まらない
    //   ver 0.17.0：reach 0 で、投げが伸びる・ふつうの投げも抜けられない・踏ん張り、はなくなる。代わりに stepSpeed %の速さの踏み込み（止まり際まで無敵）、
    //   jumpArmor＝1回のジャンプで1発踏ん張る、踏み込みキャンセルの補正なし。相手がバーストを出せないのはそのまま
    kongo: { frames: 360, reach: 0, gaugeRate: 50, stepSpeed: 130, jumpArmor: true },
    // 百鬼門（ゲンマの3ゲージ技）：frames の間、every フレームごとに画面のどこかに門が開き、delay フレームあとに相手へ向かって speed の速さで球が出る。
    //   門は画面の端から margin ピクセルより内側、地面から low〜high ピクセルの高さに開く。付いている間は相手がバーストを出せず、自分のゲージは gaugeRate %しか溜まらない
    hyakki: { frames: 360, every: 40, delay: 30, speed: 6, margin: 60, low: 60, high: 220, gaugeRate: 50 },
    echo: { frames: 360, delay: 12, mixup: 16, damageRate: 50, hitstop: 6, lift: 40, gaugeRate: 50 },
    //   air＝空中でも、相手と反対＋必殺技で構えて防げる（防げる技はふつうの空中ガードと同じ）
    //   share＝離れる距離のうち守った側が下がる割合（%。ふつうのガードは40）。画面端などで下がれない分は、下がれる側が下がる（both）
    //   projectileStun＝飛び道具をゲージガードしたときに短くなるガード硬直（F。ver 0.17.3 で 8 → 10）。そのときは離れる距離はふつうのガードと同じ
    //   start＝構え始めに1回だけ減る量（500＝0.05本）。必殺技ボタンか後ろを離すと、次はまた start から。drain＝そのあと1フレームに減る量
    gaugeGuard: { start: 500, drain: 84, push: 200, pushAdd: 100, air: true, share: 50, both: true, projectileStun: 10 },
    bufferLimit: 20, // ダウン中の先行入力を覚えておくフレーム（ver 0.17.3）。これより前に押したボタンは、起き上がりで出ない。0 で前と同じ（ずっと覚える）
    riseLightStun: 5, // 昇りの空中弱（JA）を地上でガードしたときの硬直の上限（F）。次の空中攻撃の前に、対空の必殺技を出せる。0 で前と同じ
    riseHeavyStun: true, // ver 0.17.3：昇りで出した空中強（JC）にも riseLightStun の上限を使う。false で前と同じ
    antiAirBeats: true, // 地上の対空無敵の技（天衝掌・つかみ上げ・闇柱）は、当たる時間が終わるまで空中の必殺技に負けない（空中から撃った球は消す。空中の必殺技の無敵も効かない）
    burstWindow: 4, // バーストの同時押し（弱＋中＋強）のずれを、何フレームまで許すか
    superFreeze: 40, // ゲージ技を出した瞬間に、画面が止まる時間（F。暗転）
    // 消極的な動きのペナルティ：前に出ず（その場にいる・下がる・しゃがむ・バックステップ・前後に行ったり来たり）、飛び道具しか撃たない時間が
    // frames フレーム続くと、そこから every フレームごとにゲージが drain 減る。
    // 「自分から前に進んだ距離 − 自分から下がった距離」が advance ピクセル以上増えるか（歩く・走る・ステップ・ワープ・ジャンプ、どれでもよい）、
    // 飛び道具でない攻撃（投げ・ゲージ技も）をすると数え直し。下がってから同じだけ戻っても数え直しにならない
    // （大きく下がったときは、下がった所から back ピクセル＋ advance ピクセル前に出れば数え直し）。
    // 相手に体がくっつくくらい（すき間 closeGap ピクセル以下）で前に歩いているときも数え直し（押していて進めないだけなので）。
    // 攻撃を受けている・ガードしている・倒れている間は数えない（止まるだけで、数え直しにはならない）
    passive: { frames: 300, every: 60, drain: 3, advance: 40, back: 120, closeGap: 20 },
    // 積極的な動きのボーナス：上と同じ「前に進んだ距離 − 下がった距離」が、そのラウンドで一番前に出た記録を
    // distance ピクセル更新するたびに、ゲージが gain 増える（前に歩く・走る・前ジャンプなど）。
    // 攻撃で押し戻された分は引かれないが、自分から下がった分は取り戻すまで増えない（前後の往復では溜まらない）
    aggressive: { distance: 40, gain: 2 },
  };

  const IDS = Object.keys(CHARACTERS);
  // ver 0.11.7 までの3ボタンのキャラ。4ボタンで作り直すまで選択画面には出さない（データと動きは残してある）
  const LEGACY_IDS = IDS.filter((id) => CHARACTERS[id].buttons !== 4);
  // 選べるキャラ。作り直したキャラをここに足していく
  const roster = { active: ["soma", "gou4", "genma4"] };

  // 投げ（と投げ抜け）の同時押し：弱＋強。4ボタンのキャラは弱＋中
  const throwButtons = (id) => SF.input.BUTTON.LIGHT | (CHARACTERS[id].buttons === 4 ? SF.input.BUTTON.MEDIUM : SF.input.BUTTON.HEAVY);

  SF.characters = { CHARACTERS, IDS, LEGACY_IDS, roster, throwButtons, DOUBLE_TAP_WINDOW, BATTLE };
})(globalThis);

#!/bin/bash
# 癖読みAIを、前のモデルから続けて1回学び直す（4コアで約1時間20分）。途中で止まっても、同じコマンドで続きから動く。
# 使い方: bash tools/ai/pipeline.sh 作業フォルダ 前のモデルのフォルダ [保存先フォルダ] [種（初めは1）]
#   前のモデルのフォルダ：league/キャラ・base/キャラ・キャラ-種類 に model.bin があるもの（このスクリプトの作業フォルダと同じ形）
#   できた候補は 作業フォルダ/ai-data.js。ゲームには入れない。node tools/ai/gate.js で合格したものだけを入れる
#   長さは LEAGUE（45）・BASE（30）・SPEC（0）分。SPEC を 12 などにすると、癖ごとの専門AI 15個も育てる（ver 0.17.4 からゲームでは使っていない）。MIX＝専門AIの練習相手に足す、別のモデルのフォルダ（1つ）
# 学習中にコードを直しても影響しないよう、リポジトリの写しから動かすこと。先に連続技とセットプレイのデータを作り終えておく
set -eo pipefail
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1
W=$(realpath -m "$1"); OLD=$(realpath "$2"); KEEP=${3:+$(realpath -m "$3")}; SEED=${4:-1}
cd "$(dirname "$0")/../.."
CHARS=(soma gou4 genma4); ALL=soma,gou4,genma4
mkdir -p "$W/ok"
say() { echo "$(date +%H:%M:%S) $*" | tee -a "$W/pipeline.log"; }
trap 'say "失敗（$LINENO 行目）"' ERR
keep() { [ -z "$KEEP" ] || { mkdir -p "$KEEP"; cp -r "$@" "$KEEP/"; }; }
stage() { [ ! -f "$W/ok/$1" ] && say "$1"; }

# 記録：何から、どの設定で学んだか
[ -f "$W/recipe.txt" ] || { echo "ver $(node -p 'require("./package.json").version') 種 $SEED league ${LEAGUE:-45}分 base ${BASE:-30}分 専門 ${SPEC:-0}分 前のモデル $OLD 足した相手 ${MIX:-なし}"; sha256sum src/core/{characters,game,cpu-play,combo-data,setplay-data,ai}.js; } > "$W/recipe.txt"
keep "$W/recipe.txt"

# 1. 全体の学習：3キャラと弱点さがし役を同時に
if stage league; then
  rm -rf "$W/league"
  python3 tools/ai/league.py "$W/league" --merge "$OLD/league" --init 1,1,1 --minutes "${LEAGUE:-45}" --seed "$SEED" > "$W/league.txt" 2>&1
  for c in "${CHARS[@]}"; do [ -s "$W/league/$c/model.bin" ]; done
  keep "$W/league"; touch "$W/ok/league"
fi

# 2. 癖読みの土台：3キャラ同時（一緒に育っている相手とも戦う）
if stage base; then
  P=(); i=0
  for c in "${CHARS[@]}"; do
    mkdir -p "$W/base/$c"
    python3 tools/ai/train.py "$W/base/$c" --char "$c" --opps $ALL --habits "$W/league" --init "$OLD/base/$c/model.bin" --workers 1 --minutes "${BASE:-30}" --lr 6e-4 --seed $((SEED * 100 + 10 + i)) > "$W/base-$c.txt" 2>&1 & P+=($!); i=$((i + 1))
  done
  for p in "${P[@]}"; do wait "$p"; done
  keep "$W/base"; touch "$W/ok/base"
fi

# 3. 癖の人がすることの割合（habit-rate.json）を、今のモデルで測り直す
if stage rate; then node tools/ai/read-table.js "$W/base" "$W/league"; cp tools/ai/habit-rate.json "$W/"; keep "$W/habit-rate.json"; touch "$W/ok/rate"; fi
cp "$W/habit-rate.json" tools/ai/habit-rate.json

# 4. 癖ごとの専門AI 15個：4つずつ（SPEC を決めたときだけ）
one() {
  d="$W/$1-$2"; [ -f "$W/ok/$1-$2" ] && exit 0
  mkdir -p "$d"
  python3 tools/ai/train.py "$d" --char "$1" --opps $ALL --habits "$W/base,$W/league${MIX:+,$MIX}" --one "$3" --init "$OLD/$1-$2/model.bin" --workers 1 --minutes "$SPEC" --seed "$4" > "$d.txt" 2>&1
  [ -z "$KEEP" ] || cp -r "$d" "$KEEP/"
  touch "$W/ok/$1-$2"
}
export -f one; export W OLD KEEP ALL SPEC MIX
if [ "${SPEC:-0}" != 0 ] && stage special; then
  s=$((SEED * 100 + 20))
  for c in "${CHARS[@]}"; do for k in guard:0,1 jump:3 normal:4 throw:5 special:6; do s=$((s + 1)); echo "$c ${k%%:*} ${k##*:} $s"; done; done | xargs -P4 -L1 bash -ec 'one "$@"' _
  touch "$W/ok/special"
fi

# 5. 候補を1つのファイルに
A=()
for c in "${CHARS[@]}"; do A+=("$c=$W/base/$c/model.bin"); [ "${SPEC:-0}" = 0 ] || for k in guard jump normal throw special; do A+=("${c}_$k=$W/$c-$k/model.bin"); done; done
rm -f "$W/ai-data.js"; node tools/ai/pack.js --out "$W/ai-data.js" "${A[@]}" > "$W/pack.txt"
keep "$W/ai-data.js" "$W/pipeline.log"
say "できあがり。node tools/ai/gate.js $W/ai-data.js で確かめる"

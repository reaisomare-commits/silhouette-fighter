// 学習したモデルを、ゲームに入れるファイル（src/core/ai-data.js）にする。数字を8ビットの整数にして小さくする。
// 使い方: node tools/ai/pack.js soma=モデル.bin [gou4=モデル.bin …] [soma_jump=跳んでばかりの相手に強いモデル.bin …]（種類は habits.js の STYLES）
const fs = require("node:fs");
const path = require("node:path");
const { writeCharData } = require("../data-file.js");
require("./rollout.js");
const AI = globalThis.SF.ai;
const FILE = path.join(__dirname, "../../src/core/ai-data.js");
const NOTE = "癖読みAIのモデル（tools/ai/pack.js が作る。手で直さない）。学習のしかたは tools/ai/train.py";
// モデル.bin → { version, sizes, scale, data }
function pack(file) {
  const buf = fs.readFileSync(file);
  const n = buf.readInt32LE(0);
  const sizes = Array.from({ length: n }, (_, i) => buf.readInt32LE(4 + i * 4));
  let at = 4 + n * 4;
  const scale = [];
  const parts = [];
  for (let l = 0; l + 1 < n; l++)
    for (const count of [sizes[l] * sizes[l + 1], sizes[l + 1]]) {
      const v = Array.from({ length: count }, (_, i) => buf.readFloatLE(at + i * 4));
      at += count * 4;
      const s = Math.max(1e-9, v.reduce((m, x) => Math.max(m, Math.abs(x)), 0)) / 127;
      scale.push(Number(s.toPrecision(8)));
      const out = Buffer.alloc(count);
      v.forEach((x, i) => out.writeInt8(Math.max(-127, Math.min(127, Math.round(x / s))), i));
      parts.push(out);
    }
  return { version: AI.VERSION, sizes, scale, data: Buffer.concat(parts).toString("base64") };
}
module.exports = { pack };

if (require.main === module) {
  // --out 別のファイル：ゲームのファイルは変えずに、候補として作る（gate.js で確かめてから入れ替える）
  const args = process.argv.slice(2);
  const o = args.indexOf("--out");
  const file = o < 0 ? FILE : path.resolve(args.splice(o, 2)[1]);
  const made = globalThis.SF.constants.VERSION;
  writeCharData(file, NOTE, "aiData", "rate", JSON.parse(fs.readFileSync(path.join(__dirname, "habit-rate.json"), "utf8")), made); // 癖の人がすることの割合（read-table.js）
  for (const arg of args) {
    const [char, from] = arg.split("=");
    const model = pack(from);
    const { sizes } = model;
    if (sizes[0] !== AI.OBS + AI.HABITS || sizes[sizes.length - 1] !== AI.N) throw new Error(`癖読みAIのモデルではない（入力 ${sizes[0]}）`);
    const size = writeCharData(file, NOTE, "aiData", char, model, made);
    console.log(`${char}: 保存しました（全部で ${Math.round(size / 1024)}KB）`);
  }
}

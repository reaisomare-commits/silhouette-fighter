// 動画の場面を、描かずに計算だけ動かして、何が起きたかを出す（字幕と動きが合っているかの確かめ）
// 使い方: node tools/video/check.js 動画の名前 [場面の題名に含まれる文字]
const fs = require("node:fs");
const path = require("node:path");
for (const f of ["constants", "rng", "input", "keyconfig", "characters", "game", "combo"]) require(`../../src/core/${f}.js`);
require("./studio.js");
require("./scenes.js");
const SF = globalThis.SF;
const [name, only] = process.argv.slice(2);
const combos = JSON.parse(fs.readFileSync(path.join(__dirname, "combos.json"), "utf8"));
let list = SF.videos[name](combos);
if (only) list = list.filter((s) => !s.card && (s.title || s.log || "").includes(only));
const studio = SF.studio.createStudio(null);
studio.load(list);
while (studio.tick());

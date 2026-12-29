# 動画づくりの道具

ゲームの計算と描画をそのまま使い、決めた入力でキャラを動かして、字幕・入力の履歴・キーを重ねて mp4 にする（音なし、960×540・30fps）。

1. `node tools/find-combos.js 保存先/soma.json --char soma`（ゴウ・ゲンマも）：今の数字でコンボを探す
2. `node tools/video/pick.js 保存先`：技の見本の置き方と、入門・最難関のコンボを選んで `tools/video/combos.json` に書く
3. `node tools/video/check.js 動画の名前`：描かずに動かして、場面ごとに何が起きたか（当たった・ガードした・ダメージ）を出す
4. `node tools/video/record.js 動画の名前 出力.mp4`：録る（`--png 秒 出力.png` で1枚だけ）

動画の名前：`tutorial`（操作チュートリアル）・`soma`・`gou4`・`genma4`（キャラ紹介とコンボ）。中身は `scenes.js`、しくみは `studio.js`。
書き方はプロジェクトの決まり（A・B・C＝弱・中・強、S＝必殺技、方向はテンキー、J＝空中、T＝投げ、RC・1G・3G・BU・GG）。

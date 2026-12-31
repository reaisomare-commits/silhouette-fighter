// combo-data.js・setplay-data.js を書く。1つのファイルに全キャラのデータを入れ、書きかえるのは今探したキャラの行だけ
const fs = require("node:fs");

function writeCharData(file, title, name, char, data, version) {
  const rows = {};
  const made = {}; // どの ver の数字で作ったか（行ごと）
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const v = /^  \/\/ (\w+)：ver (.*) の数字で作った$/.exec(line);
      if (v) made[v[1]] = v[2];
      const m = new RegExp(`^  SF\\.${name}\\.(\\w+) = (.*);$`).exec(line);
      if (m) rows[m[1]] = m[2];
    }
  }
  rows[char] = JSON.stringify(data);
  made[char] = version;
  const body = Object.keys(rows)
    .sort()
    .map((c) => `${made[c] ? `  // ${c}：ver ${made[c]} の数字で作った\n` : ""}  SF.${name}.${c} = ${rows[c]};`)
    .join("\n");
  const text = `// ${title}\n(function (root) {\n  const SF = (root.SF = root.SF || {});\n  SF.${name} = SF.${name} || {};\n${body}\n})(globalThis);\n`;
  fs.writeFileSync(file, text);
  return text.length;
}

module.exports = { writeCharData };

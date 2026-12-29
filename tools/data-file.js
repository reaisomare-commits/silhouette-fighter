// combo-data.js・setplay-data.js を書く。1つのファイルに全キャラのデータを入れ、書きかえるのは今探したキャラの行だけ
const fs = require("node:fs");

function writeCharData(file, title, name, char, data) {
  const rows = {};
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = new RegExp(`^  SF\\.${name}\\.(\\w+) = (.*);$`).exec(line);
      if (m) rows[m[1]] = m[2];
    }
  }
  rows[char] = JSON.stringify(data);
  const body = Object.keys(rows)
    .sort()
    .map((c) => `  SF.${name}.${c} = ${rows[c]};`)
    .join("\n");
  const text = `// ${title}\n(function (root) {\n  const SF = (root.SF = root.SF || {});\n  SF.${name} = SF.${name} || {};\n${body}\n})(globalThis);\n`;
  fs.writeFileSync(file, text);
  return text.length;
}

module.exports = { writeCharData };

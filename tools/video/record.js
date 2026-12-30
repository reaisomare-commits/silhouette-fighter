// 動画を録る：tools/video/page.html をブラウザ（Playwright の Chromium）で開き、場面を1フレームずつ描いて、
// 2フレームに1枚（30fps）を ffmpeg で mp4 にする。音は入れない。
// 使い方: node tools/video/record.js 動画の名前 出力.mp4 [--from 秒] [--to 秒] [--png 秒 出力.png]
//   動画の名前は scenes.js の SF.videos のキー（tutorial・soma・gou4・genma4）。
//   コンボの手順は tools/video/combos.json（tools/video/pick-combos.js が作る）から読む。
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

async function main() {
  const [name, out] = process.argv.slice(2);
  const opt = (k) => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : null;
  };
  const from = Number(opt("--from") || 0) * 60;
  const to = opt("--to") ? Number(opt("--to")) * 60 : Infinity;
  const pngAt = opt("--png");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  page.on("console", (m) => (m.type() === "error" ? console.error("console:", m.text()) : process.argv.includes("--log") && console.log(m.text())));
  await page.goto("file://" + path.join(__dirname, "page.html"));
  const combos = JSON.parse(fs.readFileSync(path.join(__dirname, "combos.json"), "utf8"));
  const total = await page.evaluate(([n, c]) => {
    window.STUDIO = SF.studio.createStudio(document.getElementById("screen"));
    return window.STUDIO.load(SF.videos[n](c));
  }, [name, combos]);
  console.log(`${name}: ${total}F（${(total / 60).toFixed(1)}秒）`);

  if (process.argv.includes("--log")) {
    await page.evaluate(() => {
      while (window.STUDIO.tick());
    });
    await browser.close();
    return;
  }
  if (pngAt) {
    const at = Math.round(Number(pngAt) * 60);
    const url = await page.evaluate((n) => {
      for (let i = 0; i <= n; i++) window.STUDIO.tick();
      return document.getElementById("screen").toDataURL("image/png");
    }, at);
    fs.writeFileSync(process.argv[process.argv.indexOf("--png") + 2], Buffer.from(url.split(",")[1], "base64"));
    await browser.close();
    return;
  }

  const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", "30", "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
  let f = 0;
  for (;;) {
    // 60F（2秒ぶん）ずつ描いて、30枚を受け取る
    const batch = await page.evaluate(([start, from, to]) => {
      const imgs = [];
      let i = start;
      for (; i < start + 60; i++) {
        if (!window.STUDIO.tick()) return { imgs, done: true, i };
        if (i < from || i >= to) continue;
        if (i % 2 === 0) imgs.push(document.getElementById("screen").toDataURL("image/jpeg", 0.92));
      }
      return { imgs, done: i >= to, i };
    }, [f, from, to]);
    for (const u of batch.imgs) if (!ff.stdin.write(Buffer.from(u.split(",")[1], "base64"))) await new Promise((r) => ff.stdin.once("drain", r));
    f = batch.i;
    if (batch.done) break;
  }
  ff.stdin.end();
  await new Promise((r) => ff.on("close", r));
  await browser.close();
  console.log(`→ ${out}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

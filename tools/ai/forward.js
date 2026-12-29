// モデルの計算を速くする（学習の道具だけが使う。ゲームの中では ai.js の forward を使う）。
// 中身は forward.c を次の手順で変換したもの：
//   clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry -Wl,--import-memory -o f.wasm tools/ai/forward.c（結果を base64 で CODE に入れる）
const CODE = "AGFzbQEAAAABDwJgAAF/YAd/f39/f39/AAIPAQNlbnYGbWVtb3J5AgACAwMCAAEEBQFwAQEBBggBfwFBgIgECwcQAgRoZWFwAAAFbGF5ZXIAAQqeBQIIAEGAiISAAAuSBQIHfwN7I4CAgIAAQYAgayIHJICAgIAAAkACQAJAAkACQAJAIARBAUgNACAEQQFxIQggBEEBRw0BQQAhCUEAIQoMAgsgBUEBSA0EIAYNAgwDCyAEQf7///8HcSELQQAhCSAAIQRBACEKA0ACQCAEKgIAQwAAAABbDQAgByAJQQJ0aiAKNgIAIAlBAWohCQsCQCAEQQRqKgIAQwAAAABbDQAgByAJQQJ0aiAKQQFqNgIAIAlBAWohCQsgBEEIaiEEIAsgCkECaiIKRw0ACwsCQCAIRQ0AIAAgCkECdGoqAgBDAAAAAFsNACAHIAlBAnRqIAo2AgAgCUEBaiEJCyAFQQBMDQICQCAJQQFIDQBBACEMA0AgASAMQQJ0Ig1qIQggAiANaiIE/QAAECEOIAT9AAAAIQ8gByEEIAkhCgNAIA4gACAEKAIAIgtBAnRq/QkCACIQIAggCyAFbEECdGoiC/0AABD95gH95AEhDiAPIAv9AAAAIBD95gH95AEhDyAEQQRqIQQgCkF/aiIKDQALIAMgDWoiBCAO/QwAAAAAAAAAAAAAAAAAAAAAIhD96QEgDiAGG/0LABAgBCAPIBD96QEgDyAGG/0LAAAgDEEIaiIMIAVODQQMAAsLIAZFDQELQQAhBANAIAJBEGr9AAAAIQ4gAyAC/QAAAP0MAAAAAAAAAAAAAAAAAAAAACIP/ekB/QsAACADQRBqIA4gD/3pAf0LAAAgAkEgaiECIANBIGohAyAEQQhqIgQgBUgNAAwCCwtBACEEA0AgAv0AAAAhDiADQRBqIAJBEGr9AAAA/QsAACADIA79CwAAIAJBIGohAiADQSBqIQMgBEEIaiIEIAVIDQALCyAHQYAgaiSAgICAAAsAMgRuYW1lAAcGZi53YXNtAQ4CAARoZWFwAQVsYXllcgcSAQAPX19zdGFja19wb2ludGVyADgJcHJvZHVjZXJzAQxwcm9jZXNzZWQtYnkBDFVidW50dSBjbGFuZxExOC4xLjMgKDF1YnVudHUxKQA1D3RhcmdldF9mZWF0dXJlcwMrD211dGFibGUtZ2xvYmFscysIc2lnbi1leHQrB3NpbWQxMjg=";
const wasm = new WebAssembly.Module(Buffer.from(CODE, "base64"));
const pad = (n) => Math.ceil(n / 8) * 8;

// model.run(x) を足す。答えは ai.js の forward と同じ（小数の丸めだけがわずかに違う）
module.exports = function fast(model) {
  const { sizes } = model;
  const L = sizes.length - 1;
  let need = 70000 + pad(sizes[0]) * 4;
  for (let l = 0; l < L; l++) need += (sizes[l] + 2) * pad(sizes[l + 1]) * 4;
  const memory = new WebAssembly.Memory({ initial: Math.ceil(need / 65536) + 1 });
  const { heap, layer } = new WebAssembly.Instance(wasm, { env: { memory } }).exports;
  let at = Math.ceil(heap() / 16) * 16;
  const make = (n) => {
    const a = new Float32Array(memory.buffer, at, n);
    at += pad(n) * 4;
    return a;
  };
  const x0 = make(pad(sizes[0]));
  const steps = [];
  let from = x0;
  for (let l = 0; l < L; l++) {
    const [n, m] = [sizes[l], sizes[l + 1]];
    const M = pad(m);
    const w = make(n * M);
    for (let i = 0; i < n; i++) w.set(model.w[l].subarray(i * m, (i + 1) * m), i * M);
    const b = make(M);
    b.set(model.b[l]);
    const out = make(M);
    steps.push([from.byteOffset, w.byteOffset, b.byteOffset, out.byteOffset, n, M, l < L - 1 ? 1 : 0]);
    from = out;
  }
  model.run = (x) => {
    x0.set(x);
    for (const s of steps) layer(s[0], s[1], s[2], s[3], s[4], s[5], s[6]);
    return from;
  };
  return model;
};

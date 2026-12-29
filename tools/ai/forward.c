// モデルの計算（ai.js の forward と同じ）を速くしたもの。学習の道具だけが使う。作り直し方は forward.js を見る
#include <wasm_simd128.h>
extern unsigned char __heap_base;
__attribute__((export_name("heap"))) int heap(void) { return (int)&__heap_base; }
// x[n] に w[n][m] をかけて b を足し、out[m]（m は8の倍数に切り上げた分まで使う）に入れる
__attribute__((export_name("layer"))) void layer(const float *x, const float *w, const float *b, float *out, int n, int m, int relu) {
  int idx[1024], k = 0;
  for (int i = 0; i < n; i++) if (x[i] != 0.0f) idx[k++] = i;
  for (int j = 0; j < m; j += 8) {
    v128_t p = wasm_v128_load(b + j), q = wasm_v128_load(b + j + 4);
    for (int t = 0; t < k; t++) {
      const float *r = w + idx[t] * m + j;
      v128_t v = wasm_f32x4_splat(x[idx[t]]);
      p = wasm_f32x4_add(p, wasm_f32x4_mul(v, wasm_v128_load(r)));
      q = wasm_f32x4_add(q, wasm_f32x4_mul(v, wasm_v128_load(r + 4)));
    }
    if (relu) {
      v128_t z = wasm_f32x4_splat(0);
      p = wasm_f32x4_max(p, z);
      q = wasm_f32x4_max(q, z);
    }
    wasm_v128_store(out + j, p);
    wasm_v128_store(out + j + 4, q);
  }
}

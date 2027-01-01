#!/usr/bin/env python3
"""学習で「まったく選ばなくなった行動」を、もう一度試せるようにする（ver 0.17.7）。

使い方: python3 tools/ai/revive.py 元のモデル.bin できるモデル.bin --char soma [--actions throw,throwB] [--gap 2.5]
        --gap なしで --show を付けると、行動ごとに、一番の行動よりどれだけ点数が低いかを出すだけ

なぜ要るか：点数が一番の行動より20も低い行動は、選ぶ確率が e の −20 乗なので、1回も試されない。試されないと得をしたかもわからないので、
ルールが変わって使えるようになっても、学び直しでは使い始めない（ver 0.17.5 まで、AIは掴まれても必ず抜けたので、Tがこうなっていた）。
しくみ：いろいろな場面を見せて、その行動の点数が「一番の行動 − gap」になるように、最後の層のその行動の列だけを合わせ直す。ほかの行動の点数は変わらない。
"""
import argparse, json, os, subprocess, tempfile
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("out", nargs="?")
    ap.add_argument("--char", required=True)
    ap.add_argument("--actions", default="throw,throwB")
    ap.add_argument("--gap", type=float, default=2.5)
    ap.add_argument("--samples", type=int, default=60000)
    ap.add_argument("--show", action="store_true")
    a = ap.parse_args()
    roll = os.path.join(HERE, "rollout.js")
    S = json.loads(subprocess.check_output(["node", roll, "--sizes"]))
    raw = open(a.src, "rb").read()
    k = int(np.frombuffer(raw, np.int32, 1)[0])
    sizes = list(map(int, np.frombuffer(raw, np.int32, k, 4)))
    flat = np.frombuffer(raw, np.float32, offset=4 + 4 * k).copy()
    at, p = 0, []
    for i, o in zip(sizes, sizes[1:]):
        for shape in ((i, o), (o,)):
            n = int(np.prod(shape))
            p.append(flat[at : at + n].reshape(shape))  # flat を直に指すので、列を書きかえると flat も変わる
            at += n
    with tempfile.NamedTemporaryFile() as f:
        opp = [dict(name=c, w=1, kind="cpu", char=c, level=2) for c in ("soma", "gou4", "genma4")] + [dict(name="self", w=3, kind="self", char=a.char)]
        job = dict(type="play", char=a.char, model=os.path.abspath(a.src), samples=a.samples, seed=7, out=f.name, opponents=opp)
        n = json.loads(subprocess.run(["node", roll], input=json.dumps(job) + "\n", text=True, capture_output=True, check=True).stdout)["n"]
        x = np.fromfile(f.name, np.float32, n * sizes[0]).reshape(n, sizes[0])
    mask = x[:, S["base"] : S["base"] + S["n"]] > 0
    h = x
    for l in range(len(p) // 2 - 1):
        h = np.maximum(h @ p[2 * l] + p[2 * l + 1], 0)
    W, b = p[-2], p[-1]
    z = np.where(mask, h @ W + b, -np.inf)
    names = S["actions"]
    low = lambda z, i: float(np.median((z.max(1) - z[:, i])[mask[:, i]])) if mask[:, i].any() else float("nan")
    if a.show:
        print(os.path.basename(a.src), a.char, " ".join(f"{names[i]}:{low(z, i):.0f}" for i in sorted(range(len(names)), key=lambda i: -np.nan_to_num(low(z, i))) if low(z, i) > 9))
        return
    for name in a.actions.split(","):
        i = names.index(name)
        on = mask[:, i]
        others = np.where(np.arange(len(names)) == i, -np.inf, z)[on].max(1)
        H = np.concatenate([h[on], np.ones((on.sum(), 1), np.float32)], 1).astype(np.float64)
        sol = np.linalg.solve(H.T @ H + 1e-2 * len(H) * np.eye(H.shape[1]), H.T @ (others - a.gap))
        before = low(z, i)
        W[:, i], b[i] = sol[:-1], sol[-1]
        z[:, i] = np.where(on, h @ W[:, i] + b[i], -np.inf)
        print(f"{a.char} {name}: 一番の行動との差（中央値） {before:.1f} → {low(z, i):.1f}（{on.sum()}場面）")
    with open(a.out, "wb") as f:
        f.write(raw[: 4 + 4 * k] + flat.tobytes())


main()

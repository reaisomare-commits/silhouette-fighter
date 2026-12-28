#!/usr/bin/env python3
"""AIモデルを学習させる。試合は tools/ai/rollout.js（Node）を何個か同時に動かし、モデルを直す計算は numpy で行う。

使い方: python3 tools/ai/train.py 保存先フォルダ [--char soma] [--opps soma] [--minutes 60] [--init 前のモデル.bin]
        [--exploit 相手のモデル.bin]   … 弱点さがし役：相手を固定して、それに勝つことだけを学ぶ
必要なもの: Node と numpy だけ

学び方（PPO）：
  選んだ行動のあと、見積もりより得をしたらその行動を選びやすく、損をしたら選びにくくする。1回で大きく変えすぎないよう、変わる量に上限をつける。
  得点は「体力の割合の差がどれだけよくなったか」＋「ラウンドに勝てば1、負ければ−1」。先の得点は1フレームごとに GAMMA 倍に小さく見る。
"""
import argparse, json, os, shutil, subprocess, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
F = np.float32


class Net:
    """全結合のモデル。中間は ReLU"""

    def __init__(self, sizes, rng, last=0.01):
        self.sizes = sizes
        self.p = []
        for l, (a, b) in enumerate(zip(sizes, sizes[1:])):
            q, _ = np.linalg.qr(rng.standard_normal((max(a, b), min(a, b))))
            w = (q if a >= b else q.T).astype(F) * (last if l == len(sizes) - 2 else np.sqrt(2))
            self.p += [w[:a, :b].copy(), np.zeros(b, F)]
        self.m = [np.zeros_like(x) for x in self.p]
        self.v = [np.zeros_like(x) for x in self.p]
        self.t = 0

    def forward(self, x):
        self.h = [x]
        n = len(self.p) // 2
        for l in range(n):
            x = x @ self.p[2 * l] + self.p[2 * l + 1]
            if l < n - 1:
                x = np.maximum(x, 0)
            self.h.append(x)
        return x

    def backward(self, g):
        n = len(self.p) // 2
        out = [None] * len(self.p)
        for l in range(n - 1, -1, -1):
            out[2 * l] = self.h[l].T @ g
            out[2 * l + 1] = g.sum(0)
            if l:
                g = (g @ self.p[2 * l].T) * (self.h[l] > 0)
        return out

    def step(self, grads, lr, clip=0.5):
        norm = float(np.sqrt(sum(float((g * g).sum()) for g in grads)))
        k = min(1.0, clip / (norm + 1e-8))
        self.t += 1
        a = lr * np.sqrt(1 - 0.999**self.t) / (1 - 0.9**self.t)
        for x, g, m, v in zip(self.p, grads, self.m, self.v):
            g = g * F(k)
            m += F(0.1) * (g - m)
            v += F(0.001) * (g * g - v)
            x -= F(a) * m / (np.sqrt(v) + F(1e-5))

    def save(self, path):
        with open(path + ".tmp", "wb") as f:
            f.write(np.array([len(self.sizes), *self.sizes], np.int32).tobytes())
            for x in self.p:
                f.write(x.astype(F).tobytes())
        os.replace(path + ".tmp", path)

    def load(self, path):
        raw = open(path, "rb").read()
        n = np.frombuffer(raw, np.int32, 1)[0]
        assert list(np.frombuffer(raw, np.int32, n, 4)) == list(self.sizes), "モデルの大きさが違う"
        flat = np.frombuffer(raw, F, offset=4 + 4 * n)
        at = 0
        for i, x in enumerate(self.p):
            self.p[i] = flat[at : at + x.size].reshape(x.shape).copy()
            at += x.size


class Workers:
    def __init__(self, n):
        self.w = [subprocess.Popen(["node", os.path.join(HERE, "rollout.js")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) for _ in range(n)]

    def run(self, jobs):
        """仕事を1つずつ配って、答えを順に受け取る（仕事の数はワーカーの数まで）"""
        for w, j in zip(self.w, jobs):
            w.stdin.write(json.dumps(j) + "\n")
            w.stdin.flush()
        out = []
        for w, _ in zip(self.w, jobs):
            line = w.stdout.readline()
            if not line:
                raise RuntimeError("試合の計算が止まった")
            out.append(json.loads(line))
        return out

    def close(self):
        for w in self.w:
            w.stdin.close()
            w.wait()


def read(path, n, S):
    raw = open(path, "rb").read()
    at = 0
    out = {}
    for k, w, t in [("obs", S["obs"], F), ("tru", S["tru"], F), ("act", 1, np.int32), ("logp", 1, F), ("rew", 1, F), ("len", 1, F), ("done", 1, np.uint8)]:
        out[k] = np.frombuffer(raw, t, n * w, at).reshape((n, w) if w > 1 else (n,))
        at += n * w * np.dtype(t).itemsize
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--char", default="soma")
    ap.add_argument("--opps", default="soma")
    ap.add_argument("--minutes", type=float, default=30)
    ap.add_argument("--init")
    ap.add_argument("--exploit")
    ap.add_argument("--samples", type=int, default=120000)
    ap.add_argument("--hidden", type=int, default=128)
    ap.add_argument("--lr", type=float, default=4e-4)
    ap.add_argument("--ent", type=float, default=0.012)
    ap.add_argument("--gamma", type=float, default=0.997)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--iters", type=int, default=10**9)
    a = ap.parse_args()
    S = json.loads(subprocess.check_output(["node", os.path.join(HERE, "rollout.js"), "--sizes"]))
    N = S["n"]
    MASK = slice(S["base"], S["base"] + N)
    rng = np.random.default_rng(a.seed)
    os.makedirs(a.dir, exist_ok=True)
    pi = Net([S["obs"], a.hidden, a.hidden, N], rng)
    vf = Net([S["obs"] + S["tru"], 2 * a.hidden, a.hidden, 1], rng, 1.0)
    if a.init:
        pi.load(a.init)
        if os.path.exists(a.init.replace(".bin", ".v")):
            vf.load(a.init.replace(".bin", ".v"))
    cur = os.path.join(a.dir, "model.bin")
    pi.save(cur)
    W = Workers(a.workers)
    tmp = f"/dev/shm/sfai-{os.getpid()}"
    os.makedirs(tmp, exist_ok=True)
    pool = []
    opps = a.opps.split(",")
    t0 = time.time()
    total = 0
    log = open(os.path.join(a.dir, "log.jsonl"), "a")
    it = 0
    try:
        while time.time() - t0 < a.minutes * 60 and it < a.iters:
            it += 1
            prog = min(1.0, (time.time() - t0) / (a.minutes * 60))
            # 戦う相手：今の自分・過去の自分・つよい・ふつう
            who = []
            if a.exploit:
                who.append(dict(name="target", w=1, kind="model", char=opps[0], model=os.path.abspath(a.exploit)))
            else:
                for c in opps:
                    if c == a.char:
                        who.append(dict(name="self", w=0.4, kind="self", char=c))
                    who.append(dict(name=f"hard:{c}", w=0.25, kind="cpu", char=c, level=2))
                    who.append(dict(name=f"normal:{c}", w=0.05, kind="cpu", char=c, level=1))
                for m in rng.permutation(len(pool))[:6]:
                    who.append(dict(name="past", w=0.3 / min(6, len(pool)), kind="model", char=a.char, model=pool[m]))
            jobs = [dict(type="play", char=a.char, model=cur, samples=a.samples // a.workers, seed=int(rng.integers(1 << 30)), out=f"{tmp}/{k}.bin", opponents=who) for k in range(a.workers)]
            t1 = time.time()
            res = W.run(jobs)
            t2 = time.time()
            D = [read(j["out"], r["n"], S) for j, r in zip(jobs, res)]
            d = {k: np.concatenate([x[k] for x in D]) for k in D[0]}
            n = len(d["act"])
            total += n
            full = np.concatenate([d["obs"], d["tru"]], 1)
            val = np.concatenate([vf.forward(full[i : i + 16384])[:, 0] for i in range(0, n, 16384)])
            # 得点の見積もり（GAE）
            g = np.power(a.gamma, d["len"]).astype(F)
            lam = np.power(0.985, d["len"] / 4).astype(F)
            adv = np.zeros(n, F)
            last = 0.0
            done = d["done"]
            for i in range(n - 1, -1, -1):
                if done[i]:
                    last = d["rew"][i] - val[i]
                else:
                    last = d["rew"][i] + g[i] * val[i + 1] - val[i] + g[i] * lam[i] * last
                adv[i] = last
            ret = adv + val
            nadv = (adv - adv.mean()) / (adv.std() + 1e-6)
            lr = a.lr * (1 - 0.8 * prog)
            ent_c = a.ent * (1 - 0.75 * prog)
            kls, ents, vls = [], [], []
            for ep in range(3):
                order = rng.permutation(n)
                for s in range(0, n - 4095, 4096):
                    b = order[s : s + 4096]
                    m = len(b)
                    x = d["obs"][b]
                    z = pi.forward(x)
                    z = np.where(x[:, MASK] > 0, z, F(-1e9))
                    z -= z.max(1, keepdims=True)
                    p = np.exp(z)
                    p /= p.sum(1, keepdims=True)
                    lp_all = np.log(p + F(1e-12))
                    act = d["act"][b]
                    r = np.arange(m)
                    lp = lp_all[r, act]
                    ratio = np.exp(lp - d["logp"][b])
                    A = nadv[b]
                    use = ~(((ratio > 1.2) & (A > 0)) | ((ratio < 0.8) & (A < 0)))
                    H = -(p * lp_all).sum(1)
                    # 確率を出す前の数字についての傾き
                    co = -(A * ratio * use)
                    gz = -p * co[:, None]
                    gz[r, act] += co
                    gz += ent_c * p * (lp_all + H[:, None])
                    pi.step(pi.backward((gz / m).astype(F)), lr)
                    v = vf.forward(full[b])[:, 0]
                    e = v - ret[b]
                    vf.step(vf.backward((e[:, None] / m).astype(F)), lr * 2)
                    kls.append(float((d["logp"][b] - lp).mean()))
                    ents.append(float(H.mean()))
                    vls.append(float((e * e).mean()))
                if np.mean(kls[-8:]) > 0.03:
                    break
            pi.save(cur)
            t3 = time.time()
            st = {}
            for r in res:
                for k, v in r["stats"].items():
                    q = st.setdefault(k, dict(n=0, win=0, frames=0, time=0))
                    for f in q:
                        q[f] += v[f]
            line = dict(it=it, min=round((time.time() - t0) / 60, 2), total=total, play=round(t2 - t1, 1), learn=round(t3 - t2, 1), fps=int(sum(r["frames"] for r in res) / (t2 - t1)), kl=round(np.mean(kls), 4), ent=round(np.mean(ents), 3), var=round(1 - float(np.var(ret - val)) / float(np.var(ret)), 3), win={k: [round(v["win"] / v["n"], 2), v["n"]] for k, v in st.items() if k != "self"}, sec=round(sum(v["frames"] for v in st.values()) / 60 / sum(v["n"] for v in st.values()), 1))
            log.write(json.dumps(line) + "\n")
            log.flush()
            if it % 10 == 1:
                print(json.dumps(line), flush=True)
            if it % 25 == 0 and not a.exploit:
                f = os.path.abspath(os.path.join(a.dir, f"past-{it:05d}.bin"))
                shutil.copy(cur, f)
                pool.append(f)
        vf.save(cur.replace(".bin", ".v"))
        print("おわり", it, "回", total, "場面", flush=True)
    finally:
        W.close()
        shutil.rmtree(tmp, ignore_errors=True)


main()

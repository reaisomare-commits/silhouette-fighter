#!/usr/bin/env python3
"""AIモデルを学習させる。試合は tools/ai/rollout.js（Node）を何個か同時に動かし、モデルを直す計算は numpy で行う。

使い方: python3 tools/ai/train.py 保存先フォルダ [--char soma] [--opps soma] [--minutes 60] [--init 前のモデル.bin]
        [--exploit 相手のモデル.bin]   … 弱点さがし役：相手を固定して、それに勝つことだけを学ぶ
        [--league フォルダ]            … tools/ai/league.py から使う。ほかのキャラの今と過去のモデル、弱点さがし役とも戦う
必要なもの: Node と numpy だけ

学び方（PPO）：
  選んだ行動のあと、見積もりより得をしたらその行動を選びやすく、損をしたら選びにくくする。1回で大きく変えすぎないよう、変わる量に上限をつける。
  得点は「体力の割合の差がどれだけよくなったか」＋「ラウンドに勝てば1、負ければ−1」。先の得点は1フレームごとに GAMMA 倍に小さく見る。
"""
import argparse, glob, json, os, shutil, subprocess, sys, time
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

    def load(self, path, old=0, new=0):
        """old<new のときは、old 番目のあとに入力を足したモデルとして読む（足した分は0から始める）"""
        raw = open(path, "rb").read()
        n = np.frombuffer(raw, np.int32, 1)[0]
        have = list(np.frombuffer(raw, np.int32, n, 4))
        grow = new - old if have[0] == self.sizes[0] - (new - old) else 0
        assert have[1:] == list(self.sizes)[1:] and have[0] == self.sizes[0] - grow, "モデルの大きさが違う"
        flat = np.frombuffer(raw, F, offset=4 + 4 * n)
        at = 0
        for i, x in enumerate(self.p):
            shape = (x.shape[0] - grow, x.shape[1]) if i == 0 else x.shape
            size = int(np.prod(shape))
            w = flat[at : at + size].reshape(shape)
            self.p[i] = np.concatenate([w[:old], np.zeros((grow, x.shape[1]), F), w[old:]]) if i == 0 and grow else w.copy()
            at += size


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


def league_opponents(a, rng, rate, opps):
    """リーグの相手：今のモデル45%・過去のモデル15%・自分を狙った弱点さがし役30%・つよい8%・ふつう2%。苦手な相手ほど多く選ぶ"""
    who = []
    L = os.path.abspath(a.league)
    for c in opps:
        if c == a.char:
            who.append(dict(name="self", w=0.45 / len(opps), kind="self", char=c))
        else:
            who.append(dict(name=f"now:{c}", w=0.45 / len(opps), kind="model", char=c, model=f"{L}/{c}/model.bin"))
        who.append(dict(name=f"hard:{c}", w=0.08 / len(opps), kind="cpu", char=c, level=2))
        who.append(dict(name=f"normal:{c}", w=0.02 / len(opps), kind="cpu", char=c, level=1))
    past = [("past", f, f.split("/")[-2]) for c in opps for f in glob.glob(f"{L}/{c}/past-*.bin")]
    exp = [("exp", f, os.path.basename(f).split("-")[0]) for f in glob.glob(f"{L}/exp/*-vs-{a.char}-*.bin")]
    for group, share in ((past, 0.15), (exp, 0.3)):
        if not group:
            continue
        hard = np.array([(1 - rate.get(f"{k}:{c}|{f}", 0.3)) ** 2 + 0.02 for k, f, c in group])
        pick = rng.choice(len(group), size=min(5, len(group)), replace=False, p=hard / hard.sum())
        for i in pick:
            k, f, c = group[i]
            who.append(dict(name=f"{k}:{c}|{f}", w=share / len(pick), kind="model", char=c, model=f))
    return who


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
    ap.add_argument("--league")
    ap.add_argument("--habits", help="癖読みAIを育てる：キャラ/model.bin が入ったフォルダ。癖をつけたそのモデルと、同じ人のまま何ラウンドも戦う")
    ap.add_argument("--one", default="", help="癖ごとの専門のAI用：この番号の動き（habits.js の DEEDS。0,1 のように並べてもよい）をどこでもくり返す人だけと戦う")
    ap.add_argument("--style", default="1,1", help="与えたダメージと受けたダメージの重み。1.5,0.6 なら攻め重視")
    ap.add_argument("--stall", type=float, default=0, help="時間切れを両者のマイナスにする大きさ。学習の6割までに0へ下げる")
    ap.add_argument("--macro", type=float, default=0, help="学習の始めに、連続技とセットプレイを選びやすくしておく度合い")
    ap.add_argument("--spread", help="行動の選び方の広さ（エントロピー）の目標。始め,終わり。早くから同じ動きに固まるのを防ぐ。指定すると --ent は自動で変わる")
    ap.add_argument("--iters", type=int, default=10**9)
    a = ap.parse_args()
    S = json.loads(subprocess.check_output(["node", os.path.join(HERE, "rollout.js"), "--sizes"]))
    N = S["n"]
    base_obs = S["obs"]
    if a.habits:
        S["obs"] += S["habits"]  # 癖の記録も見る
    MASK = slice(S["base"], S["base"] + N)
    rng = np.random.default_rng(a.seed)
    os.makedirs(a.dir, exist_ok=True)
    pi = Net([S["obs"], a.hidden, a.hidden, N], rng)
    vf = Net([S["obs"] + S["tru"], 2 * a.hidden, a.hidden, 1], rng, 1.0)
    for i, name in enumerate(S["actions"]):
        if name.startswith("combo") or name.startswith("set_"):
            pi.p[-1][i] = a.macro
    if a.init:
        pi.load(a.init, base_obs, S["obs"])
        if os.path.exists(a.init.replace(".bin", ".v")):
            vf.load(a.init.replace(".bin", ".v"), base_obs, S["obs"])
    cur = os.path.join(a.dir, "model.bin")
    pi.save(cur)
    side = a.league or (a.habits and not a.one and os.path.dirname(os.path.abspath(a.dir)))
    while side and not all(os.path.exists(f"{side}/{c}/model.bin") for c in a.opps.split(",")):
        time.sleep(0.5)  # 同時に始めたほかのキャラが、最初のモデルを書くのを待つ
    W = Workers(a.workers)
    tmp = f"/dev/shm/sfai-{os.getpid()}"
    os.makedirs(tmp, exist_ok=True)
    pool = []
    auto_ent, last_ent = a.ent, None
    rate = {}  # 相手ごとの勝率（苦手な相手と多く戦うため）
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
            if a.habits:
                who = []
                dirs = [os.path.abspath(x) for x in a.habits.split(",")]  # いくつも並べると、違うAIに癖を付けた相手と戦い、特定のAIの弱点ではなく癖を突くことを覚える
                for c in opps:
                    f = f"{dirs[0]}/{c}/model.bin"
                    for x in dirs:
                        who.append(dict(name=f"habit:{os.path.basename(x)}:{c}", w=(0.35 if not a.one else 0.85) / len(opps) / len(dirs), kind="habit", char=c, model=f"{x}/{c}/model.bin"))
                    # 一緒に育っているAIに癖を付けた相手。決まった相手だけだと、癖を読まずに、その相手の弱点を突くことだけを覚えてしまう
                    if not a.one:
                        who.append(dict(name=f"now:{c}", w=0.5 / len(opps), kind="habit", char=c, model=f"{os.path.dirname(os.path.abspath(a.dir))}/{c}/model.bin"))
                    who.append(dict(name=f"model:{c}", w=0.1 / len(opps), kind="model", char=c, model=f))
                    who.append(dict(name=f"hard:{c}", w=0.05 / len(opps), kind="cpu", char=c, level=2))
            elif a.league:
                who = league_opponents(a, rng, rate, opps)
            elif a.exploit:
                for f in a.exploit.split(","):  # いくつか並べると、1ラウンドごとにそのどれかを使う相手になる
                    who.append(dict(name="target", w=1, kind="model", char=opps[0], model=os.path.abspath(f)))
            else:
                for c in opps:
                    if c == a.char:
                        who.append(dict(name="self", w=0.4, kind="self", char=c))
                    who.append(dict(name=f"hard:{c}", w=0.25, kind="cpu", char=c, level=2))
                    who.append(dict(name=f"normal:{c}", w=0.05, kind="cpu", char=c, level=1))
                for m in rng.permutation(len(pool))[:6]:
                    who.append(dict(name="past", w=0.3 / min(6, len(pool)), kind="model", char=a.char, model=pool[m]))
            hit, hurt = map(float, a.style.split(","))
            style = dict(hit=hit, hurt=hurt, stall=a.stall * max(0.0, 1 - prog / 0.6))
            jobs = [dict(type="play", style=style, one=[int(x) for x in a.one.split(",") if x], rounds=12 if a.habits else 0, char=a.char, model=cur, samples=a.samples // a.workers, seed=int(rng.integers(1 << 30)), out=f"{tmp}/{k}.bin", opponents=who) for k in range(a.workers)]
            t1 = time.time()
            res = W.run(jobs)
            t2 = time.time()
            D = [read(j["out"], r["n"], S) for j, r in zip(jobs, res)]
            d = {k: np.concatenate([x[k] for x in D]) for k in D[0]}
            n = len(d["act"])
            total += n
            if not (np.isfinite(d["obs"]).all() and np.isfinite(pi.p[0]).all()):
                raise SystemExit("数字がこわれました（NaN）")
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
            if a.spread:
                hi, lo = map(float, a.spread.split(","))
                goal = hi + (lo - hi) * max(0.0, (prog - 0.25) / 0.75)
                if last_ent is not None:
                    auto_ent = min(0.08, max(0.002, auto_ent * float(np.exp(np.clip((goal - last_ent) * 0.6, -0.15, 0.15)))))
                ent_c = auto_ent
            else:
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
            last_ent = float(np.mean(ents))
            pi.save(cur)
            t3 = time.time()
            st = {}
            for r in res:
                for k, v in r["stats"].items():
                    q = st.setdefault(k, dict(n=0, win=0, frames=0, time=0))
                    for f in q:
                        q[f] += v[f]
            for k, v in st.items():
                if v["n"]:
                    w = min(0.5, v["n"] / 40)
                    rate[k] = rate.get(k, 0.5) * (1 - w) + w * v["win"] / v["n"]
            if a.league:  # 記録は種類ごとにまとめる
                q = {}
                for k, v in st.items():
                    x = q.setdefault(k.split("|")[0], dict(n=0, win=0, frames=0, time=0))
                    for f in x:
                        x[f] += v[f]
                st = q
            line = dict(it=it, min=round((time.time() - t0) / 60, 2), total=total, play=round(t2 - t1, 1), learn=round(t3 - t2, 1), fps=int(sum(r["frames"] for r in res) / (t2 - t1)), kl=round(np.mean(kls), 4), entc=round(ent_c, 4), ent=round(np.mean(ents), 3), var=round(1 - float(np.var(ret - val)) / float(np.var(ret)), 3), win={k: [round(v["win"] / v["n"], 2), v["n"]] for k, v in st.items() if k != "self"}, sec=round(sum(v["frames"] for v in st.values()) / 60 / sum(v["n"] for v in st.values()), 1), late=round(sum(v["time"] for v in st.values()) / sum(v["n"] for v in st.values()), 2), use={S["actions"][i]: round(sum(r["uses"][i] for r in res) / n, 4) for i in range(N) if S["actions"][i].startswith(("combo", "set_"))})
            if a.habits:
                line["round"] = {k: round(sum(r["byRound"].get(k, [0, 0])[1] for r in res) / max(1, sum(r["byRound"].get(k, [0, 0])[0] for r in res)), 2) for k in "123456789"}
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

#!/usr/bin/env python3
"""何キャラかの強いAIを、同時に育てる。

使い方: python3 tools/ai/league.py 保存先フォルダ [--chars soma,gou4,genma4] [--minutes 150] [--seed 1] [--exp-minutes 4]

しくみ：
  ・キャラごとに1つずつ、学習（train.py --league）を同時に動かす。互いの今のモデル・過去のモデル・つよい・ふつうと戦う
  ・もう1つの場所で「弱点さがし役」を順番に育てる。どれか1人の今のモデルだけに勝つことを学び、育ったら、狙われたAIの練習相手に加わる。
    攻め重視・守り重視など、性格を変えて育てる
できるもの: 保存先/キャラ/model.bin（と model.v・past-*.bin・log.jsonl）、保存先/exp/（弱点さがし役）
"""
import argparse, glob, json, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
STYLES = ["1,1", "1.5,0.6", "0.7,1.3"]  # ふつう・攻め重視・守り重視


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--chars", default="soma,gou4,genma4")
    ap.add_argument("--minutes", type=float, default=150)
    ap.add_argument("--exp-minutes", type=float, default=4)
    ap.add_argument("--merge", help="前に育てた保存先（, で区切る）。その最後のモデルと弱点さがし役を練習相手に加え、キャラごとに --init の番号のモデルから続ける")
    ap.add_argument("--init", help="キャラごとに、--merge の何番目から続けるか（例 3,1,3）")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--samples", type=int, default=80000)
    a = ap.parse_args()
    chars = a.chars.split(",")
    root = os.path.abspath(a.dir)
    os.makedirs(f"{root}/exp", exist_ok=True)
    os.makedirs(f"{root}/tmp", exist_ok=True)
    # 1つの学習に計算の場所を1つずつ使う（まとめて使うより、むだが少ない）
    env = dict(os.environ, OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1")

    def train(folder, log, *args):
        return subprocess.Popen([sys.executable, f"{HERE}/train.py", folder, "--workers", "1", "--samples", str(a.samples), *map(str, args)], env=env, stdout=open(log, "a"), stderr=subprocess.STDOUT)

    t0 = time.time()
    procs = {}
    for i, c in enumerate(chars):
        os.makedirs(f"{root}/{c}", exist_ok=True)
    start = {}
    if a.merge:
        dirs = a.merge.split(",")
        for i, c in enumerate(chars):
            start[c] = f"{dirs[int(a.init.split(',')[i]) - 1]}/{c}/model.bin"
        for k, d in enumerate(dirs):
            for c in chars:
                shutil.copy(f"{d}/{c}/model.bin", f"{root}/{c}/past-run{k + 1}.bin")
            for f in glob.glob(f"{d}/exp/*.bin"):
                shutil.copy(f, f"{root}/exp/{os.path.basename(f)[:-4]}-run{k + 1}.bin")
    for i, c in enumerate(chars):
        args = ["--char", c, "--opps", ",".join(chars), "--league", root, "--minutes", a.minutes, "--seed", a.seed * 100 + i, "--macro", 1.5, "--stall", 0.5, "--gamma", 0.998, "--ent", 0.014, "--spread", "1.7,1.2" if a.merge else "2.2,1.3"]
        if a.merge:
            args += ["--init", start[c], "--stall", 0, "--macro", 0]
        procs[c] = train(f"{root}/{c}", f"{root}/{c}.txt", *args)
    k = 0
    n = len(chars)
    try:
        time.sleep(min(600, a.minutes * 60 * 0.1))  # 少し育つまで待つ
        while time.time() - t0 < (a.minutes - a.exp_minutes - 2) * 60:
            target = chars[k % n]
            me = chars[(k + k // n) % n]
            style = STYLES[(k // 2) % len(STYLES)]
            name = f"{me}-vs-{target}-{k:03d}"
            if any(p.poll() not in (None, 0) for p in procs.values()):
                raise SystemExit("学習が途中で止まった。保存先の .txt を見る")
            tmp = f"{root}/tmp/{name}"
            os.makedirs(tmp, exist_ok=True)
            shutil.copy(f"{root}/{target}/model.bin", f"{tmp}/target.bin")
            shutil.copy(f"{root}/{me}/model.bin", f"{tmp}/init.bin")
            p = train(tmp, f"{root}/exp.txt", "--char", me, "--opps", target, "--exploit", f"{tmp}/target.bin", "--init", f"{tmp}/init.bin", "--minutes", a.exp_minutes, "--style", style, "--seed", a.seed * 1000 + k, "--gamma", 0.998, "--ent", 0.02)
            if p.wait() == 0:
                last = [json.loads(x) for x in open(f"{tmp}/log.jsonl")][-1]
                shutil.copy(f"{tmp}/model.bin", f"{root}/exp/.{name}")
                os.replace(f"{root}/exp/.{name}", f"{root}/exp/{name}.bin")
                with open(f"{root}/exp.jsonl", "a") as f:
                    f.write(json.dumps(dict(name=name, style=style, min=round((time.time() - t0) / 60, 1), win=last["win"], late=last["late"])) + "\n")
            shutil.rmtree(tmp, ignore_errors=True)
            k += 1
        for c, p in procs.items():
            print(c, "おわり" if p.wait() == 0 else "失敗", flush=True)
    finally:
        for p in procs.values():
            if p.poll() is None:
                p.terminate()


main()

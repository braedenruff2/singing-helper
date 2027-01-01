#!/usr/bin/env python3
"""The faster CREPE in tools/make_chart.py (quicken) gives the same numbers as torchcrepe's own, and how much faster it is here.
Needs the chart maker's packages, so it isn't in run-all; tests/real-laptop-notes.py runs it.

    python tests/real-quick.py
"""
import os
import sys
import time

import numpy as np
import torch
import torchcrepe

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import make_chart as mc  # noqa: E402

bad = 0
t = np.arange(16000 * 4) / 16000
voice = sum(np.sin(2 * np.pi * k * (220 * t + 3 * np.sin(2 * np.pi * 5 * t) + 20 * t ** 2)) / k for k in range(1, 9))
voice = (voice * (np.sin(2 * np.pi * .7 * t) > -.5) + np.random.default_rng(1).normal(0, .05, len(t))).astype(np.float32) * .1
for model in ("full", "tiny"):
    torchcrepe.load.model("cpu", model)
    x = torch.randn(200, 1024)
    with torch.no_grad():
        torchcrepe.infer.model(x[:20])
        t0 = time.perf_counter()
        was = torchcrepe.infer.model(x)
        slow = time.perf_counter() - t0
        np.random.seed(1); torch.manual_seed(1)  # (torchcrepe moves each pitch at random by up to 20 cents)
        own = torchcrepe.predict(torch.from_numpy(voice)[None], 16000, 160, 65.0, 1100.0, model, batch_size=1024, return_periodicity=True, decoder=torchcrepe.decode.viterbi)
        torchcrepe.infer.capacity = None
        np.random.seed(1); torch.manual_seed(1)
        f0, per, _ = mc.track_pitch(voice, model, None)
        quick = type(torchcrepe.infer.model.conv2).__name__ == "Fourier"
        t0 = time.perf_counter()
        now = torchcrepe.infer.model(x)
        fast = time.perf_counter() - t0
    off = float((was - now).abs().max())
    cents = float(np.abs(1200 * np.log2(f0 / own[0][0].numpy())).max())
    sure = float(np.abs(per - torchcrepe.filter.median(own[1], 3)[0].numpy()).max())
    ok = quick and off < 1e-4 and np.mean(np.abs(1200 * np.log2(f0 / own[0][0].numpy())) < 1) > .99 and sure < 1e-3
    bad += not ok
    print("ok  " if ok else "FAIL", f"{model}: {200 / slow:.0f} -> {200 / fast:.0f} frames a second; off by at most {off:.1e}, {cents:.2f} cents, sureness {sure:.1e}")
print("real-quick: " + (f"{bad} FAILED" if bad else "passed"))
sys.exit(1 if bad else 0)

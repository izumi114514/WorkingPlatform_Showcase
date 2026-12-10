"""合成一个短促的「嗖」转场音效：白噪声经过扫频带通滤波 + 先快后慢的音量包络。只用标准库。"""
import math
import random
import struct
import sys
import wave

RATE = 48000
DURATION = 0.55
OUT = sys.argv[1]

random.seed(20261208)
n = int(RATE * DURATION)
samples = []
low = band = 0.0
for i in range(n):
    t = i / n
    # 中心频率：先升后落，像东西从旁边掠过
    sweep = math.sin(math.pi * min(1.0, t / 0.75))
    fc = 350 + 2600 * sweep
    q = 2.2
    f = 2 * math.sin(math.pi * fc / RATE)
    x = random.uniform(-1, 1)
    # 状态变量滤波器，取带通输出
    high = x - low - band / q
    band += f * high
    low += f * band
    # 包络：0.18 秒升到最大，之后指数衰减
    attack = 0.32
    env = (t / attack) ** 1.6 if t < attack else math.exp(-(t - attack) * 6.5)
    samples.append(band * env)

peak = max(abs(s) for s in samples) or 1
gain = 0.5 / peak  # 约 -6 dBFS，留余量，混音时模板里再压音量
fade = int(RATE * 0.01)
frames = bytearray()
for i, s in enumerate(samples):
    v = s * gain
    if i >= n - fade:
        v *= (n - i) / fade
    frames += struct.pack("<h", int(max(-1, min(1, v)) * 32767))

with wave.open(OUT, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes(bytes(frames))
print(OUT, n / RATE, "s")

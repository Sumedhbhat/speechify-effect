import subprocess
import sys
from pathlib import Path

import numpy as np

TRANSCRIBE_CPP = "https://github.com/handy-computer/transcribe.cpp"
TAG = "v0.5.2"
CONVERTERS = {"whisper": "convert-whisper.py", "parakeet": "convert-parakeet.py"}


def scripts(cache: Path, tag: str = TAG) -> Path:
    checkout = cache / f"transcribe.cpp-{tag}"
    if not (checkout / "scripts").exists():
        cache.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                "git",
                "clone",
                "--depth",
                "1",
                "--branch",
                tag,
                "--filter=blob:none",
                "--sparse",
                TRANSCRIBE_CPP,
                checkout,
            ],
            check=True,
        )
        subprocess.run(["git", "-C", checkout, "sparse-checkout", "set", "scripts"], check=True)
    return checkout / "scripts"


def convert(family: str, source: Path, out: Path, cache: Path, variant: str | None = None) -> Path:
    converter = scripts(cache) / CONVERTERS[family]
    out.parent.mkdir(parents=True, exist_ok=True)
    named = ["--variant", variant] if variant else []
    subprocess.run([sys.executable, str(converter), str(source), str(out), *named], check=True)
    return out


def quantise(tool: Path, source: Path, out: Path, preset: str = "Q8_0") -> Path:
    subprocess.run([str(tool), str(source), str(out), "--quant", preset], check=True)
    return out


def transcribe(model: Path, audio_batch: list[np.ndarray], family: str, backend: str = "auto") -> list[str]:
    import transcribe_cpp

    greedy = transcribe_cpp.WhisperRunOptions(temperature=0.0, temperature_inc=0.0, seed=0)
    options = {"family": greedy} if family == "whisper" else {}
    said = []
    with transcribe_cpp.Model(str(model), backend=backend) as loaded, loaded.session() as session:
        for audio in audio_batch:
            pcm = np.ascontiguousarray(audio, dtype=np.float32)
            said.append(session.run(pcm, language="en", **options).text.strip())
    return said

import json
from pathlib import Path

import numpy as np

from .dataset import SAMPLE_RATE, Clip, read_audio

WINDOW = 30 * SAMPLE_RATE


def embeddings(data: Path, clips: list[Clip], model_id: str, cache: Path) -> np.ndarray:
    cache.mkdir(parents=True, exist_ok=True)
    stem = cache / model_id.replace("/", "--")
    vectors_path, index_path = stem.with_suffix(".npy"), stem.with_suffix(".json")
    known: dict[str, np.ndarray] = {}
    if vectors_path.exists() and index_path.exists():
        saved = np.load(vectors_path)
        known = {key: saved[row] for row, key in enumerate(json.loads(index_path.read_text()))}
    missing = [clip for clip in clips if clip.audio and clip.audio not in known]
    if missing:
        known.update(_encode(data, missing, model_id))
        keys = sorted(known)
        np.save(vectors_path, np.stack([known[key] for key in keys]))
        index_path.write_text(json.dumps(keys))
    width = len(next(iter(known.values())))
    return np.stack([known.get(clip.audio, np.zeros(width, dtype=np.float32)) for clip in clips])


def _encode(data: Path, clips: list[Clip], model_id: str) -> dict[str, np.ndarray]:
    import torch
    from transformers import WhisperFeatureExtractor, WhisperModel

    features = WhisperFeatureExtractor.from_pretrained(model_id)
    encoder = WhisperModel.from_pretrained(model_id).get_encoder().eval()
    found = {}
    with torch.inference_mode():
        for clip in clips:
            audio = read_audio(data, clip)[:WINDOW]
            frames = max(1, min(1500, len(audio) * 1500 // WINDOW))
            inputs = features(audio, sampling_rate=SAMPLE_RATE, return_tensors="pt")
            hidden = encoder(inputs.input_features).last_hidden_state[0, :frames]
            found[clip.audio] = hidden.mean(dim=0).numpy().astype(np.float32)
    return found

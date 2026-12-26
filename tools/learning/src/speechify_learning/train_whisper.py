import random
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import torch

from .dataset import SAMPLE_RATE, Clip, read_audio
from .lora import Recipe, adapter_of, attach, merge
from .select import Pick
from .words import EDGE, align, cores, errors, words_of

WINDOW_MS = 30_000
WHISPER_TARGETS = ("q_proj", "k_proj", "v_proj", "out_proj", "fc1", "fc2")


@dataclass(frozen=True)
class Settings:
    model_id: str
    recipe: Recipe
    steps: int
    learning_rate: float
    batch: int
    keep_weight: float
    seed: int


def device() -> torch.device:
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def load(model_id: str):
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    processor = WhisperProcessor.from_pretrained(model_id)
    model = WhisperForConditionalGeneration.from_pretrained(model_id)
    model.generation_config.forced_decoder_ids = None
    return processor, model.to(device())


def wrong_words(clip: Clip) -> set[int]:
    meant = words_of(clip.target or "")
    marked: set[int] = set()
    for edit in align([word.core for word in words_of(clip.raw)], [word.core for word in meant]):
        start, end = edit.meant
        marked.update(range(max(start - (start == end), 0), end + (start == end)))
    return marked


def labels(processor, clip: Clip, emphasise: bool, keep_weight: float) -> tuple[list[int], list[float]]:
    tokenizer = processor.tokenizer
    tokenizer.set_prefix_tokens(language="en", task="transcribe", predict_timestamps=False)
    ids = list(tokenizer.prefix_tokens)
    weights = [1.0] * (len(ids) - 1)
    marked = wrong_words(clip) if emphasise else set()
    counted = 0
    for surface in (clip.target or "").split():
        pieces = tokenizer.encode(" " + surface, add_special_tokens=False)
        has_core = bool(EDGE.sub("", surface))
        wrong = has_core and counted in marked
        ids += pieces
        weights += [1.0 if (wrong or not emphasise) else keep_weight] * len(pieces)
        counted += has_core
    ids.append(tokenizer.eos_token_id)
    weights.append(1.0)
    return ids, weights


def batch_of(processor, data: Path, picks: list[Pick], keep_weight: float):
    audio = [read_audio(data, pick.clip)[: 30 * SAMPLE_RATE] for pick in picks]
    features = processor.feature_extractor(audio, sampling_rate=SAMPLE_RATE, return_tensors="pt").input_features
    rows = [labels(processor, pick.clip, pick.pool == "error", keep_weight) for pick in picks]
    width = max(len(ids) for ids, _ in rows)
    pad = processor.tokenizer.eos_token_id
    ids = torch.tensor([row + [pad] * (width - len(row)) for row, _ in rows])
    weights = torch.tensor([w + [0.0] * (width - 1 - len(w)) for _, w in rows])
    return features, ids, weights


def fits(clip: Clip) -> bool:
    return 0 < clip.duration_ms <= WINDOW_MS


def train(data: Path, picks: list[Pick], settings: Settings):
    picks = [pick for pick in picks if fits(pick.clip)]
    processor, model = load(settings.model_id)
    layers = attach(model, settings.recipe)
    trainable = [parameter for layer in layers.values() for parameter in (layer.down, layer.up)]
    optimiser = torch.optim.AdamW(trainable, lr=settings.learning_rate)
    chooser = random.Random(settings.seed)
    model.train()
    started = time.time()
    seen: dict[str, Pick] = {}
    for step in range(1, settings.steps + 1):
        chosen = chooser.choices(picks, weights=[pick.weight for pick in picks], k=settings.batch)
        seen.update((pick.clip.key, pick) for pick in chosen)
        features, ids, weights = batch_of(processor, data, chosen, settings.keep_weight)
        features, ids, weights = features.to(device()), ids.to(device()), weights.to(device())
        logits = model(input_features=features, decoder_input_ids=ids[:, :-1]).logits
        each = torch.nn.functional.cross_entropy(logits.transpose(1, 2), ids[:, 1:], reduction="none")
        loss = (each * weights).sum() / weights.sum().clamp(min=1.0)
        optimiser.zero_grad()
        loss.backward()
        optimiser.step()
        if step == 1 or step % 10 == 0 or step == settings.steps:
            print(f"step {step}/{settings.steps} loss {loss.item():.4f} {time.time() - started:.0f}s", file=sys.stderr)
    model.eval()
    return processor, model, layers, list(seen.values())


def transcribe(processor, model, audio_batch: list) -> list[str]:
    features = processor.feature_extractor(audio_batch, sampling_rate=SAMPLE_RATE, return_tensors="pt").input_features
    with torch.inference_mode():
        out = model.generate(features.to(device()), language="en", task="transcribe", max_new_tokens=220)
    return [text.strip() for text in processor.batch_decode(out, skip_special_tokens=True)]


def word_error_rate(processor, model, data: Path, clips: list[Clip]) -> tuple[float, list[str]]:
    said = []
    for clip in clips:
        said += transcribe(processor, model, [read_audio(data, clip)[: 30 * SAMPLE_RATE]])
    wrong = sum(errors(cores(text), cores(clip.target or "")) for text, clip in zip(said, clips, strict=True))
    total = sum(len(cores(clip.target or "")) for clip in clips)
    return wrong / max(total, 1), said


def finish(model, layers, meta: dict, out: Path, processor) -> Path:
    adapter = adapter_of(layers, meta)
    adapter.save(out / "adapter.safetensors")
    merge(model)
    merged = out / "merged"
    model.save_pretrained(merged)
    processor.save_pretrained(merged)
    processor.feature_extractor.save_pretrained(merged)
    return merged

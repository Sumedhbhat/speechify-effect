import json
from collections.abc import Callable
from pathlib import Path

import torch

from .dataset import Clip
from .lora import Recipe, adapter_of, attach, merge
from .select import Pick
from .words import cores, errors

PARAKEET_TARGETS = ("linear_q", "linear_k", "linear_v", "linear_out", "linear_pos", "linear1", "linear2")
UNIFIED = "nvidia/parakeet-unified-en-0.6b"
SHORTEST_S = 0.3
LONGEST_S = 40.0


def fits(clip: Clip) -> bool:
    return SHORTEST_S * 1000 <= clip.duration_ms <= LONGEST_S * 1000


def word_error_rate(model, data: Path, clips: list[Clip]) -> float:
    found = model.transcribe([str(clip.audio_path(data)) for clip in clips], batch_size=8)
    best = [each[0] if isinstance(each, list) else each for each in (found[0] if isinstance(found, tuple) else found)]
    said = [getattr(each, "text", each) for each in best]
    wrong = sum(errors(cores(text), cores(clip.target or "")) for text, clip in zip(said, clips, strict=True))
    return wrong / max(sum(len(cores(clip.target or "")) for clip in clips), 1)


def manifest(data: Path, picks: list[Pick] | list[Clip], out: Path, copies: int = 8) -> Path:
    lines = []
    for item in picks:
        clip = item.clip if isinstance(item, Pick) else item
        repeat = max(1, round(item.weight * copies * len(picks))) if isinstance(item, Pick) else 1
        row = {"audio_filepath": str(clip.audio_path(data)), "duration": clip.duration_ms / 1000, "text": clip.target}
        lines += [json.dumps(row)] * repeat
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out


def _frozen_norms(model: torch.nn.Module) -> None:
    for module in model.modules():
        if isinstance(module, torch.nn.modules.batchnorm._BatchNorm):
            module.eval()


def train(
    data: Path,
    picks: list[Pick],
    dev: list[Clip],
    test: list[Clip],
    recipe: Recipe,
    out: Path,
    provenance: Callable[[float, float], dict],
    model_name: str = UNIFIED,
    epochs: int = 3,
    learning_rate: float = 5e-5,
    batch: int = 8,
) -> tuple[Path, dict]:
    import lightning.pytorch as pl
    from nemo.collections.asr.models import ASRModel

    model = ASRModel.from_pretrained(model_name) if not Path(model_name).exists() else ASRModel.restore_from(model_name)
    before = word_error_rate(model.eval(), data, test)
    for parameter in model.parameters():
        parameter.requires_grad_(False)
    encoder = model.encoder
    layers = attach(encoder, recipe)
    lora = {id(parameter) for layer in layers.values() for parameter in (layer.down, layer.up)}
    if any(id(parameter) not in lora for parameter in model.parameters() if parameter.requires_grad):
        raise ValueError("something besides the LoRA would train, so the adapter could not reproduce it")
    model.setup_training_data(_loader(manifest(data, picks, out / "train.json"), batch, shuffle=True))
    model.setup_validation_data(_loader(manifest(data, dev, out / "dev.json"), batch, shuffle=False))
    model.setup_optimization(
        {
            "name": "adamw",
            "lr": learning_rate,
            "weight_decay": 0.0,
            "sched": {"name": "CosineAnnealing", "warmup_ratio": 0.1, "min_lr": 1e-7},
        }
    )

    class KeepNorms(pl.Callback):
        def on_train_epoch_start(self, trainer, module):
            _frozen_norms(module)

        def on_train_batch_start(self, trainer, module, batch, batch_idx):
            _frozen_norms(module)

    trainer = pl.Trainer(
        max_epochs=epochs,
        accelerator="gpu" if torch.cuda.is_available() else "cpu",
        devices=1,
        precision="bf16-mixed" if torch.cuda.is_available() else 32,
        callbacks=[KeepNorms(), pl.callbacks.EarlyStopping(monitor="val_wer", mode="min", patience=1)],
        logger=False,
        enable_checkpointing=False,
        gradient_clip_val=1.0,
    )
    model.set_trainer(trainer)
    trainer.fit(model)
    after = word_error_rate(model.eval(), data, test)
    meta = {"recipe": recipe.name(), "family": "parakeet", **provenance(before, after)}
    adapter_of({f"encoder.{name}": layer for name, layer in layers.items()}, meta).save(out / "adapter.safetensors")
    merge(encoder)
    merged = out / "merged.nemo"
    model.save_to(str(merged))
    return merged, meta


def _loader(path: Path, batch: int, shuffle: bool) -> dict:
    return {
        "manifest_filepath": str(path),
        "sample_rate": 16000,
        "batch_size": batch,
        "shuffle": shuffle,
        "num_workers": 2,
        "pin_memory": True,
        "max_duration": LONGEST_S,
        "min_duration": SHORTEST_S,
        "trim_silence": False,
    }

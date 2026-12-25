import json
from pathlib import Path

import torch

from .dataset import Clip
from .lora import Recipe, adapter_of, attach, merge
from .select import Pick

PARAKEET_TARGETS = ("linear_q", "linear_k", "linear_v", "linear_out", "linear_pos", "linear1", "linear2")
UNIFIED = "nvidia/parakeet-unified-en-0.6b"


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
    recipe: Recipe,
    out: Path,
    model_name: str = UNIFIED,
    epochs: int = 3,
    learning_rate: float = 5e-5,
    batch: int = 8,
) -> Path:
    import lightning.pytorch as pl
    from nemo.collections.asr.models import ASRModel

    model = ASRModel.from_pretrained(model_name) if not Path(model_name).exists() else ASRModel.restore_from(model_name)
    encoder = model.encoder
    layers = attach(encoder, recipe)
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
    meta = {"base": model_name, "recipe": recipe.name(), "family": "parakeet", "clips": len(picks)}
    adapter_of({f"encoder.{name}": layer for name, layer in layers.items()}, meta).save(out / "adapter.safetensors")
    merge(encoder)
    merged = out / "merged.nemo"
    model.save_to(str(merged))
    return merged


def _loader(path: Path, batch: int, shuffle: bool) -> dict:
    return {
        "manifest_filepath": str(path),
        "sample_rate": 16000,
        "batch_size": batch,
        "shuffle": shuffle,
        "num_workers": 2,
        "pin_memory": True,
        "max_duration": 40.0,
        "min_duration": 0.3,
        "trim_silence": False,
    }

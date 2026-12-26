import json
import math
from dataclasses import dataclass
from pathlib import Path

import torch
from safetensors.torch import load_file, save_file
from torch import nn


class LoraLinear(nn.Module):
    def __init__(self, base: nn.Linear, rank: int, alpha: float):
        super().__init__()
        self.base = base
        self.scale = alpha / rank
        self.down = nn.Parameter(
            torch.empty(rank, base.in_features, dtype=base.weight.dtype, device=base.weight.device)
        )
        self.up = nn.Parameter(torch.zeros(base.out_features, rank, dtype=base.weight.dtype, device=base.weight.device))
        nn.init.kaiming_uniform_(self.down, a=math.sqrt(5))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.base(x) + (x @ self.down.T @ self.up.T) * self.scale

    def delta(self) -> torch.Tensor:
        return (self.up @ self.down) * self.scale


@dataclass(frozen=True)
class Recipe:
    rank: int
    alpha: float
    targets: tuple[str, ...]

    def name(self) -> str:
        return f"r{self.rank}-a{self.alpha:g}-" + "+".join(self.targets)


def attach(model: nn.Module, recipe: Recipe) -> dict[str, LoraLinear]:
    for parameter in model.parameters():
        parameter.requires_grad_(False)
    found = {
        name: module
        for name, module in model.named_modules()
        if isinstance(module, nn.Linear) and name.rsplit(".", 1)[-1] in recipe.targets
    }
    if not found:
        raise ValueError(f"no linear layer is named any of {recipe.targets}")
    attached = {}
    for name, module in found.items():
        parent, leaf = _parent(model, name)
        wrapped = LoraLinear(module, recipe.rank, recipe.alpha)
        setattr(parent, leaf, wrapped)
        attached[name] = wrapped
    return attached


def merge(model: nn.Module) -> int:
    merged = 0
    for name, module in list(model.named_modules()):
        if isinstance(module, LoraLinear):
            with torch.no_grad():
                module.base.weight += module.delta().to(module.base.weight.dtype)
            parent, leaf = _parent(model, name)
            setattr(parent, leaf, module.base)
            merged += 1
    return merged


def _parent(model: nn.Module, name: str) -> tuple[nn.Module, str]:
    path, _, leaf = name.rpartition(".")
    return (model.get_submodule(path) if path else model), leaf


@dataclass
class Adapter:
    meta: dict
    pairs: dict[str, tuple[torch.Tensor, torch.Tensor]]

    def deltas(self) -> dict[str, torch.Tensor]:
        return {name: up @ down for name, (down, up) in self.pairs.items()}

    def save(self, path: Path) -> None:
        tensors = {}
        for name, (down, up) in self.pairs.items():
            tensors[f"{name}.down"] = down.contiguous()
            tensors[f"{name}.up"] = up.contiguous()
        path.parent.mkdir(parents=True, exist_ok=True)
        save_file(tensors, str(path), metadata={"speechify": json.dumps(self.meta, sort_keys=True)})

    @staticmethod
    def load(path: Path) -> "Adapter":
        from safetensors import safe_open

        with safe_open(str(path), framework="pt") as handle:
            saved = handle.metadata() or {}
        if "speechify" not in saved:
            raise ValueError(f"{path} has no Speechify record; train it again with this version of the tool")
        meta = json.loads(saved["speechify"])
        tensors = load_file(str(path))
        names = sorted({key.rsplit(".", 1)[0] for key in tensors})
        return Adapter(meta, {name: (tensors[f"{name}.down"], tensors[f"{name}.up"]) for name in names})


def adapter_of(layers: dict[str, LoraLinear], meta: dict) -> Adapter:
    pairs = {
        name: (layer.down.detach().float().cpu(), (layer.up.detach() * layer.scale).float().cpu())
        for name, layer in layers.items()
    }
    return Adapter(meta, pairs)


def apply_adapter(model: nn.Module, adapter: Adapter) -> int:
    applied = 0
    for name, delta in adapter.deltas().items():
        layer = model.get_submodule(name)
        if not isinstance(layer, nn.Linear) or layer.weight.shape != delta.shape:
            raise ValueError(f"{name} does not match this model")
        with torch.no_grad():
            layer.weight += delta.to(layer.weight.dtype)
        applied += 1
    return applied

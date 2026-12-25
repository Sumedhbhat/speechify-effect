import torch

from .lora import Adapter

SAME = ("base", "recipe")


def average(adapters: list[Adapter], rank: int | None = None) -> Adapter:
    if not adapters:
        raise ValueError("no adapters to average")
    first = adapters[0].meta
    for adapter in adapters[1:]:
        for key in SAME:
            if adapter.meta.get(key) != first.get(key):
                raise ValueError(f"adapters differ in {key}: {first.get(key)} and {adapter.meta.get(key)}")
    weights = torch.tensor([float(adapter.meta.get("clips", 1)) for adapter in adapters])
    weights = weights / weights.sum()
    names = set(adapters[0].pairs)
    if any(set(adapter.pairs) != names for adapter in adapters):
        raise ValueError("adapters cover different layers")
    pairs = {}
    for name in sorted(names):
        delta = sum(weight * adapter.deltas()[name] for weight, adapter in zip(weights, adapters, strict=True))
        pairs[name] = _factor(delta, rank or sum(adapter.pairs[name][0].shape[0] for adapter in adapters))
    meta = {
        **{key: first.get(key) for key in SAME},
        "clips": int(sum(adapter.meta.get("clips", 1) for adapter in adapters)),
        "devices": sorted({device for adapter in adapters for device in _devices(adapter)}),
        "data": "+".join(sorted(str(adapter.meta.get("data")) for adapter in adapters)),
    }
    return Adapter(meta, pairs)


def _devices(adapter: Adapter) -> list[str]:
    return adapter.meta.get("devices") or [adapter.meta.get("device", "unknown")]


def _factor(delta: torch.Tensor, rank: int) -> tuple[torch.Tensor, torch.Tensor]:
    rank = min(rank, *delta.shape)
    left, values, right = torch.linalg.svd(delta, full_matrices=False)
    root = values[:rank].sqrt()
    return (root[:, None] * right[:rank]).contiguous(), (left[:, :rank] * root[None, :]).contiguous()

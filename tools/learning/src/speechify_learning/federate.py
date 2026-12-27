import math
from itertools import combinations

import torch

from .lora import Adapter

SAME = ("base", "recipe")
NEEDED = ("device", "clips", "minutes", "weight", "corrected_words", "clip_ids", "held_out")


def _count(value) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value) and value >= 0


def _malformed(meta: dict) -> str | None:
    missing = [key for key in NEEDED if key not in meta]
    if missing:
        return f"has no {', '.join(missing)}"
    held, corrected = meta["held_out"], meta["corrected_words"]
    if not isinstance(held, dict) or not isinstance(corrected, dict) or not isinstance(meta["clip_ids"], list):
        return "has a malformed record"
    numbers = [meta["clips"], meta["minutes"], meta["weight"], held.get("wer_before"), held.get("wer_after")]
    if not all(_count(number) for number in numbers + list(corrected.values())):
        return "has a malformed record"
    return None


def judge(named: list[tuple[str, Adapter]]) -> tuple[list[tuple[str, Adapter]], list[dict]]:
    kept, left_out = [], []
    for name, adapter in named:
        problem = _malformed(adapter.meta)
        if problem:
            raise ValueError(f"{name} {problem}; train it again with this version of the tool")
        held = adapter.meta["held_out"]
        if held["wer_after"] >= held["wer_before"]:
            reason = f"its held-out error rate went from {held['wer_before']:.2%} to {held['wer_after']:.2%}"
        elif adapter.meta["weight"] <= 0:
            reason = "it was trained on no corrected words"
        else:
            kept.append((name, adapter))
            continue
        left_out.append({"adapter": name, "device": adapter.meta.get("device"), "reason": reason})
    return kept, left_out


def overlaps(named: list[tuple[str, Adapter]]) -> list[dict]:
    found = []
    for (first, a), (second, b) in combinations(named, 2):
        shared = set(a.meta["clip_ids"]) & set(b.meta["clip_ids"])
        if shared:
            found.append({"adapters": [first, second], "shared_clips": len(shared)})
    return found


def average(named: list[tuple[str, Adapter]], rank: int | None = None) -> tuple[Adapter, list[dict]]:
    kept, left_out = judge(named)
    if not kept:
        raise ValueError(
            "no adapter lowered its held-out error rate: "
            + "; ".join(f"{r['adapter']}: {r['reason']}" for r in left_out)
        )
    first = kept[0][1].meta
    for _, adapter in kept[1:]:
        for key in SAME:
            if adapter.meta.get(key) != first.get(key):
                raise ValueError(f"adapters differ in {key}: {first.get(key)} and {adapter.meta.get(key)}")
    shared = overlaps(kept)
    if shared:
        pairs = ", ".join(f"{s['adapters'][0]} and {s['adapters'][1]} share {s['shared_clips']}" for s in shared)
        raise ValueError(
            f"adapters were trained on the same clips ({pairs}); train once on the pooled clips,"
            " or train each device with --own-device"
        )
    adapters = [adapter for _, adapter in kept]
    names = set(adapters[0].pairs)
    if any(set(adapter.pairs) != names for adapter in adapters):
        raise ValueError("adapters cover different layers")
    weights = torch.tensor([float(adapter.meta["weight"]) for adapter in adapters])
    weights = weights / weights.sum()
    pairs = {}
    for name in sorted(names):
        delta = sum(weight * adapter.deltas()[name] for weight, adapter in zip(weights, adapters, strict=True))
        pairs[name] = _factor(delta, rank or sum(adapter.pairs[name][0].shape[0] for adapter in adapters))
    return Adapter(_combined(first, adapters, weights), pairs), left_out


def _combined(first: dict, adapters: list[Adapter], weights: torch.Tensor) -> dict:
    metas = [adapter.meta for adapter in adapters]
    return {
        **{key: first.get(key) for key in SAME},
        "weight": sum(meta["weight"] for meta in metas),
        "clips": sum(meta["clips"] for meta in metas),
        "minutes": round(sum(meta["minutes"] for meta in metas), 1),
        "corrected_words": {
            kind: sum(meta["corrected_words"].get(kind, 0) for meta in metas) for kind in ("edited", "teacher")
        },
        "clip_ids": sorted({clip for meta in metas for clip in meta["clip_ids"]}),
        "devices": sorted({device for meta in metas for device in _devices(meta)}),
        "data": "+".join(sorted(str(meta.get("data")) for meta in metas)),
        "sources": [
            {
                "device": meta.get("device"),
                "share": round(float(share), 4),
                "weight": meta["weight"],
                "held_out": meta["held_out"],
            }
            for meta, share in zip(metas, weights, strict=True)
        ],
    }


def _devices(meta: dict) -> list[str]:
    return meta.get("devices") or [meta.get("device", "unknown")]


def _factor(delta: torch.Tensor, rank: int) -> tuple[torch.Tensor, torch.Tensor]:
    rank = min(rank, *delta.shape)
    left, values, right = torch.linalg.svd(delta, full_matrices=False)
    root = values[:rank].sqrt()
    return (root[:, None] * right[:rank]).contiguous(), (left[:, :rank] * root[None, :]).contiguous()

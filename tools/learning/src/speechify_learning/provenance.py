from .dataset import Clip
from .select import ERROR_CAP
from .words import cores, errors

EDIT_FACTOR = 2.0
MINIMUM_WEIGHT = 100.0


def identity(clip: Clip) -> str:
    return clip.audio or clip.key


def corrected(clip: Clip) -> int:
    return errors(cores(clip.raw), cores(clip.target or ""))


def merit(clip: Clip) -> float:
    capped = min(corrected(clip), ERROR_CAP)
    return capped * (EDIT_FACTOR if clip.target_kind == "edited" else 1.0)


def record(device: str, clips: list[Clip], held_out: int, before: float, after: float) -> dict:
    unique = {identity(clip): clip for clip in clips}
    kinds = {"edited": 0, "teacher": 0}
    for clip in unique.values():
        kinds["edited" if clip.target_kind == "edited" else "teacher"] += corrected(clip)
    return {
        "device": device,
        "clips": len(unique),
        "minutes": round(sum(clip.duration_ms for clip in unique.values()) / 60_000, 1),
        "corrected_words": kinds,
        "weight": sum(merit(clip) for clip in unique.values()),
        "clip_ids": sorted(unique),
        "held_out": {"clips": held_out, "wer_before": round(before, 4), "wer_after": round(after, 4)},
    }


def enough(clips: list[Clip]) -> float:
    weight = sum(merit(clip) for clip in {identity(clip): clip for clip in clips}.values())
    if weight < MINIMUM_WEIGHT:
        raise ValueError(
            f"these clips hold {weight:g} corrected words, below the {MINIMUM_WEIGHT:g} needed to train;"
            " dictate more, or train once on the pooled clips of every device"
        )
    return weight

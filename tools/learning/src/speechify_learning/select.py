import random
from dataclasses import dataclass

import numpy as np

from .dataset import Clip
from .words import cores, errors

ERROR_FLOOR = 0.05
SUSPECT = 0.30
ERROR_CAP = 8
SHARES = {"error": 0.5, "diverse": 0.25, "replay": 0.25}


@dataclass(frozen=True)
class Pick:
    clip: Clip
    pool: str
    weight: float
    wrong: int
    rate: float


@dataclass(frozen=True)
class Selection:
    picks: list[Pick]
    suspect: list[Clip]
    left_out: int


def scored(clip: Clip) -> tuple[int, float]:
    meant = cores(clip.target or "")
    wrong = errors(cores(clip.raw), meant)
    return wrong, wrong / max(len(meant), 1)


def k_center(points: np.ndarray, chosen: list[int], candidates: list[int], count: int) -> list[int]:
    if count <= 0 or not candidates:
        return []
    unit = points / np.maximum(np.linalg.norm(points, axis=1, keepdims=True), 1e-9)
    pool = unit[candidates]
    if chosen:
        nearest = np.min(1 - pool @ unit[chosen].T, axis=1)
    else:
        nearest = 1 - pool @ unit[candidates].mean(axis=0)
    picked = []
    for _ in range(min(count, len(candidates))):
        best = int(np.argmax(nearest))
        picked.append(candidates[best])
        nearest = np.minimum(nearest, 1 - pool @ pool[best])
        nearest[best] = -np.inf
    return picked


def select(clips: list[Clip], embeddings: np.ndarray, diverse: int, replay: int, seed: int = 7) -> Selection:
    rows = [(index, clip, *scored(clip)) for index, clip in enumerate(clips) if clip.audio]
    suspect = [clip for _, clip, _, rate in rows if rate > SUSPECT]
    error = [(index, clip, wrong, rate) for index, clip, wrong, rate in rows if ERROR_FLOOR <= rate <= SUSPECT]
    clean = [(index, clip, wrong, rate) for index, clip, wrong, rate in rows if 0 < rate < ERROR_FLOOR]
    perfect = [(index, clip, wrong, rate) for index, clip, wrong, rate in rows if rate == 0]
    chosen = [index for index, *_ in error]
    diverse_ids = k_center(embeddings, chosen, [index for index, *_ in clean], diverse)
    shuffled = random.Random(seed).sample(perfect, len(perfect))
    replay_ids = k_center(embeddings, chosen + diverse_ids, [index for index, *_ in shuffled], replay)
    by_index = {index: (clip, wrong, rate) for index, clip, wrong, rate in rows}
    picks = [Pick(clip, "error", float(min(max(wrong, 1), ERROR_CAP)), wrong, rate) for _, clip, wrong, rate in error]
    picks += [Pick(by_index[i][0], "diverse", 1.0, by_index[i][1], by_index[i][2]) for i in diverse_ids]
    picks += [Pick(by_index[i][0], "replay", 1.0, by_index[i][1], by_index[i][2]) for i in replay_ids]
    return Selection(_balanced(picks), suspect, len(rows) - len(picks) - len(suspect))


def _balanced(picks: list[Pick]) -> list[Pick]:
    totals = {pool: sum(pick.weight for pick in picks if pick.pool == pool) for pool in SHARES}
    present = {pool: share for pool, share in SHARES.items() if totals[pool] > 0}
    scale = sum(present.values())
    return [
        Pick(pick.clip, pick.pool, pick.weight * present[pick.pool] / scale / totals[pick.pool], pick.wrong, pick.rate)
        for pick in picks
    ]


def summary(selection: Selection) -> dict:
    report = {"suspect": len(selection.suspect), "left_out": selection.left_out}
    for pool in SHARES:
        chosen = [pick for pick in selection.picks if pick.pool == pool]
        report[pool] = {
            "clips": len(chosen),
            "minutes": round(sum(pick.clip.duration_ms for pick in chosen) / 60_000, 1),
            "share": round(sum(pick.weight for pick in chosen), 3),
            "wrong_words": sum(pick.wrong for pick in chosen),
        }
    return report

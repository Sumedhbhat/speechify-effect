import hashlib
import json
import sqlite3
from dataclasses import asdict, dataclass, replace
from pathlib import Path

import numpy as np
import soundfile

SAMPLE_RATE = 16_000
CLIPS = "clips.jsonl"


@dataclass(frozen=True)
class Clip:
    id: str
    device: str
    at: int
    model: str
    raw: str
    target: str | None
    target_kind: str | None
    duration_ms: int
    audio: str | None

    @property
    def key(self) -> str:
        return f"{self.device}/{self.id}"

    def audio_path(self, data: Path) -> Path | None:
        return data / "devices" / self.device / "audio" / self.audio if self.audio else None


def _read_only(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True)


def from_old_app(database: Path, device: str) -> list[tuple[Clip, Path | None]]:
    audio_dir = database.parent / "audio"
    rows = _read_only(database).execute(
        "select id, created_at, speech_model, raw, edited, teacher_text, duration_ms, audio"
        " from dictations order by created_at"
    )
    found = []
    for number, seconds, model, raw, edited, teacher, duration, audio in rows:
        target, kind = _target(edited, teacher)
        clip = Clip(f"old-{number}", device, seconds * 1000, model, raw, target, kind, duration, None)
        source = audio_dir / audio if audio and (audio_dir / audio).exists() else None
        found.append((clip, source))
    return found


def from_app(library: Path, device: str) -> list[tuple[Clip, Path | None]]:
    history = library / "history.jsonl"
    if not history.exists():
        return []
    found = []
    for line in history.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not entry.get("raw"):
            continue
        target, kind = _target(entry.get("edited"), None)
        audio = entry.get("audio")
        source = library / "recordings" / audio if audio else None
        clip = Clip(
            f"app-{entry['at']}",
            device,
            entry["at"],
            entry.get("model", ""),
            entry["raw"],
            target,
            kind,
            entry.get("ms", 0),
            None,
        )
        found.append((clip, source if source and source.exists() else None))
    return found


def wispr_texts(database: Path) -> list[str]:
    rows = _read_only(database).execute(
        "select coalesce(nullif(editedText, ''), formattedText) from History"
        " where coalesce(editedText, formattedText) is not null"
    )
    return [text for (text,) in rows if text]


def _target(edited: str | None, teacher: str | None) -> tuple[str | None, str | None]:
    if edited:
        return edited, "edited"
    if teacher:
        return teacher, "teacher"
    return None, None


def store(data: Path, found: list[tuple[Clip, Path | None]]) -> int:
    device_dirs = {clip.device for clip, _ in found}
    stored = 0
    for device in device_dirs:
        (data / "devices" / device / "audio").mkdir(parents=True, exist_ok=True)
    for device in device_dirs:
        kept = {clip.id: clip for clip in load_device(data, device)}
        for clip, source in (pair for pair in found if pair[0].device == device):
            old = kept.get(clip.id)
            audio = old.audio if old else None
            if audio is None and source is not None:
                audio = _store_audio(data / "devices" / device / "audio", source)
            if old and old.target and not clip.target:
                clip = replace(clip, target=old.target, target_kind=old.target_kind)
            kept[clip.id] = replace(clip, audio=audio)
            stored += 1
        _write_device(data, device, sorted(kept.values(), key=lambda clip: clip.at))
    return stored


def _store_audio(folder: Path, source: Path) -> str:
    samples, rate = soundfile.read(source, dtype="int16", always_2d=True)
    mono = samples.mean(axis=1).astype(np.int16) if samples.shape[1] > 1 else samples[:, 0]
    if rate != SAMPLE_RATE:
        raise ValueError(f"{source.name} is {rate} Hz; the app records {SAMPLE_RATE} Hz")
    name = hashlib.sha256(mono.tobytes()).hexdigest()[:24] + ".flac"
    target = folder / name
    if not target.exists():
        soundfile.write(target, mono, SAMPLE_RATE, format="FLAC", subtype="PCM_16")
    return name


def _write_device(data: Path, device: str, clips: list[Clip]) -> None:
    path = data / "devices" / device / CLIPS
    partial = path.with_suffix(".partial")
    partial.write_text("".join(json.dumps(asdict(clip)) + "\n" for clip in clips), encoding="utf-8")
    partial.replace(path)


def load_device(data: Path, device: str) -> list[Clip]:
    path = data / "devices" / device / CLIPS
    if not path.exists():
        return []
    return [Clip(**json.loads(line)) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def load_all(data: Path) -> list[Clip]:
    devices = sorted(path.name for path in (data / "devices").glob("*") if path.is_dir())
    seen: dict[str, Clip] = {}
    for device in devices:
        for clip in load_device(data, device):
            key = clip.audio or f"{clip.device}/{clip.id}"
            seen.setdefault(key, clip)
    return sorted(seen.values(), key=lambda clip: (clip.at, clip.key))


def labelled(clips: list[Clip]) -> list[Clip]:
    return [clip for clip in clips if clip.target]


@dataclass(frozen=True)
class Split:
    train: list[Clip]
    test: list[Clip]


def split_by_time(clips: list[Clip], test_share: float = 0.2) -> Split:
    ordered = sorted(clips, key=lambda clip: (clip.at, clip.key))
    cut = len(ordered) - round(len(ordered) * test_share)
    return Split(ordered[:cut], ordered[cut:])


def dev_tail(train: list[Clip], share: float = 0.1) -> tuple[list[Clip], list[Clip]]:
    ordered = sorted(train, key=lambda clip: (clip.at, clip.key))
    cut = len(ordered) - max(1, round(len(ordered) * share))
    return ordered[:cut], ordered[cut:]


def snapshot_hash(clips: list[Clip]) -> str:
    digest = hashlib.sha256()
    for clip in sorted(clips, key=lambda clip: clip.key):
        digest.update(json.dumps(asdict(clip), sort_keys=True).encode())
    return digest.hexdigest()[:16]


def read_audio(data: Path, clip: Clip) -> np.ndarray:
    path = clip.audio_path(data)
    if path is None:
        raise ValueError(f"{clip.id} has no audio")
    samples, _ = soundfile.read(path, dtype="float32")
    return samples


def relabel(data: Path, device: str, targets: dict[str, str]) -> int:
    clips = load_device(data, device)
    changed = [
        replace(clip, target=targets[clip.id], target_kind="teacher") if clip.id in targets else clip for clip in clips
    ]
    _write_device(data, device, changed)
    return sum(clip.id in targets for clip in clips)

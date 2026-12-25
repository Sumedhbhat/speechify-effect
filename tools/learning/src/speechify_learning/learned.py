import json
import time
from dataclasses import asdict, dataclass, replace
from pathlib import Path

VERSION = 1


@dataclass(frozen=True)
class Entry:
    heard: str
    written: str
    at: int
    removed: bool = False

    def key(self) -> str:
        return " ".join((self.heard.strip() or self.written).lower().split())


def now_millis() -> int:
    return int(time.time() * 1000)


def read(path: Path) -> list[Entry]:
    if not path.exists():
        return []
    saved = json.loads(path.read_text(encoding="utf-8"))
    return [Entry(**entry) for entry in saved.get("entries", [])]


def write(path: Path, device: str, entries: list[Entry]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    body = {"version": VERSION, "device": device, "entries": [asdict(entry) for entry in entries]}
    partial = path.with_suffix(".partial")
    partial.write_text(json.dumps(body, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    partial.replace(path)


def revise(previous: list[Entry], wanted: list[tuple[str, str]], at: int) -> list[Entry]:
    before = {entry.key(): entry for entry in previous}
    revised: dict[str, Entry] = {}
    for heard, written in wanted:
        entry = Entry(heard, written, at)
        old = before.get(entry.key())
        same = old is not None and not old.removed and (old.heard, old.written) == (heard, written)
        revised[entry.key()] = old if same else entry
    for key, old in before.items():
        if key not in revised:
            revised[key] = old if old.removed else replace(old, at=at, removed=True)
    return sorted(revised.values(), key=Entry.key)


def merged(folder: Path) -> list[Entry]:
    winners: dict[str, tuple[tuple[int, str], Entry]] = {}
    for path in sorted(folder.glob("*.json")):
        device = path.stem
        for entry in read(path):
            rank = (entry.at, device)
            if entry.key() not in winners or rank > winners[entry.key()][0]:
                winners[entry.key()] = (rank, entry)
    return [entry for _, entry in sorted(winners.values(), key=lambda pair: pair[1].key()) if not entry.removed]

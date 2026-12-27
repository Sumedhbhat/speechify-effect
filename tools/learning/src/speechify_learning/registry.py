import hashlib
import json
from dataclasses import dataclass
from pathlib import Path


def model_identity(model: str) -> str:
    path = Path(model)
    if path.is_file():
        digest = hashlib.sha256()
        with path.open("rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                digest.update(block)
        return "sha256:" + digest.hexdigest()
    return "id:" + model


@dataclass(frozen=True)
class Key:
    base: str
    recipe: str
    data: str

    def folder(self, root: Path) -> Path:
        name = hashlib.sha256(f"{self.base}|{self.recipe}|{self.data}".encode()).hexdigest()[:16]
        return root / name


def find(root: Path, key: Key) -> Path | None:
    adapter = key.folder(root) / "adapter.safetensors"
    return adapter if adapter.exists() else None


def record(root: Path, key: Key, extra: dict) -> Path:
    folder = key.folder(root)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "key.json").write_text(json.dumps({**key.__dict__, **extra}, indent=2) + "\n")
    return folder

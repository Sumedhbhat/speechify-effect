import json

import numpy as np
import soundfile

from speechify_learning import dataset, learned, table
from speechify_learning.dataset import Clip
from speechify_learning.select import k_center, select


def clip(number: int, raw: str, target: str, audio: str | None = None) -> Clip:
    return Clip(f"c{number}", "laptop", number * 1000, "m", raw, target, "teacher", 2000, audio)


def history(count: int) -> list[Clip]:
    said = []
    for number in range(count):
        if number % 3 == 0:
            said.append(clip(number, "we deploy it on cooper netties today", "We deploy it on Kubernetes today."))
        elif number % 3 == 1:
            said.append(clip(number, "the red car is here", "The red car is here."))
        else:
            said.append(
                clip(number, "the red car is fast", "The rad car is fast." if number % 2 else "The red car is fast.")
            )
    return said


def test_a_mishearing_that_recurs_is_learned_and_a_doubtful_one_is_not():
    clips = history(90)
    split = dataset.split_by_time(clips)
    rules, report = table.learn(split.train)
    assert rules == {("cooper", "netties"): "Kubernetes"}
    assert report["kept"] == 1
    assert table.apply(rules, "Ask (cooper netties), please.") == "Ask (Kubernetes), please."
    assert table.apply(rules, "Cooper said nothing.") == "Cooper said nothing."
    assert table.change(rules, split.test) < 0
    low, high = table.bootstrap(rules, split.test, rounds=200)
    assert low <= high < 0


def test_device_tables_merge_newest_first_and_a_removal_wins_when_newer(tmp_path):
    laptop = learned.revise([], [("cooper netties", "Kubernetes"), ("pre ya", "Priya")], at=10)
    learned.write(tmp_path / "laptop.json", "laptop", laptop)
    desktop = learned.revise([], [("cooper netties", "K8s"), ("pre ya", "Priya")], at=20)
    desktop = learned.revise(desktop, [("cooper netties", "K8s")], at=30)
    learned.write(tmp_path / "desktop.json", "desktop", desktop)
    merged = {(entry.heard, entry.written) for entry in learned.merged(tmp_path)}
    assert merged == {("cooper netties", "K8s")}
    again = learned.revise(learned.read(tmp_path / "laptop.json"), [("cooper netties", "Kubernetes")], at=40)
    assert again[0].at == 10, "an unchanged entry keeps its time, so syncing it back changes nothing"
    blank = learned.Entry("  ", "Priya", 50, removed=True)
    assert blank.key() == learned.Entry("", "Priya", 0).key(), "blank heard keys on the written word, as in the app"


def test_the_subset_keeps_every_error_then_spreads_out_over_the_rest():
    clips = [clip(n, "a b c d e f g h i j", "a b c d e f g h i j", f"{n}.flac") for n in range(40)]
    clips += [clip(100 + n, "a b c d e f g h i j", "a b c d e f g h x j", f"e{n}.flac") for n in range(5)]
    clips += [
        clip(200 + n, "a b c d e f g h i j", "a b c d e f g h i j k l m n o p q r s t", f"x{n}.flac") for n in range(2)
    ]
    clips += [
        clip(
            300 + n,
            "a b c d e f g h i j k l m n o p q r s t u",
            "a b c d e f g h i j k l m n o p q r s z u",
            f"d{n}.flac",
        )
        for n in range(30)
    ]
    points = np.random.default_rng(1).normal(size=(len(clips), 8)).astype(np.float32)
    chosen = select(clips, points, diverse=10, replay=12)
    pools = {pool: [pick for pick in chosen.picks if pick.pool == pool] for pool in ("error", "diverse", "replay")}
    assert len(pools["error"]) == 5 and len(pools["diverse"]) == 10 and len(pools["replay"]) == 12
    assert len(chosen.suspect) == 2
    assert abs(sum(pick.weight for pick in chosen.picks) - 1) < 1e-6
    assert abs(sum(pick.weight for pick in pools["error"]) - 0.5) < 1e-6
    line = np.array([[0.0, 1.0], [0.1, 1.0], [1.0, 0.0], [1.0, 0.1], [0.7, 0.7]], dtype=np.float32)
    assert set(k_center(line, [0], [1, 2, 3, 4], 2)) == {2, 4}


def test_the_apps_history_and_recordings_become_a_shared_dataset(tmp_path):
    library = tmp_path / "library"
    (library / "recordings").mkdir(parents=True)
    tone = (np.sin(np.arange(16000) / 5) * 8000).astype(np.int16)
    soundfile.write(library / "recordings" / "5.flac", tone, 16000, format="FLAC")
    lines = [
        {
            "text": "Hello there.",
            "at": 5,
            "words": 2,
            "raw": "hello there",
            "model": "parakeet",
            "audio": "5.flac",
            "ms": 1000,
        },
        {"text": "No raw.", "at": 6, "words": 2},
    ]
    (library / "history.jsonl").write_text("\n".join(json.dumps(line) for line in lines) + "\n{broken\n")
    data = tmp_path / "data"
    found = dataset.from_app(library, "laptop") + dataset.from_app(library, "desktop")
    assert dataset.store(data, found) == 2
    assert dataset.store(data, found) == 2
    shared = dataset.load_all(data)
    assert len(shared) == 1, "the same recording from two devices is one clip"
    assert shared[0].raw == "hello there" and shared[0].target is None
    assert np.array_equal((dataset.read_audio(data, shared[0]) * 32768).round().astype(np.int16), tone)
    assert dataset.relabel(data, "desktop", {"app-5": "Hello there."}) == 1
    assert dataset.store(data, found) == 2
    assert {clip.target for clip in dataset.load_device(data, "desktop")} == {"Hello there."}, (
        "a new export keeps the teacher"
    )

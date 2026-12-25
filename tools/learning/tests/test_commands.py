import json

import numpy as np
import soundfile

from speechify_learning import cli, dataset, gguf, train_parakeet
from speechify_learning.dataset import Clip


def dictations(tmp_path, count: int = 20):
    found = []
    for number in range(count):
        wav = tmp_path / f"{number}.wav"
        soundfile.write(wav, (np.sin(np.arange(8000) * (number + 1) / 50) * 9000).astype(np.int16), 16000)
        clip = Clip(f"c{number}", "laptop", number * 1000, "m", "a b c", "a b c", "teacher", 500, None)
        found.append((clip, wav))
    data = tmp_path / "data"
    dataset.store(data, found)
    return data


def run(*argv):
    args = cli.parser().parse_args([str(arg) for arg in argv])
    return args.run(args)


def test_parakeet_gets_its_settings_by_name_and_early_stops_on_training_clips_not_the_test(tmp_path, monkeypatch):
    data = dictations(tmp_path)
    ids = [clip.key for clip in dataset.load_all(data)]
    selection = tmp_path / "selection.json"
    picks = [{"id": id_, "pool": "error", "weight": 1 / len(ids)} for id_ in ids[:16]]
    selection.write_text(json.dumps({"snapshot": "s", "picks": picks}))
    seen = {}

    def fake_train(**kwargs):
        seen.update(kwargs)
        return tmp_path / "merged.nemo"

    monkeypatch.setattr(train_parakeet, "train", fake_train)
    run(
        "--data",
        data,
        "train",
        "--family",
        "parakeet",
        "--model",
        "parakeet",
        "--selection",
        selection,
        "--adapters",
        tmp_path / "adapters",
        "--lr",
        "2e-5",
        "--epochs",
        "4",
    )
    assert seen["learning_rate"] == 2e-5 and seen["epochs"] == 4 and seen["model_name"] == "parakeet"
    split = dataset.split_by_time(dataset.labelled(dataset.load_all(data)))
    test_ids = {clip.key for clip in split.test}
    dev_ids = {clip.key for clip in seen["dev"]}
    assert dev_ids and not dev_ids & test_ids
    assert not dev_ids & {pick.clip.key for pick in seen["picks"]}


def test_the_check_scores_the_quantised_file_the_app_runs_beside_the_stock_one(tmp_path, monkeypatch):
    data = dictations(tmp_path)
    heard = []

    def fake_convert(family, source, out, cache, variant=None):
        out.write_bytes(b"f32")
        return out

    def fake_quantise(tool, source, out, preset="Q8_0"):
        out.write_bytes(b"q8")
        return out

    def fake_transcribe(model, audio, family, backend):
        heard.append(model.name)
        return ["a b c" if model.name == "stock-Q8_0.gguf" else "a b" for _ in audio]

    monkeypatch.setattr(gguf, "convert", fake_convert)
    monkeypatch.setattr(gguf, "quantise", fake_quantise)
    monkeypatch.setattr(gguf, "transcribe", fake_transcribe)
    report = run(
        "--data",
        data,
        "gguf",
        "--source",
        tmp_path,
        "--out",
        tmp_path / "tuned.gguf",
        "--quantise-tool",
        tmp_path / "quantise",
        "--check",
        3,
        "--baseline",
        tmp_path / "stock-Q8_0.gguf",
    )
    assert heard == ["tuned-Q8_0.gguf", "stock-Q8_0.gguf"]
    assert report["checked"].endswith("tuned-Q8_0.gguf")
    assert report["checked_wer"] > report["baseline_wer"] == 0

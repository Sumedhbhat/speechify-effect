import json

import numpy as np
import pytest
import soundfile

from speechify_learning import cli, dataset, gguf, provenance, train_parakeet
from speechify_learning.dataset import Clip

HEARD = "a b c d e f g h i j"
MEANT = "a b q r s t u v w x"


def dictations(tmp_path, count: int = 20):
    found = []
    for number in range(count):
        wav = tmp_path / f"{number}.wav"
        soundfile.write(wav, (np.sin(np.arange(8000) * (number + 1) / 50) * 9000).astype(np.int16), 16000)
        clip = Clip(f"c{number}", "laptop", number * 1000, "m", HEARD, MEANT, "teacher", 500, None)
        found.append((clip, wav))
    data = tmp_path / "data"
    dataset.store(data, found)
    return data


def chosen(data, path, count=16):
    clips = dataset.labelled(dataset.load_all(data))
    picks = [{"id": clip.key, "pool": "error", "weight": 1 / count} for clip in clips[:count]]
    path.write_text(json.dumps({"snapshot": dataset.snapshot_hash(clips), "picks": picks}))
    return path


def run(*argv):
    args = cli.parser().parse_args([str(arg) for arg in argv])
    return args.run(args)


def test_parakeet_gets_its_settings_by_name_and_early_stops_on_training_clips_not_the_test(tmp_path, monkeypatch):
    data = dictations(tmp_path)
    selection = chosen(data, tmp_path / "selection.json")
    seen = {}

    def fake_train(**kwargs):
        seen.update(kwargs)
        return tmp_path / "merged.nemo", kwargs["provenance"](0.3, 0.2)

    monkeypatch.setattr(train_parakeet, "train", fake_train)
    report = run(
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
    assert report["wer_before"] == 30 and report["wer_after"] == 20
    assert abs(sum(pick.weight for pick in seen["picks"]) - 1) < 1e-9, "weights are shares of what is left"
    assert seen["learning_rate"] == 2e-5 and seen["epochs"] == 4 and seen["model_name"] == "parakeet"
    split = dataset.split_by_time(dataset.labelled(dataset.load_all(data)))
    test_ids = {clip.key for clip in split.test}
    dev_ids = {clip.key for clip in seen["dev"]}
    assert dev_ids and not dev_ids & test_ids
    assert not dev_ids & {pick.clip.key for pick in seen["picks"]}
    facts = seen["provenance"](0.3, 0.2)
    trained_on = len(seen["picks"])
    assert facts["corrected_words"] == {"edited": 0, "teacher": 8 * trained_on} and facts["weight"] == 8 * trained_on
    assert facts["held_out"] == {"clips": len(seen["test"]), "wer_before": 0.3, "wer_after": 0.2}
    assert set(facts["clip_ids"]) == {pick.clip.audio for pick in seen["picks"]}
    assert "q r s" not in json.dumps(facts), "the record keeps counts and ids, never what was said"


def test_edits_count_double_replay_counts_nothing_and_stale_or_thin_data_is_not_trained(tmp_path):
    def clip(kind, heard):
        return Clip("x", "laptop", 0, "m", heard, MEANT, kind, 500, f"{kind}.flac")

    assert provenance.merit(clip("edited", HEARD)) == 2 * provenance.merit(clip("teacher", HEARD)) == 16
    assert provenance.merit(clip("teacher", MEANT)) == 0
    data = dictations(tmp_path)
    selection = chosen(data, tmp_path / "selection.json")
    train = ("train", "--selection", selection, "--adapters", tmp_path / "a")
    with pytest.raises(ValueError, match="0 corrected words, below the 100"):
        run("--data", data, "--device", "desktop", *train, "--own-device")
    late = Clip("late", "desktop", 0, "m", HEARD, MEANT, "teacher", 500, None)
    dataset.store(data, [(late, tmp_path / "0.wav")])
    with pytest.raises(ValueError, match="changed since; run select again"):
        run("--data", data, *train)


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
        return [MEANT if model.name == "stock-Q8_0.gguf" else HEARD for _ in audio]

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

import pytest
import torch
from torch import nn

from speechify_learning.federate import average
from speechify_learning.lora import Adapter, Recipe, adapter_of, apply_adapter, attach, merge


def tiny() -> nn.Module:
    torch.manual_seed(0)
    return nn.Sequential(nn.Linear(6, 5), nn.ReLU(), nn.Linear(5, 4))


def trained(seed: int, device: str, weight: float, after: float = 0.1, ids=None) -> tuple[nn.Module, Adapter]:
    model = tiny()
    layers = attach(model, Recipe(2, 4, ("0", "2")))
    torch.manual_seed(seed)
    for layer in layers.values():
        nn.init.normal_(layer.up)
    meta = {
        "base": "tiny",
        "recipe": "r2",
        "device": device,
        "data": device,
        "clips": 5,
        "minutes": 0.5,
        "weight": weight,
        "corrected_words": {"edited": 0, "teacher": int(weight)},
        "clip_ids": ids if ids is not None else [f"{device}-{n}.flac" for n in range(5)],
        "held_out": {"clips": 20, "wer_before": 0.2, "wer_after": after},
    }
    return model, adapter_of(layers, meta)


def test_a_merged_adapter_answers_like_the_adapter_did(tmp_path):
    model, adapter = trained(1, "laptop", 10)
    probe = torch.randn(3, 6)
    with torch.no_grad():
        before = model(probe)
        assert merge(model) == 2
        after = model(probe)
    assert torch.allclose(before, after, atol=1e-5)
    adapter.save(tmp_path / "a.safetensors")
    fresh = tiny()
    assert apply_adapter(fresh, Adapter.load(tmp_path / "a.safetensors")) == 2
    with torch.no_grad():
        assert torch.allclose(fresh(probe), after, atol=1e-5)


def test_devices_average_their_changes_weighted_by_corrected_words_not_their_factors():
    _, laptop = trained(1, "laptop", 300)
    _, desktop = trained(2, "desktop", 100)
    _, phone = trained(3, "phone", 900, after=0.25)
    combined, left_out = average([("laptop", laptop), ("desktop", desktop), ("phone", phone)])
    for name in laptop.pairs:
        expected = 0.75 * laptop.deltas()[name] + 0.25 * desktop.deltas()[name]
        assert torch.allclose(combined.deltas()[name], expected, atol=1e-5)
    assert combined.meta["weight"] == 400 and combined.meta["devices"] == ["desktop", "laptop"]
    assert [source["share"] for source in combined.meta["sources"]] == [0.75, 0.25]
    assert [(row["device"], "went from 20.00% to 25.00%" in row["reason"]) for row in left_out] == [("phone", True)]
    other = Adapter({**desktop.meta, "base": "another model"}, desktop.pairs)
    with pytest.raises(ValueError, match="base"):
        average([("laptop", laptop), ("other", other)])


def test_the_merge_refuses_adapters_it_cannot_weigh_or_that_learned_from_the_same_clips():
    _, laptop = trained(1, "laptop", 300)
    old = Adapter({key: value for key, value in laptop.meta.items() if key != "weight"}, laptop.pairs)
    with pytest.raises(ValueError, match="old has no weight; train it again"):
        average([("laptop", laptop), ("old", old)])
    broken = Adapter({**laptop.meta, "held_out": {"clips": 20, "wer_before": 0.2}}, laptop.pairs)
    with pytest.raises(ValueError, match="broken has a malformed record"):
        average([("broken", broken)])
    _, desktop = trained(2, "desktop", 100, ids=["laptop-1.flac", "desktop-9.flac"])
    with pytest.raises(ValueError, match="laptop and desktop share 1"):
        average([("laptop", laptop), ("desktop", desktop)])
    _, idle = trained(3, "idle", 0)
    with pytest.raises(ValueError, match="trained on no corrected words"):
        average([("idle", idle)])

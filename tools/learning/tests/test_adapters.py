import pytest
import torch
from torch import nn

from speechify_learning.federate import average
from speechify_learning.lora import Adapter, Recipe, adapter_of, apply_adapter, attach, merge


def tiny() -> nn.Module:
    torch.manual_seed(0)
    return nn.Sequential(nn.Linear(6, 5), nn.ReLU(), nn.Linear(5, 4))


def trained(seed: int, device: str, clips: int) -> tuple[nn.Module, Adapter]:
    model = tiny()
    layers = attach(model, Recipe(2, 4, ("0", "2")))
    torch.manual_seed(seed)
    for layer in layers.values():
        nn.init.normal_(layer.up)
    meta = {"base": "tiny", "recipe": "r2", "clips": clips, "device": device, "data": device}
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


def test_devices_average_their_changes_weighted_by_clips_not_their_factors():
    _, laptop = trained(1, "laptop", 30)
    _, desktop = trained(2, "desktop", 10)
    combined = average([laptop, desktop])
    for name in laptop.pairs:
        expected = 0.75 * laptop.deltas()[name] + 0.25 * desktop.deltas()[name]
        assert torch.allclose(combined.deltas()[name], expected, atol=1e-5)
    assert combined.meta["clips"] == 40 and combined.meta["devices"] == ["desktop", "laptop"]
    other = Adapter({**desktop.meta, "base": "another model"}, desktop.pairs)
    with pytest.raises(ValueError, match="base"):
        average([laptop, other])

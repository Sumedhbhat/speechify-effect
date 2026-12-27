import json
import math
import socket
from argparse import ArgumentParser, ArgumentTypeError, Namespace
from pathlib import Path

from . import dataset, learned, table, words

CACHE = Path.home() / ".cache" / "speechify-learning"


def export(args: Namespace) -> dict:
    found = []
    if args.db:
        found += dataset.from_old_app(args.db, args.device)
    if args.library:
        found += dataset.from_app(args.library, args.device)
    return {"stored": dataset.store(args.data, found)}


def teach(args: Namespace) -> dict:
    from . import train_whisper as whisper

    unlabelled = [clip for clip in dataset.load_device(args.data, args.device) if clip.audio and not clip.target]
    waiting = [clip for clip in unlabelled if whisper.fits(clip)]
    processor, model = whisper.load(args.model)
    targets = {}
    for clip in waiting[: args.limit]:
        targets[clip.id] = whisper.transcribe(processor, model, [dataset.read_audio(args.data, clip)])[0]
    labelled = dataset.relabel(args.data, args.device, targets)
    return {"labelled": labelled, "waiting": len(waiting), "too_long": len(unlabelled) - len(waiting)}


def learn_table(args: Namespace) -> dict:
    clips = dataset.labelled(dataset.load_all(args.data))
    split = dataset.split_by_time(clips)
    held_table, held_stats = table.learn(split.train)

    def pairs(chosen, rules):
        return [(table.apply(rules, clip.raw), clip.target) for clip in chosen]

    low, high = table.bootstrap(held_table, split.test)
    report = {
        "clips": len(clips),
        "train": len(split.train),
        "test": len(split.test),
        "test_words": sum(len(words.cores(clip.target or "")) for clip in split.test),
        "test_wer_raw": round(100 * words.error_rate(pairs(split.test, {})), 2),
        "test_wer_table": round(100 * words.error_rate(pairs(split.test, held_table)), 2),
        "test_change_95ci_points": [round(100 * low, 2), round(100 * high, 2)],
        "held_out_rules": held_stats,
    }
    final_table, final_stats = table.learn(clips)
    texts = [clip.target or "" for clip in clips] + (dataset.wispr_texts(args.wispr) if args.wispr else [])
    terms = table.vocabulary(texts, [clip.raw for clip in clips])
    wanted = [(" ".join(heard), written) for heard, written in final_table.items()] + [("", term) for term in terms]
    path = args.out / f"{args.device}.json"
    entries = learned.revise(learned.read(path), wanted, learned.now_millis())
    learned.write(path, args.device, entries)
    report |= {"final_rules": final_stats, "vocabulary": len(terms), "written": str(path)}
    return report


def select_subset(args: Namespace) -> dict:
    from .embed import embeddings
    from .select import select, summary

    clips = dataset.labelled(dataset.load_all(args.data))
    split = dataset.split_by_time(clips)
    vectors = embeddings(args.data, split.train, args.embed_model, CACHE / "embeddings")
    chosen = select(split.train, vectors, args.diverse, args.replay)
    rows = [{"id": pick.clip.key, "pool": pick.pool, "weight": pick.weight} for pick in chosen.picks]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"snapshot": dataset.snapshot_hash(clips), "picks": rows}, indent=1))
    return summary(chosen)


def picks_from(data: Path, path: Path, split: dataset.Split):
    from .select import Pick

    saved = json.loads(path.read_text())
    if saved["snapshot"] != dataset.snapshot_hash(split.train + split.test):
        raise ValueError(f"{path} was chosen from clips that have changed since; run select again")
    by_id = {clip.key: clip for clip in split.train}
    stray = [row["id"] for row in saved["picks"] if row["id"] not in by_id]
    if stray:
        raise ValueError(f"{path} picks {len(stray)} clips outside the training part; run select again")
    picks = [Pick(by_id[row["id"]], row["pool"], row["weight"], 0, 0.0) for row in saved["picks"]]
    return picks, saved["snapshot"]


def normalised(picks):
    from .select import Pick

    total = sum(pick.weight for pick in picks)
    return [Pick(pick.clip, pick.pool, pick.weight / total, pick.wrong, pick.rate) for pick in picks]


def evaluation(clips: list[dataset.Clip], fits, count: int) -> list[dataset.Clip]:
    usable = [clip for clip in clips if clip.audio and words.cores(clip.target or "") and fits(clip)][:count]
    if not usable:
        raise ValueError("no held-out clip can be scored, so a gain could not be measured")
    return usable


def training_picks(args: Namespace, split: dataset.Split):
    from .select import ERROR_FLOOR, SUSPECT, Pick, scored

    if args.all:
        rows = [(clip, *scored(clip)) for clip in split.train if clip.audio]
        kept = [(clip, wrong, rate) for clip, wrong, rate in rows if rate <= SUSPECT]
        picks = [
            Pick(clip, "error" if rate >= ERROR_FLOOR else "all", 1 / len(kept), wrong, rate)
            for clip, wrong, rate in kept
        ]
        snapshot = dataset.snapshot_hash(split.train + split.test) + "-all"
    else:
        picks, snapshot = picks_from(args.data, args.selection, split)
    if args.own_device:
        picks = [pick for pick in picks if pick.clip.device == args.device]
        snapshot += f"-{args.device}"
    return picks, snapshot


def train(args: Namespace) -> dict:
    from .lora import Recipe
    from .provenance import enough, record
    from .registry import Key, model_identity
    from .registry import record as remember

    split = dataset.split_by_time(dataset.labelled(dataset.load_all(args.data)))
    picks, snapshot = training_picks(args, split)
    if args.family == "parakeet":
        from . import train_parakeet as parakeet

        recipe = Recipe(args.rank, args.alpha, parakeet.PARAKEET_TARGETS)
        key = Key(model_identity(args.model), recipe.name(), snapshot)
        folder = remember(args.adapters, key, {"family": "parakeet"})
        _, dev = dataset.dev_tail(split.train)
        held = {clip.key for clip in dev}
        dev = evaluation(dev, parakeet.fits, len(dev))
        picks = normalised([pick for pick in picks if pick.clip.key not in held and parakeet.fits(pick.clip)])
        weight = enough([pick.clip for pick in picks])
        test = evaluation(split.test, parakeet.fits, args.evaluate)

        def provenance(before: float, after: float) -> dict:
            facts = record(args.device, [pick.clip for pick in picks], len(test), before, after)
            return {"base": key.base, "data": snapshot, **facts}

        merged, meta = parakeet.train(
            data=args.data,
            picks=picks,
            dev=dev,
            test=test,
            recipe=recipe,
            out=folder,
            provenance=provenance,
            model_name=args.model,
            epochs=args.epochs,
            learning_rate=lr_or(args, 5e-5),
            batch=args.batch,
        )
        return {
            "merged": str(merged),
            "clips": meta["clips"],
            "weight": weight,
            "dev_clips": len(dev),
            "eval_clips": len(test),
            "wer_before": round(100 * meta["held_out"]["wer_before"], 2),
            "wer_after": round(100 * meta["held_out"]["wer_after"], 2),
        }
    from . import train_whisper as whisper

    picks = normalised([pick for pick in picks if whisper.fits(pick.clip)])
    enough([pick.clip for pick in picks])
    test = evaluation(split.test, whisper.fits, args.evaluate)
    steps = args.steps or math.ceil(args.epochs * len(picks) / args.batch)
    recipe = Recipe(args.rank, args.alpha, whisper.WHISPER_TARGETS)
    key = Key(model_identity(args.model), recipe.name(), snapshot)
    folder = remember(args.adapters, key, {"family": "whisper"})
    processor, model = whisper.load(args.model)
    before, _ = whisper.word_error_rate(processor, model, args.data, test)
    del model
    settings = whisper.Settings(args.model, recipe, steps, lr_or(args, 1e-4), args.batch, args.keep_weight, 7)
    processor, model, layers, seen = whisper.train(args.data, picks, settings)
    after, said = whisper.word_error_rate(processor, model, args.data, test)
    facts = record(args.device, [pick.clip for pick in seen], len(test), before, after)
    meta = {"base": key.base, "recipe": key.recipe, "family": "whisper", "data": snapshot, **facts}
    merged = whisper.finish(model, layers, meta, folder, processor)
    merged_wer, merged_said = whisper.word_error_rate(processor, model, args.data, test)
    (folder / "said.json").write_text(json.dumps(merged_said))
    return {
        "folder": str(folder),
        "merged": str(merged),
        "clips": facts["clips"],
        "eligible_clips": len(picks),
        "weight": facts["weight"],
        "steps": steps,
        "eval_clips": len(test),
        "wer_before": round(100 * before, 2),
        "wer_after": round(100 * after, 2),
        "wer_merged": round(100 * merged_wer, 2),
        "merged_matches_unmerged": said == merged_said,
    }


def lr_or(args: Namespace, default: float) -> float:
    return args.lr if args.lr is not None else default


def to_gguf(args: Namespace) -> dict:
    from . import gguf

    out = gguf.convert(args.family, args.source, args.out, CACHE, args.variant)
    report = {"gguf": str(out), "bytes": out.stat().st_size}
    shipped = out
    if args.quantise_tool:
        shipped = gguf.quantise(args.quantise_tool, out, out.with_name(out.stem + "-Q8_0.gguf"))
        report["quantised"] = str(shipped)
    if not args.check:
        return report
    held = dataset.split_by_time(dataset.labelled(dataset.load_all(args.data))).test
    clips = [clip for clip in held if 0 < clip.duration_ms <= 30_000][: args.check]
    audio = [dataset.read_audio(args.data, clip)[: 30 * 16000] for clip in clips]
    targets = [clip.target for clip in clips]
    said = gguf.transcribe(shipped, audio, args.family, args.backend)
    report["checked"] = str(shipped)
    report["checked_wer"] = round(100 * words.error_rate(list(zip(said, targets, strict=True))), 2)
    if args.baseline:
        stock = gguf.transcribe(args.baseline, audio, args.family, args.backend)
        report["baseline"] = str(args.baseline)
        report["baseline_wer"] = round(100 * words.error_rate(list(zip(stock, targets, strict=True))), 2)
    if args.compare:
        reference = json.loads(args.compare.read_text())
        report["same_as_pytorch"] = sum(a == b for a, b in zip(said, reference, strict=False))
        report["compared"] = min(len(said), len(reference))
    return report


def average(args: Namespace) -> dict:
    from .federate import average as mean
    from .lora import Adapter

    combined, left_out = mean([(str(path), Adapter.load(path)) for path in args.adapters], args.rank)
    combined.save(args.out)
    shares = {source["device"]: source["share"] for source in combined.meta["sources"]}
    return {"out": str(args.out), "devices": combined.meta["devices"], "shares": shares, "left_out": left_out}


def positive(text: str) -> int:
    number = int(text)
    if number < 1:
        raise ArgumentTypeError(f"{text} is not a positive whole number")
    return number


def parser() -> ArgumentParser:
    root = ArgumentParser(prog="speechify-learn")
    root.add_argument("--data", type=Path, default=CACHE / "data")
    root.add_argument("--device", default=socket.gethostname())
    commands = root.add_subparsers(required=True)
    step = commands.add_parser("export")
    step.add_argument("--db", type=Path)
    step.add_argument("--library", type=Path)
    step.set_defaults(run=export)
    step = commands.add_parser("teach")
    step.add_argument("--model", default="openai/whisper-large-v3-turbo")
    step.add_argument("--limit", type=int, default=10_000)
    step.set_defaults(run=teach)
    step = commands.add_parser("table")
    step.add_argument("--out", type=Path, required=True)
    step.add_argument("--wispr", type=Path)
    step.set_defaults(run=learn_table)
    step = commands.add_parser("select")
    step.add_argument("--embed-model", default="openai/whisper-tiny")
    step.add_argument("--diverse", type=int, default=100)
    step.add_argument("--replay", type=int, default=150)
    step.add_argument("--out", type=Path, default=CACHE / "selection.json")
    step.set_defaults(run=select_subset)
    step = commands.add_parser("train")
    step.add_argument("--family", choices=["whisper", "parakeet"], default="whisper")
    step.add_argument("--model", default="openai/whisper-tiny")
    step.add_argument("--selection", type=Path, default=CACHE / "selection.json")
    step.add_argument("--adapters", type=Path, default=CACHE / "adapters")
    step.add_argument("--rank", type=int, default=8)
    step.add_argument("--alpha", type=float, default=16)
    step.add_argument("--lr", type=float)
    step.add_argument("--steps", type=positive, help="the default is --epochs passes over the chosen clips")
    step.add_argument("--epochs", type=positive, default=3)
    step.add_argument("--batch", type=positive, default=4)
    step.add_argument("--keep-weight", type=float, default=0.3)
    step.add_argument("--evaluate", type=positive, default=40)
    step.add_argument("--own-device", action="store_true", help="train only on this device's clips, to average later")
    step.add_argument("--all", action="store_true", help="train on every labelled clip instead of the selection")
    step.set_defaults(run=train)
    step = commands.add_parser("gguf")
    step.add_argument("--family", choices=["whisper", "parakeet"], default="whisper")
    step.add_argument("--source", type=Path, required=True)
    step.add_argument("--out", type=Path, required=True)
    step.add_argument("--variant", help="the base model's slug, such as whisper-tiny")
    step.add_argument("--quantise-tool", type=Path)
    step.add_argument("--check", type=int, default=0)
    step.add_argument("--compare", type=Path)
    step.add_argument(
        "--backend", default="auto", help="cpu, auto or a named backend; score both models on the same one"
    )
    step.add_argument(
        "--baseline", type=Path, help="the stock model's GGUF, at the same quantisation, to score alongside"
    )
    step.set_defaults(run=to_gguf)
    step = commands.add_parser("average")
    step.add_argument("--out", type=Path, required=True)
    step.add_argument("--rank", type=int)
    step.add_argument("adapters", type=Path, nargs="+")
    step.set_defaults(run=average)
    return root


def main() -> None:
    args = parser().parse_args()
    try:
        print(json.dumps(args.run(args), indent=2))
    except ValueError as problem:
        raise SystemExit(f"speechify-learn: {problem}") from None

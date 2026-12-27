import random
import re
from collections import Counter, defaultdict
from dataclasses import dataclass

from .dataset import Clip
from .words import EDGE, Word, align, cores, errors, spoken, words_of

LONGEST = 3
SMALLEST_COUNT = 2
SMALLEST_SHARE = 0.5
FOLDS = 5


@dataclass(frozen=True)
class Rule:
    heard: tuple[str, ...]
    written: str


Table = dict[tuple[str, ...], str]


def apply(table: Table, text: str) -> str:
    if not table:
        return text
    longest = max(len(heard) for heard in table)
    parts = re.split(r"(\s+)", text)
    tokens = parts[0::2]
    spaces = parts[1::2] + [""]
    cores = [words_of(token)[0].core if words_of(token) else None for token in tokens]
    written, at = [], 0
    while at < len(tokens):
        match = _longest_match(table, cores, at, longest)
        if match is None:
            written.append(tokens[at] + spaces[at])
            at += 1
            continue
        length, replacement = match
        first, last = tokens[at], tokens[at + length - 1]
        lead = first[: len(first) - len(first.lstrip(_punctuation(first)))]
        trail = last[len(last.rstrip(_punctuation(last))) :]
        written.append(lead + replacement + trail + spaces[at + length - 1])
        at += length
    return "".join(written)


def _punctuation(token: str) -> str:
    return "".join({char for char in token if not char.isalnum()})


def _longest_match(table: Table, cores: list[str | None], at: int, longest: int) -> tuple[int, str] | None:
    for length in range(min(longest, len(cores) - at), 0, -1):
        window = cores[at : at + length]
        if None in window:
            continue
        written = table.get(tuple(window))
        if written is not None:
            return length, written
    return None


def _surface(words: list[Word]) -> str:
    return EDGE.sub("", " ".join(word.surface for word in words))


def mine(clips: list[Clip]) -> dict[Rule, int]:
    fixed: Counter[Rule] = Counter()
    said: Counter[tuple[str, ...]] = Counter()
    for clip in clips:
        heard, meant = words_of(clip.raw), words_of(clip.target or "")
        heard_cores = [w.core for w in heard]
        for size in range(1, LONGEST + 1):
            said.update(tuple(heard_cores[at : at + size]) for at in range(len(heard_cores) - size + 1))
        for edit in align(heard_cores, [w.core for w in meant]):
            rule = _rule_for(edit.heard, edit.meant, heard, meant)
            if rule is not None and not _only_style(rule):
                fixed[rule] += 1
    return {
        rule: count
        for rule, count in fixed.items()
        if count >= SMALLEST_COUNT and count >= said[rule.heard] * SMALLEST_SHARE
    }


def _only_style(rule: Rule) -> bool:
    return [part for core in rule.heard for part in spoken(core)] == cores(rule.written)


def _rule_for(span_heard, span_meant, heard: list[Word], meant: list[Word]) -> Rule | None:
    (a, b), (c, d) = span_heard, span_meant
    if a == b or c == d:
        if a > 0 and c > 0:
            a, c = a - 1, c - 1
        elif b < len(heard) and d < len(meant):
            b, d = b + 1, d + 1
        else:
            return None
    if b - a > LONGEST or d - c > LONGEST + 1:
        return None
    written = _surface(meant[c:d])
    if not written:
        return None
    return Rule(tuple(word.core for word in heard[a:b]), written)


def _contains(cores: list[str], heard: tuple[str, ...]) -> bool:
    size = len(heard)
    return any(tuple(cores[at : at + size]) == heard for at in range(len(cores) - size + 1))


def change(rule_set: Table, clips: list[Clip]) -> int:
    total = 0
    for clip in clips:
        meant = cores(clip.target or "")
        before = errors(cores(clip.raw), meant)
        after = errors(cores(apply(rule_set, clip.raw)), meant)
        total += after - before
    return total


def _best_per_heard(rules: dict[Rule, int]) -> Table:
    best: dict[tuple[str, ...], tuple[int, str]] = {}
    for rule, count in rules.items():
        if rule.heard not in best or count > best[rule.heard][0]:
            best[rule.heard] = (count, rule.written)
    return {heard: written for heard, (_, written) in best.items()}


def _blocks(train: list[Clip]) -> list[list[Clip]]:
    ordered = sorted(train, key=lambda clip: clip.at)
    size = -(-len(ordered) // FOLDS)
    return [ordered[at : at + size] for at in range(0, len(ordered), size)]


def _validated(blocks: list[list[Clip]], forward: bool) -> dict[tuple[tuple[str, ...], str], int]:
    score: dict[tuple[tuple[str, ...], str], int] = defaultdict(int)
    for k in range(1 if forward else 0, len(blocks)):
        others = blocks[:k] if forward else blocks[:k] + blocks[k + 1 :]
        held = blocks[k]
        said = {clip.key: [word.core for word in words_of(clip.raw)] for clip in held}
        for heard, written in _best_per_heard(mine([clip for block in others for clip in block])).items():
            touched = [clip for clip in held if _contains(said[clip.key], heard)]
            if touched:
                score[(heard, written)] += change({heard: written}, touched)
    return score


def learn(train: list[Clip], forward: bool = True) -> tuple[Table, dict[str, int]]:
    blocks = _blocks(train)
    score = _validated(blocks, forward)
    candidates = _best_per_heard(mine(train))
    kept = {heard: written for heard, written in candidates.items() if score.get((heard, written), 0) < 0}
    unseen = sum(1 for pair in candidates.items() if pair not in score)
    hurt = sum(1 for pair in candidates.items() if score.get(pair, 0) > 0)
    return kept, {"candidates": len(candidates), "kept": len(kept), "never_validated": unseen, "hurt": hurt}


def bootstrap(table: Table, clips: list[Clip], rounds: int = 2000, seed: int = 7) -> tuple[float, float]:
    rows = []
    for clip in clips:
        meant = cores(clip.target or "")
        before = errors(cores(clip.raw), meant)
        after = errors(cores(apply(table, clip.raw)), meant)
        rows.append((after - before, len(meant)))
    pick = random.Random(seed)
    deltas = []
    for _ in range(rounds):
        sample = [rows[pick.randrange(len(rows))] for _ in rows]
        deltas.append(sum(d for d, _ in sample) / max(sum(n for _, n in sample), 1))
    deltas.sort()
    return deltas[int(rounds * 0.025)], deltas[int(rounds * 0.975)]


def vocabulary(texts: list[str], raws: list[str], least: int = 3) -> list[str]:
    said = Counter(word.core for raw in raws for word in words_of(raw))
    spellings: dict[str, Counter[str]] = defaultdict(Counter)
    for text in texts:
        for word in words_of(text):
            spellings[word.core][EDGE.sub("", word.surface)] += 1
    found = []
    for core, forms in spellings.items():
        spelled, count = forms.most_common(1)[0]
        unusual = any(char.isupper() for char in spelled[1:]) or any(char.isdigit() for char in spelled)
        if count >= least and unusual and said[core] < count:
            found.append(spelled)
    return sorted(found, key=str.lower)

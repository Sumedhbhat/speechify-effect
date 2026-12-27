import re
from dataclasses import dataclass

EDGE = re.compile(r"^[^\w]+|[^\w]+$")
APOSTROPHES = str.maketrans({"’": "'", "‘": "'"})


@dataclass(frozen=True)
class Word:
    surface: str
    core: str


def words_of(text: str) -> list[Word]:
    found = []
    for surface in text.split():
        core = EDGE.sub("", surface.translate(APOSTROPHES)).lower()
        if core:
            found.append(Word(surface, core))
    return found


SPOKEN = {
    "wanna": "want to",
    "gonna": "going to",
    "gotta": "got to",
    "kinda": "kind of",
    "sorta": "sort of",
    "lemme": "let me",
    "gimme": "give me",
    "can't": "can not",
    "cannot": "can not",
    "won't": "will not",
    "shan't": "shall not",
    "ain't": "is not",
    "let's": "let us",
    "y'all": "you all",
    "ok": "okay",
}
SUFFIXES = {"n't": " not", "'re": " are", "'ve": " have", "'ll": " will", "'d": " would", "'m": " am"}
IS = {"it", "that", "there", "here", "what", "where", "who", "how", "he", "she", "this"}


def spoken(core: str) -> list[str]:
    if core in SPOKEN:
        return SPOKEN[core].split()
    for suffix, full in SUFFIXES.items():
        if core.endswith(suffix) and len(core) > len(suffix):
            return (core[: -len(suffix)] + full).split()
    if core.endswith("'s") and core[:-2] in IS:
        return [core[:-2], "is"]
    return [core]


def cores(text: str) -> list[str]:
    return [part for word in words_of(text) for part in spoken(word.core)]


@dataclass(frozen=True)
class Edit:
    heard: tuple[int, int]
    meant: tuple[int, int]


def align(heard: list[str], meant: list[str]) -> list[Edit]:
    rows, cols = len(heard) + 1, len(meant) + 1
    cost = [[0] * cols for _ in range(rows)]
    for i in range(rows):
        cost[i][0] = i
    for j in range(cols):
        cost[0][j] = j
    for i in range(1, rows):
        for j in range(1, cols):
            same = heard[i - 1] == meant[j - 1]
            cost[i][j] = min(
                cost[i - 1][j - 1] + (0 if same else 1),
                cost[i - 1][j] + 1,
                cost[i][j - 1] + 1,
            )
    return _spans(_path(cost, heard, meant))


def _path(cost: list[list[int]], heard: list[str], meant: list[str]) -> list[tuple[int, int, bool]]:
    i, j, steps = len(heard), len(meant), []
    while i > 0 or j > 0:
        if i > 0 and j > 0 and cost[i][j] == cost[i - 1][j - 1] + (heard[i - 1] != meant[j - 1]):
            steps.append((i - 1, j - 1, heard[i - 1] == meant[j - 1]))
            i, j = i - 1, j - 1
        elif i > 0 and cost[i][j] == cost[i - 1][j] + 1:
            steps.append((i - 1, -1, False))
            i -= 1
        else:
            steps.append((-1, j - 1, False))
            j -= 1
    return steps[::-1]


def _spans(steps: list[tuple[int, int, bool]]) -> list[Edit]:
    edits, at_heard, at_meant, open_at = [], 0, 0, None
    for i, j, same in steps + [(None, None, True)]:
        if same:
            if open_at is not None:
                edits.append(Edit((open_at[0], at_heard), (open_at[1], at_meant)))
                open_at = None
        elif open_at is None:
            open_at = (at_heard, at_meant)
        if i is not None and i >= 0:
            at_heard = i + 1
        if j is not None and j >= 0:
            at_meant = j + 1
    return edits


def errors(heard: list[str], meant: list[str]) -> int:
    previous = list(range(len(meant) + 1))
    for i, said in enumerate(heard, 1):
        current = [i] + [0] * len(meant)
        for j, wanted in enumerate(meant, 1):
            current[j] = min(previous[j - 1] + (said != wanted), previous[j] + 1, current[j - 1] + 1)
        previous = current
    return previous[-1]


def error_rate(pairs: list[tuple[str, str]]) -> float:
    wrong = sum(errors(cores(heard), cores(meant)) for heard, meant in pairs)
    total = sum(len(cores(meant)) for _, meant in pairs)
    return wrong / max(total, 1)

# Performance

Every pull request that affects the program is measured against the build it would merge into, on Linux and Windows. macOS is measured only for releases. The result is a comment on the pull request. It never fails CI.

## What is measured

Each number comes from the real program, started by the test harness in `tests/harness` with the keyboard, microphone, clipboard and data folder swapped for test versions. No audio device is used.

| Row                                     | What it is                                                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Sidecar start                           | From the moment the process starts until it begins loading the speech model.                                                              |
| Load the speech model                   | From `Loading` to `Ready`.                                                                                                                |
| Keep up while you speak, 8 clips        | From the key going down until the live text has caught up with each recorded clip, added up over the eight fixture clips.                 |
| Key release to pasted text, 8 clips     | From the key coming up until the text is pasted, added up over the eight clips. This is the wait a user feels.                            |
| Polish with the language model, 8 texts | Cleaning and polishing the eight transcripts through the real text pipeline and chat client, against the fake chat server in the harness. |
| Peak memory, loaded and one dictation   | The process's peak resident memory after loading the model and dictating one clip, in each of the cold starts.                            |

## How a pull request is compared

The `Performance` jobs on Linux and Windows run `tests/perf/src/measure.ts` when Nx says `@speechify/sidecar` is affected, both by the pull request and since its last commit whose performance was settled ([CONTRIBUTING.md](../CONTRIBUTING.md#what-ci-runs)). It:

1. Checks out the pull request's base commit next to the branch and copies the branch's `tests/harness` and `tests/perf` into it, so both builds are driven by the same harness. For a base predating the contracts package, the runner uses the earlier workspace names and service bindings in the temporary checkout. Both builds use the same audio, commands and measurements.
2. Stops if the two programs are the same. The fingerprint covers the source of `apps/sidecar` and all its transitive workspace dependencies, and the exact version of every package they load. A pull request that Nx says affects the sidecar but doesn't change the program, such as an edit to the CI workflow, stops here.
3. Starts each build from cold ten times, alternating which goes first, for the start, model-load and memory rows.
4. Starts one long-lived process per build and hands them the same work one item at a time: one clip, then one polishing pass, and so on, four times over. The order alternates `AB BA AB …`, so each pair of items runs seconds apart on the same machine and slow drift in the runner's speed cancels out.

Each pair gives a ratio, branch over base. A row is marked ⚠️ slower or 🟢 faster only when all of these hold:

- A 99% confidence interval for the median ratio lies wholly beyond the row's threshold. The interval comes from the sign test, so it assumes nothing about the shape of the noise, and a few slow outliers can't move it.
- The median difference is larger than a floor (20 ms for start and loading, 10 ms per clip, 1 ms per polishing pass, 10 MB).
- A second batch, measured with the order reversed, marks the same row the same way. It only runs when the first batch marks something, and repeats only the half that holds the marked row: the cold starts (start, loading, memory) or the long-lived processes (dictation, polishing).

The threshold is ±5% on every platform, except start and loading the model on macOS, which need ±10% to stay free of false marks. Each cell shows the branch's number with the base build's beside it and the estimated change; the job summary has the intervals behind every mark.

## The baseline on nightly releases

On `main`, the jobs measure the commit on its own, and `release.yml` attaches the numbers to the nightly release as `performance.json`. Pull requests compare with a base build measured in the same job, not with the nightly, because runners of the same type differ by more than the changes worth catching. The nightly numbers appear in the comment only when the base build can't be run with the branch's harness.

## How trustworthy it is

`.github/workflows/perf-calibrate.yml` checks the gate itself. It measures the program against a second copy of itself, which must never be marked, and against a copy made 30% slower with `tests/perf/canary.patch`, which should be. `tests/perf/src/calibrate.ts` turns those runs into the rates below by resampling each job's pairs.

These results come from calibration run 2 (6 jobs on Linux, 6 on Windows and 9 on macOS) with the rule above. Each job's pairs were resampled 300 times. "False" is how often the program was marked against itself. "Caught" is how often the slower copy was marked slower after the confirming batch. The canary never made a row look faster.

| Row                        | Linux false | Linux caught | Windows false | Windows caught | macOS false | macOS caught |
| -------------------------- | ----------: | -----------: | ------------: | -------------: | ----------: | -----------: |
| Sidecar start              |          0% |         100% |            0% |           100% |          0% |          15% |
| Load the speech model      |          0% |         100% |            0% |            79% |          0% |          21% |
| Keep up while you speak    |          0% |         100% |            0% |           100% |          0% |          89% |
| Key release to pasted text |          0% |         100% |            0% |           100% |          0% |          77% |
| Polish                     |          0% |         100% |            0% |           100% |          0% |          62% |
| Peak memory                |          0% |         100% |            0% |           100% |          0% |         100% |

The canary adds about 30% to every timed row, more to loading the model (+44% to +76%, because it also allocates memory there) and about 20% to peak memory.

The old gate caught a 30% slowdown in time to text about 20% of the time on macOS. Taking turns item by item lifts that to 77–89%, because the runner's speed drifts by hundreds of milliseconds over a job but very little within a few seconds. What is still weak on macOS:

- Start and loading come from ten cold starts, and every one of them has to agree, so only large changes are marked there.
- The macOS runners are virtual machines that don't expose hardware counters, so instruction counts read zero. CPU time was measured too, and it catches less than wall time, because transcription spreads its work over several threads.
- An unmarked row on macOS is not evidence that nothing changed. Linux and Windows are the platforms to trust for moderate changes.

Pull requests are not measured on macOS: its runners are scarce, the measurement took about six minutes of the job, and it misses most moderate changes. A slowdown that only macOS has shows up in the nightly numbers after merging.

For releases, the macOS job measures before it runs the tests. In a trial on three runners, the program was measured against itself on the fresh runner and again after the tests. The middle half of the ratios was more spread out after the tests in 11 of 15 comparisons, and in all six for the two dictation rows, so a real slowdown would be caught less often.

## Running it yourself

```sh
node tests/perf/src/measure.ts --side head=. --side base=main --out .build/perf/results/samples-Linux.jsonl
node tests/perf/src/report.ts
```

Name the samples file after your platform (`Linux`, `macOS` or `Windows`). The report is in `.build/perf/report`. Both builds and the model need about 2 GB of memory.

To recalibrate after changing the rule, push to a `perf-calibration/` branch, download the artifacts and run:

```sh
node tests/perf/src/calibrate.ts <artifact folder>
```

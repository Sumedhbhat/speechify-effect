# Learning from your own dictations

Speechify can learn from what you dictate in two ways. The app applies a table of learned corrections after any speech model. A separate tool, `tools/learning`, builds that table and can also train a LoRA for one speech model on a machine with a GPU. This page describes both and the reasons behind them. The numbers come from one person's 738 dictations, about 237 minutes.

The Python tool is the same as the Rust version's, and it reads both apps' data folders, because both write the same history fields.

## How the data flows

```
app (any device)                                   tools/learning (any device, GPU for training)
────────────────                                   ─────────────────────────────────────────────
microphone ─▶ streaming model ─▶ raw text ─┐
                                           ├─▶ text stages ─▶ paste
  learned/*.json (merged, if switched on) ─┘
history.jsonl: text, raw, model, ms, audio name    export ─▶ data/devices/<device>/clips.jsonl + audio/*.flac
recordings/<at>.flac (if "Keep recordings")        teach  ─▶ adds a teacher transcript to clips without one
                                                   table  ─▶ learned/<device>.json   (back into the app)
                                                   select ─▶ selection.json (error, diverse and replay pools)
                                                   train  ─▶ adapters/<key>/adapter.safetensors + merged model
                                                   gguf   ─▶ GGUF for transcribe.cpp (then Q8_0)
                                                   average ─▶ one adapter from several devices' adapters
```

## What the app keeps

Before this change the app kept only the final text of each dictation. Learning needs more, so each line of `history.jsonl` now also holds:

- the raw text, which is what the model heard before your words, cleanup and polishing;
- the model's name and the length of the recording in milliseconds;
- with **Keep recordings** on (the default), the name of a FLAC file in `recordings/`.

While you speak, the app already writes every dictation to a 16-bit WAV in `unfinished/`, so a crash loses nothing; that file used to be deleted once the text was in history. With **Keep recordings** on, the WAV goes to the `Recordings` service instead. Its background fiber reads the WAV back, encodes the same samples as FLAC, and only then deletes the WAV, so nothing is held in memory and encoding never delays the paste. Encoding runs on Node's one thread, about 0.1 s for a minute of speech, so it can hold up the start of a dictation begun at that moment by that much. Each conversion finishes even when the app is closing, and conversions still waiting get two seconds before the shell's three-second deadline; a WAV the app didn't reach is converted at the next start. A dictation written down after a crash gets its raw text, model and FLAC the same way. A recording that can't be written is logged and doesn't disturb the window. Old lines still load, because the window only reads `text`, `at` and `words`.

FLAC is lossless: a recording that might train a model should be at least as clean as what the model hears when you dictate. It is 0.63 times the size of WAV for speech. Opus at 24 kbps would be 0.09 times the size but lossy, which suits a later "compress old clips" step rather than the copy that is kept for training. Node has no FLAC encoder built in, and bundling a native or WebAssembly build of libFLAC into the sidecar would cost more than the encoder itself, so `packages/os/src/flac.ts` is a small one written for this, with no dependencies: 16-bit mono, fixed predictors of order 0 to 4 chosen per 4096-sample block, Rice-coded residuals, and the MD5 that lets `flac -t` verify a file. It decodes sample for sample in libFLAC (through libsndfile, which is what the Python tool reads with) and in the WebAssembly decoder the end-to-end tests use. It encodes a second of audio in about 2 ms.

## The layer that survives switching models: learned words

A LoRA belongs to one model. Its matrices have that model's shapes, and no research shows a speech adapter moving between Parakeet and Whisper, or even between Whisper sizes. What does carry over is the text. The learned table is a list of corrections from what the model wrote (`heard`) to what you meant (`written`), plus a list of words you use with unusual spellings (`heard` empty). The app turns these into the same `Term`s as your own words, so the existing `Vocabulary` stage applies them with all of its rules: whole words only, case ignored, punctuation and possessives kept. Your own words come after the learned ones when the list is resolved, so where both claim the same words, yours win.

**Use learned words** is off by default. When it is on, `wordsFor` reads every `learned/*.json` at each key press, so a table that arrives later through file sync applies from the next dictation without a restart. A file that can't be read is skipped with a warning, and the rest still apply.

### How the table is learned

1. **Align.** For every dictation, the raw text is aligned word by word with the target, which is your edited text if there is one and otherwise the teacher's transcript. Each run of differences becomes a candidate (`heard` to `written`) of up to three words. A pure deletion or insertion takes in one neighbouring word, because the app cannot replace with nothing.
2. **Filter.** A candidate needs at least two sightings, and the raw phrase must be corrected that way at least half of the times it appears. Candidates that differ only in style are dropped: once contractions and spoken forms are expanded ("I've" to "I have", "wanna" to "want to"), they say the same thing.
3. **Validate across time.** The training part is cut into five blocks in time order. Candidates mined from blocks 1 to k are tried on block k+1, and the change in word errors on the clips each one touches is added up. A rule is kept only if that total is negative, meaning it helped on data it had not seen. A rule never tried on later data is left out until new dictations can test it.
4. **Test.** The last 20% of dictations by time are never used for mining or validation. They give the reported number and a paired bootstrap interval.

Word error rate here ignores case and punctuation and expands contractions on both sides. Without that, "want to" to "wanna" would look like the best rule, because the teacher writes contractions and Parakeet doesn't. A table that rewrote your text to match the teacher's style is not what you want pasted.

### Results on the held-out dictations

|                                                             | Word error rate vs teacher | Errors             |
| ----------------------------------------------------------- | -------------------------- | ------------------ |
| Raw model output                                            | 3.26%                      | 255 of 7,828 words |
| Raw + learned table (6 rules), as the tool applies it       | 3.17%                      | 248                |
| Raw + the same table, through this app's `Vocabulary` stage | 3.17%                      | 248                |
| Change, 95% bootstrap interval                              | −0.09 points [−0.22, 0.00] | −7                 |

The third row runs the 148 held-out raw texts through the app's own code: the table goes through `mergeLearned` and `resolveTerms` into the `TextPipeline` with cleanup off. All 148 results are identical to the tool's, character for character, and the table changes 3 of them.

The table helps a little and never hurts on this data, but the gain is within noise: about 0.3 points is the smallest change 7,800 words can show. Of 28 candidates, 6 passed validation, 20 were never tested on later data, and the rest were dropped. With every one of the 28 candidates applied, without validation, the held-out rate was 3.09%. That suggests more of them are real, and the refresh rule below lets them earn their place. Without the half-the-time filter, applying every candidate pushed the rate to 31%: one bad rule on a common word wrecks everything, which is why both guards exist. Most of what remains is vocabulary, such as product names spelled differently every time, which a fixed table can't catch. The engine's vocabulary biasing would, but transcribe.cpp ignores it while streaming.

The second list, the words you use with unusual spellings (45 here, drawn from the teacher text and Wispr Flow's edited text), changes only capitalisation, so it doesn't move the error rate. It is kept for when the engine can bias towards words.

## Training on a valuable subset

Most dictations teach a model nothing: 287 of the 738 are already perfect. `select` builds three pools from the training part only:

- **Error pool.** Clips with a word error rate between 5% and 30%. They are weighted by their errors, capped at eight, so one long clip doesn't dominate. Above 30% the teacher or the recording is as likely to be wrong as the model, so those clips are listed for review instead of being trained on.
- **Diverse pool.** A greedy k-center pick over the clips between 0% and 5%. Each step takes the clip whose encoder embedding (mean-pooled Whisper encoder output) is furthest from everything already chosen, starting from the error pool. This covers voices, rooms and topics that the errors alone miss.
- **Replay pool.** A k-center pick from the perfect clips, so the model keeps what it already gets right. LoRA forgets less than full fine-tuning, but it still forgets.

Sampling weights give each epoch about 50% error, 25% diverse and 25% replay. On the error clips, the Whisper trainer weights the tokens of the wrong words fully and the rest at 0.3, so training focuses on what was misheard. Parakeet's transducer loss has no per-token weight, so there the error clips are simply repeated more often.

What it picks from the 590 training dictations, using whisper-tiny encoder embeddings:

| Pool                                | Clips | Minutes | Share of each epoch | Wrong words in them |
| ----------------------------------- | ----: | ------: | ------------------: | ------------------: |
| Error (5–30% wrong)                 |   188 |    72.5 |                 50% |                 898 |
| Diverse (k-center over 0–5%)        |   100 |    46.9 |                 25% |                 235 |
| Replay (k-center over perfect)      |   150 |     9.6 |                 25% |                   0 |
| Set aside for review (over 30%)     |    20 |         |                     |                     |
| Left out (near-perfect, not picked) |   132 |         |                     |                     |

So training sees 129 of the 197 minutes in the training part. Each epoch spends half its time on clips that hold 79% of the wrong words, and the perfect clips that keep it anchored are short ones, about four seconds each. There is no public-speech anchor yet; 200 LibriSpeech or FLEURS clips should be added as a regression set before any adapter is used.

## LoRA, and why it is not the first step

The error profile here is mostly vocabulary, and the speaker is typical, which is where published LoRA gains are smallest. One study found Parakeet LoRA made things worse without careful tuning. So LoRA is built as an option, gated on beating the free layers:

- **The LoRA itself** (`lora.py`) is written out by hand rather than taken from PEFT. Parakeet has no PEFT recipe, and one implementation for both families means the code the smoke run proves is the code Parakeet uses. It wraps chosen `nn.Linear` layers with `W + (alpha/r)·B·A`, trains only A and B, and folds the product back into `W` when merging. After merging, the model is an ordinary checkpoint, which is all transcribe.cpp can load, because it has no runtime adapters.
- **Whisper** (`train_whisper.py`) targets the attention and feed-forward projections of the encoder and decoder, with rank 8 and alpha 16 by default. It runs `--epochs` passes (three by default) over the clips it trains on, unless `--steps` says otherwise, so a device with few clips gets few steps instead of a fixed count that would overfit them.
- **Stale selections are refused.** `train` checks that the selection was made from the clips as they are now. Once another device's clips sync in, or `teach` labels more, the split by time moves, and an old selection could train on clips that are now held out. It says to run `select` again. Every pick must also still be in the training part.
- **Something to measure against.** `train` refuses to start when no held-out clip has audio, words and a length the model takes, because then a gain can't be measured.
- **Not enough to learn from.** `train` refuses to start when the clips it may draw from hold less than 100 corrected words (`MINIMUM_WEIGHT` in `provenance.py`, counted as described below). That is about thirty error clips, which hold 3.5 on average here, and fewer gives the held-out check too little to tell a gain from noise. The message suggests training on the pooled clips of every device instead.
- **Parakeet** (`train_parakeet.py`) targets the encoder's attention and feed-forward layers through NeMo, freezes every weight of the model and checks that only the LoRA trains, so a gain it measures is a gain the adapter carries, keeps BatchNorm in eval mode on every batch (a published Parakeet LoRA lost accuracy when its running statistics drifted), and uses lr 5e-5 for three epochs. Its settings are passed by name, so `--lr` and `--epochs` can't land in the wrong place. It stops early on the newest 10% of the training part, which it then leaves out of training; the test clips are never used to pick when to stop. It saves a merged `.nemo`.
- **Export** (`gguf.py`) fetches transcribe.cpp's own converters at the tag the app pins (v0.5.2), converts the merged model to GGUF, and quantises it with `transcribe-quantize` when given its path.
- **Gate before use.** Ship an adapter only if the held-out rate improves by at least one point over the stock model with the learned table, and a public-speech set gets no more than 0.3 points worse. Score the file the app will run: `gguf --check` transcribes the quantised GGUF when it makes one, and `--baseline` scores the stock GGUF at the same quantisation, on the same backend and clips, so the comparison is like for like. Q8_0 can score differently from F32. Scoring decodes greedily with a fixed seed, because transcribe.cpp's Whisper temperature fallback samples at random and moved the same file's score between 14.8% and 22.8% from run to run.

### The smoke run on a 5 GB box without a GPU

The real models can't train on the development box: 5 GB of memory, no GPU, and other jobs running. So the whole Whisper path ran end to end on whisper-tiny (38M parameters) inside a 1.8 GB systemd cap, from this repository's copy of the tool and the dataset it exported: the selection above, then 60 steps of batch 4 on the CPU with LoRA rank 8 on all attention and feed-forward projections (64 matrices). Training took 15 minutes, then merging, GGUF conversion with transcribe.cpp's own converter, and transcription through the `transcribe-cpp` 0.5.2 Python package, which wraps the same library as the app. `gguf --check --baseline --backend cpu` scored both GGUFs greedily with a fixed seed. Each figure comes from the same 24 held-out clips of 30 s or less:

|                                                         |              Word error rate |
| ------------------------------------------------------- | ---------------------------: |
| whisper-tiny, PyTorch                                   |                       16.43% |
| whisper-tiny + LoRA, PyTorch                            |                       16.96% |
| whisper-tiny + LoRA, merged, PyTorch                    | 16.96% (same text on all 24) |
| whisper-tiny, GGUF through transcribe.cpp               |                       16.25% |
| whisper-tiny + LoRA, merged GGUF through transcribe.cpp |                       15.19% |

What this proves: the pipeline works from the app's data to a GGUF that transcribe.cpp loads, merging is exact, and the check scores the tuned and stock files on the same clips and backend. It proves nothing about accuracy. Sixty steps on 24 clips moves the rate by about a point either way: here PyTorch got slightly worse while the GGUF got slightly better, and the two decoders agree on 13 of the 24 texts. The Rust version's run of the same recipe, seed and selection got 14.13% in PyTorch, because CPU training under load isn't bit-reproducible. Any decision needs the 0.6B models, more steps and the full held-out set on the RTX laptop.

### Regenerating per model

The audio, targets and recipe are the asset; an adapter is a cache. Adapters live under `adapters/<key>/`, where the key hashes the base model (the file's SHA-256, or the model id), the recipe and the data snapshot. When the app moves to another model, nothing matches, so the app falls back to the stock model plus the learned table. Running `train --model <new model>` on the kept data rebuilds the adapter. The same command on the same data and model finds the existing folder.

## Combining devices without a server

All the devices belong to one person, so federated learning, which exists to avoid moving data between parties, solves a problem we don't have. It would also need every device to train locally, which a 5 GB laptop can't. The simplest design that works is one writer per file and a sync tool you already use (Syncthing, iCloud Drive, Dropbox):

- **Datasets.** `export` writes `data/devices/<device>/clips.jsonl` and FLAC files named by the hash of their samples. A device writes only its own folder, so sync never sees two writers. Readers take the union of all folders, and the same recording from two devices counts once.
- **Learned tables.** Each device writes `learned/<device>.json`, and the app merges every file it finds. Each entry is a last-writer-wins register keyed by the lower-cased heard phrase, ranked by (time, device name), and a removal is an entry marked `removed`. That makes the merge a CRDT: devices may sync in any order and still agree, and a rule one device stops trusting is removed everywhere once its newer removal arrives. An unchanged entry keeps its old time, so copying files back and forth changes nothing. `mergeLearned` in `packages/core/src/learned.ts` and `learned.merged` in the tool apply the same rule.
- **Adapters.** Training once on the pooled dataset is still better, and the dataset sync makes that easy, so averaging is the fallback for when audio shouldn't leave a device. Then each device runs `train --own-device`, which keeps only its own clips from the selection, and `average` combines the adapters. It averages the products `ΔW = B·A`, not A and B separately: the product of averages is not the average of products, because each device's A and B live in their own basis. The result is factored again by SVD, at a rank that keeps it exact by default. It refuses adapters for different base models or recipes.

### What each adapter records, and how much it counts

Every adapter's metadata, for Whisper and Parakeet alike, says what it learned from, as counts and ids only, never the words themselves:

- the device, the number of clips and their minutes, counting only clips the model trained on: for Whisper, which draws clips at random, the ones it actually drew; for Parakeet, which goes through every clip each epoch, the ones it could take (0.3 to 40 s);
- the corrected words in them, split into your own edits and differences from the teacher's transcript;
- the merge weight described below;
- the ids of the clips, which are the hashes of their samples;
- the word error rate on the held-out clips before and after training, and how many clips that was.

`average` weights each adapter by how much correction it learned from, not by how many clips it saw. Most dictation happens on one device, and a device with three short dictations shouldn't count like one with hundreds, nor a 3-second clip like a minute-long one:

- **Weight is corrected words.** Each clip adds its wrong words, capped at 8 as in the error pool, so one long, badly heard clip doesn't dominate. Replay clips, which the model already gets right, are still trained on so it doesn't forget, but add nothing to the weight.
- **Your edits count twice** (`EDIT_FACTOR = 2.0` in `provenance.py`). An edit is your own statement of what you meant. A difference from the teacher can also be the teacher's mistake or its style ("wanna" for "want to"), which is why the table step drops style and the selection sets aside clips over 30% wrong. Two is a modest factor: enough that edits clearly count for more, and small enough that one device with many edits can't drown the others. It is a judgement, not a measurement. Only 1 of the 738 dictations here has an edit, because edits so far come only from the old app, and neither this app nor the Rust one lets you edit a dictation yet. Measure it again once edits exist: how often is a teacher difference that you didn't edit a real mishearing?
- **An adapter that didn't help is left out.** If its held-out error rate didn't fall, `average` leaves it out and says why in its output (`left_out`). If none helped, it stops with that message. An adapter without the metadata, such as one trained before this change, is refused with a message to train it again, rather than quietly counting as one clip.
- **Shared clips are refused, not corrected.** If two adapters list any of the same clip ids, `average` stops and names them. With synced data folders, every device's plain `train` uses every device's clips, so averaging those would count each recording once per device. Reweighting can't undo that, because the shared clips are already inside both `ΔW`s. The fix is the better route anyway: train once on the pooled clips, or train each device with `--own-device`.

The merged adapter keeps the sum of the counts, every clip id, and a `sources` list with each device's share, weight and held-out rates. It has no held-out rate of its own until it is checked, so it can't be averaged again before then.

## What is verified and what isn't

Verified on the development box:

- The table, the selection and the dataset export, on all 738 dictations, with the numbers above, and the held-out table applied by the app's own text stage with identical results.
- `export` reading a data folder this app wrote during the end-to-end tests: history lines with raw text, model and length, and its FLAC files, deduplicated by their samples.
- LoRA training, merging, GGUF conversion, and loading and transcription in transcribe.cpp, all on whisper-tiny.
- Adapter averaging, the table merge, the Parakeet settings and dev split, and the quantised check, by the tests in `tools/learning/tests`. The merge rules are tested too: weight by corrected words, the factor for edits, nothing for replay, the minimum, an adapter that didn't help left out with its reason, and old metadata and shared clips refused.
- A short whisper-tiny run with the record: 2 steps of 4 drew 8 of the 377 eligible clips, and the record lists those 8, with weight 26, not the 377. Two steps didn't lower the held-out rate, so `average` refused the adapter, as it should.
- In the app, by the end-to-end tests: the raw text, the model's name, the length and a FLAC that decodes to the same samples for every clip; no recording with the setting off; nothing kept for a quick tap; learned words from two devices with a newer entry, a tie, a removal and a broken file, picked up without a restart, with your own word winning and nothing changed when the setting is off. Playwright checks that both switches are saved.

Not verified:

- Parakeet training. `train_parakeet.py` follows NeMo's API and the published Parakeet LoRA recipe, but NeMo was never installed or run here, and the layer names in `PARAKEET_TARGETS` come from NeMo's FastConformer source, not from a loaded model. Whether the merged unified `.nemo` converts unchanged is also open.
- Any gain from LoRA on a 0.6B model, and quantisation to Q8_0, because `transcribe-quantize` is a C++ tool that wasn't built here.
- The teacher step (`teach`) on this app's history. It shares the transcription code that the smoke run used, but it was never run on real history. It labels only clips of 30 seconds or less, because Whisper reads 30 seconds at a time, and reports how many longer ones it skipped.
- Syncing between two real devices. The merge is tested on files, not through a real sync tool.
- Averaging two real adapters from different devices. There is only one device's data here.
- Parakeet's held-out scoring (`word_error_rate` in `train_parakeet.py`), which calls NeMo's `transcribe`.
- Whether the selected subset beats training on every clip. The commands under "Running it" measure it.
- Loading a personal GGUF in the app. The app still downloads and runs only the reference model.

## Running it

See "Optional: the learning tools" in [CONTRIBUTING.md](../CONTRIBUTING.md). On the Windows laptop with the RTX GPU, in PowerShell, from `tools/learning`:

```powershell
uv run speechify-learn --device laptop export --library "$env:APPDATA\org.sumedhbhat.speechify-effect"
uv run --extra train speechify-learn --device laptop teach
uv run speechify-learn --device laptop table --out "$env:APPDATA\org.sumedhbhat.speechify-effect\learned"
uv run --extra train speechify-learn select
uv run --extra train speechify-learn train --family whisper --model openai/whisper-large-v3-turbo --batch 8
uv run --extra train speechify-learn train --family whisper --model openai/whisper-large-v3-turbo --batch 8 --all
uv pip install "nemo-toolkit[asr]"
uv run --extra train speechify-learn train --family parakeet --model nvidia/parakeet-unified-en-0.6b
uv run --extra gguf speechify-learn gguf --family parakeet --source <merged.nemo> --out parakeet-personal-F32.gguf --quantise-tool <transcribe.cpp>/build/bin/transcribe-quantize --check 150 --baseline parakeet-unified-en-0.6b-Q8_0.gguf
```

`train` prints the merged model's path and the held-out error rate before and after. The two Whisper lines compare the selected subset with every labelled clip in the training part (`--all`, still without the clips over 30% wrong), with the same epochs, recipe and held-out clips. The subset is worth keeping only if it does at least as well; `--all` takes 1.25 times as many steps here (471 clips against 377). Use `--evaluate 150` on both for the full held-out set.

To average instead of pooling, run on each device, then on one of them:

```powershell
uv run --extra train speechify-learn --device laptop train --family whisper --model openai/whisper-large-v3-turbo --own-device
uv run --extra train speechify-learn average --out combined.safetensors <laptop adapter.safetensors> <desktop adapter.safetensors>
```

`transcribe-quantize` comes from building transcribe.cpp v0.5.2 with CMake; the stock `parakeet-unified-en-0.6b-Q8_0.gguf` is the file the app downloads into `models/` in its data folder. Then switch on **Use learned words** in Settings.

The app's data folder is `~/.local/share/org.sumedhbhat.speechify-effect` on Linux, `~/Library/Application Support/org.sumedhbhat.speechify-effect` on macOS and `%APPDATA%\org.sumedhbhat.speechify-effect` on Windows.

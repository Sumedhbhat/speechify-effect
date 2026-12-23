# Test fixtures

`clips/` holds eight short recordings of Indian-English speech, taken from [Svarah](https://huggingface.co/datasets/ai4bharat/Svarah) by AI4Bharat and used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `clips.json` pairs each recording with its human transcript. The files are unchanged: 16 kHz mono 16-bit WAV. The harness's microphone plays them.

`data/` holds data folders to start the app with, in the same files the app writes: `settings.json`, `vocabulary.json` and `history.jsonl`. `startApp({ seed: "week" })` copies one into a fresh temporary folder.

- `week`: four dictations around noon UTC on 15 December 2026, one of them the day before.
- `damaged`: settings with cleanup off, a cut-off word list and a history with one cut-off line between two good ones.

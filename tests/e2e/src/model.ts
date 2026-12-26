import { fileURLToPath } from "node:url";

const file = "parakeet-unified-en-0.6b-Q8_0.gguf";

export const model = {
  file,
  url: `https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf/resolve/843b1b175ace04f5a89d379c79e2518c0d065b25/${file}`,
  sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
  cachePath: fileURLToPath(new URL(`../../../.build/models/${file}`, import.meta.url)),
};

export const modelPath = process.env.SPEECHIFY_TEST_MODEL ?? model.cachePath;

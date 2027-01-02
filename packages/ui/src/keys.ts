import type { Key } from "@speechify/protocol";

const onMac = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent);

export const keyNames: Record<Key, string> = {
  RightShift: "Right Shift",
  RightAlt: onMac ? "Right Option" : "Right Alt",
  RightControl: onMac ? "Right Control" : "Right Ctrl",
};

export const keys = Object.keys(keyNames) as ReadonlyArray<Key>;

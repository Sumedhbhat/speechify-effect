import type { Permission } from "@speechify/protocol";
import { Permissions } from "@speechify/contracts";
import { Effect, Layer } from "effect";
import { askForAccessibility, trusted } from "./accessibility.ts";
import { privacyPage } from "./mac.ts";
import { askForMicrophone, microphoneAccess } from "./microphoneAccess.ts";

const checkOnMac = Effect.gen(function* () {
  const microphone = yield* microphoneAccess;
  return [
    {
      permission: "Accessibility" as const,
      allowed: yield* trusted,
      asksInPlace: false,
      page: privacyPage("Accessibility"),
    },
    {
      permission: "Microphone" as const,
      allowed: microphone === "allowed",
      asksInPlace: microphone === "undecided",
      page: privacyPage("Microphone"),
    },
  ];
});

const askOnMac = (permission: Permission) =>
  permission === "Accessibility" ? askForAccessibility : askForMicrophone;

export const PermissionsLive = Layer.succeed(
  Permissions,
  process.platform === "darwin"
    ? { check: checkOnMac, ask: askOnMac }
    : { check: Effect.succeed([]), ask: () => Effect.void },
);

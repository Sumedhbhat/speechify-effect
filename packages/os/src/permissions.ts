import { type Permission, Permissions } from "@speechify/core";
import { Duration, Effect, Layer } from "effect";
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

const sharedFor = Duration.millis(500);

export const PermissionsLive =
  process.platform === "darwin"
    ? Layer.effect(
        Permissions,
        Effect.map(Effect.cachedWithTTL(checkOnMac, sharedFor), (check) => ({
          check,
          ask: askOnMac,
        })),
      )
    : Layer.succeed(Permissions, { check: Effect.succeed([]), ask: () => Effect.void });

import { describe, PlatformError } from "@speechify/core";
import { Effect } from "effect";
import koffi, { type LibraryHandle } from "koffi";

const frameworks = "/System/Library/Frameworks";

const accessibilityPage = "System Settings > Privacy & Security > Accessibility";

export const needsAccessibility = (purpose: string) =>
  new PlatformError({
    message: `Speechify needs Accessibility permission to ${purpose}. Turn Speechify on in ${accessibilityPage}.`,
    permission: "Accessibility",
  });

const pointerAt = (library: LibraryHandle, name: string): bigint =>
  koffi.decode(library.symbol(name), "void *");

const bind = () => {
  const services = koffi.load(`${frameworks}/ApplicationServices.framework/ApplicationServices`);
  const foundation = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const trusted = services.func("bool AXIsProcessTrusted()");
  const trustedWith = services.func("bool AXIsProcessTrustedWithOptions(void *options)");
  const dictionary = foundation.func(
    "void *CFDictionaryCreate(void *allocator, void **keys, void **values, long count, void *keyCallBacks, void *valueCallBacks)",
  );
  const release = foundation.func("void CFRelease(void *object)");
  const askOnce = () => {
    const options = dictionary(
      null,
      [pointerAt(services, "kAXTrustedCheckOptionPrompt")],
      [pointerAt(foundation, "kCFBooleanTrue")],
      1,
      foundation.symbol("kCFTypeDictionaryKeyCallBacks"),
      foundation.symbol("kCFTypeDictionaryValueCallBacks"),
    );
    if (!options) return trusted() as boolean;
    try {
      return trustedWith(options) as boolean;
    } finally {
      release(options);
    }
  };
  return { trusted: () => trusted() as boolean, askOnce };
};

let bound: ReturnType<typeof bind> | undefined;
let asked = false;

const check = (ask: boolean) =>
  Effect.try({
    try: () => {
      bound ??= bind();
      if (!ask || asked) return bound.trusted();
      asked = true;
      return bound.askOnce();
    },
    catch: (cause) =>
      new PlatformError({
        message: `Speechify could not check its Accessibility permission: ${describe(cause)}`,
      }),
  });

const onMac = process.platform === "darwin";

export const trustedAsking = onMac ? check(true) : Effect.succeed(true);
export const trusted = onMac ? check(false) : Effect.succeed(true);

import { describe, PlatformError } from "@speechify/protocol";
import { Effect } from "effect";
import koffi, { type LibraryHandle } from "koffi";
import { frameworks, privacyPage } from "./mac.ts";

export const needsAccessibility = (purpose: string) =>
  new PlatformError({
    message: `Speechify needs Accessibility permission to ${purpose}. Turn it on in ${privacyPage("Accessibility")}.`,
    permission: "Accessibility",
  });

const pointerAt = (library: LibraryHandle, name: string): bigint =>
  koffi.decode(library.symbol(name), "void *");

const bind = () => {
  const services = koffi.load(`${frameworks}/ApplicationServices.framework/ApplicationServices`);
  const foundation = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const graphics = koffi.load(`${frameworks}/CoreGraphics.framework/CoreGraphics`);
  const trustedNow = graphics.func("bool CGPreflightPostEventAccess()");
  const trustedWith = services.func("bool AXIsProcessTrustedWithOptions(void *options)");
  const dictionary = foundation.func(
    "void *CFDictionaryCreate(void *allocator, void **keys, void **values, long count, void *keyCallBacks, void *valueCallBacks)",
  );
  const release = foundation.func("void CFRelease(void *object)");
  const ask = () => {
    const options = dictionary(
      null,
      [pointerAt(services, "kAXTrustedCheckOptionPrompt")],
      [pointerAt(foundation, "kCFBooleanTrue")],
      1,
      foundation.symbol("kCFTypeDictionaryKeyCallBacks"),
      foundation.symbol("kCFTypeDictionaryValueCallBacks"),
    );
    if (!options) return trustedNow() as boolean;
    try {
      return trustedWith(options) as boolean;
    } finally {
      release(options);
    }
  };
  return { trusted: () => trustedNow() as boolean, ask };
};

let bound: ReturnType<typeof bind> | undefined;

const using = (use: (functions: ReturnType<typeof bind>) => boolean) =>
  Effect.try({
    try: () => use((bound ??= bind())),
    catch: (cause) =>
      new PlatformError({
        message: `Speechify could not check its Accessibility permission: ${describe(cause)}`,
      }),
  });

export const trusted =
  process.platform === "darwin" ? using((services) => services.trusted()) : Effect.succeed(true);

export const askForAccessibility = Effect.asVoid(using((services) => services.ask()));

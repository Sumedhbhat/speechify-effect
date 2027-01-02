import { describe, PlatformError } from "@speechify/protocol";
import { Effect } from "effect";
import koffi from "koffi";
import { frameworks } from "./mac.ts";

export type MicrophoneAccess = "undecided" | "allowed" | "denied";

const undecided = 0;
const allowed = 3;

const globalBlock = 1 << 28;

const bind = () => {
  koffi.load(`${frameworks}/AVFoundation.framework/AVFoundation`);
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");
  const classNamed = objc.func("void *objc_getClass(const char *name)");
  const selector = objc.func("void *sel_registerName(const char *name)");
  const makeString = objc.func("objc_msgSend", "void *", ["void *", "void *", "str"]);
  const readStatus = objc.func("objc_msgSend", "long", ["void *", "void *", "void *"]);
  const request = objc.func("objc_msgSend", "void", ["void *", "void *", "void *", "void *"]);

  const Descriptor = koffi.struct({ reserved: "ulong", size: "ulong" });
  const Block = koffi.struct({
    isa: "void *",
    flags: "int",
    reserved: "int",
    invoke: "void *",
    descriptor: "void *",
  });
  const descriptor = koffi.alloc(Descriptor, 1);
  koffi.encode(descriptor, Descriptor, { reserved: 0, size: koffi.sizeof(Block) });
  const ignoreAnswer = koffi.alloc(Block, 1);
  koffi.encode(ignoreAnswer, Block, {
    isa: system.symbol("_NSConcreteGlobalBlock"),
    flags: globalBlock,
    reserved: 0,
    invoke: system.symbol("getpid"),
    descriptor,
  });

  const device = classNamed("AVCaptureDevice");
  const audio = makeString(classNamed("NSString"), selector("stringWithUTF8String:"), "soun");
  const retained = objc.func("objc_retain", "void *", ["void *"])(audio);
  return {
    status: () =>
      Number(readStatus(device, selector("authorizationStatusForMediaType:"), retained)),
    ask: () =>
      request(
        device,
        selector("requestAccessForMediaType:completionHandler:"),
        retained,
        ignoreAnswer,
      ),
  };
};

let bound: ReturnType<typeof bind> | undefined;

const using = <A>(use: (functions: ReturnType<typeof bind>) => A) =>
  Effect.try({
    try: () => use((bound ??= bind())),
    catch: (cause) =>
      new PlatformError({
        message: `Speechify could not check its Microphone permission: ${describe(cause)}`,
      }),
  });

export const microphoneAccess = using(({ status }): MicrophoneAccess => {
  const now = status();
  return now === allowed ? "allowed" : now === undecided ? "undecided" : "denied";
});

export const askForMicrophone = using(({ ask }) => ask());

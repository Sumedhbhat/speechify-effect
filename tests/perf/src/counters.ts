import koffi from "koffi";

export const clocks = ["wall", "cpu", "instructions", "cycles", "runnable", "mb"] as const;
export type Clock = (typeof clocks)[number];
export type Reading = { readonly [clock in Clock]?: number };

const rusageV4 = 4;
const rusageBytes = 512;
const uuidBytes = 16;
const field = { runnable: 34, instructions: 29, cycles: 30 } as const;

const appleCounters = () => {
  const system = koffi.load("libSystem.B.dylib");
  const rusage = system.func("int proc_pid_rusage(int pid, int flavor, _Out_ uint8_t *buffer)");
  const timebase = system.func("int mach_timebase_info(_Out_ uint32_t *info)");
  const ratio = new Uint32Array(2);
  timebase(ratio);
  const nanosPerTick = ratio[0]! / ratio[1]!;
  const buffer = Buffer.alloc(rusageBytes);
  const at = (index: number) => Number(buffer.readBigUInt64LE(uuidBytes + index * 8));
  return () => {
    if (rusage(process.pid, rusageV4, buffer) !== 0) return {};
    const instructions = at(field.instructions);
    const cycles = at(field.cycles);
    return {
      runnable: (at(field.runnable) * nanosPerTick) / 1e6,
      ...(instructions > 0 ? { instructions } : {}),
      ...(cycles > 0 ? { cycles } : {}),
    };
  };
};

const native: () => Reading = process.platform === "darwin" ? appleCounters() : () => ({});

export const read = (): Reading => {
  const { user, system } = process.cpuUsage();
  return { wall: performance.now(), cpu: (user + system) / 1000, ...native() };
};

export const between = (start: Reading, end: Reading): Reading =>
  Object.fromEntries(
    clocks.flatMap((clock) => {
      const from = start[clock];
      const to = end[clock];
      return from === undefined || to === undefined ? [] : [[clock, to - from]];
    }),
  );

export const memory = (): Reading => ({ mb: process.memoryUsage.rss() / 2 ** 20 });

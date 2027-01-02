import { type RefObject, useEffect, useRef } from "react";

const barsInView = 32;
const barSpacing = 4;
const barMillis = 62;
const flat = 0.14;
const contrast = 1.3;
const followMillis = 35;
const fadeMillis = 600;
const longestStepMillis = 100;

const bars = Array.from({ length: barsInView + 1 }, (_, bar) => bar);

const left = (step: number, millis: number) => Math.exp(-step / millis);

export const Wave = ({ level }: { readonly level: RefObject<number> }) => {
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let recorded: ReadonlyArray<number> = Array.from({ length: barsInView }, () => 0);
    let shown = 0;
    let filled = 0;
    let frame = 0;
    let before: number | undefined;

    const setHeight = (bar: number, loudness: number) => {
      const line = track.current?.children[bar];
      const scale = flat + (1 - flat) * loudness ** contrast;
      if (line instanceof HTMLElement) line.style.transform = `scaleY(${scale.toFixed(3)})`;
    };

    const draw = (time: number) => {
      const step = Math.min(longestStepMillis, time - (before ?? time));
      before = time;
      shown += (level.current - shown) * (1 - left(step, followMillis));
      level.current *= left(step, fadeMillis);
      setHeight(barsInView, shown);

      filled += step / barMillis;
      while (filled >= 1) {
        filled -= 1;
        recorded = [...recorded.slice(1), shown];
        recorded.forEach((loudness, bar) => setHeight(bar, loudness));
      }
      const slid = still ? barSpacing : filled * barSpacing;
      if (track.current) track.current.style.transform = `translateX(${(-slid).toFixed(2)}px)`;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      level.current = 0;
    };
  }, [level]);

  return (
    <div className="wave" role="img" aria-label="Microphone level">
      <div ref={track} className="track">
        {bars.map((bar) => (
          <span key={bar} />
        ))}
      </div>
    </div>
  );
};

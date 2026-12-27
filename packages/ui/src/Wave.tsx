import { type RefObject, useEffect, useRef } from "react";

const heights = [0.45, 0.6, 0.78, 0.92, 1, 0.92, 0.78, 0.6, 0.45];
const flat = 0.14;
const rise = 0.6;
const fall = 0.12;
const fade = 0.92;
const gain = 1.8;

const sway = (time: number, bar: number) => 0.72 + 0.28 * Math.sin(time / 150 + bar * 1.7);

export const Wave = ({ level }: { readonly level: RefObject<number> }) => {
  const wave = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let shown = 0;
    let frame = 0;
    const draw = (time: number) => {
      shown += (level.current - shown) * (level.current > shown ? rise : fall);
      level.current *= fade;
      const loud = Math.min(1, shown * gain);
      heights.forEach((height, bar) => {
        const line = wave.current?.children[bar];
        const scale = flat + (1 - flat) * loud * height * (still ? 1 : sway(time, bar));
        if (line instanceof HTMLElement) line.style.transform = `scaleY(${scale.toFixed(3)})`;
      });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);

  return (
    <div ref={wave} className="wave" role="img" aria-label="Microphone level">
      {heights.map((_, bar) => (
        <span key={bar} />
      ))}
    </div>
  );
};

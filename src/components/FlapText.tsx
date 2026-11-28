import { useEffect, useState } from 'react';

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const PER_CHAR_MS = 38;
const SETTLE_MS = 160;
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Text that settles like a split-flap departure board when it changes: each character
 * cycles briefly before landing, left to right. Static under prefers-reduced-motion.
 */
export function FlapText({ text, className }: { text: string; className?: string }) {
  const [frame, setFrame] = useState<{ text: string; shown: string }>({ text, shown: text });

  useEffect(() => {
    if (reducedMotion()) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const elapsed = now - start;
      let done = true;
      const shown = [...text]
        .map((ch, i) => {
          if (ch === ' ' || elapsed > SETTLE_MS + i * PER_CHAR_MS) return ch;
          done = false;
          return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        })
        .join('');
      setFrame({ text, shown });
      if (!done) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text]);

  // Until the animation for a new text starts, show the final text rather than a stale one.
  const shown = frame.text === text ? frame.shown : text;
  return (
    <span className={className} aria-label={text}>
      <span aria-hidden>{shown}</span>
    </span>
  );
}

import type { IconClass } from '../domain/aircraftClass.ts';
import { ICON_CLASSES } from '../data/traffic.ts';

/**
 * Top-down aircraft silhouettes (nose up, 64×64 design grid), rasterized once into a
 * texture atlas. The atlas is a mask: deck.gl tints each instance with its altitude color.
 * A second row holds dilated copies used as a dark halo so aircraft stay legible where
 * they bunch up over hubs.
 */
const SHAPES: Record<IconClass, string> = {
  narrow:
    'M32 3C34.2 3 35.2 6 35.2 10L35.2 24 60 37 60 40.5 35.2 34.5 35 50 44 56.5 44 59 33.4 57 32 61 30.6 57 20 59 20 56.5 29 50 28.8 34.5 4 40.5 4 37 28.8 24 28.8 10C28.8 6 29.8 3 32 3Z' +
    'M18.6 28.6h3.6v6.4h-3.6zM41.8 28.6h3.6v6.4h-3.6z',
  wide:
    'M32 2C35 2 36 6 36 11L36 25 62 39 62 42.5 36 35 35.8 50 46 56 46 59 33.6 57.2 32 62 30.4 57.2 18 59 18 56 28.2 50 28 35 2 42.5 2 39 28 25 28 11C28 6 29 2 32 2Z' +
    'M15.2 30h4.6v7.4h-4.6zM44.2 30h4.6v7.4h-4.6z',
  jumbo:
    'M32 1.5C35.4 1.5 36.6 6 36.6 12L36.6 25 62.5 39.5 62.5 43 36.6 35.6 36.3 50 47 56 47 59.5 33.8 57.6 32 62.5 30.2 57.6 17 59.5 17 56 27.7 50 27.4 35.6 1.5 43 1.5 39.5 27.4 25 27.4 12C27.4 6 28.6 1.5 32 1.5Z' +
    'M11.2 34.2h3.8v6.6h-3.8zM20.6 29.4h3.8v6.6h-3.8zM39.6 29.4h3.8v6.6h-3.8zM49 34.2h3.8v6.6h-3.8z',
  regional:
    'M32 7C33.8 7 34.6 9.5 34.6 13L34.6 27 54 37 54 39.5 34.6 34 34.4 50 41 55.5 41 58 33 57 32 59.5 31 57 23 58 23 55.5 29.6 50 29.4 34 10 39.5 10 37 29.4 27 29.4 13C29.4 9.5 30.2 7 32 7Z' +
    'M26 41.5h3.4v7.5h-3.4zM34.6 41.5h3.4v7.5h-3.4z',
  turboprop:
    'M32 5C34 5 34.6 8 34.6 11L34.6 24 59 24.5 59 29.5 34.6 30 34.2 53 42 54.5 42 57.5 33 57.5 32 61 31 57.5 22 57.5 22 54.5 29.8 53 29.4 30 5 29.5 5 24.5 29.4 24 29.4 11C29.4 8 30 5 32 5Z' +
    'M16 17.5h4v15h-4zM44 17.5h4v15h-4zM11.5 16h13v1.8h-13zM39.5 16h13v1.8h-13z',
  bizjet:
    'M32 6C33.5 6 34 9 34 13L34 30 52 40 52 42.2 34 37 34 50 41 55.5 41 57.8 33 56.6 32 59.2 31 56.6 23 57.8 23 55.5 30 50 30 37 12 42.2 12 40 30 30 30 13C30 9 30.5 6 32 6Z' +
    'M25.4 40h3.6v8.4h-3.6zM35 40h3.6v8.4h-3.6z',
  light:
    'M32 9C33.4 9 34 10.5 34 13L34 20 60 20 60 25 34 25 33.6 51 40 52 40 56 32.8 56 32 59 31.2 56 24 56 24 52 30.4 51 30 25 4 25 4 20 30 20 30 13C30 10.5 30.6 9 32 9Z' +
    'M25 7.2h14v1.8h-14z',
  heli:
    'M32 18C35.6 18 38 21.5 38 27 38 32.5 35.8 36.5 33.2 37.4L33.2 54 37.5 54 37.5 56.5 26.5 56.5 26.5 54 30.8 54 30.8 37.4C28.2 36.5 26 32.5 26 27 26 21.5 28.4 18 32 18Z' +
    'M10.6 7.8 12.4 6 55.4 49 53.6 50.8ZM53.6 6 55.4 7.8 12.4 50.8 10.6 49Z',
};

const CELL = 128; // pixels per icon at 2× design scale

export interface IconAtlas {
  url: string;
  mapping: Record<string, { x: number; y: number; width: number; height: number; anchorX: number; anchorY: number; mask: boolean }>;
}

let atlas: IconAtlas | null = null;

export function getIconAtlas(): IconAtlas {
  if (atlas) return atlas;
  const canvas = document.createElement('canvas');
  canvas.width = CELL * ICON_CLASSES.length;
  canvas.height = CELL * 2;
  const ctx = canvas.getContext('2d')!;
  const mapping: IconAtlas['mapping'] = {};

  ICON_CLASSES.forEach((cls, i) => {
    const path = new Path2D(SHAPES[cls]);
    for (const halo of [false, true]) {
      ctx.save();
      ctx.translate(i * CELL, halo ? CELL : 0);
      ctx.scale(CELL / 64, CELL / 64);
      ctx.fillStyle = '#fff';
      if (halo) {
        ctx.strokeStyle = '#fff';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 5;
        ctx.stroke(path);
      }
      ctx.fill(path);
      ctx.restore();
      mapping[halo ? `${cls}-halo` : cls] = {
        x: i * CELL,
        y: halo ? CELL : 0,
        width: CELL,
        height: CELL,
        anchorX: CELL / 2,
        anchorY: CELL / 2,
        mask: true,
      };
    }
  });

  atlas = { url: canvas.toDataURL('image/png'), mapping };
  return atlas;
}

/** Relative on-screen size per class (a 747 should read bigger than a Cessna). */
export const ICON_SCALE: Record<IconClass, number> = {
  narrow: 1,
  wide: 1.18,
  jumbo: 1.28,
  regional: 0.88,
  turboprop: 0.86,
  bizjet: 0.78,
  light: 0.7,
  heli: 0.74,
};

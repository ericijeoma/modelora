/** Props (MODELORA.md 10.2): simple shapes. */
import { COLOURS, mix, shade } from '../../theme/tokens.ts';
import { disc, line, polygon, type Drawing, type Generator, type Painter } from '../painter.ts';

type Prop = { width: number; height: number; paint: (painter: Painter, tint: string | undefined, variant: string | undefined) => void };

/** Each is drawn with its foot at the middle of the bottom edge. */
const PROPS: Readonly<Record<string, Prop>> = {
  lantern: {
    width: 12,
    height: 34,
    paint: (painter) => {
      line(painter, [6, 34], [6, 10], COLOURS.ink, 2);
      polygon(painter, [[2, 10], [10, 10], [9, 2], [3, 2]], COLOURS.lantern, COLOURS.ink);
      polygon(painter, [[1, 2], [11, 2], [6, -1]], COLOURS.ink);
    },
  },
  banner: {
    width: 16,
    height: 44,
    paint: (painter, _tint, variant) => {
      const cloth = variant === 'black' ? COLOURS.ink : COLOURS.ember;
      line(painter, [3, 44], [3, 2], COLOURS.timber, 2);
      polygon(painter, [[4, 3], [15, 5], [15, 22], [10, 18], [4, 22]], cloth, shade(cloth, -0.3));
    },
  },
  noticeboard: {
    width: 28,
    height: 30,
    paint: (painter) => {
      line(painter, [4, 30], [4, 6], COLOURS.timber, 2);
      line(painter, [24, 30], [24, 6], COLOURS.timber, 2);
      polygon(painter, [[1, 4], [27, 4], [27, 20], [1, 20]], mix(COLOURS.timber, COLOURS.parchment, 0.3), COLOURS.ink);
      polygon(painter, [[4, 7], [12, 7], [12, 16], [4, 16]], COLOURS.parchment);
      polygon(painter, [[15, 8], [24, 8], [24, 14], [15, 14]], COLOURS.parchment);
    },
  },
  headstone: {
    width: 14,
    height: 18,
    paint: (painter) => {
      painter.beginPath();
      painter.moveTo(2, 18);
      painter.lineTo(2, 7);
      painter.arc(7, 7, 5, Math.PI, 0);
      painter.lineTo(12, 18);
      painter.closePath();
      painter.fillStyle = COLOURS.stone;
      painter.fill();
      painter.strokeStyle = shade(COLOURS.stone, -0.35);
      painter.lineWidth = 1;
      painter.stroke();
      line(painter, [5, 9], [9, 9], shade(COLOURS.stone, -0.35));
      line(painter, [5, 12], [9, 12], shade(COLOURS.stone, -0.35));
    },
  },
  stall: {
    width: 40,
    height: 34,
    paint: (painter) => {
      line(painter, [4, 34], [4, 10], COLOURS.timber, 2);
      line(painter, [36, 34], [36, 10], COLOURS.timber, 2);
      polygon(painter, [[2, 20], [38, 20], [38, 26], [2, 26]], mix(COLOURS.timber, COLOURS.parchment, 0.2), COLOURS.ink);
      for (let stripe = 0; stripe < 6; stripe += 1) {
        polygon(painter, [[stripe * 6 + 2, 2], [stripe * 6 + 8, 2], [stripe * 6 + 8, 11], [stripe * 6 + 2, 11]], stripe % 2 === 0 ? COLOURS.ember : COLOURS.parchment);
      }
      for (const x of [9, 16, 24, 31]) disc(painter, x, 18, 2, x % 2 === 0 ? COLOURS.lantern : COLOURS.moss);
    },
  },
  tree: {
    width: 36,
    height: 50,
    paint: (painter, tint) => {
      const leaf = tint ?? COLOURS.moss;
      polygon(painter, [[16, 50], [20, 50], [19, 30], [17, 30]], COLOURS.timber);
      disc(painter, 18, 20, 14, shade(leaf, -0.12));
      disc(painter, 12, 24, 9, leaf);
      disc(painter, 24, 22, 10, leaf);
      disc(painter, 18, 13, 9, shade(leaf, 0.1));
    },
  },
  well: {
    width: 30,
    height: 34,
    paint: (painter) => {
      painter.beginPath();
      painter.ellipse(15, 26, 12, 6, 0, 0, Math.PI * 2);
      painter.fillStyle = COLOURS.stone;
      painter.fill();
      painter.beginPath();
      painter.ellipse(15, 25, 8, 4, 0, 0, Math.PI * 2);
      painter.fillStyle = shade(COLOURS.water, -0.3);
      painter.fill();
      line(painter, [5, 26], [5, 6], COLOURS.timber, 2);
      line(painter, [25, 26], [25, 6], COLOURS.timber, 2);
      polygon(painter, [[2, 7], [28, 7], [15, 0]], COLOURS.timber, COLOURS.ink);
    },
  },
  stage: {
    width: 60,
    height: 30,
    paint: (painter) => {
      polygon(painter, [[30, 2], [58, 14], [30, 26], [2, 14]], mix(COLOURS.timber, COLOURS.parchment, 0.25), COLOURS.ink);
      polygon(painter, [[2, 14], [30, 26], [30, 30], [2, 18]], shade(COLOURS.timber, -0.2));
      polygon(painter, [[58, 14], [30, 26], [30, 30], [58, 18]], COLOURS.timber);
    },
  },
  bench: {
    width: 26,
    height: 14,
    paint: (painter) => {
      polygon(painter, [[1, 5], [25, 5], [25, 8], [1, 8]], COLOURS.timber, COLOURS.ink);
      line(painter, [4, 8], [4, 14], COLOURS.ink, 2);
      line(painter, [22, 8], [22, 14], COLOURS.ink, 2);
      line(painter, [1, 1], [25, 1], COLOURS.timber, 2);
    },
  },
};

export const propGenerator: Generator = (parts, options): Drawing => {
  const [name = 'bench', variant] = parts;
  const prop = PROPS[name] ?? PROPS.bench;
  if (prop === undefined) throw new Error('the bench is missing from the props');
  return {
    width: prop.width,
    height: prop.height + 2,
    anchor: { x: prop.width / 2, y: prop.height },
    paint: (painter) => {
      painter.save();
      painter.translate(0, 1);
      prop.paint(painter, options.tint, variant);
      painter.restore();
    },
  };
};

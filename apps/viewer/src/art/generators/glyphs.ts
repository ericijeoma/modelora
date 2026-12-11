/**
 * Mood icons and house emblems (MODELORA.md 10.2): 16-pixel glyphs shown above a head, and
 * 24-pixel glyphs that always go with a house colour, so no house is told apart by colour alone.
 */
import { COLOURS, shade } from '../../theme/tokens.ts';
import { disc, line, polygon, type Drawing, type Generator, type Painter } from '../painter.ts';

function face(painter: Painter, fill: string, mouth: 'smile' | 'frown' | 'flat' | 'open', brows: 'none' | 'angry' | 'sad' = 'none'): void {
  disc(painter, 8, 8, 7, fill);
  painter.strokeStyle = COLOURS.ink;
  painter.lineWidth = 1;
  painter.beginPath();
  painter.arc(8, 8, 7, 0, Math.PI * 2);
  painter.stroke();
  disc(painter, 5.5, 6.5, 1, COLOURS.ink);
  disc(painter, 10.5, 6.5, 1, COLOURS.ink);
  painter.beginPath();
  if (mouth === 'smile') painter.arc(8, 9, 3, 0.15 * Math.PI, 0.85 * Math.PI);
  else if (mouth === 'frown') painter.arc(8, 13, 3, 1.15 * Math.PI, 1.85 * Math.PI);
  else if (mouth === 'open') painter.arc(8, 11, 1.6, 0, Math.PI * 2);
  else {
    painter.moveTo(5.5, 11);
    painter.lineTo(10.5, 11);
  }
  painter.stroke();
  if (brows === 'angry') {
    line(painter, [3.5, 3.5], [6.5, 5], COLOURS.ink);
    line(painter, [12.5, 3.5], [9.5, 5], COLOURS.ink);
  } else if (brows === 'sad') {
    line(painter, [3.5, 5], [6.5, 3.5], COLOURS.ink);
    line(painter, [12.5, 5], [9.5, 3.5], COLOURS.ink);
  }
}

const ICONS: Readonly<Record<string, (painter: Painter) => void>> = {
  joy: (painter) => { face(painter, COLOURS.lantern, 'smile'); },
  pride: (painter) => {
    face(painter, COLOURS.lantern, 'smile');
    polygon(painter, [[4, 2], [6, 0], [8, 2], [10, 0], [12, 2], [12, 3], [4, 3]], COLOURS.ember);
  },
  envy: (painter) => { face(painter, COLOURS.moss, 'flat', 'angry'); },
  fear: (painter) => { face(painter, shade(COLOURS.water, 0.3), 'open', 'sad'); },
  sadness: (painter) => {
    face(painter, COLOURS.water, 'frown', 'sad');
    disc(painter, 11.5, 9.5, 1, shade(COLOURS.water, -0.4));
  },
  anger: (painter) => { face(painter, COLOURS.ember, 'frown', 'angry'); },
  shame: (painter) => {
    face(painter, shade(COLOURS.ember, 0.45), 'flat', 'sad');
    disc(painter, 4.5, 9.5, 1.3, COLOURS.ember);
    disc(painter, 11.5, 9.5, 1.3, COLOURS.ember);
  },
  grief: (painter) => {
    face(painter, COLOURS.stone, 'frown', 'sad');
    disc(painter, 4.8, 9.5, 1, COLOURS.dusk);
    disc(painter, 11.2, 9.5, 1, COLOURS.dusk);
  },
  indifferent: (painter) => { face(painter, COLOURS.parchment, 'flat'); },
};

export const iconGenerator: Generator = (parts): Drawing => {
  const [name = 'indifferent'] = parts;
  const paint = ICONS[name] ?? ICONS.indifferent;
  return { width: 16, height: 16, anchor: { x: 8, y: 16 }, paint: (painter) => paint?.(painter) };
};

/** Emblems are drawn in ink on nothing, so they read on any house colour or panel. */
const EMBLEMS: Readonly<Record<string, (painter: Painter, ink: string) => void>> = {
  sun: (painter, ink) => {
    disc(painter, 12, 12, 5, ink);
    for (let ray = 0; ray < 8; ray += 1) {
      const angle = (ray * Math.PI) / 4;
      line(painter, [12 + Math.cos(angle) * 7, 12 + Math.sin(angle) * 7], [12 + Math.cos(angle) * 10.5, 12 + Math.sin(angle) * 10.5], ink, 2);
    }
  },
  wave: (painter, ink) => {
    for (const y of [8, 13, 18]) {
      painter.beginPath();
      painter.moveTo(2, y);
      painter.lineTo(7, y - 3);
      painter.lineTo(12, y);
      painter.lineTo(17, y - 3);
      painter.lineTo(22, y);
      painter.strokeStyle = ink;
      painter.lineWidth = 2;
      painter.stroke();
    }
  },
  leaf: (painter, ink) => {
    polygon(painter, [[12, 2], [20, 10], [17, 18], [12, 21], [7, 18], [4, 10]], ink);
    line(painter, [12, 5], [12, 22], COLOURS.parchment);
  },
  star: (painter, ink) => {
    const points: [number, number][] = [];
    for (let point = 0; point < 10; point += 1) {
      const radius = point % 2 === 0 ? 10.5 : 4.5;
      const angle = -Math.PI / 2 + (point * Math.PI) / 5;
      points.push([12 + Math.cos(angle) * radius, 12.5 + Math.sin(angle) * radius]);
    }
    polygon(painter, points, ink);
  },
  tower: (painter, ink) => {
    polygon(painter, [[7, 22], [7, 8], [5, 8], [5, 3], [8, 3], [8, 5], [10.5, 5], [10.5, 3], [13.5, 3], [13.5, 5], [16, 5], [16, 3], [19, 3], [19, 8], [17, 8], [17, 22]], ink);
    polygon(painter, [[10.5, 22], [10.5, 16], [13.5, 16], [13.5, 22]], COLOURS.parchment);
  },
  flame: (painter, ink) => {
    polygon(painter, [[12, 2], [17, 9], [19, 15], [16, 20], [12, 22], [8, 20], [5, 15], [8, 10], [10, 12]], ink);
    polygon(painter, [[12, 12], [14.5, 16], [12, 20], [9.5, 16]], COLOURS.parchment);
  },
  rose: (painter, ink) => {
    for (let petal = 0; petal < 5; petal += 1) {
      const angle = -Math.PI / 2 + (petal * 2 * Math.PI) / 5;
      disc(painter, 12 + Math.cos(angle) * 5.5, 12 + Math.sin(angle) * 5.5, 4.5, ink);
    }
    disc(painter, 12, 12, 2.5, COLOURS.parchment);
  },
  anvil: (painter, ink) => {
    polygon(painter, [[3, 6], [21, 6], [21, 9], [16, 11], [16, 15], [19, 19], [19, 21], [5, 21], [5, 19], [8, 15], [8, 11], [3, 9]], ink);
  },
};

export const emblemGenerator: Generator = (parts, options): Drawing => {
  const [name = 'sun'] = parts;
  const paint = EMBLEMS[name] ?? EMBLEMS.sun;
  return { width: 24, height: 24, anchor: { x: 12, y: 12 }, paint: (painter) => paint?.(painter, options.colour ?? COLOURS.ink) };
};

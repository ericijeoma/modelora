/** Weather and other particles (MODELORA.md 10.2): one small picture each, drawn many times. */
import { COLOURS, shade } from '../../theme/tokens.ts';
import { disc, line, polygon, type Drawing, type Generator, type Painter } from '../painter.ts';

type Particle = { width: number; height: number; paint: (painter: Painter) => void };

const PARTICLES: Readonly<Record<string, Particle>> = {
  rain: { width: 4, height: 12, paint: (painter) => { line(painter, [3, 1], [1, 11], shade(COLOURS.water, 0.35), 1.5); } },
  snow: { width: 6, height: 6, paint: (painter) => { disc(painter, 3, 3, 2.5, shade(COLOURS.parchment, 0.6)); } },
  fog: {
    width: 96,
    height: 40,
    paint: (painter) => {
      painter.globalAlpha = 0.35;
      for (const [x, y, radius] of [[26, 22, 16], [48, 18, 18], [70, 22, 16]] as const) disc(painter, x, y, radius, shade(COLOURS.parchment, 0.4));
      painter.globalAlpha = 1;
    },
  },
  leaves: { width: 8, height: 6, paint: (painter) => { polygon(painter, [[0, 3], [4, 0], [8, 3], [4, 6]], COLOURS.ember, shade(COLOURS.ember, -0.3)); } },
  confetti: { width: 5, height: 5, paint: (painter) => { polygon(painter, [[0, 1], [4, 0], [5, 4], [1, 5]], COLOURS.lantern); } },
  smoke: {
    width: 16,
    height: 16,
    paint: (painter) => {
      painter.globalAlpha = 0.5;
      disc(painter, 8, 8, 7, COLOURS.stone);
      painter.globalAlpha = 1;
    },
  },
  // The life of the village (HG-3): a bird with its wings up and down, the soft shadow of a
  // cloud, a firefly, and the glint of sun on water.
  'bird-0': { width: 14, height: 8, paint: (painter) => { line(painter, [1, 1], [7, 6], COLOURS.ink, 1.4); line(painter, [7, 6], [13, 1], COLOURS.ink, 1.4); } },
  'bird-1': { width: 14, height: 8, paint: (painter) => { line(painter, [1, 6], [7, 4], COLOURS.ink, 1.4); line(painter, [7, 4], [13, 6], COLOURS.ink, 1.4); } },
  cloud: {
    width: 220,
    height: 90,
    paint: (painter) => {
      painter.globalAlpha = 0.16;
      for (const [x, y, rx, ry] of [[70, 48, 60, 26], [130, 40, 70, 30], [170, 54, 44, 22], [100, 62, 60, 20]] as const) {
        painter.beginPath();
        painter.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        painter.fillStyle = COLOURS.ink;
        painter.fill();
      }
      painter.globalAlpha = 1;
    },
  },
  firefly: {
    width: 10,
    height: 10,
    paint: (painter) => {
      painter.globalAlpha = 0.35;
      disc(painter, 5, 5, 4.5, COLOURS.lantern);
      painter.globalAlpha = 1;
      disc(painter, 5, 5, 1.4, shade(COLOURS.lantern, 0.5));
    },
  },
  glint: {
    width: 12,
    height: 6,
    paint: (painter) => {
      polygon(painter, [[0, 3], [6, 0], [12, 3], [6, 6]], shade(COLOURS.water, 0.7));
    },
  },
  glow: {
    width: 64,
    height: 64,
    paint: (painter) => {
      // Rings of fading light stand in for a gradient, which the painter does not offer.
      for (let ring = 8; ring >= 1; ring -= 1) {
        painter.globalAlpha = 0.07;
        disc(painter, 32, 32, ring * 4, COLOURS.lantern);
      }
      painter.globalAlpha = 1;
    },
  },
};

export const fxGenerator: Generator = (parts): Drawing => {
  const [name = 'smoke'] = parts;
  const particle = PARTICLES[name] ?? PARTICLES.smoke;
  if (particle === undefined) throw new Error('the smoke particle is missing');
  return { width: particle.width, height: particle.height, anchor: { x: particle.width / 2, y: particle.height / 2 }, paint: particle.paint };
};

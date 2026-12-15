/**
 * What an art generator draws with (MODELORA.md 10.2): the part of the canvas 2D interface the
 * generators use. A browser canvas satisfies it; so does the recorder the tests use.
 */
export type Painter = Pick<
  CanvasRenderingContext2D,
  'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath' | 'fill' | 'stroke' | 'arc' | 'ellipse' | 'rect' | 'fillRect' | 'save' | 'restore' | 'translate' | 'rotate' | 'scale'
> & { fillStyle: string | CanvasGradient | CanvasPattern; strokeStyle: string | CanvasGradient | CanvasPattern; lineWidth: number; globalAlpha: number; lineCap: CanvasLineCap };

/** One picture: its size in pixels, the pixel that sits on the thing's place on the map, and how to draw it. */
export type Drawing = {
  width: number;
  height: number;
  /** The point of the picture that is put on the map position, in pixels from its top left. */
  anchor: { x: number; y: number };
  paint: (painter: Painter) => void;
};

/**
 * The four walls of a building, named by the corners of its drawing they run between: `ws` and
 * `se` face the viewer, `wn` and `ne` are the back walls.
 */
export type Wall = 'ws' | 'se' | 'wn' | 'ne';

/** Where a building's door is: on which wall, and how far along it from its first corner, 0 to 1. */
export type Doorway = { wall: Wall; share: number };

/** How far along its wall a door may be: far enough from the corners to be drawn whole. */
export const DOOR_SHARES = { min: 0.13, max: 0.87 } as const;

/** What a generator may be told about the thing it draws. */
export type ArtOptions = {
  /** The house colour, for a roof or a body. */
  colour?: string;
  /** The footprint of a building, in tiles. */
  footprint?: { width: number; height: number };
  /** A citizen's job, for the accessory they carry. */
  job?: string | null;
  /** A tint for grass and trees, by season. */
  tint?: string;
  /** Where a building's door is, so people walk in and out through it. */
  door?: Doorway;
};

export type Generator = (parts: readonly string[], options: ArtOptions) => Drawing;

/** A filled shape through points. */
export function polygon(painter: Painter, points: readonly (readonly [number, number])[], fill: string, stroke: string | null = null): void {
  const [first, ...rest] = points;
  if (first === undefined) return;
  painter.beginPath();
  painter.moveTo(first[0], first[1]);
  for (const [x, y] of rest) painter.lineTo(x, y);
  painter.closePath();
  painter.fillStyle = fill;
  painter.fill();
  if (stroke !== null) {
    painter.strokeStyle = stroke;
    painter.lineWidth = 1;
    painter.stroke();
  }
}

export function disc(painter: Painter, x: number, y: number, radius: number, fill: string): void {
  painter.beginPath();
  painter.arc(x, y, radius, 0, Math.PI * 2);
  painter.fillStyle = fill;
  painter.fill();
}

export function line(painter: Painter, from: readonly [number, number], to: readonly [number, number], stroke: string, width = 1): void {
  painter.beginPath();
  painter.moveTo(from[0], from[1]);
  painter.lineTo(to[0], to[1]);
  painter.strokeStyle = stroke;
  painter.lineWidth = width;
  painter.lineCap = 'round';
  painter.stroke();
}

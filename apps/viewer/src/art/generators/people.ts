/**
 * People (MODELORA.md 10.2, changed at HG-3: "people who look like people, not stick figures").
 *
 * A person is drawn with human proportions, about six heads tall: legs in trousers or a skirt,
 * shoes, a shirt in the colour of their house (plain cloth for townsfolk), arms with hands, a
 * neck, and a head with ears, a face and one of eight hair styles. Twelve looks mix six skin
 * tones, six hair colours, three builds and both kinds of clothes. Light falls from the upper
 * left, so the right of each shape is a shade darker.
 *
 * Everyone is drawn facing right: towards the viewer for `se`, away for `ne`. The two other
 * directions are the same pictures mirrored. Each verb has its own pose, and its four frames move
 * it: a walk cycle, a hammer that rises and falls, hands that talk.
 */
import { BLUSH, CLOTH_COLOURS, COLOURS, EYE_WHITE, HAIR_COLOURS, LEATHER, SKIN_TONES, mix, shade } from '../../theme/tokens.ts';
import { disc, line, polygon, type Drawing, type Generator, type Painter } from '../painter.ts';

const CHARACTER_WIDTH = 32;
export const CHARACTER_HEIGHT = 64;
/** Where the feet are: the point that stands on the map. */
const FOOT = { x: CHARACTER_WIDTH / 2, y: CHARACTER_HEIGHT - 3 } as const;
/**
 * People are drawn at this share of the size they are designed at, so that a doorway is taller
 * than a person and a person about one and a half tiles tall.
 */
const PERSON_SCALE = 0.78;
/** How far above the feet the top of the tallest head is, as drawn: where the marks above a head go. */
export const HEAD_ROOM = Math.ceil(53 * PERSON_SCALE);

type HairStyle = 'short' | 'sidepart' | 'long' | 'bun' | 'ponytail' | 'curly' | 'bald' | 'bob';

/** One look: who a person is, apart from what they wear for their house and what they do. */
export type Look = {
  skin: string;
  hair: string;
  style: HairStyle;
  /** 0 slim, 1 average, 2 broad. */
  build: 0 | 1 | 2;
  /** From the soles to the top of the head, in pixels. */
  height: number;
  skirt: boolean;
  /** Trousers or skirt. */
  cloth: string;
  beard: boolean;
};

const tone = (index: number): string => SKIN_TONES[index % SKIN_TONES.length] ?? SKIN_TONES[0];
const hairOf = (index: number): string => HAIR_COLOURS[index % HAIR_COLOURS.length] ?? HAIR_COLOURS[0];
const clothOf = (index: number): string => CLOTH_COLOURS[index % CLOTH_COLOURS.length] ?? CLOTH_COLOURS[0];

/** The twelve looks, set down by hand so that any few people side by side look like different people. */
export const LOOKS: readonly Look[] = [
  { skin: tone(0), hair: hairOf(4), style: 'bob', build: 0, height: 47, skirt: true, cloth: clothOf(0), beard: false },
  { skin: tone(3), hair: hairOf(0), style: 'short', build: 2, height: 51, skirt: false, cloth: clothOf(1), beard: true },
  { skin: tone(5), hair: hairOf(0), style: 'curly', build: 1, height: 50, skirt: false, cloth: clothOf(2), beard: false },
  { skin: tone(1), hair: hairOf(3), style: 'long', build: 0, height: 48, skirt: true, cloth: clothOf(4), beard: false },
  { skin: tone(2), hair: hairOf(1), style: 'sidepart', build: 1, height: 50, skirt: false, cloth: clothOf(3), beard: false },
  { skin: tone(4), hair: hairOf(0), style: 'bun', build: 0, height: 48, skirt: true, cloth: clothOf(5), beard: false },
  { skin: tone(0), hair: hairOf(5), style: 'bald', build: 2, height: 49, skirt: false, cloth: clothOf(6), beard: true },
  { skin: tone(3), hair: hairOf(2), style: 'ponytail', build: 1, height: 49, skirt: false, cloth: clothOf(7), beard: false },
  { skin: tone(5), hair: hairOf(0), style: 'short', build: 2, height: 52, skirt: false, cloth: clothOf(0), beard: false },
  { skin: tone(1), hair: hairOf(1), style: 'long', build: 1, height: 49, skirt: true, cloth: clothOf(2), beard: false },
  { skin: tone(2), hair: hairOf(5), style: 'bun', build: 0, height: 47, skirt: true, cloth: clothOf(6), beard: false },
  { skin: tone(4), hair: hairOf(0), style: 'sidepart', build: 1, height: 51, skirt: false, cloth: clothOf(4), beard: true },
];

type Point = [number, number];

/** How a verb holds the body in one of its four frames. Points are offsets in pixels, facing right. */
export type Pose = {
  /** Upward lift of the whole body (a jump, the bounce of a step). */
  lift: number;
  /** Sideways shift of the upper body: a lean forward is positive. */
  lean: number;
  sitting: boolean;
  /** The feet, from under the hips: [forward, up]. */
  nearFoot: Point;
  farFoot: Point;
  /** The hands, from the shoulders: [forward, down]. */
  nearHand: Point;
  farHand: Point;
  /** The head bowed: 0 upright, 1 fully. */
  bow: number;
  mouthOpen: boolean;
  /** What is in the hands. */
  holds: 'tool' | 'book' | 'lute' | 'none';
};

const STAND: Pose = { lift: 0, lean: 0, sitting: false, nearFoot: [1, 0], farFoot: [-1, 0], nearHand: [2, 14], farHand: [-2, 14], bow: 0, mouthOpen: false, holds: 'tool' };

/**
 * How far through its swing each of the four frames of a cycle is: half and full to one side,
 * then half and full to the other. Four different pictures, so a walk never stutters.
 */
const WAVE = [0.5, 1, -0.5, -1] as const;

/** The pose of a verb at a frame (0 to 3). */
export function poseOf(verb: string, frame: number): Pose {
  const swing = WAVE[((frame % 4) + 4) % 4] ?? 0;
  // The body is highest as the legs pass each other, lowest at the full stride.
  const step = 1 - Math.abs(swing);
  const walk = (stride: number, lean: number): Pose => ({
    ...STAND,
    lift: step * 1,
    lean,
    nearFoot: [swing * stride, Math.max(0, -swing) * 2],
    farFoot: [-swing * stride, Math.max(0, swing) * 2],
    nearHand: [-swing * stride * 0.8 + 1, 13],
    farHand: [swing * stride * 0.8 - 1, 13],
  });
  switch (verb) {
    case 'walk':
      return walk(4, 0.5);
    case 'visit':
      // A stroll, hands clasped behind the back.
      return { ...walk(3, 0.2), nearHand: [-4, 12], farHand: [-5, 12], holds: 'none' };
    case 'arrive':
      // A newcomer waves hello as they come in.
      return { ...walk(4, 0.5), nearHand: [4, -5 - Math.abs(swing) * 2], holds: 'none' };
    case 'depart':
      // A bundle over the shoulder, leaning into the road.
      return { ...walk(4, 1.2), nearHand: [1, 1], holds: 'none' };
    case 'compete':
      return { ...walk(6.5, 2.5), nearHand: [-swing * 6 + 2, 9], farHand: [swing * 6, 9], holds: 'none' };
    case 'protest':
      return { ...walk(2, 0.5), nearHand: [2, -6 - step * 2], holds: 'none', mouthOpen: frame % 2 === 0 };
    case 'talk':
      return { ...STAND, nearHand: [6, 8 - step * 3], mouthOpen: frame % 2 === 0, holds: 'none' };
    case 'argue':
      return { ...STAND, lean: 1.5, nearHand: [7, 2 - step * 4], farHand: [5, 4 + step * 2], mouthOpen: true, holds: 'none' };
    case 'trade':
      return { ...STAND, nearHand: [8, 9 - step], holds: 'tool' };
    case 'work':
      return { ...STAND, lean: 1, nearHand: [6, 11 - step * 2], farHand: [4, 12 - step], holds: 'tool' };
    case 'build':
      // The hammer rises over two frames and falls over two.
      return { ...STAND, lean: 1.5, nearHand: frame % 4 < 2 ? [5, -3 - frame * 2] : [8, 10], farHand: [5, 12], holds: 'tool' };
    case 'study':
      return { ...STAND, sitting: true, nearHand: [5, 9], farHand: [4, 10], bow: 0.6, holds: 'book' };
    case 'perform':
      return { ...STAND, lift: step * 1, nearHand: [5, 9 + swing * 1.5], farHand: [7, 6], mouthOpen: frame % 2 === 1, holds: 'lute' };
    case 'rest':
      return { ...STAND, sitting: true, nearHand: [5, 11], farHand: [4, 11], bow: 0.2, holds: 'none' };
    case 'celebrate':
      return { ...STAND, lift: step * 3, nearHand: [3, -9 - step * 2], farHand: [-2, -8 - step * 2], mouthOpen: true, holds: 'none' };
    case 'mourn':
      return { ...STAND, nearHand: [3, 12], farHand: [2, 12], bow: 1, holds: 'none' };
    default:
      return { ...STAND, nearHand: [2, 14 - step * 0.5] };
  }
}

/** What a citizen of a job holds when the pose holds a tool. */
function tool(painter: Painter, job: string | null | undefined, hand: Point): void {
  const [x, y] = hand;
  switch (job) {
    case 'builder':
      line(painter, [x, y + 2], [x + 1, y - 7], COLOURS.timber, 1.6);
      polygon(painter, [[x - 2, y - 9], [x + 4, y - 8], [x + 4, y - 6], [x - 2, y - 7]], shade(COLOURS.stone, -0.3), COLOURS.ink);
      break;
    case 'scholar':
    case 'clerk':
      polygon(painter, [[x - 2, y - 4], [x + 3, y - 3], [x + 3, y + 3], [x - 2, y + 2]], job === 'scholar' ? COLOURS.dusk : COLOURS.timber, COLOURS.ink);
      line(painter, [x + 2.5, y - 2.5], [x + 2.5, y + 2.5], COLOURS.parchment, 0.6);
      break;
    case 'scribe':
      polygon(painter, [[x - 1, y - 3], [x + 4, y - 3], [x + 4, y + 3], [x - 1, y + 3]], COLOURS.parchment, shade(COLOURS.parchment, -0.3));
      line(painter, [x + 3, y - 1], [x + 6, y - 6], COLOURS.ink, 0.8);
      break;
    case 'teacher':
      line(painter, [x, y + 1], [x + 7, y - 8], COLOURS.timber, 1);
      break;
    case 'painter':
      line(painter, [x, y + 1], [x + 2, y - 6], COLOURS.timber, 1);
      disc(painter, x + 2.2, y - 6.5, 1.2, COLOURS.ember);
      break;
    case 'bard':
      lute(painter, [x - 1, y - 1]);
      break;
    case 'courier':
      polygon(painter, [[x - 3, y - 2], [x + 3, y - 2], [x + 3, y + 4], [x - 3, y + 4]], shade(COLOURS.timber, 0.1), shade(COLOURS.timber, -0.4));
      break;
    case 'merchant':
      disc(painter, x + 0.5, y + 1, 2.6, mix(COLOURS.timber, COLOURS.lantern, 0.4));
      disc(painter, x + 0.5, y - 1.2, 1, COLOURS.lantern);
      break;
    case 'healer':
      polygon(painter, [[x - 3, y - 1], [x + 4, y - 1], [x + 4, y + 5], [x - 3, y + 5]], COLOURS.parchment, shade(COLOURS.parchment, -0.35));
      line(painter, [x + 0.5, y + 0.5], [x + 0.5, y + 3.5], COLOURS.ember, 1.2);
      line(painter, [x - 1, y + 2], [x + 2, y + 2], COLOURS.ember, 1.2);
      break;
    case null:
    case undefined:
    default:
      break;
  }
}

function lute(painter: Painter, at: Point): void {
  const [x, y] = at;
  line(painter, [x + 2, y - 1], [x + 9, y - 6], shade(COLOURS.timber, -0.3), 1.4);
  painter.beginPath();
  painter.ellipse(x, y + 1, 4, 3.2, -0.5, 0, Math.PI * 2);
  painter.fillStyle = mix(COLOURS.timber, COLOURS.lantern, 0.35);
  painter.fill();
  painter.strokeStyle = shade(COLOURS.timber, -0.4);
  painter.lineWidth = 0.6;
  painter.stroke();
  disc(painter, x + 0.5, y + 0.5, 1, shade(COLOURS.timber, -0.5));
}

function book(painter: Painter, at: Point): void {
  const [x, y] = at;
  polygon(painter, [[x - 4, y - 2], [x, y - 1], [x, y + 3], [x - 4, y + 2]], COLOURS.parchment, shade(COLOURS.parchment, -0.35));
  polygon(painter, [[x, y - 1], [x + 4, y - 2], [x + 4, y + 2], [x, y + 3]], shade(COLOURS.parchment, -0.06), shade(COLOURS.parchment, -0.35));
  line(painter, [x - 3, y], [x - 1, y + 0.5], COLOURS.inkSoft, 0.4);
  line(painter, [x + 1, y + 0.5], [x + 3, y], COLOURS.inkSoft, 0.4);
}

/** A limb: a thick rounded line with a slightly darker edge. */
function limb(painter: Painter, from: Point, to: Point, colour: string, width: number): void {
  line(painter, from, to, shade(colour, -0.35), width + 0.8);
  line(painter, from, to, colour, width);
}

/**
 * The side of a person the viewer sees: their `front`, turned three quarters to the right, or
 * their `back` as they walk away (`ne`, and `nw` mirrored).
 */
type Side = 'front' | 'back';

/** The hair that hangs down behind the head: drawn before the body from the front, over the head from the back. */
function hairBack(painter: Painter, look: Look, head: Point, radius: number, side: Side): void {
  const [x, y] = head;
  const colour = look.hair;
  switch (look.style) {
    case 'long':
      polygon(painter, [[x - radius - 0.6, y - 1], [x + radius * 0.6, y - 1], [x + radius * 0.4, y + radius + 5], [x - radius - 1, y + radius + 4]], colour);
      break;
    case 'ponytail':
      if (side === 'back') polygon(painter, [[x - 1.5, y + 1], [x + 1.5, y + 1], [x + 1, y + radius + 5], [x - 1, y + radius + 5]], colour);
      else polygon(painter, [[x - radius - 0.5, y - 1], [x - radius + 1.5, y - 1], [x - radius, y + radius + 3], [x - radius - 2, y + radius + 2]], colour);
      break;
    case 'bob':
      polygon(painter, [[x - radius - 0.8, y - 1], [x + radius * 0.5, y - 1], [x + radius * 0.4, y + radius * 0.8], [x - radius - 0.8, y + radius * 0.9]], colour);
      break;
    case 'short':
    case 'sidepart':
    case 'bun':
    case 'curly':
    case 'bald':
      break;
  }
}

function hairTop(painter: Painter, look: Look, head: Point, radius: number, side: Side): void {
  const [x, y] = head;
  const colour = look.hair;
  const shine = shade(colour, 0.25);
  painter.fillStyle = colour;
  switch (look.style) {
    case 'bald':
      // A rim of hair over the ears, and the shine of the crown.
      painter.beginPath();
      painter.arc(x - 0.5, y + 0.5, radius + 0.3, Math.PI * 0.85, Math.PI * 1.15);
      painter.lineTo(x - radius + 1, y);
      painter.closePath();
      painter.fill();
      painter.globalAlpha = 0.35;
      disc(painter, x - 1.2, y - radius + 1.6, 1.2, EYE_WHITE);
      painter.globalAlpha = 1;
      return;
    case 'curly': {
      for (const [dx, dy, r] of [[-3, -2.5, 2.6], [0, -3.8, 2.8], [3, -2.6, 2.4], [-3.8, 0.5, 2.2], [3.6, 0, 1.6], [-1.5, -1.5, 2]] as const) disc(painter, x + dx, y + dy, r, colour);
      painter.globalAlpha = 0.4;
      disc(painter, x - 0.8, y - 4.4, 0.8, shine);
      painter.globalAlpha = 1;
      if (side === 'back') disc(painter, x, y + 0.5, radius + 0.6, colour);
      return;
    }
    case 'short':
    case 'sidepart':
    case 'long':
    case 'bun':
    case 'ponytail':
    case 'bob':
      break;
  }
  // A cap of hair over the crown, lower at the back of the head.
  painter.beginPath();
  if (side === 'back') {
    painter.ellipse(x, y - 0.4, radius + 0.5, radius + 0.4, 0, 0, Math.PI * 2);
  } else {
    painter.moveTo(x - radius - 0.5, y + (look.style === 'short' ? -0.5 : 1));
    painter.quadraticCurveTo(x - radius - 0.8, y - radius - 1.6, x + 0.5, y - radius - 0.8);
    painter.quadraticCurveTo(x + radius + 1, y - radius + 0.2, x + radius + 0.2, y - 1.2);
    // The fringe: straight for most, swept for a side parting.
    if (look.style === 'sidepart') painter.quadraticCurveTo(x + 1, y - 3.6, x - 1.5, y - 1.8);
    else painter.quadraticCurveTo(x + 1, y - 2.6, x - 1, y - 2.4);
    painter.lineTo(x - radius + 0.6, y + 1.5);
    painter.closePath();
  }
  painter.fill();
  painter.globalAlpha = 0.45;
  line(painter, [x - 1, y - radius + 0.2], [x + 1.2, y - radius], shine, 0.7);
  painter.globalAlpha = 1;
  if (look.style === 'bun') disc(painter, x - radius + 0.5, y - radius + 0.5, 2.3, colour);
}

function face(painter: Painter, look: Look, head: Point, radius: number, pose: Pose): void {
  const [x, y] = head;
  const eyeY = y + 0.2 + pose.bow * 1.2;
  // Turned three quarters to the right: both eyes, the nearer one further out.
  for (const ex of [x + 0.4, x + 3]) {
    disc(painter, ex, eyeY, 0.85, EYE_WHITE);
    disc(painter, ex + 0.25, eyeY + (pose.bow > 0.5 ? 0.3 : 0), 0.55, COLOURS.ink);
  }
  line(painter, [x - 0.3, eyeY - 1.4], [x + 1.1, eyeY - 1.6], shade(look.hair, -0.1), 0.55);
  line(painter, [x + 2.4, eyeY - 1.6], [x + 3.7, eyeY - 1.4], shade(look.hair, -0.1), 0.55);
  // The nose, as its shadow.
  line(painter, [x + radius - 0.2, y + 0.6], [x + radius + 0.5, y + 2.1], shade(look.skin, -0.25), 0.8);
  painter.globalAlpha = 0.35;
  disc(painter, x + 3.4, y + 2.1, 0.9, BLUSH);
  painter.globalAlpha = 1;
  const mouthY = y + 3.2 + pose.bow;
  if (pose.mouthOpen) {
    painter.beginPath();
    painter.ellipse(x + 2, mouthY, 0.9, 0.7, 0, 0, Math.PI * 2);
    painter.fillStyle = shade(BLUSH, -0.45);
    painter.fill();
  } else {
    line(painter, [x + 1.2, mouthY], [x + 2.8, mouthY - 0.2], shade(BLUSH, -0.2), 0.6);
  }
  if (look.beard) {
    painter.beginPath();
    painter.moveTo(x - radius + 1, y + 1);
    painter.quadraticCurveTo(x - 1, y + radius + 3, x + 3, y + radius + 1);
    painter.quadraticCurveTo(x + radius + 0.5, y + 3, x + radius, y + 2);
    painter.quadraticCurveTo(x + 2, y + 2.6, x + 1, y + 2.4);
    painter.quadraticCurveTo(x - 1, y + 2.8, x - radius + 1.6, y + 0.6);
    painter.closePath();
    painter.fillStyle = look.hair;
    painter.fill();
  }
}

const HEAD_RADIUS = 4.4;

/** A person laid out for drawing: who they are and how they stand, and where the parts of their body fall. */
type Figure = {
  look: Look;
  shirt: string;
  pose: Pose;
  side: Side;
  job: string | null | undefined;
  /** How broad they are built, as a share of the average. */
  width: number;
  /** How tall they are, as a share of 50 pixels. */
  scale: number;
  cx: number;
  ground: number;
  feet: number;
  hip: number;
  waist: number;
  shoulder: number;
  /** Where the upper body is, leaning. */
  top: number;
  head: Point;
  /** Half the breadth of the shoulders. */
  half: number;
};

function figureOf(look: Look, shirt: string, pose: Pose, side: Side, job: string | null | undefined): Figure {
  const width = [0.86, 1, 1.16][look.build] ?? 1;
  const scale = look.height / 50;
  const cx = FOOT.x;
  const ground = FOOT.y;
  const feet = ground - pose.lift;
  const hip = pose.sitting ? ground - 11 * scale : feet - 20.5 * scale;
  const shoulder = hip - 18 * scale;
  const top = cx + pose.lean;
  const head: Point = [top + 0.8 + pose.bow * 1.2, shoulder - 3 - HEAD_RADIUS + pose.bow * 2];
  return { look, shirt, pose, side, job, width, scale, cx, ground, feet, hip, waist: hip - 2, shoulder, top, head, half: 5.9 * width };
}

/** The shadow on the ground, smaller as the feet leave it. */
function groundShadow(painter: Painter, { cx, ground, pose }: Figure): void {
  painter.globalAlpha = 0.22 - Math.min(0.12, pose.lift * 0.03);
  painter.beginPath();
  painter.ellipse(cx + 1, ground, 8 - pose.lift * 0.6, 2.4, 0, 0, Math.PI * 2);
  painter.fillStyle = COLOURS.ink;
  painter.fill();
  painter.globalAlpha = 1;
}

/** The stool whoever sits sits on. */
function stool(painter: Painter, { cx, hip, ground }: Figure): void {
  line(painter, [cx - 3, hip + 1], [cx - 4, ground], shade(COLOURS.timber, -0.25), 1.4);
  line(painter, [cx + 3, hip + 1], [cx + 4, ground], shade(COLOURS.timber, -0.25), 1.4);
  painter.beginPath();
  painter.ellipse(cx, hip + 1, 5, 1.8, 0, 0, Math.PI * 2);
  painter.fillStyle = COLOURS.timber;
  painter.fill();
}

/** The colour of the sleeves: the shirt's, a little shaded. */
const sleeveOf = (shirt: string): string => shade(shirt, -0.08);

/** The far arm, behind the body. */
function farArm(painter: Painter, { look, pose, top, half, shoulder, scale, shirt }: Figure): void {
  const farShoulder: Point = [top - half * 0.55, shoulder + 2];
  const farHand: Point = [farShoulder[0] + pose.farHand[0], farShoulder[1] + pose.farHand[1] * scale];
  limb(painter, farShoulder, farHand, shade(sleeveOf(shirt), -0.18), 3);
  disc(painter, farHand[0], farHand[1], 1.5, shade(look.skin, -0.12));
}

/** How a leg is lit: the near one in full colour, the far one in shadow. */
type LegTone = { cloth: string; skinShade: number };

/** One leg and its shoe: `side` is -1 for the far leg, 1 for the near one; `foot` where its foot is, from under the hip. */
function leg(painter: Painter, figure: Figure, side: number, foot: Point, tone: LegTone): void {
  const { look, pose, cx, width, hip, ground, feet } = figure;
  const from: Point = [cx + side * 2 * width, hip];
  if (pose.sitting) {
    const knee: Point = [cx + 6 + side * 1.2, hip + 0.5];
    const sole: Point = [knee[0] + 1, ground - 0.5];
    const colour = look.skirt ? shade(look.skin, -0.05) : tone.cloth;
    limb(painter, from, knee, colour, 3.2 * width);
    limb(painter, knee, sole, colour, 2.8);
    painter.beginPath();
    painter.ellipse(sole[0] + 1.2, sole[1], 2.2, 1.1, 0, 0, Math.PI * 2);
    painter.fillStyle = LEATHER;
    painter.fill();
    return;
  }
  const sole: Point = [cx + side * 1.6 + foot[0], feet - foot[1]];
  const colour = look.skirt ? shade(look.skin, tone.skinShade) : tone.cloth;
  limb(painter, from, sole, colour, look.skirt ? 2.6 : 3.7 * width);
  painter.beginPath();
  painter.ellipse(sole[0] + 1.1, sole[1], 2.1, 1.2, 0, 0, Math.PI * 2);
  painter.fillStyle = LEATHER;
  painter.fill();
}

/** The body: a shirt tapering from the shoulders to the waist, lit from the left, and a skirt or a belt over the trousers. */
function torso(painter: Painter, { look, pose, shirt, cx, top, half, shoulder, waist, hip, scale }: Figure): void {
  const lean = pose.lean;
  const body: Point[] = [
    [top - half, shoulder + 1.5],
    [top - half * 0.6, shoulder - 0.8],
    [top + half * 0.6, shoulder - 0.8],
    [top + half, shoulder + 1.5],
    [cx + half * 0.82 + lean * 0.3, waist],
    [cx - half * 0.82 + lean * 0.3, waist],
  ];
  polygon(painter, body, shirt, shade(shirt, -0.42));
  polygon(painter, [[top + half * 0.15, shoulder - 0.6], [top + half * 0.6, shoulder - 0.8], [top + half, shoulder + 1.5], [cx + half * 0.82 + lean * 0.3, waist], [cx + half * 0.1 + lean * 0.3, waist]], shade(shirt, -0.22));
  if (look.skirt) {
    polygon(painter, [[cx - half * 0.85, waist - 0.5], [cx + half * 0.85, waist - 0.5], [cx + half * 1.15 + (pose.sitting ? 4 : 0), hip + (pose.sitting ? 4 : 9) * scale], [cx - half * 1.1, hip + (pose.sitting ? 4 : 9) * scale]], look.cloth, shade(look.cloth, -0.4));
  } else {
    polygon(painter, [[cx - half * 0.84, waist - 1.6], [cx + half * 0.84, waist - 1.6], [cx + half * 0.86, waist + 0.6], [cx - half * 0.86, waist + 0.6]], shade(look.cloth, -0.3));
  }
}

/** The neck, the opening of the collar (seen from the front), and a courier's strap. */
function neck(painter: Painter, { look, side, job, cx, top, half, shoulder, waist }: Figure): void {
  polygon(painter, [[top - 1.2, shoulder - 3], [top + 2.2, shoulder - 3], [top + 2, shoulder + 0.5], [top - 1, shoulder + 0.5]], shade(look.skin, -0.12));
  if (side === 'front') polygon(painter, [[top - 1.6, shoulder - 0.8], [top + 2.6, shoulder - 0.8], [top + 0.6, shoulder + 2.2]], look.skin);
  if (job === 'courier') line(painter, [top - half * 0.6, shoulder], [cx + half * 0.7, waist - 1], shade(COLOURS.timber, -0.2), 1.4);
}

/** The near arm, in front of the body, and what its hand holds (a tool only seen from the front). */
function nearArm(painter: Painter, { look, pose, side, job, shirt, cx, top, half, shoulder, waist, scale }: Figure): void {
  const nearShoulder: Point = [top + half * 0.7, shoulder + 1.5];
  const nearHand: Point = [nearShoulder[0] + pose.nearHand[0], nearShoulder[1] + pose.nearHand[1] * scale];
  if (pose.holds === 'lute') lute(painter, [cx + 3, waist - 4]);
  if (pose.holds === 'book') book(painter, [cx + 6, shoulder + 7]);
  limb(painter, nearShoulder, nearHand, sleeveOf(shirt), 3.2);
  disc(painter, nearHand[0], nearHand[1], 1.6, look.skin);
  if (pose.holds === 'tool' && side === 'front') tool(painter, job, nearHand);
}

/** The head: an ear, the face (seen from the front), the hair. */
function headOf(painter: Painter, { look, pose, side, head }: Figure): void {
  disc(painter, head[0] - HEAD_RADIUS + 1.2, head[1] + 0.8, 1.2, shade(look.skin, -0.12));
  painter.beginPath();
  painter.ellipse(head[0] + 0.4, head[1], HEAD_RADIUS, HEAD_RADIUS + 0.5, 0, 0, Math.PI * 2);
  painter.fillStyle = look.skin;
  painter.fill();
  painter.strokeStyle = shade(look.skin, -0.35);
  painter.lineWidth = 0.6;
  painter.stroke();
  if (side === 'front') face(painter, look, head, HEAD_RADIUS, pose);
  hairTop(painter, look, head, HEAD_RADIUS, side);
  if (side === 'back') hairBack(painter, look, head, HEAD_RADIUS, side);
}

/** The whole person, facing right, standing on `FOOT`, from the side the viewer sees, back to front. */
function drawPerson(painter: Painter, look: Look, shirt: string, pose: Pose, side: Side, job: string | null | undefined): void {
  const figure = figureOf(look, shirt, pose, side, job);
  groundShadow(painter, figure);
  if (side === 'front') hairBack(painter, look, figure.head, HEAD_RADIUS, side);
  if (pose.sitting) stool(painter, figure);
  farArm(painter, figure);
  leg(painter, figure, -1, pose.farFoot, { cloth: shade(look.cloth, -0.15), skinShade: -0.15 });
  leg(painter, figure, 1, pose.nearFoot, { cloth: look.cloth, skinShade: -0.02 });
  torso(painter, figure);
  neck(painter, figure);
  nearArm(painter, figure);
  headOf(painter, figure);
}

/** Draws a person in any of the four directions, at `PERSON_SCALE`: the two facing left are mirrored. */
function drawFacing(painter: Painter, look: Look, shirt: string, pose: Pose, direction: string, job: string | null | undefined, size = PERSON_SCALE): void {
  const left = direction === 'sw' || direction === 'nw';
  const side: Side = direction === 'ne' || direction === 'nw' ? 'back' : 'front';
  painter.save();
  painter.translate(FOOT.x, FOOT.y);
  painter.scale(left ? -size : size, size);
  painter.translate(-FOOT.x, -FOOT.y);
  drawPerson(painter, look, shirt, pose, side, job);
  painter.restore();
}

export const lookOf = (variant: number): Look => LOOKS[((variant % LOOKS.length) + LOOKS.length) % LOOKS.length] ?? LOOKS[0] ?? { skin: tone(0), hair: hairOf(0), style: 'short', build: 1, height: 50, skirt: false, cloth: clothOf(0), beard: false };

/** A citizen: `char.<look>.<verb>.<direction>.<frame>`, in their house's colour. */
export const characterGenerator: Generator = (parts, options): Drawing => {
  const [variant = '0', verb = 'walk', direction = 'se', frame = '0'] = parts;
  const look = lookOf(Number(variant));
  const pose = poseOf(verb, Number(frame));
  return {
    width: CHARACTER_WIDTH,
    height: CHARACTER_HEIGHT,
    anchor: { x: FOOT.x, y: FOOT.y },
    paint: (painter) => {
      drawFacing(painter, look, options.colour ?? mix(COLOURS.stone, COLOURS.parchment, 0.3), pose, direction, options.job);
    },
  };
};

/** A townsperson: `folk.<look>`, standing at ease in plain cloth, a little smaller than the citizens. */
export const folkGenerator: Generator = (parts): Drawing => {
  const [variant = '0', direction = 'se'] = parts;
  const which = Number(variant);
  const look = lookOf(which + 5);
  const cloth = clothOf(which * 3 + 1);
  return {
    width: CHARACTER_WIDTH,
    height: CHARACTER_HEIGHT,
    anchor: { x: FOOT.x, y: FOOT.y },
    paint: (painter) => {
      drawFacing(painter, look, mix(cloth, COLOURS.parchment, 0.25), { ...STAND, holds: 'none' }, which % 2 === 0 ? direction : 'sw', null, PERSON_SCALE * 0.94);
    },
  };
};

export const PORTRAIT_SIZE = 96;

/** A citizen's portrait for their card: `portrait.<look>`, head and shoulders, three times life size. */
export const portraitGenerator: Generator = (parts, options): Drawing => {
  const [variant = '0'] = parts;
  const look = lookOf(Number(variant));
  const shirt = options.colour ?? mix(COLOURS.stone, COLOURS.parchment, 0.3);
  return {
    width: PORTRAIT_SIZE,
    height: PORTRAIT_SIZE,
    anchor: { x: PORTRAIT_SIZE / 2, y: PORTRAIT_SIZE },
    paint: (painter) => {
      // A soft ground in the house colour behind them.
      painter.fillStyle = mix(shirt, COLOURS.parchment, 0.75);
      painter.fillRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
      disc(painter, PORTRAIT_SIZE / 2, PORTRAIT_SIZE * 0.42, PORTRAIT_SIZE * 0.38, mix(shirt, COLOURS.parchment, 0.6));
      painter.save();
      const scale = 3.4;
      const scaleHeight = look.height / 50;
      // The head, about a third of the way down; the shoulders run off the bottom edge.
      const headY = FOOT.y - (20.5 + 18 + 7.4) * scaleHeight;
      painter.translate(PORTRAIT_SIZE / 2 - FOOT.x * scale, PORTRAIT_SIZE * 0.38 - headY * scale);
      painter.scale(scale, scale);
      drawPerson(painter, look, shirt, { ...STAND, nearHand: [1, 16], farHand: [-1, 16], holds: 'none' }, 'front', null);
      painter.restore();
    },
  };
};

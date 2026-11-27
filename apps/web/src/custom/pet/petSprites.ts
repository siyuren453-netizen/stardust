import type { PetId } from "./petPreferences";

export const PET_SPRITE_WIDTH = 16;
export const PET_SPRITE_HEIGHT = 10;

export type PetPose =
  | "idle"
  | "blink"
  | "walkA"
  | "walkB"
  | "workA"
  | "workB"
  | "sleep"
  | "cheer"
  | "angry"
  | "petted"
  | "dragged"
  | "approval";

export type PixelMatrix = readonly string[];
export type PixelPalette = Readonly<Record<string, string>>;

export interface PetSpriteSheet {
  readonly palette: PixelPalette;
  readonly poses: Readonly<Record<PetPose, PixelMatrix>>;
}

export type MicroEffectKind =
  | "heart"
  | "star"
  | "flameA"
  | "flameB"
  | "dropletA"
  | "dropletB"
  | "anger"
  | "questionSign"
  | "zzzSmall"
  | "zzzBig"
  | "donut"
  | "coffee"
  | "spark";

export interface MicroEffectSprite {
  readonly width: number;
  readonly height: number;
  readonly palette: PixelPalette;
  readonly matrix: PixelMatrix;
}

const CRAB_PALETTE: PixelPalette = {
  o: "#4F1D10",
  b: "#EB724B",
  l: "#FFA17A",
  s: "#C24C28",
  w: "#FFF8F3",
  e: "#1F1412",
  c: "#FF9EB5",
  a: "#FFD166",
  k: "#324056",
};

const CAT_PALETTE: PixelPalette = {
  o: "#2A1B54",
  b: "#9B7DF6",
  l: "#C9B7FF",
  s: "#6F4FD1",
  w: "#FFFDF7",
  e: "#1B1236",
  c: "#FF99C8",
  a: "#FFE169",
  k: "#384152",
};

const DRAGON_PALETTE: PixelPalette = {
  o: "#2B3A52",
  b: "#DCE6F2",
  l: "#FFFFFF",
  s: "#9CB0C9",
  w: "#FFFFFF",
  e: "#182233",
  c: "#8FE3CF",
  a: "#4AD1A7",
  f: "#FF7D3B",
  k: "#344154",
};

const WHALE_PALETTE: PixelPalette = {
  o: "#152D54",
  b: "#4A95EA",
  l: "#8EC8FF",
  s: "#2762B0",
  w: "#F0F8FF",
  e: "#101E36",
  c: "#FF9FB5",
  a: "#6DE6FF",
  k: "#263B59",
};

export const PET_SPRITES: Readonly<Record<PetId, PetSpriteSheet>> = {
  crab: {
    palette: CRAB_PALETTE,
    poses: {
      idle: [
        ".o.o........o.o.",
        ".obbo......obbo.",
        ".oobo.oooo.oboo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobcbbbbbbcboo.",
        "..oobssssssboo..",
        "..o.oooooooo.o..",
        ".o..o.o..o.o..o.",
      ],
      blink: [
        ".o.o........o.o.",
        ".obbo......obbo.",
        ".oobo.oooo.oboo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobeebbbbeeboo.",
        ".oobcbbbbbbcboo.",
        "..oobssssssboo..",
        "..o.oooooooo.o..",
        ".o..o.o..o.o..o.",
      ],
      walkA: [
        "..oo........o.o.",
        ".obbo......obbo.",
        ".oobo.oooo.oboo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobcbbbbbbcboo.",
        "..oobssssssboo..",
        ".o..oooooooo..o.",
        "o..o..o..o..o...",
      ],
      walkB: [
        ".o.o........oo..",
        ".obbo......obbo.",
        ".oobo.oooo.oboo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobcbbbbbbcboo.",
        "..oobssssssboo..",
        "..o.oooooooo.o..",
        "...o..o..o..o..o",
      ],
      workA: [
        ".o.o........a...",
        ".obbo......oao..",
        ".oobo.oooo.obo..",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobckwwwkbcboo.",
        "..oobkwwwkssboo.",
        "..o.ookkkkoo.o..",
        ".o..o.o..o.o..o.",
      ],
      workB: [
        ".o.o.........a..",
        ".obbo.......oao.",
        ".oobo.oooo..obo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobckwawkbcboo.",
        "..oobkwwwkssboo.",
        "..o.ookkkkoo.o..",
        ".o..o.o..o.o..o.",
      ],
      sleep: [
        "................",
        "................",
        ".....oooooo.....",
        "...oolllllloo...",
        "..oobbbbbbbboo..",
        ".o.obeeobbebo.o.",
        ".obbcbbbbbbcbbo.",
        ".oobssssssssboo.",
        "..oooooooooooo..",
        "..o..o....o..o..",
      ],
      cheer: [
        "o..o........o..o",
        "obbo........obbo",
        ".oboo.oooo.oobo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobeebbbbeeboo.",
        ".oobcbbbbbbcboo.",
        "..oobssssssboo..",
        "...oooooooooo...",
        ".o...o....o...o.",
      ],
      angry: [
        "................",
        ".....oooooo.....",
        "...oolllllloo...",
        "..oobbbbbbbboo..",
        "..oobbsbbssboo..",
        ".ooobbbbbbbbooo.",
        ".obbbssssssbbbo.",
        "..oobssssssboo..",
        "..o.oooooooo.o..",
        "..o.o.o..o.o.o..",
      ],
      petted: [
        "................",
        ".oo..oooooo..oo.",
        ".oboolllllloobo.",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobeebbbbeeboo.",
        ".oobccbbbbccboo.",
        "..oobssssssboo..",
        "..o.oooooooo.o..",
        ".o..o.o..o.o..o.",
      ],
      dragged: [
        "o..o........o..o",
        ".obbo.oooo.obbo.",
        "..oooolllloooo..",
        "..oobewbbweboo..",
        "..oobcbbbbbcbo..",
        "..oobssssssboo..",
        "...oooooooooo...",
        "..o..o....o..o..",
        ".o....o..o....o.",
        "................",
      ],
      approval: [
        ".o.o........oo..",
        ".obbo......obbo.",
        ".oobo.oooo.oobo.",
        "..oo.ollllo.oo..",
        "..oobbbbbbbboo..",
        ".oobewbbbbweboo.",
        ".oobcbbbbbbcboo.",
        "..oobssssssboo..",
        "..o.oooooooo.o..",
        ".o..o.o..o.o..o.",
      ],
    },
  },
  cat: {
    palette: CAT_PALETTE,
    poses: {
      idle: [
        "...oo......oo...",
        "..ocbo....obco..",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbboobbcbo..",
        "...oobwwwwbo.oo.",
        "...obbbbbbbbo.bo",
        "...oossssssoobo.",
        "....oo....oo....",
      ],
      blink: [
        "...oo......oo...",
        "..ocbo....obco..",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obeebbbbeebo..",
        "..obcbboobbcbo..",
        "...oobwwwwbo.oo.",
        "...obbbbbbbbo.bo",
        "...oossssssoobo.",
        "....oo....oo....",
      ],
      walkA: [
        "...oo.....oo....",
        "..ocbo...obco...",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbboobbcbo..",
        "...oobwwwwbo..o.",
        "...obbbbbbbboobo",
        "...oossssssoo.o.",
        "...oo......oo...",
      ],
      walkB: [
        "....oo.....oo...",
        "...ocbo...obco..",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbboobbcbo..",
        "...oobwwwwbo.oo.",
        "...obbbbbbbbo.bo",
        "...oossssssoobo.",
        ".....oo..oo.....",
      ],
      workA: [
        "...oo......oo...",
        "..ocbo....obco..",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbkwwkbcbo..",
        "...oobkwwkbo.oo.",
        "...obbbkkkbbobo.",
        "...oossssssooo..",
        "....oo....oo....",
      ],
      workB: [
        "...oo......oo...",
        "..ocbo....obco..",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbkwakbcbo..",
        "...oobkwwkbo..o.",
        "...obbbkkkbb.obo",
        "...oossssssooo..",
        "....oo....oo....",
      ],
      sleep: [
        "................",
        "................",
        "....oo....oo....",
        "...ocboooobco...",
        "..oolbbaabbloo..",
        "..obeebbbbeebo..",
        "..obcbbbbbbcbo..",
        "..obbwwwwbbbboo.",
        "..oossssssssobo.",
        "...ooooooooooo..",
      ],
      cheer: [
        "..oo........oo..",
        ".ocbo.oooo.obco.",
        "..oboolllloobo..",
        "..olbbbaabbblo..",
        "..obeebbbbeebo..",
        ".oobcbbbbbbcboo.",
        ".o.oobwwwwbo.oo.",
        "...obbbbbbbbo.bo",
        "...oossssssoobo.",
        "...oo......oo...",
      ],
      angry: [
        "................",
        ".ooo........ooo.",
        "..obboooooobbo..",
        "..olbbbbbbbblo..",
        "..obbbbbbbbbbo.o",
        "..obbbssssbbbo.o",
        "...obbbbbbbbbo.o",
        "...obbbbbbbboo.o",
        "...oossssssooo..",
        "....oo....oo....",
      ],
      petted: [
        "................",
        "..ooo......ooo..",
        "..ocboooooobco..",
        "..olbbbaabbblo..",
        "..obeebbbbeebo..",
        "..obccboobccbo..",
        "...oobwwwwbo.oo.",
        "...obbbbbbbbo.bo",
        "...oossssssoobo.",
        "....oo....oo....",
      ],
      dragged: [
        "...oo......oo...",
        "..ocboooooobco..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbboobbcbo..",
        "...oobwwwwboo...",
        "..o.obbbbbbo.o..",
        "..o.oossssoo.o..",
        "...o........o...",
        "................",
      ],
      approval: [
        "...oo......oo...",
        "..ocbo....obco..",
        "..obboooooobbo..",
        "..olbbbaabbblo..",
        "..obewbbbbwebo..",
        "..obcbboobbcbo.o",
        "...oobwwwwbo..bo",
        "...obbbbbbbbooo.",
        "...oossssssoo...",
        "....oo....oo....",
      ],
    },
  },
  dragon: {
    palette: DRAGON_PALETTE,
    poses: {
      idle: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obewbbbbwebo..",
        "..obcbbbbbbcbo..",
        ".osoobccccbooso.",
        ".o.oobccccboo.o.",
        "...oobccccbooa..",
        "...oossssssooao.",
        "....oo....oo....",
      ],
      blink: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obeebbbbeebo..",
        "..obcbbbbbbcbo..",
        ".osoobccccbooso.",
        ".o.oobccccboo.o.",
        "...oobccccbooa..",
        "...oossssssooao.",
        "....oo....oo....",
      ],
      walkA: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obewbbbbwebo..",
        "..obcbbbbbbcbo..",
        "ossoobccccboosso",
        "...oobccccbooa..",
        "...oobccccbooao.",
        "...oossssssoo...",
        "...oo......oo...",
      ],
      walkB: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obewbbbbwebo..",
        "..obcbbbbbbcbo..",
        ".osoobccccbooso.",
        ".o.oobccccbooa..",
        "...oobccccbooao.",
        "...oossssssoo...",
        ".....oo..oo.....",
      ],
      workA: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obewbbbbwebo..",
        "..obckwwwwkcbo..",
        ".osoobkwwkbooso.",
        "...oobkkkkbooa..",
        "...oobccccbooao.",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      workB: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obewbbbbwebo..",
        "..obckwaawkcbo..",
        "ossoobkwwkboosso",
        "...oobkkkkbooa..",
        "...oobccccbooao.",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      sleep: [
        "................",
        "................",
        "....ao....oa....",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obeebbbbeebo..",
        "..obcssssssbbo..",
        "..oobssssssbooa.",
        "..oossssssssoao.",
        "...ooooooooooo..",
      ],
      cheer: [
        "..ao........oa..",
        "..oaoooooooao...",
        ".oollllllllloo..",
        "ooobeeffffeebooo",
        "ossobcbbbbbcbsso",
        ".o.oobccccboo.o.",
        "...oobccccbooa..",
        "...oobccccbooao.",
        "...oossssssoo...",
        "...oo......oo...",
      ],
      angry: [
        "................",
        "...ao......oa...",
        "...oaoooooao....",
        "..oolbbbbbbboo..",
        "..obbbbaabbbbo..",
        ".osoobbbbbbooso.",
        ".o.oobssssboo.o.",
        "...oobssssbooa..",
        "...oossssssooao.",
        "....oo....oo....",
      ],
      petted: [
        "................",
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obeebbbbeebo..",
        "..obccbbbbccbo..",
        ".osoobccccbooso.",
        "...oobccccbooa..",
        "...oossssssooao.",
        "....oo....oo....",
      ],
      dragged: [
        "...ao......oa...",
        "...oaoooooao....",
        "oooolllllllboooo",
        "ossoewbbbbwesso.",
        "...obcbbbbbcbo..",
        "...oobccccboo...",
        "...oobccccboo...",
        "..o.oossssoo.o..",
        ".o............o.",
        "................",
      ],
      approval: [
        "...ao......oa...",
        "...oaoooooao....",
        "..oolllllllboo..",
        "..obewbbbbwebo..",
        "..obcbbbbbbcbo.o",
        ".osoobccccboosso",
        "...oobccccbooa..",
        "...oobccccbooao.",
        "...oossssssoo...",
        "....oo....oo....",
      ],
    },
  },
  whale: {
    palette: WHALE_PALETTE,
    poses: {
      idle: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obewbbbbbbbo.oo",
        ".obcbbbbbbbboobo",
        ".obwwwwwwbbbooo.",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      blink: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obeebbbbbbbo.oo",
        ".obcbbbbbbbboobo",
        ".obwwwwwwbbbooo.",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      walkA: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obewbbbbbbbo..o",
        ".obcbbbbbbbboobo",
        ".obwwwwwwbbboo..",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        "...oo......oo...",
      ],
      walkB: [
        "....oooooo......",
        "..oolllllloo....",
        ".olbbbbbbbblo...",
        ".obbbbbbbbbbbbo.",
        ".obewbbbbbbbo.oo",
        ".obcbbbbbbbboobo",
        ".obwwwwwwbbbooo.",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        ".....oo..oo.....",
      ],
      workA: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obewbbbbbbbo.oo",
        ".obcwkwwkbbboobo",
        ".obwwkwwkbbbooo.",
        "..owwkkkksssoo..",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      workB: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obewbbbbbbbo..o",
        ".obcwkawkbbboobo",
        ".obwwkwwkbbbooo.",
        "..owwkkkksssoo..",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      sleep: [
        "................",
        "................",
        "....oooooooo....",
        "..oolllllllloo..",
        ".olbbbbbbbbbbbo.",
        ".obeebbbbbbbbbo.",
        ".obcbbbbbbbbbboo",
        ".obwwwwwwwwsssoo",
        "..oosssssssssso.",
        "...ooooooooooo..",
      ],
      cheer: [
        "....a..oo..a....",
        "...aaoollooaa...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obeebbbbbbbo.oo",
        ".obcbbbbbbbboobo",
        ".obwwwwwwbbbooo.",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        "...oo......oo...",
      ],
      angry: [
        "................",
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obbbssssbbbbboo",
        ".obbbbbbbbbbbobo",
        "..ossssssssssoo.",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      petted: [
        "................",
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obeebbbbbbbo.oo",
        ".obccbbbbbbboobo",
        ".obwwwwwwbbbooo.",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        "....oo....oo....",
      ],
      dragged: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obewbbbbbbbo.oo",
        ".obcbbbbbbbboobo",
        ".obwwwwwwbbbooo.",
        "ooowwwwwwsssoo..",
        "o..oossssssoo.o.",
        "....o......o....",
        "................",
      ],
      approval: [
        ".....oooooo.....",
        "...oolllllloo...",
        "..olbbbbbbbblo..",
        ".obbbbbbbbbbbbo.",
        ".obewbbbbbbbo.oo",
        ".obcbbbbbbbboobo",
        "oobwwwwwwbbbooo.",
        "..owwwwwwsssoo..",
        "...oossssssoo...",
        "....oo....oo....",
      ],
    },
  },
};

export const MICRO_EFFECT_SPRITES: Readonly<Record<MicroEffectKind, MicroEffectSprite>> = {
  heart: {
    width: 5,
    height: 5,
    palette: { r: "#FF5C8A", l: "#FFA6C1", o: "#7A1D3A" },
    matrix: [".r.r.", "rlrrr", "rrrrr", ".rrr.", "..r.."],
  },
  star: {
    width: 5,
    height: 5,
    palette: { y: "#FFE169", w: "#FFFDF0" },
    matrix: ["..y..", "..y..", "yywyy", "..y..", "..y.."],
  },
  flameA: {
    width: 5,
    height: 6,
    palette: { r: "#FF5A36", o: "#FF9F1C", y: "#FFF07C" },
    matrix: ["..r..", ".ror.", ".oyo.", "royor", "rooor", ".rrr."],
  },
  flameB: {
    width: 5,
    height: 6,
    palette: { r: "#FF5A36", o: "#FF9F1C", y: "#FFF07C" },
    matrix: [".r...", "..or.", ".ryo.", "ooyor", ".roor", "..rr."],
  },
  dropletA: {
    width: 5,
    height: 5,
    palette: { b: "#47B5FF", l: "#C4F1FF" },
    matrix: ["b...b", ".b.b.", "..l..", ".l.l.", "b...b"],
  },
  dropletB: {
    width: 5,
    height: 5,
    palette: { b: "#47B5FF", l: "#C4F1FF" },
    matrix: [".b.b.", "l...l", "..b..", "b...b", "....."],
  },
  anger: {
    width: 5,
    height: 5,
    palette: { r: "#FF4D5A", w: "#FFD6DA" },
    matrix: ["r...r", ".r.r.", "..w..", ".r.r.", "r...r"],
  },
  questionSign: {
    width: 7,
    height: 7,
    palette: { o: "#2D2A32", w: "#FFFDF5", a: "#F59E0B" },
    matrix: [".ooooo.", "owaaawo", "owwwawo", "owwaawo", "owwwwwo", "owwawwo", ".ooooo."],
  },
  zzzSmall: {
    width: 4,
    height: 4,
    palette: { z: "#94A3B8" },
    matrix: ["zzzz", "..z.", ".z..", "zzzz"],
  },
  zzzBig: {
    width: 5,
    height: 5,
    palette: { z: "#CBD5E1" },
    matrix: ["zzzzz", "...z.", "..z..", ".z...", "zzzzz"],
  },
  donut: {
    width: 7,
    height: 6,
    palette: { o: "#5C3A21", d: "#E2A66D", p: "#FF85B3", s: "#FFF3A1" },
    matrix: ["..ooo..", ".opspo.", "opp.ppo", "odp.pdo", ".odddo.", "..ooo.."],
  },
  coffee: {
    width: 6,
    height: 7,
    palette: { o: "#3B2820", c: "#FFF7EE", b: "#7C4D34", s: "#CBD5E1" },
    matrix: [".s..s.", "..s...", "ooooo.", "obbbco", "occcco", "occcc.", ".oooo."],
  },
  spark: {
    width: 3,
    height: 3,
    palette: { y: "#FFE169", w: "#FFFFFF" },
    matrix: [".y.", "ywy", ".y."],
  },
};

function drawPixelMatrix(
  ctx: CanvasRenderingContext2D,
  matrix: PixelMatrix,
  palette: PixelPalette,
  originX: number,
  originY: number,
  pixelSize: number,
  flipX = false,
): void {
  const baseX = Math.round(originX);
  const baseY = Math.round(originY);
  const step = Math.max(1, Math.round(pixelSize));

  for (let rowIndex = 0; rowIndex < matrix.length; rowIndex += 1) {
    const row = matrix[rowIndex];
    if (!row) continue;
    const width = row.length;
    for (let colIndex = 0; colIndex < width; colIndex += 1) {
      const code = row[colIndex];
      if (!code || code === ".") continue;
      const color = palette[code];
      if (!color) continue;
      const drawCol = flipX ? width - 1 - colIndex : colIndex;
      ctx.fillStyle = color;
      ctx.fillRect(baseX + drawCol * step, baseY + rowIndex * step, step, step);
    }
  }
}

export function drawPetSprite(
  ctx: CanvasRenderingContext2D,
  petId: PetId,
  pose: PetPose,
  originX: number,
  originY: number,
  pixelSize: number,
  flipX = false,
): void {
  const sheet = PET_SPRITES[petId];
  drawPixelMatrix(ctx, sheet.poses[pose], sheet.palette, originX, originY, pixelSize, flipX);
}

export function drawMicroEffect(
  ctx: CanvasRenderingContext2D,
  kind: MicroEffectKind,
  originX: number,
  originY: number,
  pixelSize: number,
): void {
  const sprite = MICRO_EFFECT_SPRITES[kind];
  drawPixelMatrix(ctx, sprite.matrix, sprite.palette, originX, originY, pixelSize, false);
}

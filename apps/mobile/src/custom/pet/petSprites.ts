export const ALL_PET_IDS = ["fox", "cat", "owl", "penguin"] as const;
export type PetId = (typeof ALL_PET_IDS)[number];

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

export interface PetMeta {
  readonly id: PetId;
  readonly name: string;
  readonly faction: string;
  readonly accentColor: string;
  readonly pokeOneCopy: string;
}

export const PET_METADATA: Readonly<Record<PetId, PetMeta>> = {
  fox: {
    id: "fox",
    name: "小橘狐",
    faction: "Claude",
    accentColor: "#E59866",
    pokeOneCopy: "呜咿？找我呀~",
  },
  cat: {
    id: "cat",
    name: "星光猫",
    faction: "Gemini",
    accentColor: "#947FD6",
    pokeOneCopy: "喵？在叫我吗~",
  },
  owl: {
    id: "owl",
    name: "雪团鸮",
    faction: "Codex / GPT",
    accentColor: "#82ABA0",
    pokeOneCopy: "咕咕？怎么啦~",
  },
  penguin: {
    id: "penguin",
    name: "圆豆企鹅",
    faction: "DeepSeek / 自定义",
    accentColor: "#5B7C99",
    pokeOneCopy: "噗哒！我在呢~",
  },
};

export type MicroEffectKind =
  | "heart"
  | "star"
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

export interface SvgColorPath {
  readonly color: string;
  readonly d: string;
}

const FOX_PALETTE: PixelPalette = {
  b: "#E59866",
  l: "#F3BE92",
  s: "#C06E3F",
  u: "#FFF3E2",
  e: "#1C1613",
  c: "#F2A5B3",
  w: "#FAF6EE",
  a: "#6FB0D6",
  k: "#6E5E53",
  q: "#EAB94F",
};

const CAT_PALETTE: PixelPalette = {
  b: "#947FD6",
  l: "#B9A8EE",
  s: "#6E58B0",
  y: "#F6DF8B",
  e: "#161321",
  c: "#F2A8C9",
  w: "#FAF6EE",
  a: "#72B2E0",
  k: "#6B6475",
  q: "#EAB94F",
};

const OWL_PALETTE: PixelPalette = {
  b: "#EBF4F0",
  l: "#FFFFFF",
  m: "#AEDCCE",
  s: "#82ABA0",
  g: "#ECB84E",
  e: "#1A2128",
  c: "#F2A6B8",
  w: "#FAF6EE",
  a: "#72C4B0",
  k: "#6B7875",
  q: "#EAB94F",
};

const PENGUIN_PALETTE: PixelPalette = {
  b: "#5B7C99",
  l: "#8CA8C0",
  s: "#3F5970",
  u: "#EEF4FA",
  g: "#F0B94D",
  e: "#151D26",
  c: "#F2A6B8",
  w: "#FAF6EE",
  a: "#82C2D9",
  k: "#5E6E7D",
  q: "#EAB94F",
};

export const PET_SPRITES: Readonly<Record<PetId, PetSpriteSheet>> = {
  fox: {
    palette: FOX_PALETTE,
    poses: {
      idle: [
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb...",
        ".bbbebbbbebbb..u",
        ".bbbebbbbebbb.uu",
        ".uubbbuubbbuu.bl",
        "..bbbbuubbbbbbbl",
        "..bbbbbbbbbbbbb.",
        "...b.b....b.b...",
        "...s.s....s.s...",
      ],
      blink: [
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb...",
        ".bbbbbbbbbbbb..u",
        ".bbssbbbbssbb.uu",
        ".uubbbuubbbuu.bl",
        "..bbbbuubbbbbbbl",
        "..bbbbbbbbbbbbb.",
        "...b.b....b.b...",
        "...s.s....s.s...",
      ],
      walkA: [
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb...",
        ".bbbebbbbebbb.u.",
        ".bbbebbbbebbbuu.",
        ".uubbbuubbbuubl.",
        "..bbbbuubbbbbbl.",
        "..bbbbbbbbbbbb..",
        "..b..b...b..b...",
        "..s......s......",
      ],
      walkB: [
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb...",
        ".bbbebbbbebbb..u",
        ".bbbebbbbebbb.uu",
        ".uubbbuubbbuu.bl",
        "..bbbbuubbbbbbbl",
        "..bbbbbbbbbbbbb.",
        "...b..b...b..b..",
        "......s......s..",
      ],
      workA: [
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb...",
        ".bbbebbbbebb...a",
        ".bbbebbbbebb..ak",
        ".uubbbuubbbussww",
        "..bbbbuubbbbwwww",
        "..bbbbbbbbbbwwww",
        "...b.b....b.b...",
        "...s.s....s.s...",
      ],
      workB: [
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb...",
        ".bbbebbbbebb....",
        ".bbbebbbbebb...a",
        ".uubbbuubbbussak",
        "..bbbbuubbbbwwww",
        "..bbbbbbbbbbwkww",
        "...b.b....b.b...",
        "...s.s....s.s...",
      ],
      sleep: [
        "................",
        "................",
        "................",
        "..u........u....",
        ".bbbllllllbbb...",
        ".bbbbbbbbbbbbuu.",
        ".bbbeebbbbeebbbl",
        ".uubbbuubbbuuubl",
        "..bbbbbbbbbbbbb.",
        "..ss.s....s.ss..",
      ],
      cheer: [
        "..u........u..uu",
        "b.bbb....bbb..bl",
        ".bbbbbbbbbbbb.bl",
        ".bbe.ebbe.ebbbl.",
        ".uucbbuubbcuubb.",
        "..bbbbuubbbbbb..",
        "..bbbbbbbbbbb...",
        "..bbbbbbbbbbb...",
        "..b..b....b..b..",
        "................",
      ],
      angry: [
        ".u..........u..u",
        "bbb........bbbuu",
        ".bbsebbbbesbb.bl",
        ".bbbebbbbebbb.bl",
        ".uubbbuubbbuu.bb",
        "..bbbbuubbbbbbb.",
        "..bbbbbbbbbbbb..",
        "..bbbbbbbbbbbb..",
        "..b..b....b..b..",
        "..s..s....s..s..",
      ],
      petted: [
        "................",
        "..u........u....",
        ".bbb......bbb...",
        ".bbblbbbbblbb..u",
        ".bb.e.bb.e.bb.uu",
        ".bbe.ebbe.ebb.bl",
        ".uucbbuubbcuubbl",
        "..bbbbbbbbbbbbb.",
        "..b..b....b..b..",
        "..s..s....s..s..",
      ],
      dragged: [
        "..u........u....",
        "b.bbb....bbb.b..",
        "b.bbebbbbebb.b..",
        "..bbebbbbebb....",
        ".uubbbuubbbuu.bl",
        "..bbbbuubbbbbbbl",
        "..bbbbbbbbbbbbuu",
        "..b..b....b..b..",
        ".s....s..s....s.",
        "................",
      ],
      approval: [
        "..u........u.qqq",
        ".bbb......bbbqeq",
        ".bbblbbbbblbbqqq",
        ".bbbebbbbebbb.k.",
        ".bbbebbbbebbb.k.",
        ".uubbbuubbbuu.k.",
        "..bbbbuubbbbbk..",
        "..bbbbbbbbbbbb..",
        "...b.b....b.b...",
        "...s.s....s.s...",
      ],
    },
  },
  cat: {
    palette: CAT_PALETTE,
    poses: {
      idle: [
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb....",
        ".bbebbbbbebb..ls",
        ".bbebbbbbebb...b",
        ".bbblblblbbb..bb",
        ".bbbbbbbbbbbbb..",
        "..bbbbbbbbb.....",
        "..b.b...b.b.....",
        "..s.s...s.s.....",
      ],
      blink: [
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb....",
        ".bbbbbbbbbbb..ls",
        ".bssbbbbbssb...b",
        ".bbblblblbbb..bb",
        ".bbbbbbbbbbbbb..",
        "..bbbbbbbbb.....",
        "..b.b...b.b.....",
        "..s.s...s.s.....",
      ],
      walkA: [
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb....",
        ".bbebbbbbebb.ls.",
        ".bbebbbbbebb..b.",
        ".bbblblblbbbbbb.",
        ".bbbbbbbbbbbb...",
        "..bbbbbbbbb.....",
        ".b..b..b..b.....",
        ".s.....s........",
      ],
      walkB: [
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb....",
        ".bbebbbbbebb..ls",
        ".bbebbbbbebb...b",
        ".bbblblblbbb..bb",
        ".bbbbbbbbbbbbb..",
        "..bbbbbbbbb.....",
        "..b..b..b..b....",
        ".....s.....s....",
      ],
      workA: [
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb....",
        "..bbebbbbbeb...a",
        "..bbebbbbbeb..ak",
        ".bbblblblbbbssww",
        ".bbbbbbbbbbbwwww",
        "..bbbbbbbbbbwwww",
        "..b.b...b.b.....",
        "..s.s...s.s.....",
      ],
      workB: [
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb....",
        "..bbebbbbbeb....",
        "..bbebbbbbeb...a",
        ".bbblblblbbbssak",
        ".bbbbbbbbbbbwwww",
        "..bbbbbbbbbbwkww",
        "..b.b...b.b.....",
        "..s.s...s.s.....",
      ],
      sleep: [
        "................",
        "................",
        "................",
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbbb...",
        ".bbbeebbbeebbbs.",
        ".bbblblblbbbbbb.",
        "..bbbbbbbbbbbb..",
        "..ss.s...s.ss...",
      ],
      cheer: [
        "..b.......b...ls",
        "b.bcb...bcb....b",
        ".bbbbbybbbbbb.bb",
        ".be.ebbbbe.ebbb.",
        ".bbcblblbcbbbb..",
        ".bbbbbbbbbbbb...",
        "..bbbbbbbbb.....",
        "..bbbbbbbbb.....",
        ".b..b...b..b....",
        "................",
      ],
      angry: [
        ".b.........b...l",
        "bcb.......bcb..b",
        ".bsebbbybbesb..b",
        ".bbebbbbbebb..bb",
        ".bbblblblbbbbbb.",
        ".bbbbbbbbbbbb...",
        "..bbbbbbbbb.....",
        "..bbbbbbbbb.....",
        ".b..b...b..b....",
        ".s..s...s..s....",
      ],
      petted: [
        "................",
        "..b.......b.....",
        ".bcb.....bcb....",
        ".bbbbbybbbbb..ls",
        ".bb.e.bb.e.b...b",
        ".bbe.ebbe.eb..bb",
        ".bbcblblbcbbbb..",
        "..bbbbbbbbbbb...",
        ".b..b...b..b....",
        ".s..s...s..s....",
      ],
      dragged: [
        "..b.......b.....",
        "b.bcb...bcb.b...",
        "b.bbbbybbbb.b...",
        "..bbebbbbebb....",
        "..bbebbbbebb..ls",
        ".bbblblblbbb...b",
        "..bbbbbbbbbb..bb",
        "..b..b..b..b....",
        ".s...s..s...s...",
        "................",
      ],
      approval: [
        "..b.......b..qqq",
        ".bcb.....bcb.qeq",
        ".bbbbbybbbbb.qqq",
        ".bbebbbbbebb..k.",
        ".bbebbbbbebb..k.",
        ".bbblblblbbbb.k.",
        ".bbbbbbbbbbbbk..",
        "..bbbbbbbbb.....",
        "..b.b...b.b.....",
        "..s.s...s.s.....",
      ],
    },
  },
  owl: {
    palette: OWL_PALETTE,
    poses: {
      idle: [
        "...m.......m....",
        "...mbbbbbbbm....",
        "..bbbbbbbbbbb...",
        "..bbbebbbebbb...",
        "..bbbebgbebbb...",
        ".mbblllllllbbm..",
        ".msblslslslbsm..",
        "..mbblllllbbm...",
        "...sbbbbbbbs....",
        ".....gg.gg......",
      ],
      blink: [
        "...m.......m....",
        "...mbbbbbbbm....",
        "..bbbbbbbbbbb...",
        "..bbbbbbbbbbb...",
        "..bbssbgbssbb...",
        ".mbblllllllbbm..",
        ".msblslslslbsm..",
        "..mbblllllbbm...",
        "...sbbbbbbbs....",
        ".....gg.gg......",
      ],
      walkA: [
        "...m.......m....",
        "...mbbbbbbbm....",
        "..bbbbbbbbbbb...",
        "..bbbebbbebbb...",
        "..bbbebgbebbb...",
        "m.bblllllllbb.m.",
        ".msblslslslbsm..",
        "..mbblllllbbm...",
        "...sbbbbbbbs....",
        "....gg...g......",
      ],
      walkB: [
        "...m.......m....",
        "...mbbbbbbbm....",
        "..bbbbbbbbbbb...",
        "..bbbebbbebbb...",
        "..bbbebgbebbb...",
        ".mbblllllllbbm..",
        "m.sblslslslbs.m.",
        "..mbblllllbbm...",
        "...sbbbbbbbs....",
        "......g...gg....",
      ],
      workA: [
        "...m.......m....",
        "...mbbbbbbbm....",
        "..bbbbbbbbbbb...",
        "...bbebbbebb...a",
        "...bbebgbebb..ak",
        ".mbblllllllsssww",
        ".msblslslslbwwww",
        "..mbblllllbbwwww",
        "...sbbbbbbbs....",
        ".....gg.gg......",
      ],
      workB: [
        "...m.......m....",
        "...mbbbbbbbm....",
        "..bbbbbbbbbbb...",
        "...bbebbbebb....",
        "...bbebgbebb...a",
        ".mbblllllllsssak",
        ".msblslslslbwwww",
        "..mbblllllbbwkww",
        "...sbbbbbbbs....",
        ".....gg.gg......",
      ],
      sleep: [
        "................",
        "................",
        "................",
        "...m.......m....",
        "..mmbbbbbbbmm...",
        ".bbbbbbbbbbbbb..",
        ".bbbeebgbbeebbb.",
        ".mbblllllllbbm..",
        "..ssbbbbbbbss...",
        ".....gg.gg......",
      ],
      cheer: [
        "m..m.......m..m.",
        "mm.mbbbbbbbm.mm.",
        ".mbbbbbbbbbbbm..",
        "..bbe.eb.e.ebb..",
        "..bbbcbgbcbbb...",
        "..bblllllllbb...",
        "..bblslslslbb...",
        "...bblllllbb....",
        "....gg...gg.....",
        "................",
      ],
      angry: [
        "..m.........m...",
        "..mmbbbbbbbmm...",
        "..bbsebbbebsbb..",
        "..bbbebgbebbb...",
        "msbblllllllbbsm.",
        "m.bblslslslbb.m.",
        "..mbblllllbbm...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
        "....gg...gg.....",
      ],
      petted: [
        "................",
        "...m.......m....",
        "..mmbbbbbbbmm...",
        "..bbbbbbbbbbb...",
        "..bb.e.b.e.bb...",
        "..bbe.ege.ebb...",
        ".mbcclllllccbm..",
        ".msblslslslbsm..",
        "...sbbbbbbbs....",
        ".....gg.gg......",
      ],
      dragged: [
        "m..m.......m..m.",
        "mm.mbbbbbbbm.mm.",
        "..bbbebbbebbb...",
        "..bbbebgbebbb...",
        "..bblllllllbb...",
        "..bblslslslbb...",
        "...bblllllbb....",
        "....sbbbbbs.....",
        "...g.......g....",
        "................",
      ],
      approval: [
        "...m.......m.qqq",
        "...mbbbbbbbm.qeq",
        "..bbbbbbbbbbbqqq",
        "..bbbebbbebbb.k.",
        "..bbbebgbebbb.k.",
        ".mbblllllllbbmk.",
        ".msblslslslbsk..",
        "..mbblllllbbm...",
        "...sbbbbbbbs....",
        ".....gg.gg......",
      ],
    },
  },
  penguin: {
    palette: PENGUIN_PALETTE,
    poses: {
      idle: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "...bueubueub....",
        "..bbueugueubb...",
        ".sbbuuuuuuubbs..",
        ".sbbuuuuuuubbs..",
        ".ssbuuuuuuubss..",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
      ],
      blink: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "...buuubuuub....",
        "..bbssugussbb...",
        ".sbbuuuuuuubbs..",
        ".sbbuuuuuuubbs..",
        ".ssbuuuuuuubss..",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
      ],
      walkA: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "...bueubueub....",
        "..bbueugueubb...",
        "s.bbuuuuuuubbs..",
        ".sbbuuuuuuubb.s.",
        ".ssbuuuuuuubss..",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "...gg.....g.....",
      ],
      walkB: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "...bueubueub....",
        "..bbueugueubb...",
        ".sbbuuuuuuubb.s.",
        "s.bbuuuuuuubbs..",
        ".ssbuuuuuuubss..",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        ".....g.....gg...",
      ],
      workA: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "....bueubueu...a",
        "...bbueugueu..ak",
        ".sbbuuuuuuubssww",
        ".sbbuuuuuuubwwww",
        ".ssbuuuuuuubwwww",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
      ],
      workB: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "....bueubueu....",
        "...bbueugueu...a",
        ".sbbuuuuuuubssak",
        ".sbbuuuuuuubwwww",
        ".ssbuuuuuuubwkww",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
      ],
      sleep: [
        "................",
        "................",
        "................",
        "....sllllls.....",
        "...bbbbbbbbb....",
        "..bbbuuuuubbb...",
        ".sbbueugueubbs..",
        ".sbbuuuuuuubbs..",
        "..ssbbbbbbbss...",
        "....gg...gg.....",
      ],
      cheer: [
        "s...blllllb...s.",
        "sb.bbbbbbbbb.bs.",
        ".sbbu.e.b.e.ubs.",
        "..bbucugucubb...",
        "..bbuuuuuuubb...",
        "..bbuuuuuuubb...",
        "...buuuuuuub....",
        "...sbbbbbbbs....",
        "...gg.....gg....",
        "................",
      ],
      angry: [
        "....blllllb.....",
        "...bbbbbbbbb....",
        "..bseubbbuesb...",
        "..bbueugueubb...",
        "ssbbuuuuuuubbss.",
        "s.bbuuuuuuubb.s.",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "...gg.....gg....",
        "...gg.....gg....",
      ],
      petted: [
        "................",
        "....blllllb.....",
        "...bbbbbbbbb....",
        "..bb.e.b.e.bb...",
        "..bbe.ege.ebb...",
        ".sbbcuuuuucbbs..",
        ".sbbuuuuuuubbs..",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
      ],
      dragged: [
        "s...blllllb...s.",
        "sb.bbbbbbbbb.bs.",
        "...bueubueub....",
        "..bbueugueubb...",
        "..bbuuuuuuubb...",
        "..bbuuuuuuubb...",
        "...buuuuuuub....",
        "...sbbbbbbbs....",
        "...g.......g....",
        "................",
      ],
      approval: [
        "....blllllb..qqq",
        "...bbbbbbbbb.qeq",
        "...bueubueub.qqq",
        "..bbueugueubb.k.",
        ".sbbuuuuuuubbsk.",
        ".sbbuuuuuuubbk..",
        ".ssbuuuuuuubss..",
        "..bbuuuuuuubb...",
        "...sbbbbbbbs....",
        "....gg...gg.....",
      ],
    },
  },
};

export const MICRO_EFFECT_SPRITES: Readonly<Record<MicroEffectKind, MicroEffectSprite>> = {
  heart: {
    width: 5,
    height: 4,
    palette: { r: "#F06B82", l: "#FFB6C3" },
    matrix: [".r.r.", "rlrrr", ".rrr.", "..r.."],
  },
  star: {
    width: 5,
    height: 5,
    palette: { y: "#F2CF66", w: "#FFF8DB" },
    matrix: ["..y..", "..y..", "yywyy", "..y..", "..y.."],
  },
  dropletA: {
    width: 5,
    height: 4,
    palette: { c: "#82C2D9", w: "#EBF7FC" },
    matrix: ["c...c", ".c.c.", "..w..", "..c.."],
  },
  dropletB: {
    width: 5,
    height: 5,
    palette: { c: "#82C2D9", w: "#EBF7FC" },
    matrix: ["c...c", ".w.w.", "c.c.c", "..w..", "..c.."],
  },
  anger: {
    width: 5,
    height: 5,
    palette: { r: "#E85C5C" },
    matrix: [".r.r.", "rr.rr", ".....", "rr.rr", ".r.r."],
  },
  questionSign: {
    width: 5,
    height: 6,
    palette: { q: "#EAB94F", w: "#FFFDF5", t: "#3B3124" },
    matrix: [".qqq.", "qtttq", "qwwtq", "qwtwq", ".qqq.", "..q.."],
  },
  zzzSmall: {
    width: 4,
    height: 4,
    palette: { z: "#A9B5C9" },
    matrix: ["zzzz", "..z.", ".z..", "zzzz"],
  },
  zzzBig: {
    width: 5,
    height: 5,
    palette: { z: "#C7D2E3" },
    matrix: ["zzzzz", "...z.", "..z..", ".z...", "zzzzz"],
  },
  donut: {
    width: 5,
    height: 5,
    palette: { d: "#D89A64", p: "#EFA0BE", s: "#FFF3B0" },
    matrix: [".ppp.", "ppspp", "pp.pd", "ddddd", ".ddd."],
  },
  coffee: {
    width: 5,
    height: 6,
    palette: { c: "#EAE2D6", b: "#8A5B40", s: "#B8C2D1" },
    matrix: [".s.s.", "s.s..", "ccccc", "cbbbc", "ccccc", ".ccc."],
  },
  spark: {
    width: 3,
    height: 3,
    palette: { y: "#F2CF66", w: "#FFF8DB" },
    matrix: [".y.", "ywy", ".y."],
  },
};

/**
 * Compiles a pixel matrix into run-length merged SVG paths grouped by color.
 * Keeps each sprite down to ~6-10 SVG Path nodes for smooth React Native rendering.
 */
export function compilePixelMatrixToColorPaths(
  matrix: PixelMatrix,
  palette: PixelPalette,
  flipX = false,
): readonly SvgColorPath[] {
  const segmentsByColor = new Map<string, string[]>();

  for (let rowIndex = 0; rowIndex < matrix.length; rowIndex += 1) {
    const row = matrix[rowIndex];
    if (!row) continue;
    const width = row.length;
    let col = 0;
    while (col < width) {
      const sourceCol = flipX ? width - 1 - col : col;
      const code = row[sourceCol];
      if (!code || code === ".") {
        col += 1;
        continue;
      }
      const color = palette[code];
      if (!color) {
        col += 1;
        continue;
      }
      let runEnd = col + 1;
      while (runEnd < width) {
        const nextSourceCol = flipX ? width - 1 - runEnd : runEnd;
        if (row[nextSourceCol] !== code) break;
        runEnd += 1;
      }
      const runLength = runEnd - col;
      let list = segmentsByColor.get(color);
      if (!list) {
        list = [];
        segmentsByColor.set(color, list);
      }
      list.push(`M${col} ${rowIndex}h${runLength}v1h-${runLength}Z`);
      col = runEnd;
    }
  }

  const paths: SvgColorPath[] = [];
  for (const [color, segments] of segmentsByColor) {
    paths.push({ color, d: segments.join("") });
  }
  return Object.freeze(paths);
}

const petSpritePathCache = new Map<string, readonly SvgColorPath[]>();
const microEffectPathCache = new Map<MicroEffectKind, readonly SvgColorPath[]>();

export function getPetSpriteColorPaths(
  petId: PetId,
  pose: PetPose,
  flipX = false,
): readonly SvgColorPath[] {
  const cacheKey = `${petId}:${pose}:${flipX ? "1" : "0"}`;
  const cached = petSpritePathCache.get(cacheKey);
  if (cached) return cached;

  const sheet = PET_SPRITES[petId];
  const compiled = compilePixelMatrixToColorPaths(sheet.poses[pose], sheet.palette, flipX);
  petSpritePathCache.set(cacheKey, compiled);
  return compiled;
}

export function getMicroEffectColorPaths(kind: MicroEffectKind): readonly SvgColorPath[] {
  const cached = microEffectPathCache.get(kind);
  if (cached) return cached;

  const sprite = MICRO_EFFECT_SPRITES[kind];
  const compiled = compilePixelMatrixToColorPaths(sprite.matrix, sprite.palette, false);
  microEffectPathCache.set(kind, compiled);
  return compiled;
}

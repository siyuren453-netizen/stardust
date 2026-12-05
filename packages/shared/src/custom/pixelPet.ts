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
function compilePixelMatrixToColorPaths(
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

export type ActivePetMotionMode = "vivid" | "quiet";
export type PetMotionMode = ActivePetMotionMode | "off";
export type PetSessionActivity = "idle" | "thinking" | "running" | "approval" | "error";
export type PetTreatKind = "donut" | "coffee";

export interface PetPreferences {
  readonly enabled: boolean;
  readonly mode: PetMotionMode;
  readonly lastActiveMode: ActivePetMotionMode;
  readonly enabledPets: readonly PetId[];
}

export const DEFAULT_PET_PREFERENCES: PetPreferences = Object.freeze({
  enabled: true,
  mode: "vivid",
  lastActiveMode: "vivid",
  enabledPets: Object.freeze([...ALL_PET_IDS]),
});

const PET_ID_SET: ReadonlySet<string> = new Set(ALL_PET_IDS);
const LEGACY_PET_ID_MAP: Readonly<Record<string, PetId>> = {
  crab: "fox",
  dragon: "owl",
  whale: "penguin",
};

function normalizePetId(value: unknown): PetId | null {
  if (typeof value !== "string") return null;
  if (PET_ID_SET.has(value)) return value as PetId;
  return LEGACY_PET_ID_MAP[value] ?? null;
}

function normalizeActiveMode(value: unknown): ActivePetMotionMode | null {
  if (value === "vivid" || value === "lively") return "vivid";
  if (value === "quiet") return "quiet";
  return null;
}

function normalizeMotionMode(value: unknown): PetMotionMode | null {
  if (value === "off") return "off";
  return normalizeActiveMode(value);
}

function normalizeEnabledPets(raw: unknown): readonly PetId[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_PET_PREFERENCES.enabledPets;
  }
  const seen = new Set<PetId>();
  const normalized: PetId[] = [];
  for (const entry of raw) {
    const mapped = normalizePetId(entry);
    if (!mapped || seen.has(mapped)) continue;
    seen.add(mapped);
    normalized.push(mapped);
  }
  return normalized.length > 0 ? Object.freeze(normalized) : DEFAULT_PET_PREFERENCES.enabledPets;
}

export function sanitizePetPreferences(raw: unknown): PetPreferences {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_PET_PREFERENCES;
  }
  const record = raw as Record<string, unknown>;
  const mode = normalizeMotionMode(record.mode) ?? DEFAULT_PET_PREFERENCES.mode;
  const storedLastActive = normalizeActiveMode(record.lastActiveMode);
  const lastActiveMode: ActivePetMotionMode =
    mode === "off" ? (storedLastActive ?? DEFAULT_PET_PREFERENCES.lastActiveMode) : mode;

  return Object.freeze({
    enabled: mode !== "off",
    mode,
    lastActiveMode,
    enabledPets: normalizeEnabledPets(record.enabledPets),
  });
}

export function resolvePetFaction(input: {
  readonly provider?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly instanceId?: string | null | undefined;
}): PetId {
  const modelText = (input.model ?? "").toLowerCase();
  const providerText = (input.provider ?? "").toLowerCase();
  const instanceText = (input.instanceId ?? "").toLowerCase();

  if (
    modelText.includes("claude") ||
    modelText.includes("sonnet") ||
    modelText.includes("opus") ||
    modelText.includes("haiku")
  ) {
    return "fox";
  }
  if (
    modelText.includes("gemini") ||
    modelText.includes("antigravity") ||
    modelText.includes("gemma") ||
    modelText.includes("neon") ||
    modelText.includes("carbon") ||
    modelText.includes("hydrogen")
  ) {
    return "cat";
  }
  if (
    modelText.includes("deepseek") ||
    modelText.includes("qwen") ||
    modelText.includes("glm") ||
    modelText.includes("kimi") ||
    modelText.includes("moonshot") ||
    modelText.includes("minimax") ||
    modelText.includes("doubao") ||
    modelText.includes("ollama") ||
    modelText.includes("custom")
  ) {
    return "penguin";
  }
  if (
    modelText.includes("gpt") ||
    modelText.includes("codex") ||
    modelText.includes("astra") ||
    modelText.includes("sol") ||
    /\bo[134](?:[-_.]|$)/.test(modelText)
  ) {
    return "owl";
  }

  const combinedProvider = `${providerText} ${instanceText}`;
  if (combinedProvider.includes("claude")) {
    return "fox";
  }
  if (combinedProvider.includes("antigravity") || combinedProvider.includes("gemini")) {
    return "cat";
  }
  if (
    combinedProvider.includes("deepseek") ||
    combinedProvider.includes("opencode") ||
    combinedProvider.includes("ollama") ||
    combinedProvider.includes("custom") ||
    combinedProvider.includes("pi") ||
    combinedProvider.includes("muse")
  ) {
    return "penguin";
  }
  if (
    combinedProvider.includes("codex") ||
    combinedProvider.includes("openai") ||
    combinedProvider.includes("cursor") ||
    combinedProvider.includes("grok") ||
    combinedProvider.includes("kiro") ||
    combinedProvider.includes("fx") ||
    combinedProvider.includes("devin")
  ) {
    return "owl";
  }

  return "penguin";
}

function resolveOnDutyPetId(faction: PetId, enabledPets: readonly PetId[]): PetId {
  if (enabledPets.includes(faction)) {
    return faction;
  }
  return enabledPets[0] ?? faction;
}

export function derivePetSessionActivity(input: {
  readonly phase?: string | null | undefined;
  readonly isThinking?: boolean | undefined;
  readonly isRunning?: boolean | undefined;
  readonly isStreaming?: boolean | undefined;
  readonly isSendBusy?: boolean | undefined;
  readonly hasPendingApproval?: boolean | undefined;
  readonly hasPendingUserInput?: boolean | undefined;
  readonly hasError?: boolean | undefined;
  readonly latestRunStatus?: string | null | undefined;
}): PetSessionActivity {
  if (input.hasPendingApproval || input.hasPendingUserInput) {
    return "approval";
  }
  if (input.isThinking) {
    return "thinking";
  }
  if (
    input.isRunning ||
    input.isStreaming ||
    input.isSendBusy ||
    input.phase === "running" ||
    input.phase === "connecting"
  ) {
    return "running";
  }
  const runStatus = input.latestRunStatus ?? null;
  const cancelled =
    runStatus === "interrupted" || runStatus === "cancelled" || runStatus === "rolled_back";
  if (!cancelled && (input.hasError || runStatus === "failed")) {
    return "error";
  }
  return "idle";
}

type PetCopyKey =
  | `Pet ${PetId} name`
  | `Bubble poke 1 ${PetId}`
  | "Bubble approval"
  | "Bubble calmed"
  | "Bubble celebrate"
  | "Bubble coffee"
  | "Bubble donut"
  | "Bubble error"
  | "Bubble handoff"
  | "Bubble petted"
  | "Bubble poke 2"
  | "Bubble poke 3"
  | "Bubble poke angry"
  | "Bubble stack"
  | "Bubble stack full";

const PET_PIXEL_SIZE = 2;
export const PET_HEIGHT_PX = PET_SPRITE_HEIGHT * PET_PIXEL_SIZE;
const PET_STAGE_HEIGHT_PX = 122;
export const MAX_STACK_LAYERS = 4;
export const BUBBLE_MAX_WIDTH_PX = 180;

export const IDLE_SLEEP_MS = 45_000;
export const CELEBRATE_DURATION_MS = 2_500;
export const WORKING_BURST_DURATION_MS = 3_500;
export const ATTENTION_BURST_DURATION_MS = 3_200;
export const ERROR_BURST_DURATION_MS = 3_200;
export const STROLL_MAX_DURATION_MS = 2_800;
const VIVID_FRAME_INTERVAL_MS = 62;

const HANDOFF_DURATION_MS = 950;
const POKE_WINDOW_MS = 8_000;
const POKE_REACTION_DURATION_MS = 1_100;
const SULK_DURATION_MS = 18_000;
const SULK_ANIM_DURATION_MS = 2_400;
const DRAG_ANIM_DURATION_MS = 1_200;
const PETTED_DURATION_MS = 1_800;
const TREAT_DURATION_MS = 2_000;
const BUBBLE_DURATION_MS = 2_800;
const BUBBLE_EDGE_PADDING_PX = 8;
const HITBOX_BASE_Z_INDEX = 10;
const IDLE_ACTION_MIN_GAP_MS = 6_000;
const IDLE_ACTION_JITTER_MS = 3_000;

const STAGE_LEFT_PAD_PX = 18;
const STAGE_RIGHT_GEAR_RESERVE_PX = 34;
const STACK_SNAP_DISTANCE_PX = 40;
const STROLL_SPEED_PX_PER_SEC = 28;

type PetReactionKind =
  | "none"
  | "poke1"
  | "poke2"
  | "poke3"
  | "angry"
  | "petted"
  | "donut"
  | "coffee"
  | "handoffIn"
  | "handoffOut"
  | "stacked";

interface PetActorState {
  readonly id: PetId;
  x: number;
  y: number;
  homeX: number;
  targetX: number | null;
  strollUntil: number;
  facing: 1 | -1;
  stackedOnId: PetId | null;
  reaction: PetReactionKind;
  reactionUntil: number;
  reactionAnimUntil: number;
  pokeCount: number;
  lastPokeAt: number;
  blinkUntil: number;
  dragging: boolean;
  dragAnimUntil: number;
}

interface PetParticle {
  readonly kind: MicroEffectKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly bornAt: number;
  readonly expiresAt: number;
  readonly pixelSize: number;
}

export interface PetBubbleState {
  readonly petId: PetId;
  readonly copyKey: PetCopyKey;
  readonly values?: Readonly<Record<string, unknown>> | undefined;
  readonly x: number;
  readonly y: number;
  readonly expiresAt: number;
}

interface PetHitboxRect {
  readonly id: PetId;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly stackLevel: number;
  readonly zIndex: number;
  readonly dragging: boolean;
}

export interface PetEngineSyncInput {
  readonly enabledPets: readonly PetId[];
  readonly factionPetId: PetId;
  readonly sessionActivity: PetSessionActivity;
  readonly threadKey: string;
  readonly latestRunStatus: string | null;
  readonly mode: PetMotionMode;
  readonly reducedMotion: boolean;
  readonly stageWidth: number;
}

export function resolveEffectiveMotionMode(
  mode: PetMotionMode,
  reducedMotion: boolean,
): PetMotionMode {
  if (mode === "off") return "off";
  if (reducedMotion || mode === "quiet") return "quiet";
  return "vivid";
}

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampBubbleX(
  rawX: number,
  stageWidth: number,
  bubbleMaxWidth = BUBBLE_MAX_WIDTH_PX,
): number {
  const safeWidth = Math.max(0, stageWidth);
  const halfSpan = Math.min(bubbleMaxWidth / 2 + BUBBLE_EDGE_PADDING_PX, safeWidth / 2);
  const minX = halfSpan;
  const maxX = Math.max(minX, safeWidth - halfSpan);
  return Math.round(clampNumber(rawX, minX, maxX));
}

function activityBurstDurationMs(activity: PetSessionActivity): number {
  if (activity === "thinking") return 4_000;
  if (activity === "running") return WORKING_BURST_DURATION_MS;
  if (activity === "approval") return ATTENTION_BURST_DURATION_MS;
  if (activity === "error") return ERROR_BURST_DURATION_MS;
  return 0;
}

function petNameCopyKey(petId: PetId): PetCopyKey {
  return `Pet ${petId} name`;
}

function pokeOneCopyKey(petId: PetId): PetCopyKey {
  return `Bubble poke 1 ${petId}`;
}

// Home positions leave the center clear for the composer's centered scroll-to-end button.
const HOME_ANCHOR_RATIOS: Readonly<Record<number, readonly number[]>> = {
  1: [0.22],
  2: [0.2, 0.78],
  3: [0.16, 0.32, 0.78],
  4: [0.14, 0.29, 0.69, 0.84],
};

export const WEB_PET_LAYOUT = {
  stageHeight: PET_STAGE_HEIGHT_PX,
  floor: PET_STAGE_HEIGHT_PX,
  pixelSize: PET_PIXEL_SIZE,
  leftPadding: STAGE_LEFT_PAD_PX,
  rightPadding: STAGE_RIGHT_GEAR_RESERVE_PX,
  bubbleWidth: BUBBLE_MAX_WIDTH_PX,
  homeRatios: HOME_ANCHOR_RATIOS,
  strollSpeed: STROLL_SPEED_PX_PER_SEC,
  strollDuration: STROLL_MAX_DURATION_MS,
  frameInterval: VIVID_FRAME_INTERVAL_MS,
};
export const MOBILE_PET_LAYOUT: typeof WEB_PET_LAYOUT = {
  stageHeight: 68,
  floor: 66,
  pixelSize: 2.5,
  leftPadding: 14,
  rightPadding: 38,
  bubbleWidth: 168,
  homeRatios: { 1: [0.24], 2: [0.22, 0.72], 3: [0.16, 0.44, 0.74], 4: [0.13, 0.34, 0.56, 0.78] },
  strollSpeed: 24,
  strollDuration: 2600,
  frameInterval: 120,
};

export class PixelPetEngine {
  private actors = new Map<PetId, PetActorState>();
  private enabledPets: readonly PetId[] = ALL_PET_IDS;
  private onDutyPetId: PetId = "fox";
  private sessionActivity: PetSessionActivity = "idle";
  private threadKey = "";
  private mode: PetMotionMode = "vivid";
  private reducedMotion = false;
  private stageWidth = 560;

  private lastActivityAt: number;
  private lastTickAt: number;
  private celebrateUntil = 0;
  private activityBurstUntil = 0;
  private nextIdleActionAt = 0;
  private errorCalmed = false;
  private particles: PetParticle[] = [];
  private bubble: PetBubbleState | null = null;
  private seed = 17;
  private initialized = false;
  private lastCheerBurstAt = 0;

  private readonly petWidth: number;
  private readonly petHeight: number;
  private lastThinkingSparkAt = 0;

  private readonly layout: typeof WEB_PET_LAYOUT;

  constructor(initialNow = 0, layout = WEB_PET_LAYOUT) {
    this.layout = layout;
    this.petWidth = PET_SPRITE_WIDTH * layout.pixelSize;
    this.petHeight = PET_SPRITE_HEIGHT * layout.pixelSize;
    this.lastActivityAt = initialNow;
    this.lastTickAt = initialNow;
    this.nextIdleActionAt = initialNow + IDLE_ACTION_MIN_GAP_MS;
  }

  private scheduleNextIdleAction(baseTime: number): void {
    this.nextIdleActionAt =
      baseTime + IDLE_ACTION_MIN_GAP_MS + Math.round(this.nextRand() * IDLE_ACTION_JITTER_MS);
  }

  private nextRand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 0xffffffff;
  }

  private stageMinX(): number {
    return this.layout.leftPadding + this.petWidth / 2;
  }

  private stageMaxX(): number {
    return Math.max(
      this.stageMinX(),
      this.stageWidth - this.layout.rightPadding - this.petWidth / 2,
    );
  }

  private computeHomeX(index: number, count: number): number {
    const ratios = this.layout.homeRatios[count] ?? this.layout.homeRatios[4]!;
    const ratio = ratios[index] ?? 0.2;
    return clampNumber(this.stageWidth * ratio, this.stageMinX(), this.stageMaxX());
  }

  public getEffectiveMode(): PetMotionMode {
    return resolveEffectiveMotionMode(this.mode, this.reducedMotion);
  }

  public getOnDutyPetId(): PetId {
    return this.onDutyPetId;
  }

  public isCelebrating(now: number): boolean {
    return this.celebrateUntil > now;
  }

  public isAsleep(now: number): boolean {
    if (this.sessionActivity !== "idle" || this.celebrateUntil > now) {
      return false;
    }
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.dragging) return false;
      if (actor.reaction !== "none" && actor.reactionUntil > now) return false;
    }
    return now - this.lastActivityAt >= IDLE_SLEEP_MS;
  }

  public getActor(petId: PetId): Readonly<PetActorState> | undefined {
    return this.actors.get(petId);
  }

  public getStackDepth(petId: PetId): number {
    let depth = 1;
    let current = this.actors.get(petId);
    const visited = new Set<PetId>([petId]);
    while (current?.stackedOnId) {
      if (visited.has(current.stackedOnId)) break;
      visited.add(current.stackedOnId);
      const base = this.actors.get(current.stackedOnId);
      if (!base || !this.enabledPets.includes(base.id)) break;
      depth += 1;
      current = base;
    }
    return depth;
  }

  private getTopOfStack(petId: PetId): PetActorState | undefined {
    let current = this.actors.get(petId);
    if (!current) return undefined;
    const visited = new Set<PetId>([current.id]);
    while (true) {
      let above: PetActorState | undefined;
      for (const id of this.enabledPets) {
        const candidate = this.actors.get(id);
        if (candidate && candidate.stackedOnId === current.id && !visited.has(candidate.id)) {
          above = candidate;
          break;
        }
      }
      if (!above) return current;
      visited.add(above.id);
      current = above;
    }
  }

  private hasRider(petId: PetId): boolean {
    for (const id of this.enabledPets) {
      const candidate = this.actors.get(id);
      if (candidate?.stackedOnId === petId) return true;
    }
    return false;
  }

  private syncStackPositions(): void {
    const enabledSet = new Set(this.enabledPets);
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.stackedOnId && !enabledSet.has(actor.stackedOnId)) {
        actor.stackedOnId = null;
      }
    }
    // Sort by depth so bases settle before pets stacked above them.
    const ordered = [...this.enabledPets].sort(
      (left, right) => this.getStackDepth(left) - this.getStackDepth(right),
    );
    const minX = this.stageMinX();
    const maxX = this.stageMaxX();
    for (const id of ordered) {
      const actor = this.actors.get(id);
      if (!actor || actor.dragging) continue;
      if (actor.stackedOnId) {
        const base = this.actors.get(actor.stackedOnId);
        if (base && !base.dragging) {
          actor.x = clampNumber(base.x, minX, maxX);
          actor.y = Math.max(this.petHeight, base.y - (this.petHeight - 2 * this.layout.pixelSize));
          actor.targetX = null;
          actor.strollUntil = 0;
          continue;
        }
        actor.stackedOnId = null;
      }
      actor.x = clampNumber(actor.x, minX, maxX);
      actor.y = this.layout.floor;
    }
  }

  private spawnParticle(
    kind: MicroEffectKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    now: number,
    lifetimeMs: number,
    pixelSize = this.layout.pixelSize,
  ): void {
    if (this.getEffectiveMode() !== "vivid") {
      return;
    }
    if (this.particles.length >= 24) {
      this.particles.shift();
    }
    this.particles.push({
      kind,
      x,
      y,
      vx,
      vy,
      bornAt: now,
      expiresAt: now + lifetimeMs,
      pixelSize,
    });
  }

  private showBubble(
    petId: PetId,
    copyKey: PetCopyKey,
    now: number,
    values?: Readonly<Record<string, unknown>>,
    durationMs = BUBBLE_DURATION_MS,
  ): void {
    const actor = this.actors.get(petId);
    if (!actor) return;
    this.bubble = {
      petId,
      copyKey,
      values,
      x: clampBubbleX(actor.x, this.stageWidth, this.layout.bubbleWidth),
      y: Math.max(18, actor.y - this.petHeight - 6),
      expiresAt: now + durationMs,
    };
  }

  public dismissBubble(): void {
    this.bubble = null;
  }

  public getActiveBubble(now: number): PetBubbleState | null {
    if (!this.bubble || this.bubble.expiresAt <= now) {
      return null;
    }
    const actor = this.actors.get(this.bubble.petId);
    if (!actor || !this.enabledPets.includes(actor.id)) {
      return null;
    }
    return {
      ...this.bubble,
      x: clampBubbleX(actor.x, this.stageWidth, this.layout.bubbleWidth),
      y: Math.max(16, actor.y - this.petHeight - 6),
    };
  }

  private emitCheerParticles(now: number): void {
    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const topY = actor.y - this.petHeight - 4;
      if (id === "owl") {
        this.spawnParticle("spark", actor.x - 10, topY + 2, -12, -24, now, 750);
        this.spawnParticle("star", actor.x + 10, topY + 2, 12, -24, now, 850);
      } else if (id === "penguin") {
        this.spawnParticle("dropletA", actor.x - 4, topY - 4, -12, -30, now, 800);
        this.spawnParticle("dropletB", actor.x + 4, topY - 4, 12, -30, now, 800);
      } else if (id === "cat") {
        this.spawnParticle("star", actor.x - 8, topY - 2, -6, -24, now, 850);
        this.spawnParticle("star", actor.x + 8, topY - 4, 8, -26, now, 900);
      } else {
        this.spawnParticle("heart", actor.x, topY - 3, 0, -24, now, 900);
        this.spawnParticle("spark", actor.x + 9, topY - 2, 8, -20, now, 750);
      }
    }
    this.lastCheerBurstAt = now;
  }

  private startActivityBurst(activity: PetSessionActivity, now: number): void {
    const burstMs = activityBurstDurationMs(activity);
    this.activityBurstUntil =
      burstMs > 0 && this.getEffectiveMode() === "vivid" ? now + burstMs : 0;
  }

  public sync(input: PetEngineSyncInput, now: number): boolean {
    const prevMode = this.getEffectiveMode();
    const prevOnDuty = this.onDutyPetId;
    const prevActivity = this.sessionActivity;
    const prevThreadKey = this.threadKey;
    const prevEnabledKey = this.enabledPets.join(",");

    this.mode = input.mode;
    this.reducedMotion = input.reducedMotion;
    const nextWidth = Math.max(160, Math.round(input.stageWidth));
    const widthChanged = nextWidth !== this.stageWidth;
    this.stageWidth = nextWidth;
    this.enabledPets = input.enabledPets.length > 0 ? input.enabledPets : ALL_PET_IDS;
    this.threadKey = input.threadKey;

    const nextOnDuty = resolveOnDutyPetId(input.factionPetId, this.enabledPets);
    this.onDutyPetId = nextOnDuty;
    this.sessionActivity = input.sessionActivity;

    const count = this.enabledPets.length;
    for (let index = 0; index < count; index += 1) {
      const id = this.enabledPets[index]!;
      const homeX = this.computeHomeX(index, count);
      const existing = this.actors.get(id);
      if (!existing) {
        this.actors.set(id, {
          id,
          x: homeX,
          y: this.layout.floor,
          homeX,
          targetX: null,
          strollUntil: 0,
          facing: index >= Math.ceil(count / 2) ? -1 : 1,
          stackedOnId: null,
          reaction: "none",
          reactionUntil: 0,
          reactionAnimUntil: 0,
          pokeCount: 0,
          lastPokeAt: 0,
          blinkUntil: 0,
          dragging: false,
          dragAnimUntil: 0,
        });
      } else {
        const previousHomeX = existing.homeX;
        existing.homeX = homeX;
        if (widthChanged && !existing.dragging && !existing.stackedOnId) {
          const offset = existing.x - previousHomeX;
          existing.x = clampNumber(homeX + offset, this.stageMinX(), this.stageMaxX());
        }
      }
    }

    this.syncStackPositions();

    const effectiveMode = this.getEffectiveMode();
    if (effectiveMode !== "vivid") {
      this.activityBurstUntil = 0;
      this.particles = [];
      for (const id of this.enabledPets) {
        const actor = this.actors.get(id);
        if (!actor) continue;
        actor.targetX = null;
        actor.strollUntil = 0;
        actor.blinkUntil = 0;
      }
      if (effectiveMode === "off") {
        this.celebrateUntil = 0;
        this.bubble = null;
      }
    }

    const sameThread = this.initialized && prevThreadKey === input.threadKey;

    if (!this.initialized) {
      this.initialized = true;
      this.lastActivityAt = now;
      this.lastTickAt = now;
      this.scheduleNextIdleAction(now);
      this.startActivityBurst(input.sessionActivity, now);
      return true;
    }

    let dirty =
      widthChanged || prevMode !== effectiveMode || prevEnabledKey !== this.enabledPets.join(",");

    if (prevMode !== "vivid" && effectiveMode === "vivid" && input.sessionActivity !== "idle") {
      this.startActivityBurst(input.sessionActivity, now);
    }

    if (prevActivity !== input.sessionActivity) {
      dirty = true;
      this.lastActivityAt = now;
      this.errorCalmed = false;
      this.startActivityBurst(input.sessionActivity, now);

      const finishedCleanly =
        sameThread &&
        (prevActivity === "thinking" ||
          prevActivity === "running" ||
          prevActivity === "approval") &&
        input.sessionActivity === "idle" &&
        input.latestRunStatus !== "failed" &&
        input.latestRunStatus !== "interrupted" &&
        input.latestRunStatus !== "cancelled" &&
        input.latestRunStatus !== "rolled_back";

      if (finishedCleanly) {
        this.celebrateUntil = now + CELEBRATE_DURATION_MS;
        this.scheduleNextIdleAction(this.celebrateUntil);
        this.emitCheerParticles(now);
        this.showBubble(
          this.onDutyPetId,
          "Bubble celebrate",
          now,
          undefined,
          CELEBRATE_DURATION_MS,
        );
      } else if (input.sessionActivity === "approval") {
        this.showBubble(this.onDutyPetId, "Bubble approval", now);
      } else if (input.sessionActivity === "error") {
        this.showBubble(this.onDutyPetId, "Bubble error", now);
      }

      if (input.sessionActivity === "idle" && !finishedCleanly) {
        this.scheduleNextIdleAction(now);
      }
    }

    if (prevOnDuty !== nextOnDuty) {
      dirty = true;
      this.lastActivityAt = now;
      const oldActor = this.actors.get(prevOnDuty);
      const newActor = this.actors.get(nextOnDuty);
      if (oldActor && this.enabledPets.includes(prevOnDuty)) {
        oldActor.reaction = "handoffOut";
        oldActor.reactionUntil = now + HANDOFF_DURATION_MS;
        oldActor.reactionAnimUntil = now + HANDOFF_DURATION_MS;
      }
      if (newActor) {
        newActor.reaction = "handoffIn";
        newActor.reactionUntil = now + HANDOFF_DURATION_MS;
        newActor.reactionAnimUntil = now + HANDOFF_DURATION_MS;
        this.spawnParticle("spark", newActor.x, newActor.y - this.petHeight - 4, 0, -18, now, 750);
        this.showBubble(
          nextOnDuty,
          "Bubble handoff",
          now,
          { nameKey: petNameCopyKey(nextOnDuty) },
          2_200,
        );
      }
      if (
        this.sessionActivity !== "idle" &&
        !(this.sessionActivity === "error" && this.errorCalmed)
      ) {
        this.startActivityBurst(this.sessionActivity, now);
      }
    }

    return dirty;
  }

  public pokePet(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);

    if (this.sessionActivity === "error" && petId === this.onDutyPetId && !this.errorCalmed) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
      actor.reaction = "petted";
      actor.reactionUntil = now + PETTED_DURATION_MS;
      actor.reactionAnimUntil = now + PETTED_DURATION_MS;
      actor.pokeCount = 0;
      this.spawnParticle("heart", actor.x, actor.y - this.petHeight - 4, 0, -22, now, 900);
      this.showBubble(petId, "Bubble calmed", now);
      return;
    }

    const withinWindow = now - actor.lastPokeAt <= POKE_WINDOW_MS;
    const nextCount = withinWindow ? actor.pokeCount + 1 : 1;
    actor.pokeCount = nextCount;
    actor.lastPokeAt = now;

    if (nextCount >= 4) {
      actor.reaction = "angry";
      actor.reactionUntil = now + SULK_DURATION_MS;
      actor.reactionAnimUntil = now + SULK_ANIM_DURATION_MS;
      this.spawnParticle("anger", actor.x + 8, actor.y - this.petHeight - 4, 4, -14, now, 1_100);
      this.showBubble(petId, "Bubble poke angry", now, undefined, 3_200);
      return;
    }

    if (nextCount === 1) {
      actor.reaction = "poke1";
      actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
      actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
      this.spawnParticle(
        petId === "cat" ? "star" : "spark",
        actor.x,
        actor.y - this.petHeight - 4,
        0,
        -20,
        now,
        750,
      );
      this.showBubble(petId, pokeOneCopyKey(petId), now);
      return;
    }

    if (nextCount === 2) {
      actor.reaction = "poke2";
      actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
      actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
      this.spawnParticle(
        petId === "cat" ? "star" : "heart",
        actor.x,
        actor.y - this.petHeight - 4,
        0,
        -22,
        now,
        850,
      );
      this.showBubble(petId, "Bubble poke 2", now);
      return;
    }

    actor.reaction = "poke3";
    actor.reactionUntil = now + POKE_REACTION_DURATION_MS;
    actor.reactionAnimUntil = now + POKE_REACTION_DURATION_MS;
    this.spawnParticle("spark", actor.x - 6, actor.y - this.petHeight - 4, -8, -18, now, 750);
    this.showBubble(petId, "Bubble poke 3", now);
  }

  public petHead(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    const wasUpset =
      actor.reaction === "angry" ||
      (this.sessionActivity === "error" && petId === this.onDutyPetId && !this.errorCalmed);
    if (this.sessionActivity === "error" && petId === this.onDutyPetId) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
    }
    actor.pokeCount = 0;
    actor.reaction = "petted";
    actor.reactionUntil = now + PETTED_DURATION_MS;
    actor.reactionAnimUntil = now + PETTED_DURATION_MS;
    this.spawnParticle("heart", actor.x - 5, actor.y - this.petHeight - 4, -6, -22, now, 1_000);
    this.spawnParticle(
      petId === "cat" ? "star" : "heart",
      actor.x + 6,
      actor.y - this.petHeight - 6,
      6,
      -26,
      now,
      1_100,
    );
    this.showBubble(petId, wasUpset ? "Bubble calmed" : "Bubble petted", now);
  }

  public feedPet(petId: PetId, treat: PetTreatKind, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    const wasAngry = actor.reaction === "angry";
    if (this.sessionActivity === "error" && petId === this.onDutyPetId) {
      this.errorCalmed = true;
      this.activityBurstUntil = 0;
    }
    actor.pokeCount = 0;
    actor.reaction = treat;
    actor.reactionUntil = now + TREAT_DURATION_MS;
    actor.reactionAnimUntil = now + TREAT_DURATION_MS;
    this.spawnParticle(treat, actor.x, actor.y - this.petHeight - 12, 0, -10, now, 1_300);
    this.spawnParticle(
      petId === "cat" ? "star" : "heart",
      actor.x + 10,
      actor.y - this.petHeight - 6,
      8,
      -24,
      now,
      1_000,
    );
    this.showBubble(
      petId,
      wasAngry ? "Bubble calmed" : treat === "donut" ? "Bubble donut" : "Bubble coffee",
      now,
    );
  }

  public startDrag(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !this.enabledPets.includes(petId)) return;
    this.lastActivityAt = now;
    actor.dragging = true;
    actor.dragAnimUntil = now + DRAG_ANIM_DURATION_MS;
    actor.targetX = null;
    actor.strollUntil = 0;
    actor.stackedOnId = null;
    // Detach any pet perched directly above so stacks never float in mid-air.
    for (const id of this.enabledPets) {
      const candidate = this.actors.get(id);
      if (candidate && candidate.stackedOnId === petId) {
        candidate.stackedOnId = null;
      }
    }
    this.syncStackPositions();
  }

  public moveDrag(petId: PetId, stageX: number, stageY: number, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !actor.dragging) return;
    this.lastActivityAt = now;
    actor.x = clampNumber(stageX, this.stageMinX(), this.stageMaxX());
    actor.y = clampNumber(stageY, this.petHeight + 4, this.layout.floor);
  }

  public endDrag(petId: PetId, now: number): void {
    const actor = this.actors.get(petId);
    if (!actor || !actor.dragging) return;
    this.lastActivityAt = now;
    this.scheduleNextIdleAction(now);
    actor.dragging = false;
    actor.dragAnimUntil = 0;

    let nearest: PetActorState | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const id of this.enabledPets) {
      if (id === petId) continue;
      const candidate = this.actors.get(id);
      if (!candidate || candidate.dragging) continue;
      const distance = Math.abs(candidate.x - actor.x);
      if (distance <= STACK_SNAP_DISTANCE_PX && distance < nearestDistance) {
        nearest = candidate;
        nearestDistance = distance;
      }
    }

    if (nearest) {
      const topPet = this.getTopOfStack(nearest.id);
      if (topPet && topPet.id !== petId) {
        const currentDepth = this.getStackDepth(topPet.id);
        if (currentDepth < MAX_STACK_LAYERS) {
          actor.stackedOnId = topPet.id;
          actor.reaction = "stacked";
          actor.reactionUntil = now + 900;
          actor.reactionAnimUntil = now + 900;
          this.syncStackPositions();
          this.spawnParticle("spark", actor.x, actor.y - this.petHeight - 4, 0, -20, now, 750);
          this.showBubble(petId, "Bubble stack", now, { count: currentDepth + 1 }, 2_200);
          return;
        }
        const sideOffset = actor.x >= topPet.x ? this.petWidth + 4 : -(this.petWidth + 4);
        actor.x = clampNumber(topPet.x + sideOffset, this.stageMinX(), this.stageMaxX());
        actor.y = this.layout.floor;
        actor.stackedOnId = null;
        this.showBubble(petId, "Bubble stack full", now, undefined, 2_200);
        return;
      }
    }

    actor.stackedOnId = null;
    actor.y = this.layout.floor;
    actor.x = clampNumber(actor.x, this.stageMinX(), this.stageMaxX());
  }

  public step(now: number): void {
    const dtMs = Math.max(0, Math.min(250, now - this.lastTickAt));
    const dtSec = dtMs / 1000;
    this.lastTickAt = now;

    if (this.activityBurstUntil > 0 && this.activityBurstUntil <= now) {
      this.activityBurstUntil = 0;
    }

    if (this.particles.length > 0) {
      const remaining: PetParticle[] = [];
      for (const particle of this.particles) {
        if (particle.expiresAt <= now) continue;
        particle.x += particle.vx * dtSec;
        particle.y += particle.vy * dtSec;
        remaining.push(particle);
      }
      this.particles = remaining;
    }

    if (this.bubble && this.bubble.expiresAt <= now) {
      this.bubble = null;
    }

    const effectiveMode = this.getEffectiveMode();
    if (
      effectiveMode === "vivid" &&
      this.celebrateUntil > now &&
      now - this.lastCheerBurstAt >= 800
    ) {
      this.emitCheerParticles(now);
    }

    if (
      effectiveMode === "vivid" &&
      this.sessionActivity === "thinking" &&
      this.activityBurstUntil > now &&
      now - this.lastThinkingSparkAt >= 1_200
    ) {
      const onDuty = this.actors.get(this.onDutyPetId);
      if (onDuty) {
        this.spawnParticle("spark", onDuty.x + 7, onDuty.y - this.petHeight - 2, 4, -14, now, 800);
        this.lastThinkingSparkAt = now;
      }
    }

    const asleep = this.isAsleep(now);
    let anyActiveIdleMotion = false;

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;

      if (actor.reaction !== "none" && actor.reactionUntil <= now) {
        actor.reaction = "none";
        actor.reactionAnimUntil = 0;
      }

      if (actor.dragging) continue;

      if (
        effectiveMode !== "vivid" ||
        asleep ||
        this.sessionActivity !== "idle" ||
        this.celebrateUntil > now
      ) {
        actor.targetX = null;
        actor.strollUntil = 0;
        continue;
      }

      if (actor.targetX !== null) {
        if (actor.stackedOnId !== null || this.hasRider(actor.id) || actor.strollUntil <= now) {
          actor.targetX = null;
          actor.strollUntil = 0;
          this.scheduleNextIdleAction(now);
          continue;
        }
        const delta = actor.targetX - actor.x;
        const maxMove = this.layout.strollSpeed * dtSec;
        if (Math.abs(delta) <= Math.max(1, maxMove)) {
          actor.x = actor.targetX;
          actor.targetX = null;
          actor.strollUntil = 0;
          this.scheduleNextIdleAction(now);
        } else {
          actor.facing = delta > 0 ? 1 : -1;
          actor.x = clampNumber(
            actor.x + Math.sign(delta) * maxMove,
            this.stageMinX(),
            this.stageMaxX(),
          );
          anyActiveIdleMotion = true;
        }
        continue;
      }

      if (actor.blinkUntil > now || actor.reactionAnimUntil > now) {
        anyActiveIdleMotion = true;
      }
    }

    if (
      effectiveMode === "vivid" &&
      !asleep &&
      this.sessionActivity === "idle" &&
      this.celebrateUntil <= now &&
      !anyActiveIdleMotion &&
      now >= this.nextIdleActionAt &&
      this.enabledPets.length > 0
    ) {
      const eligible = this.enabledPets
        .map((id) => this.actors.get(id))
        .filter(
          (actor): actor is PetActorState =>
            actor !== undefined && !actor.dragging && actor.reaction === "none",
        );
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(this.nextRand() * eligible.length)]!;
        const roll = this.nextRand();
        if (roll < 0.45 || chosen.stackedOnId !== null || this.hasRider(chosen.id)) {
          chosen.blinkUntil = now + 220;
          this.scheduleNextIdleAction(now + 220);
        } else {
          const roamRadius = Math.min(54, this.stageWidth * 0.12);
          const candidateX = clampNumber(
            chosen.homeX + (this.nextRand() * 2 - 1) * roamRadius,
            this.stageMinX(),
            this.stageMaxX(),
          );
          if (Math.abs(candidateX - chosen.x) >= 10) {
            chosen.targetX = candidateX;
            chosen.strollUntil = now + this.layout.strollDuration;
          } else {
            chosen.blinkUntil = now + 220;
            this.scheduleNextIdleAction(now + 220);
          }
        }
      } else {
        this.scheduleNextIdleAction(now);
      }
    }

    this.syncStackPositions();
  }

  public needsAnimation(now: number): boolean {
    if (this.getEffectiveMode() !== "vivid") {
      return false;
    }

    if (this.celebrateUntil > now || this.particles.length > 0) {
      return true;
    }

    if (this.activityBurstUntil > now) {
      return true;
    }

    if (this.isAsleep(now)) {
      return false;
    }

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.dragging && actor.dragAnimUntil > now) return true;
      if (actor.targetX !== null && actor.strollUntil > now) return true;
      if (actor.blinkUntil > now) return true;
      if (actor.reaction !== "none" && actor.reactionAnimUntil > now) return true;
    }

    return false;
  }

  public nextWakeDelayMs(now: number): number | null {
    const effectiveMode = this.getEffectiveMode();
    if (effectiveMode === "off" || this.needsAnimation(now)) {
      return null;
    }

    let earliest = Number.POSITIVE_INFINITY;
    const consider = (timestamp: number) => {
      if (timestamp > now && timestamp < earliest) {
        earliest = timestamp;
      }
    };

    if (this.bubble) consider(this.bubble.expiresAt);
    if (this.celebrateUntil > now) consider(this.celebrateUntil);
    for (const particle of this.particles) {
      consider(particle.expiresAt);
    }

    const asleep = this.isAsleep(now);
    const sleepAt = this.lastActivityAt + IDLE_SLEEP_MS;

    for (const id of this.enabledPets) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      if (actor.reaction !== "none" && actor.reactionUntil > now) {
        consider(actor.reactionUntil);
      }
    }

    if (effectiveMode === "vivid" && !asleep && this.sessionActivity === "idle") {
      const nextAction = this.nextIdleActionAt > now ? this.nextIdleActionAt : now + 2_500;
      if (nextAction < sleepAt) {
        consider(nextAction);
      }
    }

    if (this.sessionActivity === "idle" && !asleep) {
      consider(sleepAt);
    }

    if (!Number.isFinite(earliest)) {
      return null;
    }
    return Math.max(50, Math.ceil(earliest - now));
  }

  public resolveActorPose(
    actor: Readonly<PetActorState>,
    now: number,
  ): {
    readonly pose: PetPose;
    readonly jumpPx: number;
    readonly showQuestionSign: boolean;
    readonly showAngerMark: boolean;
    readonly showSleepZzz: boolean;
  } {
    const effectiveMode = this.getEffectiveMode();
    const vivid = effectiveMode === "vivid";
    const beat = vivid ? Math.floor(now / 260) : 0;
    const fastBeat = vivid ? Math.floor(now / 150) : 0;
    const burstActive = vivid && this.activityBurstUntil > now;

    if (actor.dragging) {
      return {
        pose: "dragged",
        jumpPx: vivid && actor.dragAnimUntil > now ? (fastBeat % 2 === 0 ? 1 : -1) : 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (actor.reaction === "angry" && actor.reactionUntil > now) {
      return {
        pose: "angry",
        jumpPx: vivid && actor.reactionAnimUntil > now && fastBeat % 4 === 0 ? 1 : 0,
        showQuestionSign: false,
        showAngerMark: true,
        showSleepZzz: false,
      };
    }

    if (
      (actor.reaction === "petted" || actor.reaction === "donut" || actor.reaction === "coffee") &&
      actor.reactionUntil > now
    ) {
      return {
        pose: "petted",
        jumpPx: vivid && actor.reactionAnimUntil > now && beat % 2 === 0 ? 2 : 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (
      (actor.reaction === "poke1" ||
        actor.reaction === "poke2" ||
        actor.reaction === "poke3" ||
        actor.reaction === "handoffIn" ||
        actor.reaction === "handoffOut" ||
        actor.reaction === "stacked") &&
      actor.reactionUntil > now
    ) {
      return {
        pose: actor.reaction === "poke3" ? "approval" : "cheer",
        jumpPx: vivid && actor.reactionAnimUntil > now ? (fastBeat % 2 === 0 ? 4 : 1) : 2,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (this.celebrateUntil > now) {
      return {
        pose: "cheer",
        jumpPx: vivid ? (fastBeat % 2 === 0 ? 5 : 1) : 2,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    const isOnDuty = actor.id === this.onDutyPetId;

    if (this.sessionActivity === "approval" && isOnDuty) {
      return {
        pose: "approval",
        jumpPx: burstActive && beat % 2 === 0 ? 2 : 0,
        showQuestionSign: true,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (this.sessionActivity === "error" && isOnDuty && !this.errorCalmed) {
      return {
        pose: "angry",
        jumpPx: burstActive && fastBeat % 3 === 0 ? 2 : 0,
        showQuestionSign: false,
        showAngerMark: true,
        showSleepZzz: false,
      };
    }

    if (this.sessionActivity === "running" || this.sessionActivity === "thinking") {
      if (isOnDuty) {
        return {
          pose:
            burstActive &&
            Math.floor(now / (this.sessionActivity === "thinking" ? 440 : 260)) % 2 === 1
              ? "workB"
              : "workA",
          jumpPx: 0,
          showQuestionSign: false,
          showAngerMark: false,
          showSleepZzz: false,
        };
      }
      return {
        pose: actor.blinkUntil > now ? "blink" : "idle",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (this.isAsleep(now)) {
      return {
        pose: "sleep",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: true,
      };
    }

    if (actor.targetX !== null && actor.strollUntil > now) {
      return {
        pose: fastBeat % 2 === 0 ? "walkA" : "walkB",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    if (actor.blinkUntil > now) {
      return {
        pose: "blink",
        jumpPx: 0,
        showQuestionSign: false,
        showAngerMark: false,
        showSleepZzz: false,
      };
    }

    return {
      pose: "idle",
      jumpPx: 0,
      showQuestionSign: false,
      showAngerMark: false,
      showSleepZzz: false,
    };
  }

  private getOrderedPetIds(): readonly PetId[] {
    return [...this.enabledPets].sort((left, right) => {
      const a = this.actors.get(left);
      const b = this.actors.get(right);
      if (a?.dragging !== b?.dragging) return a?.dragging ? 1 : -1;
      return this.getStackDepth(left) - this.getStackDepth(right);
    });
  }

  public getHitboxRects(now: number): readonly PetHitboxRect[] {
    const rects: PetHitboxRect[] = [];
    for (const id of this.getOrderedPetIds()) {
      const actor = this.actors.get(id);
      if (!actor) continue;
      const stackLevel = this.getStackDepth(id) - 1;
      rects.push({
        id,
        x: Math.round(actor.x - this.petWidth / 2),
        y: Math.round(actor.y - this.petHeight - this.resolveActorPose(actor, now).jumpPx),
        width: this.petWidth,
        height: this.petHeight,
        stackLevel,
        zIndex: actor.dragging
          ? HITBOX_BASE_Z_INDEX + MAX_STACK_LAYERS + 1
          : HITBOX_BASE_Z_INDEX + stackLevel,
        dragging: actor.dragging,
      });
    }
    return rects;
  }
  public getSnapshot(now: number) {
    const visible = this.getEffectiveMode() !== "off";
    const onDuty = this.actors.get(this.onDutyPetId);
    const actors = (visible ? this.getHitboxRects(now) : []).map((rect) => {
      const actor = this.actors.get(rect.id)!;
      const working = this.sessionActivity === "running" || this.sessionActivity === "thinking";
      return {
        ...rect,
        ...this.resolveActorPose(actor, now),
        flipX:
          working && onDuty && onDuty.id !== actor.id && !actor.dragging
            ? onDuty.x < actor.x
            : actor.facing < 0,
        showThinkingSpark: this.sessionActivity === "thinking" && actor.id === this.onDutyPetId,
      };
    });
    const particles = visible
      ? this.particles
          .filter((particle) => particle.expiresAt > now)
          .map((particle) => ({ ...particle }))
      : [];
    return {
      stageWidth: this.stageWidth,
      stageHeight: this.layout.stageHeight,
      actors,
      particles,
      bubble: visible ? this.getActiveBubble(now) : null,
    };
  }
}

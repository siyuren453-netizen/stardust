import type { PixelMatrix, PixelPalette, SvgColorPath } from "@t3tools/shared/custom/pixel-pet";
export {
  ALL_PET_IDS,
  PET_SPRITE_WIDTH,
  PET_SPRITE_HEIGHT,
  PET_METADATA,
  PET_SPRITES,
  MICRO_EFFECT_SPRITES,
  getPetSpriteColorPaths,
  getMicroEffectColorPaths,
  type PetId,
  type PetPose,
  type PixelMatrix,
  type PixelPalette,
  type PetSpriteSheet,
  type PetMeta,
  type MicroEffectKind,
  type MicroEffectSprite,
  type SvgColorPath,
} from "@t3tools/shared/custom/pixel-pet";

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

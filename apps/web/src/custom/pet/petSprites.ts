import {
  MICRO_EFFECT_SPRITES,
  PET_SPRITES,
  PET_SPRITE_HEIGHT,
  type MicroEffectKind,
  type PetId,
  type PetPose,
  type PixelMatrix,
  type PixelPalette,
} from "@t3tools/shared/custom/pixel-pet";
export {
  MICRO_EFFECT_SPRITES,
  PET_SPRITES,
  PET_SPRITE_HEIGHT,
  PET_SPRITE_WIDTH,
  type MicroEffectKind,
  type PetPose,
} from "@t3tools/shared/custom/pixel-pet";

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
  const baseX = Math.round(originX);
  const baseY = Math.round(originY);
  const step = Math.max(1, Math.round(pixelSize));
  // Soft grounded shadow strip so pets sit naturally on the composer edge.
  if (pose !== "dragged") {
    ctx.fillStyle = "rgba(18, 18, 22, 0.22)";
    ctx.fillRect(baseX + step * 2, baseY + PET_SPRITE_HEIGHT * step - 1, step * 12, 2);
  }
  drawPixelMatrix(ctx, sheet.poses[pose], sheet.palette, baseX, baseY, step, flipX);
}

export function resolvePixelArtDpr(): number {
  if (typeof window === "undefined") return 1;
  return Math.max(1, Math.min(3, Math.ceil(window.devicePixelRatio || 1)));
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

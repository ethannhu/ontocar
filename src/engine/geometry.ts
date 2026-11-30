import type { Area } from './types';

export const covers = (area: Area, x: number, y: number) =>
  x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;

export function subtractArea(source: Area, cutter: Area): Area[] {
  const sx1 = source.x;
  const sy1 = source.y;
  const sx2 = sx1 + source.width;
  const sy2 = sy1 + source.height;
  const ix1 = Math.max(sx1, cutter.x);
  const iy1 = Math.max(sy1, cutter.y);
  const ix2 = Math.min(sx2, cutter.x + cutter.width);
  const iy2 = Math.min(sy2, cutter.y + cutter.height);
  if (ix1 >= ix2 || iy1 >= iy2) return [{ ...source }];
  return [
    { x: sx1, y: sy1, width: sx2 - sx1, height: iy1 - sy1 },
    { x: sx1, y: iy2, width: sx2 - sx1, height: sy2 - iy2 },
    { x: sx1, y: iy1, width: ix1 - sx1, height: iy2 - iy1 },
    { x: ix2, y: iy1, width: sx2 - ix2, height: iy2 - iy1 },
  ].filter((piece) => piece.width > 0 && piece.height > 0);
}

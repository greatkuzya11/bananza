import { W, H, type Point } from './pool';

// The extra space fits the wooden rails, leather pockets and their shadows.
const FRAME_WIDTH = 1120, FRAME_HEIGHT = 616;

export function tableView(width: number, height: number, upright = height > width) {
  const scale = (upright
    ? Math.min(width / FRAME_HEIGHT, height / FRAME_WIDTH)
    : Math.min(width / FRAME_WIDTH, height / FRAME_HEIGHT)) || 1;
  const a = upright ? 0 : scale, b = upright ? -scale : 0;
  const c = upright ? scale : 0, d = upright ? 0 : scale;
  return {
    a, b, c, d, scale, upright, width, height,
    e: (width - a * W - c * H) / 2, f: (height - b * W - d * H) / 2,
  };
}

export type TableView = ReturnType<typeof tableView>;

export function screenPoint(v: TableView, p: Point): Point {
  return { x: v.a * p.x + v.c * p.y + v.e, y: v.b * p.x + v.d * p.y + v.f };
}

// Keep the full touch target on the table while its marker stays over the pocket.
export function pocketTarget(v: TableView, pocket: Point) {
  const { x, y } = screenPoint(v, pocket);
  const size = Math.min(46, v.width, v.height);
  const left = Math.max(0, Math.min(x - size / 2, v.width - size));
  const top = Math.max(0, Math.min(y - size / 2, v.height - size));
  return { left, top, size, markerX: x - left, markerY: y - top };
}

export function worldPoint(v: TableView, x: number, y: number): Point {
  const dx = x - v.e, dy = y - v.f, square = v.scale * v.scale;
  return { x: (v.a * dx + v.b * dy) / square, y: (v.c * dx + v.d * dy) / square };
}

const widePocketNames = ['Верхняя левая', 'Верхняя средняя', 'Верхняя правая', 'Нижняя левая', 'Нижняя средняя', 'Нижняя правая'];
const tallPocketNames = ['Нижняя левая', 'Левая средняя', 'Верхняя левая', 'Нижняя правая', 'Правая средняя', 'Верхняя правая'];
export function pocketName(id: number, upright: boolean) {
  return (upright ? tallPocketNames : widePocketNames)[id] + ' луза';
}

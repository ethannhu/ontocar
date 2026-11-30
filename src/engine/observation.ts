import { BASE_RADIUS, FOG_RADIUS, NIGHT_RADIUS } from './catalog';
import { covers } from './geometry';
import { keyOf, parseKey, type CellEvent, type RegionEvent } from './types';

const pack = (events: CellEvent[]) => events.map((event) => `${event.id}\0${event.event_type}`).sort().join('\n');

export function sensorRadius(position: { x: number; y: number }, known: Map<string, CellEvent[]>) {
  const kinds = new Set((known.get(keyOf(Math.floor(position.x), Math.floor(position.y))) ?? []).map((event) => event.event_type));
  let radius = BASE_RADIUS;
  if (kinds.has('fog')) radius = Math.min(radius, FOG_RADIUS);
  if (kinds.has('night')) radius = Math.min(radius, NIGHT_RADIUS);
  return radius;
}

export function visibleCells(position: { x: number; y: number }, width: number, height: number, radius = BASE_RADIUS) {
  const cells: string[] = [];
  const y0 = Math.max(0, Math.floor(position.y - radius - 0.5));
  const y1 = Math.min(height, Math.ceil(position.y + radius + 0.5));
  const x0 = Math.max(0, Math.floor(position.x - radius - 0.5));
  const x1 = Math.min(width, Math.ceil(position.x + radius + 0.5));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (Math.hypot(x + 0.5 - position.x, y + 0.5 - position.y) <= radius) cells.push(keyOf(x, y));
    }
  }
  return cells;
}

export function observeEvents(
  known: Map<string, CellEvent[]>,
  position: { x: number; y: number },
  width: number,
  height: number,
  active: RegionEvent[],
  radius = BASE_RADIUS,
) {
  let changed = false;
  for (const key of visibleCells(position, width, height, radius)) {
    const [x, y] = parseKey(key);
    const current = active
      .filter((event) => covers(event.area, x, y))
      .map((event) => ({ id: event.id, event_type: event.event_type }))
      .sort((a, b) => a.id.localeCompare(b.id) || a.event_type.localeCompare(b.event_type));
    if (pack(known.get(key) ?? []) !== pack(current)) {
      changed = true;
      if (current.length) known.set(key, current);
      else known.delete(key);
    }
  }
  return changed;
}

export function observedRegionEvents(known: Map<string, CellEvent[]>): RegionEvent[] {
  return [...known.keys()]
    .sort((a, b) => {
      const [ax, ay] = parseKey(a);
      const [bx, by] = parseKey(b);
      return ax - bx || ay - by;
    })
    .flatMap((key) => {
      const [x, y] = parseKey(key);
      return [...(known.get(key) ?? [])]
        .sort((a, b) => a.id.localeCompare(b.id) || a.event_type.localeCompare(b.event_type))
        .map((event) => ({
          id: event.id,
          event_type: event.event_type,
          area: { x, y, width: 1, height: 1 },
        }));
    });
}

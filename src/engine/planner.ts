import { BLOCKED_TERRAIN } from './catalog';
import { keyOf, parseKey, type Assessment, type MapFeature, type Point } from './types';

const TERRAIN_COST: Record<string, number> = {
  asphalt: 1, sidewalk: 1, bridge: 1, tunnel: 1.1, cobble: 1.25, gravel: 1.35,
  soil: 1.5, low_grass: 1.8, moss: 2, snow: 2.6, high_grass: 3, leaves: 2.2,
  forest: 3.2, bush: 4, crops: 4, rail_track: 2, unknown: 2.5, curb: 5,
};
const BLOCKED_FEATURES = new Set(['rock', 'tree_trunk', 'tree_root', 'fence', 'debris']);
const NEIGHBORS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

const octile = (ax: number, ay: number, bx: number, by: number) => {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
};

type Node = { priority: number; serial: number; key: string };

const push = (heap: Node[], item: Node) => {
  heap.push(item);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    const before = heap[parent];
    if (before.priority < item.priority || (before.priority === item.priority && before.serial <= item.serial)) break;
    heap[index] = before;
    index = parent;
  }
  heap[index] = item;
};

const pop = (heap: Node[]) => {
  const top = heap[0];
  const last = heap.pop();
  if (!last || heap.length === 0) return top;
  let index = 0;
  heap[0] = last;
  for (;;) {
    const left = index * 2 + 1;
    const right = left + 1;
    let best = index;
    if (left < heap.length && (heap[left].priority < heap[best].priority || (heap[left].priority === heap[best].priority && heap[left].serial < heap[best].serial))) best = left;
    if (right < heap.length && (heap[right].priority < heap[best].priority || (heap[right].priority === heap[best].priority && heap[right].serial < heap[best].serial))) best = right;
    if (best === index) break;
    [heap[index], heap[best]] = [heap[best], heap[index]];
    index = best;
  }
  return top;
};

export function planPath(
  terrain: string[][],
  features: MapFeature[],
  overrides: Record<string, string>,
  assessments: Map<string, Assessment>,
  start: { x: number; y: number },
  goal: { x: number; y: number },
): Point[] | null {
  const height = terrain.length;
  const width = height ? terrain[0].length : 0;
  if (!width || !height) return null;
  const startCell: [number, number] = [
    Math.max(0, Math.min(width - 1, Math.trunc(start.x))),
    Math.max(0, Math.min(height - 1, Math.trunc(start.y))),
  ];
  const goalCell: [number, number] = [Math.trunc(goal.x), Math.trunc(goal.y)];
  if (goalCell[0] < 0 || goalCell[1] < 0 || goalCell[0] >= width || goalCell[1] >= height) return null;

  const blocked = new Set<string>();
  features.forEach((feature) => {
    if (BLOCKED_FEATURES.has(feature.label)) blocked.add(keyOf(feature.cell[0], feature.cell[1]));
  });
  const startKey = keyOf(startCell[0], startCell[1]);
  const goalKey = keyOf(goalCell[0], goalCell[1]);
  const costAt = (x: number, y: number) => {
    const key = keyOf(x, y);
    const assessment = assessments.get(key);
    if (key !== startKey && (BLOCKED_TERRAIN.has(terrain[y][x]) || overrides[key] === 'obstacle' || blocked.has(key) || assessment?.cost_multiplier == null && assessment)) {
      return null;
    }
    if (key !== startKey && assessment && assessment.cost_multiplier == null) return null;
    let cost = TERRAIN_COST[terrain[y][x]] ?? 2.5;
    if (assessment?.cost_multiplier != null) cost *= assessment.cost_multiplier;
    return cost;
  };
  if (costAt(goalCell[0], goalCell[1]) == null) return null;

  let serial = 0;
  const frontier: Node[] = [];
  push(frontier, { priority: octile(startCell[0], startCell[1], goalCell[0], goalCell[1]), serial: serial += 1, key: startKey });
  const cameFrom = new Map<string, string | null>([[startKey, null]]);
  const costSoFar = new Map<string, number>([[startKey, 0]]);
  let found = false;
  while (frontier.length) {
    const current = pop(frontier);
    if (!current) break;
    if (current.key === goalKey) {
      found = true;
      break;
    }
    const [x, y] = parseKey(current.key);
    for (const [dx, dy] of NEIGHBORS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const terrainCost = costAt(nx, ny);
      if (terrainCost == null) continue;
      const diagonal = dx !== 0 && dy !== 0;
      if (diagonal && (costAt(x + dx, y) == null || costAt(x, y + dy) == null)) continue;
      const nextKey = keyOf(nx, ny);
      const nextCost = (costSoFar.get(current.key) ?? 0) + terrainCost * (diagonal ? Math.SQRT2 : 1);
      if (nextCost >= (costSoFar.get(nextKey) ?? Infinity)) continue;
      cameFrom.set(nextKey, current.key);
      costSoFar.set(nextKey, nextCost);
      push(frontier, { priority: nextCost + octile(nx, ny, goalCell[0], goalCell[1]), serial: serial += 1, key: nextKey });
    }
  }
  if (!found && !cameFrom.has(goalKey)) return null;
  if (!cameFrom.has(goalKey)) return null;

  const cells: [number, number][] = [];
  let cursor: string | null = goalKey;
  while (cursor) {
    cells.push(parseKey(cursor));
    cursor = cameFrom.get(cursor) ?? null;
  }
  cells.reverse();
  const remaining = cells.length > 1 ? cells.slice(1) : cells;
  return remaining.map(([x, y]) => ({ x: x + 0.5, y: y + 0.5 }));
}

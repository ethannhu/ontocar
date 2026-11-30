import { MEMORY_TTL_SECONDS } from './catalog';
import { observedRegionEvents } from './observation';
import { planPath } from './planner';
import { EventReasoner } from './reasoner';
import { keyOf, type Assessment, type CellEvent, type MapFeature, type Point } from './types';

const sameKnown = (a: Map<string, CellEvent[]>, b: Map<string, CellEvent[]>) => {
  if (a.size !== b.size) return false;
  for (const [key, events] of a) {
    const other = b.get(key);
    if (!other || other.length !== events.length) return false;
    for (let index = 0; index < events.length; index += 1) {
      if (events[index].id !== other[index].id || events[index].event_type !== other[index].event_type) return false;
    }
  }
  return true;
};

export class Vehicle {
  x: number;
  y: number;
  heading = 0;
  running = false;
  known = new Map<string, CellEvent[]>();
  lastSeen = new Map<string, number>();
  assessments = new Map<string, Assessment>();

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  get position() {
    return { x: this.x, y: this.y };
  }

  moveToward(target: Point, elapsed: number) {
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.08) return true;
    this.heading = Math.atan2(dy, dx);
    const step = Math.min(distance, 1.2 * elapsed);
    this.x += (dx / distance) * step;
    this.y += (dy / distance) * step;
    return false;
  }

  state() {
    return { x: this.x, y: this.y, heading: this.heading };
  }

  observe(
    observed: Map<string, CellEvent[]>,
    visible: string[],
    terrain: string[][],
    reasoner: EventReasoner,
    simulatorTime: number,
  ) {
    const previous = new Map(this.known);
    visible.forEach((cell) => {
      if (observed.has(cell)) this.lastSeen.set(cell, simulatorTime);
      else this.lastSeen.delete(cell);
    });
    this.known = new Map(observed);
    for (const [cell, seenAt] of this.lastSeen) {
      if (simulatorTime - seenAt >= MEMORY_TTL_SECONDS) {
        this.lastSeen.delete(cell);
        this.known.delete(cell);
      }
    }
    if (sameKnown(this.known, previous)) return false;
    this.assessments = reasoner.assess(terrain, observedRegionEvents(this.known));
    return true;
  }

  planRoute(goal: Point, terrain: string[][], features: MapFeature[], overrides: Record<string, string>) {
    return planPath(terrain, features, overrides, this.assessments, this.position, goal);
  }
}

export const copyKnown = (known: Map<string, CellEvent[]>) => {
  const copy = new Map<string, CellEvent[]>();
  known.forEach((events, key) => copy.set(key, events.map((event) => ({ ...event }))));
  return copy;
};

import { EVENT_BY_ID } from './catalog';
import { covers, subtractArea } from './geometry';
import { observeEvents, observedRegionEvents, sensorRadius, visibleCells } from './observation';
import { explain, EventReasoner } from './reasoner';
import { copyKnown, Vehicle } from './vehicle';
import {
  keyOf, parseKey, type Area, type EventKind, type EventRecord, type MapDocument, type MapFeature, type Point, type RegionEvent,
} from './types';

const EVENT_CODE: Record<EventKind, [string, string]> = {
  rain: ['ENV.RAIN_STARTED', '环境'],
  fog: ['ENV.FOG_HAZE', '环境'],
  snow: ['ENV.SNOW_COVER', '环境'],
  ice: ['ENV.SNOW_ICE', '环境'],
  night: ['ENV.NIGHT', '环境'],
  flood: ['ENV.STANDING_WATER', '环境'],
  collapse: ['HAZARD.COLLAPSE', '安全'],
};

let fallbackUid = 0;
const uid = () => {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  fallbackUid += 1;
  return `event-${Date.now().toString(36)}-${fallbackUid.toString(36)}-${Math.random().toString(36).slice(2)}`;
};
const clock = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });
const sameArea = (a: Area, b: Area) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const follows = (previous: Point[], next: Point[]) => {
  const before = previous.map((point) => `${point.x},${point.y}`);
  const after = next.map((point) => `${point.x},${point.y}`);
  if (!before.length || !after.length) return false;
  const start = before.indexOf(after[0]);
  return start >= 0 && after.every((cell, offset) => before[start + offset] === cell);
};

export class Simulation {
  readonly mapId: string;
  readonly width: number;
  readonly height: number;
  readonly terrain: string[][];
  readonly cells: { x: number; y: number; terrain: string }[];
  readonly features: MapFeature[];
  readonly terrainLegend: MapDocument['terrain_legend'];
  readonly vehicle: Vehicle;
  readonly reasoner: EventReasoner;
  regionEvents: RegionEvent[] = [];
  overrides: Record<string, string> = {};
  waypoints: Point[] = [];
  pathPoints: Point[] = [];
  routeIndex = 0;
  events: EventRecord[] = [];
  simulatorTime = 0;

  constructor(map: MapDocument, ontologyXml: string, start = { x: 7.5, y: 24.5 }) {
    this.reasoner = new EventReasoner(ontologyXml);
    this.mapId = map.map_id || 'field';
    this.width = map.width;
    this.height = map.height;
    this.terrainLegend = map.terrain_legend;
    this.terrain = Array.from({ length: this.height }, (_, y) => (
      Array.from({ length: this.width }, (_, x) => map.terrain?.[y]?.[x] || 'unknown')
    ));
    this.cells = [];
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) this.cells.push({ x, y, terrain: this.terrain[y][x] });
    }
    this.features = (map.features ?? [])
      .filter((feature): feature is { cell: number[]; label: string } => Array.isArray(feature.cell) && Boolean(feature.label))
      .map((feature) => ({ cell: feature.cell, label: feature.label }));
    this.vehicle = new Vehicle(
      Math.min(Math.max(0.5, start.x), Math.max(0.5, this.width - 0.5)),
      Math.min(Math.max(0.5, start.y), Math.max(0.5, this.height - 0.5)),
    );
    this.addEvent('SIM.READY', '系统', `地图 ${this.mapId} 已装好，规则来自 goose_semantic_map_v2.0.owl。`);
  }

  mapView() {
    return {
      mapId: this.mapId,
      cols: this.width,
      rows: this.height,
      cells: this.cells,
      features: this.features,
      terrainLegend: this.terrainLegend ?? {},
    };
  }

  sensing() {
    const radius = sensorRadius(this.vehicle.position, this.vehicle.known);
    const kinds = new Set((this.vehicle.known.get(keyOf(Math.floor(this.vehicle.x), Math.floor(this.vehicle.y))) ?? []).map((event) => event.event_type));
    const fog = kinds.has('fog');
    const night = kinds.has('night');
    const mode = fog && night ? 'both' : fog ? 'fog' : night ? 'night' : 'normal';
    return { radius, mode: mode as 'both' | 'fog' | 'night' | 'normal' };
  }

  tick(dt = 0.1) {
    const previousTime = this.simulatorTime;
    const previousIndex = this.routeIndex;
    const cellBefore = keyOf(Math.floor(this.vehicle.x), Math.floor(this.vehicle.y));
    let moved = false;
    if (this.vehicle.running && this.routeIndex < this.pathPoints.length) {
      if (this.vehicle.moveToward(this.pathPoints[this.routeIndex], dt)) this.routeIndex += 1;
      moved = true;
    }
    this.simulatorTime = previousTime + dt;
    const observed = this.processObservation();
    const cellAfter = keyOf(Math.floor(this.vehicle.x), Math.floor(this.vehicle.y));
    return {
      moved,
      observed,
      pathAdvanced: this.routeIndex !== previousIndex,
      second: Math.floor(this.simulatorTime) !== Math.floor(previousTime),
      sensingChanged: observed || cellBefore !== cellAfter,
    };
  }

  start() {
    this.vehicle.running = true;
  }

  stop() {
    this.vehicle.running = false;
  }

  setGoal(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return { error: '目标出了地图' };
    const candidate = this.vehicle.planRoute({ x, y }, this.terrain, this.features, this.overrides);
    if (!candidate) return { error: '这个点走不过去' };
    this.waypoints = [{ x, y }];
    this.pathPoints = candidate;
    this.routeIndex = 0;
    this.addEvent('NAV.GOAL_SET', '决策', `目标设在 ${x.toFixed(1)}, ${y.toFixed(1)}`);
    return {};
  }

  markObstacle(x: number, y: number) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return { error: '格子出了地图' };
    }
    this.overrides[keyOf(x, y)] = 'obstacle';
    this.addEvent('MAP.OBSTACLE_MARKED', '感知', `把 ${x}, ${y} 标成障碍`, 'user');
    this.replan();
    return {};
  }

  addRegion(eventType: EventKind, area: Area) {
    if (area.x < 0 || area.y < 0 || area.x + area.width > this.width || area.y + area.height > this.height) {
      return { error: '事件范围出了地图' };
    }
    this.regionEvents = [...this.regionEvents, { id: uid(), event_type: eventType, area: { ...area } }];
    const [code, type] = EVENT_CODE[eventType];
    this.addEvent(code, type, `${EVENT_BY_ID[eventType].name}画在 ${area.width}×${area.height} 的范围里`, 'user');
    return {};
  }

  clearRegion(area: Area) {
    let affected = 0;
    const remaining: RegionEvent[] = [];
    this.regionEvents.forEach((event) => {
      const pieces = subtractArea(event.area, area);
      if (pieces.length !== 1 || !sameArea(pieces[0], event.area)) affected += 1;
      pieces.forEach((piece, index) => remaining.push({ ...event, id: index === 0 ? event.id : uid(), area: piece }));
    });
    this.regionEvents = remaining;
    const removed = Object.keys(this.overrides).filter((key) => {
      const [x, y] = parseKey(key);
      return covers(area, x, y);
    });
    removed.forEach((key) => { delete this.overrides[key]; });
    this.overrides = { ...this.overrides };
    this.addEvent('MAP.EVENTS_CLEARED', '系统', `清掉 ${affected} 片事件和 ${removed.length} 个障碍标记`, 'user');
    if (removed.length) this.replan();
    return { removed };
  }

  visiblePath() {
    return this.pathPoints.slice(this.routeIndex);
  }

  assessmentList() {
    return [...this.vehicle.assessments.values()];
  }

  observedRegions() {
    return observedRegionEvents(this.vehicle.known);
  }

  private processObservation() {
    const radius = sensorRadius(this.vehicle.position, this.vehicle.known);
    const visible = visibleCells(this.vehicle.position, this.width, this.height, radius);
    const observations = copyKnown(this.vehicle.known);
    observeEvents(observations, this.vehicle.position, this.width, this.height, this.regionEvents, radius);
    if (!this.vehicle.observe(observations, visible, this.terrain, this.reasoner, this.simulatorTime)) return false;
    const sensing = this.sensing();
    const reasoning = explain({
      assessments: this.vehicle.assessments,
      known: this.vehicle.known,
      position: this.vehicle.position,
      radius: sensing.radius,
    });
    const names = this.knownNames();
    const summary = names
      ? `看到${names}，谨慎 ${reasoning.caution}，禁行 ${reasoning.blocked}`
      : `周围清过一次，谨慎 ${reasoning.caution}，禁行 ${reasoning.blocked}`;
    this.noteObservation(summary, reasoning);
    this.replan();
    return true;
  }

  private noteObservation(text: string, reasoning: EventRecord['reasoning']) {
    const signature = `${(reasoning?.rules ?? []).map((rule) => `${rule.rule}:${rule.decision}`).join('|')}|${reasoning?.radius}`;
    const recentIndex = this.events.findIndex((event) => event.code === 'MAP.EVENT_OBSERVED');
    const recent = recentIndex >= 0 ? this.events[recentIndex] : undefined;
    if (recent && recent.signature === signature) {
      const next = [...this.events];
      next[recentIndex] = { ...recent, text, time: clock(), reasoning };
      this.events = next;
      return;
    }
    const event: EventRecord = {
      id: uid(), code: 'MAP.EVENT_OBSERVED', type: '感知', text, time: clock(), source: 'sim', reasoning, signature,
    };
    this.events = [event, ...this.events].slice(0, 24);
  }

  private knownNames() {
    const kinds = new Set<EventKind>();
    this.vehicle.known.forEach((events) => events.forEach((event) => kinds.add(event.event_type)));
    return [...kinds].map((kind) => EVENT_BY_ID[kind].name).join('、');
  }

  private replan() {
    if (!this.waypoints.length) return;
    const goal = this.waypoints[this.waypoints.length - 1];
    const next = this.vehicle.planRoute(goal, this.terrain, this.features, this.overrides);
    if (!next) {
      if (this.pathPoints.length) {
        this.pathPoints = [];
        this.routeIndex = 0;
        this.addEvent('PLANNER.NO_PATH', '规划', '按现在的判断，目标走不通');
      }
      return;
    }
    const remaining = this.pathPoints.slice(this.routeIndex);
    if (follows(remaining, next)) return;
    this.pathPoints = next;
    this.routeIndex = 0;
    const text = `路线改了，前面还有 ${next.length} 个格点`;
    const recentIndex = this.events.findIndex((event) => event.code !== 'MAP.EVENT_OBSERVED');
    const recent = recentIndex >= 0 ? this.events[recentIndex] : undefined;
    if (recent?.code === 'PLANNER.PATH_REPLANNED') {
      const updated = [...this.events];
      updated[recentIndex] = { ...recent, text, time: clock() };
      this.events = updated;
      return;
    }
    this.addEvent('PLANNER.PATH_REPLANNED', '规划', text);
  }

  private addEvent(code: string, type: string, text: string, source: 'user' | 'sim' = 'sim', reasoning?: EventRecord['reasoning']) {
    this.events = [{ id: uid(), code, type, text, time: clock(), source, reasoning }, ...this.events].slice(0, 24);
  }
}

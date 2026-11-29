import {
  BASE_RADIUS, BLOCKED_TERRAIN, CORE, FLOOD_TERRAIN, ICE_MULTIPLIER, ICE_TERRAIN,
  RAIN_MULTIPLIER, RAIN_TERRAIN, RULE_ORDER, RULES, SNOW_MULTIPLIER,
} from './catalog';
import { assertNavigationOntology } from './ontology';
import { keyOf, type Assessment, type CellEvent, type Reasoning, type RegionEvent, type RuleHit } from './types';

const CAUTION = `${CORE}Caution`;
const BLOCKED = `${CORE}Blocked`;

const touch = (result: Map<string, Assessment>, x: number, y: number) => {
  const key = keyOf(x, y);
  let assessment = result.get(key);
  if (!assessment) {
    assessment = {
      x, y, class: `${CORE}TraversabilityAssessment`, decision: CAUTION, cost_multiplier: 1,
      event_ids: [], rules: [],
    };
    result.set(key, assessment);
  }
  return assessment;
};

const note = (assessment: Assessment, eventId: string, rule: string) => {
  assessment.event_ids.push(eventId);
  if (!assessment.rules.includes(rule)) assessment.rules.push(rule);
};

const caution = (assessment: Assessment, eventId: string, rule: string, multiplier: number) => {
  note(assessment, eventId, rule);
  if (assessment.decision !== BLOCKED) {
    assessment.decision = CAUTION;
    assessment.cost_multiplier = Math.max(assessment.cost_multiplier ?? 1, multiplier);
  }
};

const block = (assessment: Assessment, eventId: string, rule: string) => {
  note(assessment, eventId, rule);
  assessment.decision = BLOCKED;
  assessment.cost_multiplier = null;
};

export class EventReasoner {
  constructor(ontologyXml: string) {
    assertNavigationOntology(ontologyXml);
  }

  assess(terrain: string[][], regionEvents: RegionEvent[]) {
    const height = terrain.length;
    const width = height ? terrain[0].length : 0;
    const result = new Map<string, Assessment>();
    regionEvents.forEach((event) => {
      const kind = event.event_type;
      if (!['rain', 'fog', 'snow', 'ice', 'night', 'flood', 'collapse'].includes(kind)) {
        throw new Error(`不支持的事件：${kind}`);
      }
      const area = event.area;
      for (let y = Math.max(0, area.y); y < Math.min(height, area.y + area.height); y += 1) {
        for (let x = Math.max(0, area.x); x < Math.min(width, area.x + area.width); x += 1) {
          const ground = terrain[y][x];
          if (kind === 'fog' || kind === 'night') continue;
          if (kind === 'rain') {
            if (!RAIN_TERRAIN.has(ground)) continue;
            caution(touch(result, x, y), event.id, 'rain_slows_loose_terrain', RAIN_MULTIPLIER);
          } else if (kind === 'snow') {
            if (BLOCKED_TERRAIN.has(ground)) continue;
            caution(touch(result, x, y), event.id, 'snow_cover_raises_cost', SNOW_MULTIPLIER);
          } else if (kind === 'ice') {
            if (!ICE_TERRAIN.has(ground)) continue;
            caution(touch(result, x, y), event.id, 'ice_slows_hard_surface', ICE_MULTIPLIER);
          } else if (kind === 'flood') {
            if (!FLOOD_TERRAIN.has(ground)) continue;
            block(touch(result, x, y), event.id, 'standing_water_blocks');
          } else {
            block(touch(result, x, y), event.id, 'collapse_blocks');
          }
        }
      }
    });
    return result;
  }
}

const hit = (ruleId: string, cells: number, effect?: string): RuleHit => {
  const { step: _step, ...spec } = RULES[ruleId];
  return { ...spec, cells, effect: effect ?? spec.effect };
};

const cellsOf = (assessments: Map<string, Assessment>, rule: string, blocked: boolean) => {
  let count = 0;
  for (const assessment of assessments.values()) {
    if (!assessment.rules.includes(rule)) continue;
    if (blocked ? assessment.decision === BLOCKED : assessment.decision === CAUTION) count += 1;
  }
  return count;
};

export function explain(input: {
  assessments: Map<string, Assessment>;
  known: Map<string, CellEvent[]>;
  position: { x: number; y: number };
  radius: number;
}): Reasoning {
  const blocked = [...input.assessments.values()].filter((item) => item.decision === BLOCKED).length;
  const caution = [...input.assessments.values()].filter((item) => item.decision === CAUTION).length;
  const vehicleKey = keyOf(Math.floor(input.position.x), Math.floor(input.position.y));
  const here = new Set((input.known.get(vehicleKey) ?? []).map((event) => event.event_type));
  let fogCells = 0;
  let nightCells = 0;
  for (const events of input.known.values()) {
    if (events.some((event) => event.event_type === 'fog')) fogCells += 1;
    if (events.some((event) => event.event_type === 'night')) nightCells += 1;
  }
  const steps: string[] = [];
  const rules: RuleHit[] = [];
  RULE_ORDER.forEach((ruleId) => {
    const spec = RULES[ruleId];
    if (ruleId === 'fog_shortens_vision') {
      if (here.has('fog')) {
        steps.push(`车正站在雾里。fog_haze 不改地表代价，观测半径收到 ${input.radius}。雾外面看过的格子先留着，${60} 秒没再看到就忘掉。`);
        rules.push(hit(ruleId, fogCells, `观测半径 ${input.radius}`));
      } else if (fogCells) {
        steps.push(`已经看过 ${fogCells} 格雾，车还没开进去，观测半径保持 ${BASE_RADIUS}。`);
      }
      return;
    }
    if (ruleId === 'night_shortens_vision') {
      if (here.has('night')) {
        steps.push(`车在夜间区域里。night 属于 time_of_day，不改代价，视线收到 ${input.radius}。和雾叠在一起时取更小的半径。`);
        rules.push(hit(ruleId, nightCells, `观测半径 ${input.radius}`));
      } else if (nightCells) {
        steps.push(`看过 ${nightCells} 格夜间区域，车还在外面，半径不变。`);
      }
      return;
    }
    const count = cellsOf(input.assessments, ruleId, spec.decision === 'Blocked');
    if (!count) return;
    steps.push(spec.step(count));
    rules.push(hit(ruleId, count));
  });
  if (blocked && caution) steps.push('同一格上，禁行盖过谨慎；几种谨慎只保留更大的代价倍数。');
  if (!steps.length) steps.push('这一拍没有改代价，也没有封路。');
  return { steps, rules, assessmentCount: input.assessments.size, blocked, caution, radius: input.radius };
}

export { BLOCKED, CAUTION };

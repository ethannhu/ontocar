import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ATLAS } from './catalog';
import { subtractArea } from './geometry';
import { sensorRadius } from './observation';
import { parseOntology } from './ontology';
import { planPath } from './planner';
import { BLOCKED, CAUTION, EventReasoner } from './reasoner';
import { Simulation } from './simulation';
import { keyOf, type CellEvent } from './types';

const owl = readFileSync(fileURLToPath(new URL('../../goose_semantic_map_v2.0.owl', import.meta.url)), 'utf8');
const reasoner = new EventReasoner(owl);

describe('ontology vocabulary', () => {
  it('keeps the weather and time classes the rules cite', () => {
    const ontology = parseOntology(owl);
    expect(ontology.parents.get(`${ATLAS}fog_haze`)).toContain(`${ATLAS}weather`);
    expect(ontology.parents.get(`${ATLAS}snow_ice`)).toContain(`${ATLAS}weather`);
    expect(ontology.parents.get(`${ATLAS}snow`)).toContain(`${ATLAS}H2O`);
    expect(ontology.parents.get(`${ATLAS}night`)).toContain(`${ATLAS}time_of_day`);
  });
});

describe('event reasoner', () => {
  const strip = [['asphalt', 'soil', 'water']];

  it('slows only loose ground in rain', () => {
    const result = reasoner.assess([['soil', 'asphalt', 'soil'], ['soil', 'asphalt', 'soil'], ['soil', 'asphalt', 'soil']], [
      { id: 'rain-1', event_type: 'rain', area: { x: 0, y: 0, width: 3, height: 3 } },
    ]);
    expect(result.get('0,0')?.decision).toBe(CAUTION);
    expect(result.get('0,0')?.cost_multiplier).toBe(1.8);
    expect(result.has('1,0')).toBe(false);
  });

  it('lets collapse close a corridor that rain only slows', () => {
    const terrain = [['soil', 'soil', 'soil'], ['soil', 'soil', 'soil'], ['soil', 'soil', 'soil']];
    const result = reasoner.assess(terrain, [
      { id: 'rain-1', event_type: 'rain', area: { x: 0, y: 0, width: 3, height: 3 } },
      { id: 'collapse-1', event_type: 'collapse', area: { x: 1, y: 0, width: 1, height: 3 } },
    ]);
    expect(result.get('1,1')?.decision).toBe(BLOCKED);
    expect(result.get('1,1')?.event_ids).toEqual(['rain-1', 'collapse-1']);
    expect(planPath(terrain, [], {}, result, { x: 0.5, y: 1.5 }, { x: 2.5, y: 1.5 })).toBeNull();
  });

  it('treats ice, snow, flood and fog differently', () => {
    const ice = reasoner.assess(strip, [{ id: 'ice-1', event_type: 'ice', area: { x: 0, y: 0, width: 3, height: 1 } }]);
    expect(ice.get('0,0')?.cost_multiplier).toBe(2.7);
    expect(ice.has('1,0')).toBe(false);
    const snow = reasoner.assess(strip, [
      { id: 'rain-1', event_type: 'rain', area: { x: 0, y: 0, width: 3, height: 1 } },
      { id: 'snow-1', event_type: 'snow', area: { x: 0, y: 0, width: 3, height: 1 } },
    ]);
    expect(snow.get('1,0')?.cost_multiplier).toBe(2.05);
    expect(snow.has('2,0')).toBe(false);
    const flood = reasoner.assess(strip, [{ id: 'flood-1', event_type: 'flood', area: { x: 0, y: 0, width: 3, height: 1 } }]);
    expect(flood.get('1,0')?.cost_multiplier).toBeNull();
    expect(flood.has('0,0')).toBe(false);
    expect(reasoner.assess(strip, [{ id: 'fog-1', event_type: 'fog', area: { x: 0, y: 0, width: 3, height: 1 } }]).size).toBe(0);
  });

  it('drops a cleared cell and keeps the rest blocked', () => {
    const events = subtractArea({ x: 0, y: 0, width: 3, height: 3 }, { x: 1, y: 1, width: 1, height: 1 })
      .map((area) => ({ id: 'collapse-1', event_type: 'collapse' as const, area }));
    const terrain = [['soil', 'asphalt', 'soil'], ['soil', 'asphalt', 'soil'], ['soil', 'asphalt', 'soil']];
    const result = reasoner.assess(terrain, events);
    expect(result.has('1,1')).toBe(false);
    expect(result.get('0,0')?.decision).toBe(BLOCKED);
  });
});

describe('planner', () => {
  it('leaves an icy road for the grass beside it', () => {
    const terrain = [
      ['low_grass', 'low_grass', 'low_grass', 'low_grass', 'low_grass'],
      ['asphalt', 'asphalt', 'asphalt', 'asphalt', 'asphalt'],
    ];
    const open = planPath(terrain, [], {}, new Map(), { x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 });
    expect(open?.some((point) => point.y === 1.5)).toBe(true);
    const iced = reasoner.assess(terrain, [{ id: 'ice-1', event_type: 'ice', area: { x: 0, y: 0, width: 5, height: 2 } }]);
    const detour = planPath(terrain, [], {}, iced, { x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 });
    expect(detour?.every((point) => point.y === 0.5)).toBe(true);
  });

  it('routes around flooded soil without leaving the road network', () => {
    const terrain = [
      ['asphalt', 'soil', 'asphalt'],
      ['asphalt', 'asphalt', 'asphalt'],
    ];
    const flood = reasoner.assess(terrain, [{ id: 'flood-1', event_type: 'flood', area: { x: 1, y: 0, width: 1, height: 1 } }]);
    const path = planPath(terrain, [], {}, flood, { x: 0.5, y: 0.5 }, { x: 2.5, y: 0.5 });
    expect(path?.some((point) => point.x === 1.5 && point.y === 1.5)).toBe(true);
  });

  it('does not steer back onto the cell the vehicle already left', () => {
    const route = planPath([['asphalt', 'asphalt', 'asphalt', 'asphalt']], [], {}, new Map(), { x: 1.8, y: 0.5 }, { x: 3.5, y: 0.5 });
    expect(route).toEqual([{ x: 2.5, y: 0.5 }, { x: 3.5, y: 0.5 }]);
  });
});

describe('local simulation', () => {
  const map = {
    map_id: 'tiny',
    width: 8,
    height: 3,
    terrain: [
      ['asphalt', 'asphalt', 'soil', 'soil', 'soil', 'soil', 'soil', 'soil'],
      ['asphalt', 'asphalt', 'soil', 'soil', 'soil', 'soil', 'soil', 'soil'],
      ['asphalt', 'asphalt', 'soil', 'soil', 'soil', 'soil', 'soil', 'soil'],
    ],
  };

  it('shrinks vision inside fog so a distant collapse stays unknown', () => {
    const hidden = new Simulation(map, owl, { x: 1.5, y: 1.5 });
    hidden.addRegion('fog', { x: 0, y: 0, width: 8, height: 3 });
    hidden.addRegion('collapse', { x: 7, y: 1, width: 1, height: 1 });
    hidden.tick(0.1);
    expect(hidden.sensing().radius).toBe(2.2);
    hidden.vehicle.x = 4.5;
    hidden.tick(0.1);
    expect(hidden.vehicle.assessments.has(keyOf(7, 1))).toBe(false);

    const open = new Simulation(map, owl, { x: 1.5, y: 1.5 });
    open.addRegion('collapse', { x: 7, y: 1, width: 1, height: 1 });
    open.tick(0.1);
    open.vehicle.x = 4.5;
    open.tick(0.1);
    expect(open.vehicle.assessments.has(keyOf(7, 1))).toBe(true);
    expect(open.sensing().mode).toBe('normal');
  });

  it('remembers fog beside the vehicle without shrinking yet', () => {
    const known = new Map<string, CellEvent[]>([[keyOf(4, 1), [{ id: 'fog-1', event_type: 'fog' }]]]);
    expect(sensorRadius({ x: 1.5, y: 1.5 }, known)).toBe(5);
    known.set(keyOf(1, 1), [{ id: 'night-1', event_type: 'night' }, { id: 'fog-1', event_type: 'fog' }]);
    expect(sensorRadius({ x: 1.5, y: 1.5 }, known)).toBe(2.2);
  });
});

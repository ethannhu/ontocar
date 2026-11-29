export type EventKind = 'rain' | 'fog' | 'snow' | 'ice' | 'night' | 'flood' | 'collapse';

export type Point = { x: number; y: number };

export type Area = { x: number; y: number; width: number; height: number };

export type RegionEvent = {
  id: string;
  event_type: EventKind;
  area: Area;
};

export type CellEvent = {
  id: string;
  event_type: EventKind;
};

export type Assessment = {
  x: number;
  y: number;
  class: string;
  decision: string;
  cost_multiplier: number | null;
  event_ids: string[];
  rules: string[];
};

export type RuleHit = {
  rule: string;
  title: string;
  owl: string;
  iri: string;
  decision: 'Caution' | 'Blocked' | 'Sensor';
  cells: number;
  effect: string;
};

export type Reasoning = {
  steps: string[];
  rules: RuleHit[];
  assessmentCount: number;
  blocked: number;
  caution: number;
  radius: number;
};

export type EventRecord = {
  id: string;
  code: string;
  type: string;
  text: string;
  time: string;
  source: 'user' | 'sim';
  reasoning?: Reasoning;
  signature?: string;
};

export type MapFeature = { cell: number[]; label: string };

export type TerrainLegendEntry = { label?: string; definition?: string };

export type MapDocument = {
  map_id?: string;
  width: number;
  height: number;
  resolution?: number;
  origin?: number[];
  terrain?: string[][];
  terrain_legend?: Record<string, TerrainLegendEntry>;
  features?: { cell?: number[]; label?: string }[];
};

export const keyOf = (x: number, y: number) => `${x},${y}`;

export const parseKey = (key: string): [number, number] => {
  const comma = key.indexOf(',');
  return [Number(key.slice(0, comma)), Number(key.slice(comma + 1))];
};

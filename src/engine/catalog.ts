import type { EventKind, RuleHit } from './types';

export const CORE = 'https://example.org/goose-semantic-map/core#';
export const ATLAS = 'http://www.semanticweb.org/ATLAS/ontologies/2023/3/v205#';
export const LABEL = 'https://example.org/goose-semantic-map/label#';

export const BASE_RADIUS = 5;
export const FOG_RADIUS = 2.2;
export const NIGHT_RADIUS = 3;
export const MEMORY_TTL_SECONDS = 60;
export const RAIN_MULTIPLIER = 1.8;
export const SNOW_MULTIPLIER = 2.05;
export const ICE_MULTIPLIER = 2.7;

export const RAIN_TERRAIN = new Set(['soil', 'gravel', 'crops', 'high_grass', 'low_grass']);
export const ICE_TERRAIN = new Set(['asphalt', 'sidewalk', 'cobble', 'bridge', 'curb', 'tunnel', 'snow']);
export const FLOOD_TERRAIN = new Set([
  'soil', 'gravel', 'low_grass', 'high_grass', 'crops', 'leaves', 'moss', 'forest', 'bush', 'rail_track',
]);
export const BLOCKED_TERRAIN = new Set(['water', 'rock', 'hedge']);

export type EventTool = {
  id: EventKind;
  name: string;
  owl: string;
  iri: string;
  hint: string;
  stroke: number;
  fill: number;
};

export const EVENT_TOOLS: EventTool[] = [
  {
    id: 'rain',
    name: '下雨',
    owl: 'rain ⊂ weather',
    iri: `${ATLAS}rain`,
    hint: '松散的土、砾石、作物和草变成谨慎，代价 ×1.8。硬路不受这条规则影响。',
    stroke: 0x2f6f8f,
    fill: 0x4ea3c4,
  },
  {
    id: 'fog',
    name: '雾',
    owl: 'fog_haze ⊂ weather',
    iri: `${ATLAS}fog_haze`,
    hint: '雾不改地表代价。车开进雾里之后，观测半径从 5 收到 2.2。',
    stroke: 0x8a8478,
    fill: 0xd5d0c4,
  },
  {
    id: 'snow',
    name: '积雪',
    owl: 'snow ⊂ H2O',
    iri: `${ATLAS}snow`,
    hint: '对齐 label:snow。可通行地表代价 ×2.05。水和岩石本来就过不去。',
    stroke: 0x6d838f,
    fill: 0xf7fbfd,
  },
  {
    id: 'ice',
    name: '结冰',
    owl: 'snow_ice ⊂ weather',
    iri: `${ATLAS}snow_ice`,
    hint: '只拖慢硬化路面和积雪地，代价 ×2.7。土和草不在这条规则里，车可能改走土路。',
    stroke: 0x2f7d8a,
    fill: 0xb7e4ea,
  },
  {
    id: 'night',
    name: '夜间',
    owl: 'night ⊂ time_of_day',
    iri: `${ATLAS}night`,
    hint: '夜间不改代价。车开进这块区域后，观测半径收到 3。和雾叠在一起时取更小的半径。',
    stroke: 0x596387,
    fill: 0x1a2033,
  },
  {
    id: 'flood',
    name: '积水',
    owl: 'water + waterDepthM',
    iri: `${LABEL}water`,
    hint: '假定水深超过平台的 maxWaterDepthM。土、草、作物、林灌和轨道封死，沥青和桥还走得过。',
    stroke: 0x1c6672,
    fill: 0x2f8f9c,
  },
  {
    id: 'collapse',
    name: '垮塌',
    owl: 'Blocked，按 obstacle 处理',
    iri: `${CORE}Blocked`,
    hint: '整片封死，并且压过同一格上的谨慎。本体里没有垮塌类。',
    stroke: 0x8f4632,
    fill: 0xd4845c,
  },
];

export const EVENT_BY_ID: Record<EventKind, EventTool> = Object.fromEntries(
  EVENT_TOOLS.map((tool) => [tool.id, tool]),
) as Record<EventKind, EventTool>;

export const TOOL_HINTS: Record<string, string> = {
  '': '点击设目标，左键拖动平移。车停着也会看周围，画在车旁边，下一拍就会出判断。',
  clear: '擦掉框里的事件和手标障碍。车要再次看见那些格子，记忆才会跟着改。',
  ...Object.fromEntries(EVENT_TOOLS.map((tool) => [tool.id, tool.hint])),
};

type RuleSpec = Omit<RuleHit, 'cells'> & { step: (count: number) => string };

export const RULES: Record<string, RuleSpec> = {
  rain_slows_loose_terrain: {
    rule: 'rain_slows_loose_terrain',
    title: '降雨拖慢松散地表',
    owl: 'ATLAS rain ⊂ weather',
    iri: `${ATLAS}rain`,
    decision: 'Caution',
    effect: 'soil、gravel、crops、high_grass、low_grass ×1.8',
    step: (count) => `降雨是天气类 rain。${count} 格松散地表记为谨慎，代价 ×1.8。硬路不走这条规则。`,
  },
  snow_cover_raises_cost: {
    rule: 'snow_cover_raises_cost',
    title: '积雪抬高地面代价',
    owl: 'ATLAS snow ⊂ H2O，对齐 label snow',
    iri: `${ATLAS}snow`,
    decision: 'Caution',
    effect: '可通行地表 ×2.05',
    step: (count) => `积雪对应 snow，它归在 H2O 下面，也对齐 label:snow。${count} 格可通行地表代价 ×2.05。`,
  },
  ice_slows_hard_surface: {
    rule: 'ice_slows_hard_surface',
    title: '结冰拖慢硬化路面',
    owl: 'ATLAS snow_ice ⊂ weather',
    iri: `${ATLAS}snow_ice`,
    decision: 'Caution',
    effect: 'asphalt、sidewalk、cobble、bridge、curb、tunnel、snow ×2.7',
    step: (count) => `结冰是天气类 snow_ice。${count} 格硬化路面或积雪地代价 ×2.7。土和草不在这条规则里。`,
  },
  standing_water_blocks: {
    rule: 'standing_water_blocks',
    title: '积水封闭低地',
    owl: 'label water，core waterDepthM / maxWaterDepthM',
    iri: `${CORE}waterDepthM`,
    decision: 'Blocked',
    effect: '土、草、作物、落叶、苔藓、林灌、轨道禁行',
    step: (count) => `积水按 label:water 处理，假定水深已经超过平台的 maxWaterDepthM。${count} 格因此禁行。沥青和桥留着。`,
  },
  collapse_blocks: {
    rule: 'collapse_blocks',
    title: '垮塌封闭区域',
    owl: 'core Blocked，按 label obstacle 处理',
    iri: `${CORE}Blocked`,
    decision: 'Blocked',
    effect: '区域内格子不可通行',
    step: (count) => `垮塌把 ${count} 格封死。本体没有这个类，这里按 Blocked 处理，跟障碍一样，并且压过同一格上的谨慎。`,
  },
  fog_shortens_vision: {
    rule: 'fog_shortens_vision',
    title: '雾霾缩短视线',
    owl: 'ATLAS fog_haze ⊂ weather',
    iri: `${ATLAS}fog_haze`,
    decision: 'Sensor',
    effect: `观测半径 ${FOG_RADIUS}`,
    step: () => '',
  },
  night_shortens_vision: {
    rule: 'night_shortens_vision',
    title: '夜间缩短视线',
    owl: 'ATLAS night ⊂ time_of_day',
    iri: `${ATLAS}night`,
    decision: 'Sensor',
    effect: `观测半径 ${NIGHT_RADIUS}`,
    step: () => '',
  },
};

export const RULE_ORDER = [
  'rain_slows_loose_terrain',
  'snow_cover_raises_cost',
  'ice_slows_hard_surface',
  'standing_water_blocks',
  'collapse_blocks',
  'fog_shortens_vision',
  'night_shortens_vision',
];

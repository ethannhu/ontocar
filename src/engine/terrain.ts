export const TERRAIN_STYLE: { id: string; name: string; color: number }[] = [
  { id: 'low_grass', name: '低草', color: 0x334a35 },
  { id: 'high_grass', name: '高草', color: 0x40553a },
  { id: 'bush', name: '灌木', color: 0x293c2d },
  { id: 'hedge', name: '绿篱', color: 0x263829 },
  { id: 'forest', name: '林地', color: 0x24392a },
  { id: 'soil', name: '土壤', color: 0x594934 },
  { id: 'gravel', name: '砾石', color: 0x66624f },
  { id: 'cobble', name: '石铺', color: 0x55564e },
  { id: 'rock', name: '岩石', color: 0x4c5146 },
  { id: 'water', name: '水体', color: 0x28515c },
  { id: 'snow', name: '积雪地', color: 0x87938b },
  { id: 'asphalt', name: '沥青', color: 0x353a38 },
  { id: 'sidewalk', name: '人行道', color: 0x77786d },
  { id: 'bridge', name: '桥', color: 0x786447 },
  { id: 'tunnel', name: '隧道', color: 0x20231f },
  { id: 'curb', name: '路缘', color: 0x9c9176 },
  { id: 'rail_track', name: '轨道', color: 0x474a44 },
  { id: 'crops', name: '作物', color: 0x485936 },
  { id: 'leaves', name: '落叶', color: 0x574735 },
  { id: 'moss', name: '苔藓', color: 0x354b37 },
  { id: 'unknown', name: '未知', color: 0x283129 },
];

export const TERRAIN_COLOR: Record<string, number> = Object.fromEntries(
  TERRAIN_STYLE.map((item) => [item.id, item.color]),
);

export const TERRAIN_NAME: Record<string, string> = Object.fromEntries(
  TERRAIN_STYLE.map((item) => [item.id, item.name]),
);

export const cssColor = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

export const nudge = (color: number) => {
  const channel = (shift: number) => Math.min(255, ((color >> shift) & 255) + 8);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
};

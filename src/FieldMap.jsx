import React, { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import { EVENT_BY_ID } from './engine/catalog';
import { TERRAIN_COLOR, TERRAIN_NAME, nudge } from './engine/terrain';

const tile = 24;

const covers = (event, cell) => {
  const area = event.area;
  return cell.x >= area.x && cell.y >= area.y && cell.x < area.x + area.width && cell.y < area.y + area.height;
};

class FieldScene extends Phaser.Scene {
  constructor(cols, rows) {
    super('field');
    this.cols = cols;
    this.rows = rows;
    this.mapWidth = cols * tile;
    this.mapHeight = rows * tile;
    this.vehicle = { x: 7.5, y: 24.5, heading: 0 };
    this.path = [];
    this.waypoints = [];
    this.running = false;
    this.eventType = '';
    this.onAddWaypoint = () => {};
    this.onRegionSelected = () => {};
    this.onInspect = () => {};
    this.cells = [];
    this.features = [];
    this.panStart = null;
    this.selection = null;
    this.regionEvents = [];
    this.worldRegionEvents = [];
    this.semanticOverrides = {};
    this.assessments = [];
    this.assessmentAt = new Map();
    this.sensorRadius = 5;
    this.sensorMode = 'normal';
    this.terrainLegend = {};
    this.inspectKey = '';
    this.animated = false;
    this.allowMotion = true;
  }

  create() {
    this.allowMotion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.terrainGraphics = this.add.graphics();
    this.worldEventGraphics = this.add.graphics();
    this.eventGraphics = this.add.graphics();
    this.assessmentGraphics = this.add.graphics();
    this.semanticGraphics = this.add.graphics();
    this.routeGraphics = this.add.graphics();
    this.vehicleGraphics = this.add.graphics();
    this.selectionGraphics = this.add.graphics();
    this.input.on('pointerdown', (pointer) => {
      if (pointer.rightButtonDown()) {
        this.panStart = { id: pointer.id, x: pointer.x, y: pointer.y, moved: false, panning: true };
        this.game.canvas.style.cursor = 'grabbing';
        return;
      }
      if (!pointer.leftButtonDown()) return;
      const cell = this.cellAt(this.cameras.main.getWorldPoint(pointer.x, pointer.y));
      if (this.eventType) {
        this.selection = { pointerId: pointer.id, start: cell, end: cell };
        this.renderSelection();
        this.game.canvas.style.cursor = 'crosshair';
        return;
      }
      this.panStart = { id: pointer.id, x: pointer.x, y: pointer.y, moved: false, panning: false };
      this.game.canvas.style.cursor = 'grabbing';
    });
    this.input.on('pointermove', (pointer) => {
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      if (this.selection && this.selection.pointerId === pointer.id && pointer.isDown) {
        this.selection.end = this.cellAt(world);
        this.renderSelection();
      } else {
        const start = this.panStart;
        if (start && start.id === pointer.id && pointer.isDown) {
          const dx = pointer.x - start.x;
          const dy = pointer.y - start.y;
          if (start.moved || Math.hypot(dx, dy) >= 4) {
            start.moved = true;
            const camera = this.cameras.main;
            camera.scrollX -= dx / camera.zoom;
            camera.scrollY -= dy / camera.zoom;
            start.x = pointer.x;
            start.y = pointer.y;
          }
        }
      }
      this.inspect(this.cellAt(world));
    });
    this.input.on('pointerup', (pointer) => {
      if (this.selection && this.selection.pointerId === pointer.id) {
        this.selection.end = this.cellAt(this.cameras.main.getWorldPoint(pointer.x, pointer.y));
        const { start, end } = this.selection;
        const x = Math.min(start.x, end.x);
        const y = Math.min(start.y, end.y);
        this.onRegionSelected({
          event_type: this.eventType,
          x, y,
          width: Math.abs(end.x - start.x) + 1,
          height: Math.abs(end.y - start.y) + 1,
        });
        this.selection = null;
        this.renderSelection();
        this.game.canvas.style.cursor = 'crosshair';
        return;
      }
      const start = this.panStart;
      this.panStart = null;
      this.game.canvas.style.cursor = this.eventType ? 'crosshair' : 'grab';
      if (!start || start.id !== pointer.id || start.moved || start.panning) return;
      const { x, y } = this.cellAt(this.cameras.main.getWorldPoint(pointer.x, pointer.y));
      this.onAddWaypoint({ x, y, action: pointer.event.shiftKey ? 'obstacle' : 'goal' });
    });
    this.input.on('pointerupoutside', () => {
      this.panStart = null;
      this.selection = null;
      this.renderSelection();
      this.game.canvas.style.cursor = this.eventType ? 'crosshair' : 'grab';
    });
    this.input.on('gameout', () => {
      this.inspectKey = '';
      this.onInspect(null);
    });
    this.input.mouse.disableContextMenu();
    this.input.on('wheel', (_pointer, _objects, _dx, dy) => {
      const camera = this.cameras.main;
      camera.setZoom(Phaser.Math.Clamp(camera.zoom * (dy > 0 ? 0.92 : 1.08), 1, 2.6));
    });
    this.renderTerrain();
    this.renderSemantic();
    this.renderWorldEvents();
    this.renderEvents(0);
    this.renderAssessments();
    this.renderRoute();
    this.renderVehicle();
  }

  update(time) {
    if (this.allowMotion && this.animated) this.renderEvents(time);
  }

  cellAt(point) {
    return {
      x: Math.max(0, Math.min(this.cols - 1, Math.floor(point.x / tile))),
      y: Math.max(0, Math.min(this.rows - 1, Math.floor(point.y / tile))),
    };
  }

  inspect(cell) {
    const key = `${cell.x},${cell.y}`;
    if (key === this.inspectKey) return;
    this.inspectKey = key;
    const terrain = this.cells[cell.y * this.cols + cell.x]?.terrain || 'unknown';
    const assessment = this.assessmentAt.get(key);
    const world = this.worldRegionEvents
      .filter((event) => covers(event, cell))
      .map((event) => EVENT_BY_ID[event.event_type]?.name)
      .filter(Boolean);
    let decision = '按地形代价走';
    if (this.semanticOverrides[key] === 'obstacle') decision = '已标成障碍';
    else if (assessment?.decision?.endsWith('Blocked')) decision = '禁行';
    else if (assessment?.decision?.endsWith('Caution')) decision = `谨慎 ×${assessment.cost_multiplier}`;
    const rules = [...new Set(assessment?.rules || [])];
    this.onInspect({
      title: `${TERRAIN_NAME[terrain] || terrain} ${terrain} · ${cell.x}, ${cell.y} · ${decision}${rules.length ? ` · ${rules.join('、')}` : ''}${world.length ? ` · 场上有${world.join('、')}` : ''}`,
      definition: this.terrainLegend?.[terrain]?.definition || '',
    });
  }

  setData(next) {
    const routeChanged = next.waypoints !== this.waypoints || next.path !== this.path;
    const vehicleChanged = next.vehicle !== this.vehicle || next.running !== this.running || next.sensorRadius !== this.sensorRadius || next.sensorMode !== this.sensorMode;
    const eventsChanged = next.regionEvents !== this.regionEvents;
    const worldChanged = next.worldRegionEvents !== this.worldRegionEvents;
    const semanticChanged = next.semanticOverrides !== this.semanticOverrides;
    const assessmentChanged = next.assessments !== this.assessments;
    this.waypoints = next.waypoints;
    this.path = next.path;
    this.vehicle = next.vehicle;
    this.running = next.running;
    this.eventType = next.eventType || '';
    this.regionEvents = next.regionEvents || [];
    this.worldRegionEvents = next.worldRegionEvents || [];
    this.semanticOverrides = next.semanticOverrides || {};
    this.assessments = next.assessments || [];
    this.sensorRadius = next.sensorRadius || 5;
    this.sensorMode = next.sensorMode || 'normal';
    this.terrainLegend = next.terrainLegend || this.terrainLegend;
    this.animated = this.regionEvents.some((event) => event.event_type === 'rain' || event.event_type === 'snow' || event.event_type === 'flood');
    if (assessmentChanged) {
      this.assessmentAt = new Map(this.assessments.map((item) => [`${item.x},${item.y}`, item]));
    }
    const mapChanged = (next.cells && next.cells !== this.cells) || (next.features && next.features !== this.features);
    if (next.cells && next.cells !== this.cells) this.cells = next.cells;
    if (next.features && next.features !== this.features) this.features = next.features;
    if (mapChanged) this.renderTerrain();
    if (worldChanged) this.renderWorldEvents();
    if (eventsChanged) this.renderEvents(this.time?.now || 0);
    if (assessmentChanged) this.renderAssessments();
    if (semanticChanged) this.renderSemantic();
    if (routeChanged || vehicleChanged) this.renderRoute();
    if (vehicleChanged || routeChanged) this.renderVehicle();
  }

  renderTerrain() {
    const g = this.terrainGraphics;
    g.clear();
    g.fillStyle(0x243028, 1).fillRect(0, 0, this.mapWidth, this.mapHeight);
    for (let y = 0; y < this.rows; y += 1) {
      for (let x = 0; x < this.cols; x += 1) {
        const px = x * tile;
        const py = y * tile;
        const type = this.cells[y * this.cols + x]?.terrain || 'unknown';
        const base = TERRAIN_COLOR[type] ?? TERRAIN_COLOR.unknown;
        g.fillStyle((x + y) % 2 ? nudge(base) : base, 1).fillRect(px, py, tile, tile);
        this.drawTerrainMark(g, type, px, py);
      }
    }
    this.features.forEach((feature) => this.drawFeature(g, feature));
  }

  drawTerrainMark(g, type, px, py) {
    if (type === 'low_grass' && (px + py) % 48 === 0) {
      g.fillStyle(0x6d8a4e, 0.8).fillRect(px + 6, py + 8, 2, 5).fillRect(px + 15, py + 14, 2, 4);
    } else if (type === 'high_grass') {
      g.lineStyle(1, 0x74834a, 0.85);
      g.beginPath().moveTo(px + 6, py + 18).lineTo(px + 8, py + 6).moveTo(px + 12, py + 19).lineTo(px + 13, py + 8).moveTo(px + 18, py + 18).lineTo(px + 16, py + 7).strokePath();
    } else if (type === 'forest') {
      g.fillStyle(0x314c38, 1).fillCircle(px + 8, py + 10, 6).fillCircle(px + 16, py + 14, 6);
      g.fillStyle(0x5a3d28, 1).fillRect(px + 11, py + 14, 3, 7);
    } else if (type === 'bush' || type === 'hedge') {
      g.fillStyle(type === 'hedge' ? 0x3d5a40 : 0x466848, 1).fillEllipse(px + 12, py + 13, type === 'hedge' ? 20 : 16, type === 'hedge' ? 9 : 14);
    } else if (type === 'rock') {
      g.fillStyle(0x6e7264, 0.9).fillPoints([{ x: px + 5, y: py + 16 }, { x: px + 8, y: py + 6 }, { x: px + 15, y: py + 4 }, { x: px + 20, y: py + 12 }, { x: px + 16, y: py + 19 }], true);
    } else if (type === 'water') {
      g.lineStyle(1, 0x8fd0d8, 0.55);
      g.beginPath().moveTo(px + 3, py + 8).lineTo(px + 12, py + 8).moveTo(px + 12, py + 16).lineTo(px + 21, py + 16).strokePath();
    } else if (type === 'soil' || type === 'gravel' || type === 'cobble') {
      g.fillStyle(type === 'soil' ? 0x8a704c : 0x8d886f, 0.7);
      g.fillCircle(px + 6, py + 8, 1.2).fillCircle(px + 16, py + 15, 1.4);
    } else if (type === 'bridge') {
      g.lineStyle(1, 0xd7c091, 0.8);
      g.beginPath().moveTo(px + 2, py + 7).lineTo(px + 22, py + 7).moveTo(px + 2, py + 12).lineTo(px + 22, py + 12).moveTo(px + 2, py + 17).lineTo(px + 22, py + 17).strokePath();
    } else if (type === 'asphalt' || type === 'sidewalk') {
      g.lineStyle(1, 0x8d928c, 0.18).beginPath().moveTo(px + 12, py).lineTo(px + 12, py + tile).strokePath();
    } else if (type === 'crops') {
      g.lineStyle(1, 0x8ea35a, 0.8);
      g.beginPath().moveTo(px + 6, py + 2).lineTo(px + 6, py + 22).moveTo(px + 12, py + 2).lineTo(px + 12, py + 22).moveTo(px + 18, py + 2).lineTo(px + 18, py + 22).strokePath();
    } else if (type === 'rail_track') {
      g.lineStyle(2, 0xc4b896, 0.85).beginPath().moveTo(px + 7, py).lineTo(px + 7, py + tile).moveTo(px + 17, py).lineTo(px + 17, py + tile).strokePath();
    }
  }

  drawFeature(g, feature) {
    const [x, y] = feature.cell;
    const px = x * tile;
    const py = y * tile;
    if (feature.label === 'tree_trunk') {
      g.fillStyle(0x6b4b31, 1).fillRect(px + 10, py + 7, 4, 12);
      g.fillStyle(0x3f6244, 1).fillCircle(px + 12, py + 7, 7);
    } else if (feature.label === 'fence') {
      g.lineStyle(2, 0xc2ad86, 1).beginPath().moveTo(px + 3, py + 12).lineTo(px + 21, py + 12).moveTo(px + 7, py + 6).lineTo(px + 7, py + 18).moveTo(px + 17, py + 6).lineTo(px + 17, py + 18).strokePath();
    } else if (feature.label === 'rock') {
      g.fillStyle(0x7b7d6e, 1).fillCircle(px + 12, py + 13, 5);
    } else if (feature.label === 'debris') {
      g.lineStyle(2, 0xc19662, 1).beginPath().moveTo(px + 5, py + 16).lineTo(px + 18, py + 7).moveTo(px + 8, py + 7).lineTo(px + 18, py + 17).strokePath();
    }
  }

  renderWorldEvents() {
    const g = this.worldEventGraphics;
    g.clear();
    this.worldRegionEvents.forEach((event) => {
      const look = EVENT_BY_ID[event.event_type];
      if (!look) return;
      const x = event.area.x * tile;
      const y = event.area.y * tile;
      const width = event.area.width * tile;
      const height = event.area.height * tile;
      g.lineStyle(3, 0x1c1915, 0.45).strokeRect(x + 1.5, y + 1.5, width - 3, height - 3);
      g.lineStyle(1.5, look.stroke, 1).strokeRect(x + 1.5, y + 1.5, width - 3, height - 3);
    });
  }

  renderEvents(time) {
    const g = this.eventGraphics;
    g.clear();
    this.regionEvents.forEach((event) => this.drawObserved(g, event, time));
  }

  drawObserved(g, event, time) {
    const look = EVENT_BY_ID[event.event_type];
    if (!look) return;
    const x = event.area.x * tile;
    const y = event.area.y * tile;
    const width = event.area.width * tile;
    const height = event.area.height * tile;
    const alpha = event.event_type === 'night' ? 0.42 : event.event_type === 'snow' ? 0.34 : 0.24;
    g.fillStyle(look.fill, alpha).fillRect(x, y, width, height);
    if (event.event_type === 'rain') {
      const shift = Math.floor(time / 70) % 12;
      g.lineStyle(1, 0xe7f7fb, 0.75);
      for (let px = x + 4; px < x + width; px += 12) {
        for (let py = y + ((px + shift) % 12); py < y + height; py += 12) {
          g.beginPath().moveTo(px, py).lineTo(px - 2, py + 6).strokePath();
        }
      }
    } else if (event.event_type === 'snow') {
      const drift = Math.floor(time / 90) % 8;
      g.fillStyle(0xffffff, 0.85);
      for (let px = x + 4; px < x + width; px += 10) {
        for (let py = y + ((px + drift) % 8); py < y + height; py += 10) g.fillCircle(px, py, 1.1);
      }
    } else if (event.event_type === 'flood') {
      const wave = Math.sin(time / 380) * 1.4;
      g.lineStyle(1, 0xd7f4f6, 0.45);
      for (let py = y + 6; py < y + height; py += 7) {
        g.beginPath().moveTo(x + 2, py + wave).lineTo(x + width - 2, py - wave).strokePath();
      }
    } else if (event.event_type === 'collapse') {
      g.lineStyle(1, 0x4a2d24, 0.7);
      g.beginPath().moveTo(x + 4, y + height - 5).lineTo(x + width * 0.45, y + 5).lineTo(x + width - 4, y + height * 0.6).strokePath();
    } else if (event.event_type === 'fog') {
      g.fillStyle(0xf7f4ec, 0.18);
      for (let px = x + 3; px < x + width; px += 9) g.fillRect(px, y + 4, 5, height - 8);
    }
  }

  renderAssessments() {
    const g = this.assessmentGraphics;
    g.clear();
    this.assessments.forEach((assessment) => {
      const px = assessment.x * tile;
      const py = assessment.y * tile;
      if (String(assessment.decision).endsWith('Blocked')) {
        g.fillStyle(0x8f3d32, 0.3).fillRect(px, py, tile, tile);
        g.lineStyle(1, 0xf6e4dc, 0.85);
        for (let offset = 6; offset < tile; offset += 6) {
          g.beginPath().moveTo(px + offset, py + 2).lineTo(px + 2, py + offset).strokePath();
        }
      } else if (String(assessment.decision).endsWith('Caution')) {
        g.fillStyle(0xc47a3a, 1).fillRect(px + 1, py + tile - 3, tile - 2, 2);
      }
    });
  }

  renderSemantic() {
    const g = this.semanticGraphics;
    g.clear();
    Object.entries(this.semanticOverrides).forEach(([key, semantic]) => {
      if (semantic !== 'obstacle') return;
      const [x, y] = key.split(',').map(Number);
      g.lineStyle(2, 0xf2efe6, 0.95).beginPath();
      g.moveTo(x * tile + 6, y * tile + 6).lineTo(x * tile + tile - 6, y * tile + tile - 6);
      g.moveTo(x * tile + tile - 6, y * tile + 6).lineTo(x * tile + 6, y * tile + tile - 6);
      g.strokePath();
    });
  }

  renderSelection() {
    const g = this.selectionGraphics;
    g.clear();
    if (!this.selection) return;
    const { start, end } = this.selection;
    const x = Math.min(start.x, end.x) * tile;
    const y = Math.min(start.y, end.y) * tile;
    const width = (Math.abs(start.x - end.x) + 1) * tile;
    const height = (Math.abs(start.y - end.y) + 1) * tile;
    const color = EVENT_BY_ID[this.eventType]?.stroke ?? 0xc4b8a4;
    g.fillStyle(color, 0.18).fillRect(x, y, width, height);
    g.lineStyle(1.5, color, 1).strokeRect(x + 1, y + 1, width - 2, height - 2);
  }

  renderRoute() {
    const g = this.routeGraphics;
    g.clear();
    if (this.path.length) {
      const trace = (width, color, alpha) => {
        g.lineStyle(width, color, alpha);
        g.beginPath();
        g.moveTo(this.vehicle.x * tile, this.vehicle.y * tile);
        this.path.forEach((point) => g.lineTo(point.x * tile, point.y * tile));
        g.strokePath();
      };
      trace(5, 0x1c1915, 0.35);
      trace(2, 0xf3ead7, 0.95);
    }
    this.waypoints.forEach((point) => {
      const x = point.x * tile;
      const y = point.y * tile;
      g.fillStyle(0xf4efe4, 1).fillPoints([{ x, y: y - 8 }, { x: x + 7, y }, { x, y: y + 8 }, { x: x - 7, y }], true);
      g.lineStyle(2, 0x8f3d32, 1).strokePoints([{ x, y: y - 8 }, { x: x + 7, y }, { x, y: y + 8 }, { x: x - 7, y }], true);
    });
  }

  renderVehicle() {
    const g = this.vehicleGraphics;
    g.clear();
    const { x, y, heading = 0 } = this.vehicle;
    const vx = x * tile;
    const vy = y * tile;
    const ring = { fog: 0xd9d3c6, night: 0xb7c0e2, both: 0xe4dfd4, normal: 0xf0e2c4 }[this.sensorMode] || 0xf0e2c4;
    g.lineStyle(1.5, ring, 0.95).strokeCircle(vx, vy, this.sensorRadius * tile);
    g.fillStyle(0x120f0c, 0.28).fillEllipse(vx + 2, vy + 5, 26, 14);
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    const point = (px, py) => ({ x: vx + px * cos - py * sin, y: vy + px * sin + py * cos });
    const body = [point(16, 0), point(-11, 8.5), point(-11, -8.5)];
    g.fillStyle(this.running ? 0xf6f1e6 : 0xc9c1b3, 1).fillPoints(body, true);
    g.lineStyle(1.5, 0x241e18, 1).strokePoints(body, true);
    g.fillStyle(0x243028, 1).fillPoints([point(3, 0), point(-4, 3.5), point(-4, -3.5)], true);
  }
}

function PhaserMap({
  mapData, semanticOverrides, regionEvents, worldRegionEvents, waypoints, path, vehicle,
  running, eventType, sensorRadius, sensorMode, assessments, onAddWaypoint, onRegionSelected, onInspect,
}) {
  const host = useRef(null);
  const game = useRef(null);
  const addHandler = useRef(onAddWaypoint);
  const regionHandler = useRef(onRegionSelected);
  const inspectHandler = useRef(onInspect);
  addHandler.current = onAddWaypoint;
  regionHandler.current = onRegionSelected;
  inspectHandler.current = onInspect;
  useEffect(() => {
    if (!mapData || !host.current) return undefined;
    const scene = new FieldScene(mapData.cols, mapData.rows);
    scene.cells = mapData.cells;
    scene.features = mapData.features || [];
    scene.terrainLegend = mapData.terrainLegend || {};
    scene.regionEvents = regionEvents;
    scene.worldRegionEvents = worldRegionEvents;
    scene.semanticOverrides = semanticOverrides;
    scene.assessments = assessments;
    scene.assessmentAt = new Map((assessments || []).map((item) => [`${item.x},${item.y}`, item]));
    scene.sensorRadius = sensorRadius || 5;
    scene.sensorMode = sensorMode || 'normal';
    scene.waypoints = waypoints;
    scene.path = path;
    scene.vehicle = vehicle;
    scene.running = running;
    scene.eventType = eventType || '';
    scene.onAddWaypoint = (point) => addHandler.current(point);
    scene.onRegionSelected = (area) => regionHandler.current(area);
    scene.onInspect = (info) => inspectHandler.current(info);
    game.current = new Phaser.Game({
      type: Phaser.CANVAS,
      parent: host.current,
      width: mapData.cols * tile,
      height: mapData.rows * tile,
      backgroundColor: '#243028',
      antialias: true,
      roundPixels: true,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      input: { mouse: { preventDefaultWheel: true } },
      scene,
    });
    return () => { game.current?.destroy(true); game.current = null; };
  }, [mapData]);
  useEffect(() => {
    const scene = game.current?.scene.getScene('field');
    if (!scene?.scene.isActive()) return;
    scene.setData({
      waypoints, path, vehicle, running, eventType, cells: mapData?.cells, features: mapData?.features,
      regionEvents, worldRegionEvents, semanticOverrides, assessments, sensorRadius, sensorMode,
      terrainLegend: mapData?.terrainLegend,
    });
    if (game.current?.canvas) game.current.canvas.style.cursor = eventType ? 'crosshair' : 'grab';
  }, [waypoints, path, vehicle, running, eventType, mapData, regionEvents, worldRegionEvents, semanticOverrides, assessments, sensorRadius, sensorMode]);
  return <div className="phaser-host" ref={host} />;
}

export default PhaserMap;

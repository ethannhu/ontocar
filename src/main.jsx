import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Phaser from 'phaser';
import './style.css';

const tile = 24;
const terrainColors = {
  unknown: 0x283129, low_grass: 0x334a35, high_grass: 0x40553a,
  bush: 0x293c2d, hedge: 0x263829, forest: 0x24392a,
  soil: 0x594934, gravel: 0x66624f, cobble: 0x55564e,
  rock: 0x4c5146, water: 0x28515c, snow: 0x87938b,
  asphalt: 0x353a38, sidewalk: 0x77786d, bridge: 0x786447,
  tunnel: 0x20231f, curb: 0x9c9176, rail_track: 0x474a44,
  crops: 0x485936, leaves: 0x574735, moss: 0x354b37,
};

class FieldScene extends Phaser.Scene {
  constructor(cols, rows) {
    super('field');
    this.cols = cols;
    this.rows = rows;
    this.mapWidth = cols * tile;
    this.mapHeight = rows * tile;
    this.vehicle = { x: 7.5, y: 24.5, angle: 0 };
    this.path = [];
    this.waypoints = [];
    this.enabled = true;
    this.eventType = '';
    this.onAddWaypoint = () => {};
    this.onRegionSelected = () => {};
    this.cells = [];
    this.features = [];
    this.panStart = null;
    this.selection = null;
    this.regionEvents = [];
    this.semanticOverrides = {};
    this.observationRadius = 5;
  }
  create() {
    this.graphics = this.add.graphics();
    this.semanticGraphics = this.add.graphics();
    this.eventGraphics = this.add.graphics();
    this.routeGraphics = this.add.graphics();
    this.selectionGraphics = this.add.graphics();
    this.vehicleGraphics = this.add.graphics();
    this.input.on('pointerdown', (pointer) => {
      if (pointer.rightButtonDown() || !pointer.leftButtonDown()) return;
      if (this.eventType) {
        const point = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const cell = this.cellAt(point);
        this.selection = { pointerId: pointer.id, start: cell, end: cell };
        this.renderSelection();
        this.game.canvas.style.cursor = 'crosshair';
        return;
      }
      this.panStart = { id: pointer.id, x: pointer.x, y: pointer.y, moved: false };
      this.game.canvas.style.cursor = 'grabbing';
    });
    this.input.on('pointermove', (pointer) => {
      if (this.selection && this.selection.pointerId === pointer.id && pointer.isDown) {
        this.selection.end = this.cellAt(this.cameras.main.getWorldPoint(pointer.x, pointer.y));
        this.renderSelection();
        return;
      }
      const start = this.panStart;
      if (!start || start.id !== pointer.id || !pointer.isDown) return;
      const dx = pointer.x - start.x;
      const dy = pointer.y - start.y;
      if (!start.moved && Math.hypot(dx, dy) < 4) return;
      start.moved = true;
      const camera = this.cameras.main;
      camera.scrollX -= dx / camera.zoom;
      camera.scrollY -= dy / camera.zoom;
      start.x = pointer.x;
      start.y = pointer.y;
    });
    this.input.on('pointerup', (pointer) => {
      if (this.selection && this.selection.pointerId === pointer.id) {
        this.selection.end = this.cellAt(this.cameras.main.getWorldPoint(pointer.x, pointer.y));
        const { start, end } = this.selection;
        const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
        this.onRegionSelected({ event_type: this.eventType, x, y, width: Math.abs(end.x - start.x) + 1, height: Math.abs(end.y - start.y) + 1 });
        this.selection = null;
        this.renderSelection();
        this.game.canvas.style.cursor = this.eventType ? 'crosshair' : 'grab';
        return;
      }
      const start = this.panStart;
      this.panStart = null;
      this.game.canvas.style.cursor = 'grab';
      if (!start || start.id !== pointer.id || start.moved) return;
      const point = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const { x: gx, y: gy } = this.cellAt(point);
      const cell = this.cells[gy * this.cols + gx];
      if (cell?.terrain !== 'rock') this.onAddWaypoint({ x: gx, y: gy, action: pointer.event.shiftKey ? 'obstacle' : 'goal' });
    });
    this.input.on('pointerupoutside', () => {
      this.panStart = null;
      this.selection = null;
      this.renderSelection();
      this.game.canvas.style.cursor = 'grab';
    });
    this.input.mouse.disableContextMenu();
    this.input.on('wheel', (_pointer, _objects, _dx, dy) => {
      const camera = this.cameras.main;
      camera.setZoom(Phaser.Math.Clamp(camera.zoom - dy * 0.001, 0.65, 1.8));
    });
    this.renderMap();
    this.renderSemantic();
    this.renderEvents();
    this.renderRoute();
    this.renderVehicle();
  }
  cellAt(point) {
    return {
      x: Math.max(0, Math.min(this.cols - 1, Math.floor(point.x / tile))),
      y: Math.max(0, Math.min(this.rows - 1, Math.floor(point.y / tile))),
    };
  }
  setData({ waypoints, path, vehicle, enabled, cells, features, regionEvents, semanticOverrides, eventType, observationRadius }) {
    const routeChanged = waypoints !== this.waypoints || path !== this.path;
    const vehicleChanged = vehicle !== this.vehicle || enabled !== this.enabled || observationRadius !== this.observationRadius;
    const eventsChanged = regionEvents !== this.regionEvents;
    const semanticChanged = semanticOverrides !== this.semanticOverrides;
    this.waypoints = waypoints;
    this.path = path;
    this.vehicle = vehicle;
    this.enabled = enabled;
    this.eventType = eventType || '';
    this.regionEvents = regionEvents || [];
    this.semanticOverrides = semanticOverrides || {};
    this.observationRadius = observationRadius || 5;
    const mapChanged = (cells && cells !== this.cells) || (features && features !== this.features);
    if (cells && cells !== this.cells) this.cells = cells;
    if (features && features !== this.features) this.features = features;
    if (mapChanged) this.renderMap();
    if (semanticChanged) this.renderSemantic();
    if (eventsChanged) this.renderEvents();
    if (routeChanged) this.renderRoute();
    if (vehicleChanged || routeChanged) this.renderVehicle();
  }
  renderMap() {
    const g = this.graphics;
    g.clear();
    g.fillStyle(0x202b20, 1).fillRect(0, 0, this.mapWidth, this.mapHeight);
    for (let y = 0; y < this.rows; y++) for (let x = 0; x < this.cols; x++) {
      const px = x * tile, py = y * tile;
      const cell = this.cells[y * this.cols + x];
      const type = cell?.terrain || 'unknown';
      const base = terrainColors[type] ?? terrainColors.unknown;
      g.fillStyle((x + y) % 2 ? base : (base + 0x020202), 1).fillRect(px, py, tile, tile);
      if (type === 'low_grass' && (x * 7 + y * 3) % 4 === 0) {
        g.fillStyle(0x607744, 0.75).fillRect(px + 5, py + 8, 3, 3).fillRect(px + 16, py + 15, 2, 3);
      } else if (type === 'high_grass') {
        g.lineStyle(1, 0x74834a, 0.8).beginPath().moveTo(px + 5, py + 19).lineTo(px + 8, py + 7).moveTo(px + 12, py + 20).lineTo(px + 13, py + 9).moveTo(px + 17, py + 19).lineTo(px + 20, py + 6).strokePath();
      } else if (type === 'forest') {
        g.fillStyle(0x35523a, 1).fillCircle(px + 8, py + 9, 7).fillCircle(px + 16, py + 15, 7);
        g.fillStyle(0x1e3025, 1).fillRect(px + 11, py + 13, 3, 8);
      } else if (type === 'bush' || type === 'hedge') {
        g.fillStyle(type === 'hedge' ? 0x38533a : 0x3b5a3d, 1).fillEllipse(px + 12, py + 12, 19, type === 'hedge' ? 10 : 16);
      } else if (type === 'rock') {
        g.fillStyle(0x6a6d5c, 0.8).fillPoints([{ x: px + 4, y: py + 17 }, { x: px + 7, y: py + 6 }, { x: px + 15, y: py + 3 }, { x: px + 21, y: py + 13 }, { x: px + 17, y: py + 20 }], true);
      } else if (type === 'water') {
        g.lineStyle(1, 0x57909a, 0.8).beginPath().moveTo(px + 3, py + 7).lineTo(px + 11, py + 7).moveTo(px + 13, py + 15).lineTo(px + 21, py + 15).strokePath();
      } else if (type === 'snow') {
        g.fillStyle(0xc0c7bb, 0.7).fillCircle(px + 6, py + 7, 2).fillCircle(px + 17, py + 16, 2);
      } else if (type === 'soil' || type === 'gravel' || type === 'cobble') {
        g.fillStyle(type === 'soil' ? 0x806847 : 0x88836a, 0.8).fillCircle(px + 6, py + 7, 1.5).fillCircle(px + 16, py + 14, 2).fillCircle(px + 10, py + 20, 1.5);
      } else if (type === 'bridge') {
        g.lineStyle(1, 0xa38b5e, 0.85).beginPath().moveTo(px + 3, py + 6).lineTo(px + 21, py + 6).moveTo(px + 3, py + 12).lineTo(px + 21, py + 12).moveTo(px + 3, py + 18).lineTo(px + 21, py + 18).strokePath();
      } else if (type === 'tunnel') {
        g.fillStyle(0x0d1311, 1).fillRect(px + 3, py + 3, 18, 21);
        g.lineStyle(2, 0x747568, 1).strokeRect(px + 2, py + 2, 20, 22);
      } else if (type === 'rail_track') {
        g.lineStyle(2, 0xb3aa8d, 0.9).beginPath().moveTo(px + 7, py).lineTo(px + 7, py + 24).moveTo(px + 17, py).lineTo(px + 17, py + 24).strokePath();
        g.lineStyle(1, 0x817c68, 0.8).beginPath().moveTo(px + 4, py + 6).lineTo(px + 20, py + 6).moveTo(px + 4, py + 18).lineTo(px + 20, py + 18).strokePath();
      } else if (type === 'crops') {
        g.lineStyle(1, 0x829350, 0.9).beginPath().moveTo(px + 5, py).lineTo(px + 5, py + 24).moveTo(px + 12, py).lineTo(px + 12, py + 24).moveTo(px + 19, py).lineTo(px + 19, py + 24).strokePath();
      } else if (type === 'leaves') {
        g.fillStyle(0x9a7041, 0.9).fillEllipse(px + 7, py + 8, 7, 4).fillEllipse(px + 17, py + 16, 6, 4);
      } else if (type === 'moss') {
        g.fillStyle(0x66814c, 0.7).fillCircle(px + 7, py + 15, 4).fillCircle(px + 17, py + 8, 3);
      } else if (type === 'sidewalk' || type === 'asphalt' || type === 'curb') {
        g.lineStyle(1, type === 'curb' ? 0xc3b798 : 0x5e625b, 0.65).strokeRect(px + 2, py + 2, tile - 4, tile - 4);
      }
      g.lineStyle(1, 0x9bad7c, 0.055).strokeRect(px, py, tile, tile);
    }
    this.features.forEach((feature) => {
      const [x, y] = feature.cell;
      const px = x * tile, py = y * tile;
      if (feature.label === 'tree_trunk') {
        g.fillStyle(0x684c32, 1).fillRect(px + 10, py + 6, 5, 14);
        g.fillStyle(0x466242, 1).fillCircle(px + 12, py + 6, 8);
      } else if (feature.label === 'tree_root') {
        g.lineStyle(3, 0x806343, 1).beginPath().moveTo(px + 12, py + 9).lineTo(px + 5, py + 20).moveTo(px + 12, py + 10).lineTo(px + 20, py + 19).strokePath();
      } else if (feature.label === 'rock') {
        g.fillStyle(0x77796a, 1).fillCircle(px + 12, py + 12, 6);
      } else if (feature.label === 'debris') {
        g.lineStyle(2, 0xb28a58, 1).beginPath().moveTo(px + 5, py + 17).lineTo(px + 18, py + 7).moveTo(px + 8, py + 6).lineTo(px + 19, py + 18).strokePath();
      } else if (feature.label === 'fence') {
        g.lineStyle(2, 0xa8936d, 1).beginPath().moveTo(px + 4, py + 12).lineTo(px + 20, py + 12).moveTo(px + 7, py + 6).lineTo(px + 7, py + 19).moveTo(px + 17, py + 6).lineTo(px + 17, py + 19).strokePath();
      }
    });
  }
  renderSemantic() {
    const g = this.semanticGraphics;
    g.clear();
    Object.entries(this.semanticOverrides).forEach(([key, semantic]) => {
      if (semantic !== 'obstacle') return;
      const [x, y] = key.split(',').map(Number);
      const px = x * tile, py = y * tile;
      g.fillStyle(0xc45f4c, 0.48).fillRect(px + 2, py + 2, tile - 4, tile - 4);
      g.lineStyle(2, 0xe78c6e, 0.8).strokeRect(px + 3, py + 3, tile - 6, tile - 6);
    });
  }
  renderEvents() {
    const g = this.eventGraphics;
    g.clear();
    this.regionEvents.forEach(({ event_type, area }) => {
      const x = area.x * tile, y = area.y * tile;
      const width = area.width * tile, height = area.height * tile;
      const rain = event_type === 'rain';
      g.fillStyle(rain ? 0x4d9dbc : 0xd27645, 0.28).fillRect(x, y, width, height);
      g.lineStyle(2, rain ? 0x75c8dc : 0xf0a267, 0.95).strokeRect(x + 1, y + 1, width - 2, height - 2);
      if (rain) {
        for (let px = x + 7; px < x + width; px += 16) {
          for (let py = y + 5; py < y + height; py += 16) {
            g.lineStyle(1, 0xb4ecf3, 0.9).beginPath().moveTo(px, py).lineTo(px - 3, py + 7).strokePath();
          }
        }
      } else {
        for (let px = x + 5; px < x + width; px += 18) {
          for (let py = y + 5; py < y + height; py += 18) {
            g.lineStyle(2, 0x573e30, 0.95).beginPath().moveTo(px, py + 8).lineTo(px + 8, py).lineTo(px + 13, py + 11).strokePath();
          }
        }
      }
    });
  }
  renderSelection() {
    const g = this.selectionGraphics;
    g.clear();
    if (this.selection) {
      const { start, end } = this.selection;
      const x = Math.min(start.x, end.x) * tile, y = Math.min(start.y, end.y) * tile;
      const width = (Math.abs(start.x - end.x) + 1) * tile;
      const height = (Math.abs(start.y - end.y) + 1) * tile;
      const color = this.eventType === 'rain' ? 0x63c5e4 : this.eventType === 'collapse' ? 0xf39b5f : 0xd9d8c9;
      g.fillStyle(color, 0.24).fillRect(x, y, width, height);
      g.lineStyle(2, color, 1).strokeRect(x + 1, y + 1, width - 2, height - 2);
    }
  }
  renderRoute() {
    const g = this.routeGraphics;
    g.clear();
    if (this.path.length > 0) {
      const [first, ...rest] = this.path;
      g.lineStyle(4, 0x111713, 0.68).beginPath().moveTo(first.x * tile, first.y * tile);
      rest.forEach((p) => g.lineTo(p.x * tile, p.y * tile));
      g.strokePath();
      g.lineStyle(2, 0xd5b85c, 0.9).beginPath().moveTo(first.x * tile, first.y * tile);
      rest.forEach((p) => g.lineTo(p.x * tile, p.y * tile));
      g.strokePath();
    }
    this.waypoints.forEach((p, i) => {
      const x = p.x * tile, y = p.y * tile;
      g.fillStyle(0x161b16, 0.8).fillCircle(x, y, 10);
      g.fillStyle(i === 0 ? 0xf0b64d : 0x9ed477, 1).fillCircle(x, y, 6);
      g.lineStyle(2, 0xe3e9d9, 0.95).strokeCircle(x, y, 8);
      g.fillStyle(0x101510, 1).fillRect(x - 3, y - 3, 6, 6);
      g.fillStyle(0xf2f0d9, 1).fillRect(x - 1, y - 1, 2, 2);
    });
  }
  renderVehicle() {
    const g = this.vehicleGraphics;
    g.clear();
    const vehicle = this.vehicle;
    if (this.path.length > 0) {
      const first = this.path[0];
      g.lineStyle(4, 0x111713, 0.68).beginPath().moveTo(vehicle.x * tile, vehicle.y * tile).lineTo(first.x * tile, first.y * tile).strokePath();
      g.lineStyle(2, 0xd5b85c, 0.9).beginPath().moveTo(vehicle.x * tile, vehicle.y * tile).lineTo(first.x * tile, first.y * tile).strokePath();
    }
    // Vehicle shadow, body, cab, direction marker, and sensor radius.
    const vx = vehicle.x * tile, vy = vehicle.y * tile;
    g.fillStyle(0x080c09, 0.35).fillEllipse(vx + 2, vy + 5, 34, 24);
    g.lineStyle(1, 0xe2bd5e, 0.3).strokeCircle(vx, vy, this.observationRadius * tile);
    g.fillStyle(0x17221b, 0.8).fillRect(vx - 16, vy - 11, 32, 22);
    g.fillStyle(this.enabled ? 0xd7a843 : 0x84877c, 1).fillRect(vx - 13, vy - 9, 26, 18);
    g.fillStyle(0x343a2d, 1).fillRect(vx - 5, vy - 7, 11, 14);
    g.fillStyle(0xe5dfbd, 1).fillRect(vx + 9, vy - 2, 4, 4);
    g.fillStyle(0xd8604e, 1).fillRect(vx - 13, vy - 2, 3, 4);
    g.lineStyle(2, 0x20251e, 1).strokeRect(vx - 13, vy - 9, 26, 18);
  }
}

function PhaserMap({ mapData, semanticOverrides, regionEvents, waypoints, path, vehicle, enabled, eventType, onAddWaypoint, onRegionSelected }) {
  const host = useRef(null);
  const game = useRef(null);
  const addHandler = useRef(onAddWaypoint);
  const regionHandler = useRef(onRegionSelected);
  addHandler.current = onAddWaypoint;
  regionHandler.current = onRegionSelected;
  useEffect(() => {
    if (!mapData || !host.current) return undefined;
    const scene = new FieldScene(mapData.cols, mapData.rows);
    scene.cells = mapData.cells;
    scene.features = mapData.features || [];
    scene.regionEvents = regionEvents;
    scene.semanticOverrides = semanticOverrides;
    scene.observationRadius = mapData.observation_radius || 5;
    scene.waypoints = waypoints;
    scene.path = path;
    scene.vehicle = vehicle;
    scene.enabled = enabled;
    scene.eventType = eventType || '';
    scene.onAddWaypoint = (p) => addHandler.current(p);
    scene.onRegionSelected = (area) => regionHandler.current(area);
    game.current = new Phaser.Game({
      type: Phaser.CANVAS,
      parent: host.current,
      width: mapData.cols * tile,
      height: mapData.rows * tile,
      backgroundColor: '#202b20',
      pixelArt: true,
      antialias: false,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      input: { mouse: { preventDefaultWheel: true } },
      scene,
    });
    return () => { game.current?.destroy(true); game.current = null; };
  }, [mapData?.cols, mapData?.rows]);
  useEffect(() => {
    const scene = game.current?.scene.getScene('field');
    if (scene?.scene.isActive()) {
      scene.setData({ waypoints, path, vehicle, enabled, eventType, cells: mapData?.cells, features: mapData?.features, regionEvents, semanticOverrides, observationRadius: mapData?.observation_radius });
      if (game.current?.canvas) game.current.canvas.style.cursor = eventType ? 'crosshair' : 'grab';
    }
  }, [waypoints, path, vehicle, enabled, eventType, mapData?.cells, mapData?.features, mapData?.observation_radius, regionEvents, semanticOverrides]);
  return <div className="phaser-host" ref={host} />;
}


function App() {
  const [mapData, setMapData] = useState(null);
  const [semanticOverrides, setSemanticOverrides] = useState({});
  const [regionEvents, setRegionEvents] = useState([]);
  const [remoteWaypoints, setRemoteWaypoints] = useState([]);
  const [remotePath, setRemotePath] = useState([]);
  const [vehicle, setVehicle] = useState({ x: 7.5, y: 24.5, heading: 0 });
  const [events, setEvents] = useState([]);
  const [connection, setConnection] = useState('连接中');
  const [pendingCommand, setPendingCommand] = useState('');
  const [eventType, setEventType] = useState('');
  const [running, setRunning] = useState(false);
  const [selectedTab, setSelectedTab] = useState('状态概览');
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  useEffect(() => {
    let socket;
    let reconnectTimer;
    let active = true;
    fetch('/api/map').then((response) => response.json()).then((data) => {
      if (!active) return;
      setMapData(data);
    }).catch(() => setConnection('后端未连接'));
    const connect = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      socket.onopen = () => setConnection('已连接');
      socket.onclose = () => { if (active) { setConnection('重连中'); reconnectTimer = setTimeout(connect, 1500); } };
      socket.onerror = () => socket.close();
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === 'snapshot') {
          setSemanticOverrides(message.data.semantic_overrides || {});
          setRegionEvents(message.data.region_events || []);
          setRemoteWaypoints(message.data.waypoints || []);
          setRemotePath(message.data.path || []);
          setVehicle(message.data.vehicle);
          setRunning(message.data.running);
          setEvents(message.data.events || []);
        } else if (message.type === 'map.updated') {
          setEvents((prev) => [message.event, ...prev].slice(0, 12));
          setSemanticOverrides((prev) => {
            const next = { ...prev };
            const key = `${message.cell.x},${message.cell.y}`;
            if (message.cell.semantic) next[key] = message.cell.semantic;
            else delete next[key];
            return next;
          });
        } else if (message.type === 'events.updated') {
          setRegionEvents(message.region_events || []);
        } else if (message.type === 'vehicle.updated') {
          setVehicle(message.vehicle);
          setRunning(message.running);
        } else if (message.type === 'route.updated') {
          setRemoteWaypoints(message.waypoints || []);
          setRemotePath(message.path || []);
          if (message.event) setEvents((prev) => [message.event, ...prev].slice(0, 12));
        } else if (message.type === 'region.event.created') {
          setEvents((prev) => [message.event, ...prev].slice(0, 12));
        } else if (message.type === 'region.events.cleared') {
          setEvents((prev) => [message.event, ...prev].slice(0, 12));
          setSemanticOverrides((prev) => {
            if (!message.removed_obstacles?.length) return prev;
            const next = { ...prev };
            message.removed_obstacles.forEach((key) => { delete next[key]; });
            return next;
          });
        }
      };
    };
    connect();
    return () => { active = false; clearTimeout(reconnectTimer); socket?.close(); };
  }, []);
  const displayedWaypoints = remoteWaypoints;
  const path = remotePath;
  const addWaypoint = useCallback(async (p) => {
    if (p.action === 'goal') {
      sendCommand('goal', '/api/navigation/goal', '导航目标已设置', undefined, { x: p.x + 0.5, y: p.y + 0.5 });
      return;
    }
    try {
      const response = await fetch('/api/events/map-click', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
      if (!response.ok) throw new Error((await response.json()).detail || '事件提交失败');
      setToast(p.action === 'obstacle' ? '障碍标注已同步至后端' : '导航目标已同步至后端');
    } catch (error) {
      setToast(error.message || '无法连接后端');
    }
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2800);
  }, []);
  const sendCommand = async (key, endpoint, successText, onSuccess, payload) => {
    setPendingCommand(key);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        ...(payload === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
      });
      if (!response.ok) {
        let detail = '后端暂不支持此操作';
        try { detail = (await response.json()).detail || detail; } catch { /* response has no JSON body */ }
        throw new Error(detail);
      }
      const result = await response.clone().json().catch(() => null);
      onSuccess?.(result);
      setToast(successText);
    } catch (error) {
      setToast(error.message || '命令发送失败');
    } finally {
      setPendingCommand('');
      clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(''), 2800);
    }
  };
  const setSystemRunning = (next) => {
    if (next === running) return;
    sendCommand(next ? 'start' : 'stop', next ? '/api/vehicle/start' : '/api/vehicle/stop', next ? '启动命令已发送' : '停止命令已发送', () => setRunning(next));
  };
  const addRegionEvent = useCallback((area) => {
    const labels = { rain: '下雨', collapse: '垮塌' };
    const message = area.event_type === 'clear' ? '所选范围内的事件已清除' : `${labels[area.event_type]}事件已添加到所选区域`;
    sendCommand(`event-${area.event_type}`, '/api/events/region', message, undefined, area);
  }, []);
  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div><div className="brand-name">FIELD<span> / </span>ONTOLOGY</div><div className="brand-sub">EVENT-DRIVEN AUTONOMOUS NAVIGATION</div></div></div>
      <div className="topbar-actions">
        <div className={`connection ${connection === '已连接' ? 'connected' : connection === '后端未连接' ? 'disconnected' : 'connecting'}`} role="status"><i/>{connection === '已连接' ? '后端已连接' : connection}</div>
      </div>
    </header>
    <div className="workspace">
      <section className="map-column">
        <div className="map-frame">
          <PhaserMap mapData={mapData} semanticOverrides={semanticOverrides} regionEvents={regionEvents} waypoints={displayedWaypoints} path={path} vehicle={vehicle} enabled={running} eventType={eventType} onAddWaypoint={addWaypoint} onRegionSelected={addRegionEvent}/>
          <div className="map-tools">
            <label htmlFor="map-event-type">地图操作</label>
            <select id="map-event-type" value={eventType} onChange={(e) => setEventType(e.target.value)}>
              <option value="">设置目标 / 平移</option>
              <option value="rain">下雨事件</option>
              <option value="collapse">垮塌事件</option>
              <option value="clear">清除事件</option>
            </select>
            <span>{eventType ? '拖拽框选事件范围' : '点击设置目标 · 拖动平移地图'}</span>
          </div>
          {toast && <div className="toast"><span>✳</span>{toast}</div>}
        </div>
        <div className="bottom-cards">
          <article className="stat-card vehicle-card"><div className="card-overline">VEHICLE <span>01</span><b className={`state-pill ${running ? '' : 'stopped'}`}><i/>{running ? '自主驾驶' : '已停止'}</b></div><div className="vehicle-info"><div className="vehicle-glyph"><span>▰</span></div><div className="vehicle-title"><strong>ROVER-01</strong><small>四轮全地形无人车</small></div><div className="vehicle-battery"><span>▰</span> 86%</div></div><div className="vehicle-readings"><div><span>速度</span><b>1.2 <small>格/s</small></b></div><div><span>航向</span><b>{String(Math.round((vehicle.heading * 180 / Math.PI + 360) % 360)).padStart(3, '0')}°</b></div><div><span>目标</span><b>{displayedWaypoints[0] ? `${displayedWaypoints[0].x.toFixed(1)}, ${displayedWaypoints[0].y.toFixed(1)}` : '未设置'}</b></div><div><span>信号</span><b className="signal">▂▄▆ <small>强</small></b></div></div><div className="vehicle-controls"><button className="vehicle-start" onClick={() => setSystemRunning(true)} disabled={running || Boolean(pendingCommand)}>启动</button><button className="vehicle-stop" onClick={() => setSystemRunning(false)} disabled={!running || Boolean(pendingCommand)}>停止</button></div></article>
        </div>
      </section>
      <aside className="side-panel">
        <div className="panel-tabs"><button className={selectedTab === '状态概览' ? 'selected' : ''} onClick={() => setSelectedTab('状态概览')}>状态概览</button><button className={selectedTab === '本体结构' ? 'selected' : ''} onClick={() => setSelectedTab('本体结构')}>本体结构</button><button className="more-tab">···</button></div>
        {selectedTab === '状态概览' ? <>
          <section className="events-section"><div className="section-heading"><div><span className="section-icon">⌁</span><h2>事件流</h2></div></div><div className="event-list">{events.slice(0, 7).map((event) => <div className="event-row" key={event.id}><div className={`event-mark ${event.type}`}/><div className="event-content"><div className="event-code">{event.code}</div><div className="event-desc">{event.text}</div><div className="event-meta"><span>{event.time}</span><i>·</i><span>{event.type}</span><span className="event-source">{event.source === 'user' ? 'user://map' : 'ontology://rover'}</span></div></div></div>)}</div></section>
        </> : <section className="structure-section"><div className="section-heading"><div><span className="section-icon">◉</span><h2>实体关系图</h2></div><span className="updated">5 个实体</span></div><div className="graph"><div className="graph-node root-node"><i>◉</i><b>ROVER-01</b><small>Vehicle</small></div><div className="graph-branches"><div className="graph-node"><i>⌁</i><b>SensorArray</b><small>Perception</small></div><div className="graph-node"><i>◇</i><b>NavMission</b><small>Objective</small></div><div className="graph-node"><i>⟳</i><b>EventBus</b><small>Runtime</small></div></div><div className="graph-relation">hasSensor · followsGoal · emitsEvent</div></div><div className="ontology-raw"><div>ENTITY <span>rover:ROVER-01</span></div><div>TYPE <span>autonomous:GroundVehicle</span></div><div>PROPERTIES <span>12 loaded</span></div><div>RELATIONS <span>8 active</span></div><div>LAST EVENT <span>nav:GoalAccepted</span></div></div></section>}
        <div className="panel-spacer"/>
        <div className="panel-foot"><span>ONTOLOGY ENGINE <b>v0.8.4</b></span><span>LATENCY <b>24 ms</b></span></div>
      </aside>
    </div>
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import PhaserMap from './FieldMap.jsx';
import './style.css';

const formatSimulatorTime = (seconds) => {
  const total = Math.floor(seconds);
  const hours = String(Math.floor(total / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const remainder = String(total % 60).padStart(2, '0');
  return `${hours}:${minutes}:${remainder}`;
};

function App() {
  const [mapData, setMapData] = useState(null);
  const [semanticOverrides, setSemanticOverrides] = useState({});
  const [regionEvents, setRegionEvents] = useState([]);
  const [worldRegionEvents, setWorldRegionEvents] = useState([]);
  const [remoteWaypoints, setRemoteWaypoints] = useState([]);
  const [remotePath, setRemotePath] = useState([]);
  const [vehicle, setVehicle] = useState({ x: 7.5, y: 24.5, heading: 0 });
  const [events, setEvents] = useState([]);
  const [connection, setConnection] = useState('连接中');
  const [pendingCommand, setPendingCommand] = useState('');
  const [eventType, setEventType] = useState('');
  const [running, setRunning] = useState(false);
  const [simulatorTime, setSimulatorTime] = useState(0);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  useEffect(() => {
    let socket;
    let reconnectTimer;
    let active = true;
    const prependEvent = (event) => setEvents((previous) => [event, ...previous].slice(0, 12));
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
          setWorldRegionEvents(message.data.world_region_events || []);
          setRemoteWaypoints(message.data.waypoints || []);
          setRemotePath(message.data.path || []);
          setVehicle(message.data.vehicle);
          setRunning(message.data.running);
          setSimulatorTime(message.data.simulator_time || 0);
          setEvents(message.data.events || []);
        } else if (message.type === 'map.updated') {
          prependEvent(message.event);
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
        } else if (message.type === 'simulator.time.updated') {
          setSimulatorTime(message.simulator_time);
        } else if (message.type === 'route.updated') {
          setRemoteWaypoints(message.waypoints || []);
          setRemotePath(message.path || []);
          if (message.event) prependEvent(message.event);
        } else if (message.type === 'region.event.created') {
          prependEvent(message.event);
          setWorldRegionEvents(message.world_region_events || []);
        } else if (message.type === 'region.events.cleared') {
          prependEvent(message.event);
          setWorldRegionEvents(message.world_region_events || []);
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
  const postCommand = useCallback(async (key, endpoint, successText, payload, onSuccess) => {
    setPendingCommand(key);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        let detail = '后端暂不支持此操作';
        try { detail = (await response.json()).detail || detail; } catch { /* response has no JSON body */ }
        throw new Error(detail);
      }
      const result = await response.json().catch(() => null);
      onSuccess?.(result);
      setToast(successText);
    } catch (error) {
      setToast(error.message || '命令发送失败');
    } finally {
      setPendingCommand('');
      clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(''), 2800);
    }
  }, []);
  const addWaypoint = useCallback((point) => {
    if (point.action === 'goal') {
      postCommand('goal', '/api/navigation/goal', '导航目标已设置', { x: point.x + 0.5, y: point.y + 0.5 });
      return;
    }
    postCommand('obstacle', '/api/events/map-click', '障碍标注已同步至后端', point);
  }, [postCommand]);
  const setSystemRunning = (next) => {
    if (next === running) return;
    postCommand(next ? 'start' : 'stop', next ? '/api/vehicle/start' : '/api/vehicle/stop', next ? '启动命令已发送' : '停止命令已发送', {}, () => setRunning(next));
  };
  const addRegionEvent = useCallback((area) => {
    const labels = { rain: '下雨', collapse: '垮塌' };
    const message = area.event_type === 'clear' ? '所选范围内的事件已清除' : `${labels[area.event_type]}事件已添加到所选区域`;
    postCommand(`event-${area.event_type}`, '/api/events/region', message, area);
  }, [postCommand]);
  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div><div className="brand-name">野外导航任务模拟器</div><div className="brand-sub">EVENT-DRIVEN AUTONOMOUS NAVIGATION</div></div></div>
      <div className="topbar-actions">
        <div className="simulator-clock"><span>模拟器时间</span><b>{formatSimulatorTime(simulatorTime)}</b></div>
        <div className={`connection ${connection === '已连接' ? 'connected' : connection === '后端未连接' ? 'disconnected' : 'connecting'}`} role="status"><i/>{connection === '已连接' ? '后端已连接' : connection}</div>
      </div>
    </header>
    <div className="workspace" style={{ '--map-ratio': `${mapData?.cols || 60} / ${mapData?.rows || 38}` }}>
      <section className="map-column">
        <div className="map-tools">
          <label htmlFor="map-event-type">地图操作</label>
          <select id="map-event-type" value={eventType} onChange={(e) => setEventType(e.target.value)}>
            <option value="">设置目标 / 平移</option>
            <option value="rain">下雨事件</option>
            <option value="collapse">垮塌事件</option>
            <option value="clear">清除事件</option>
          </select>
          <span>{eventType ? '拖拽框选事件范围' : '点击设置目标 · 拖动平移地图'} · 框线：全局事件 · 填充：车辆已观测</span>
        </div>
        <div className="map-frame">
          <PhaserMap mapData={mapData} semanticOverrides={semanticOverrides} regionEvents={regionEvents} worldRegionEvents={worldRegionEvents} waypoints={displayedWaypoints} path={path} vehicle={vehicle} enabled={running} eventType={eventType} onAddWaypoint={addWaypoint} onRegionSelected={addRegionEvent}/>
          {toast && <div className="toast"><span>✳</span>{toast}</div>}
        </div>
        <div className="bottom-cards">
          <article className="stat-card vehicle-card"><div className="card-overline">载具状态<b className={`state-pill ${running ? '' : 'stopped'}`}><i/>{running ? '自主驾驶' : '已停止'}</b></div><div className="vehicle-readings"><div><span>当前目标</span><b>{displayedWaypoints[0] ? `${displayedWaypoints[0].x.toFixed(1)}, ${displayedWaypoints[0].y.toFixed(1)}` : '未设置'}</b></div></div><div className="vehicle-controls"><button className="vehicle-start" onClick={() => setSystemRunning(true)} disabled={running || Boolean(pendingCommand)}>启动</button><button className="vehicle-stop" onClick={() => setSystemRunning(false)} disabled={!running || Boolean(pendingCommand)}>停止</button></div></article>
        </div>
      </section>
      <aside className="side-panel">
        <section className="events-section"><div className="section-heading"><div><span className="section-icon">⌁</span><h2>事件流</h2></div></div><div className="event-list">{events.map((event) => <div className="event-row" key={event.id}><div className={`event-mark ${event.type}`}/><div className="event-content"><div className="event-code">{event.code}</div><div className="event-desc">{event.text}</div><div className="event-meta"><span>{event.time}</span><i>·</i><span>{event.type}</span><span className="event-source">{event.source === 'user' ? 'user://map' : 'ontology://rover'}</span></div>{event.reasoning?.steps?.length > 0 && <div className="reasoning-steps"><b>推理过程</b>{event.reasoning.steps.map((step, index) => <div key={index}>{index + 1}. {step}</div>)}</div>}</div></div>)}</div></section>
      </aside>
    </div>
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);

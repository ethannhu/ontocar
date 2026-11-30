import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import mapDocument from '../data/map.json';
import owlText from '../goose_semantic_map_v2.0.owl?raw';
import PhaserMap from './FieldMap.jsx';
import { EVENT_TOOLS, TOOL_HINTS } from './engine/catalog';
import { Simulation } from './engine/simulation';
import { TERRAIN_STYLE, cssColor } from './engine/terrain';
import './style.css';

const DECISION = { Caution: '谨慎', Blocked: '禁行', Sensor: '视线' };
const SOURCE = { user: '操作', sim: '推演' };

const formatSimulatorTime = (seconds) => {
  const total = Math.max(0, Math.floor(seconds));
  const hours = String(Math.floor(total / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const remainder = String(total % 60).padStart(2, '0');
  return `${hours}:${minutes}:${remainder}`;
};

function App() {
  const simRef = useRef(null);
  const toastTimer = useRef(null);
  const [bootError, setBootError] = useState('');
  const [mapData, setMapData] = useState(null);
  const [overrides, setOverrides] = useState({});
  const [regionEvents, setRegionEvents] = useState([]);
  const [worldRegionEvents, setWorldRegionEvents] = useState([]);
  const [waypoints, setWaypoints] = useState([]);
  const [path, setPath] = useState([]);
  const [vehicle, setVehicle] = useState({ x: 7.5, y: 24.5, heading: 0 });
  const [assessments, setAssessments] = useState([]);
  const [events, setEvents] = useState([]);
  const [sensor, setSensor] = useState({ radius: 5, mode: 'normal' });
  const [running, setRunning] = useState(false);
  const [simulatorTime, setSimulatorTime] = useState(0);
  const [eventType, setEventType] = useState('');
  const [toast, setToast] = useState('');
  const [inspect, setInspect] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  const notify = useCallback((message) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const publish = useCallback((sim) => {
    setWorldRegionEvents(sim.regionEvents.map((event) => ({ ...event, area: { ...event.area } })));
    setRegionEvents(sim.observedRegions());
    setAssessments(sim.assessmentList());
    setWaypoints(sim.waypoints.map((point) => ({ ...point })));
    setPath(sim.visiblePath());
    setVehicle(sim.vehicle.state());
    setEvents(sim.events);
    setSensor(sim.sensing());
    setRunning(sim.vehicle.running);
    setSimulatorTime(sim.simulatorTime);
    setOverrides({ ...sim.overrides });
  }, []);

  useEffect(() => {
    let sim;
    try {
      sim = new Simulation(mapDocument, owlText);
    } catch (error) {
      setBootError(error.message || '本体没有加载成功');
      return undefined;
    }
    simRef.current = sim;
    setMapData(sim.mapView());
    publish(sim);
    const timer = setInterval(() => {
      const frame = sim.tick(0.1);
      if (frame.moved) setVehicle(sim.vehicle.state());
      if (frame.pathAdvanced || frame.observed) {
        setPath(sim.visiblePath());
        setWaypoints(sim.waypoints.map((point) => ({ ...point })));
      }
      if (frame.observed) {
        setRegionEvents(sim.observedRegions());
        setAssessments(sim.assessmentList());
        setEvents(sim.events);
      }
      if (frame.sensingChanged) setSensor(sim.sensing());
      if (frame.second || frame.observed) setSimulatorTime(sim.simulatorTime);
    }, 100);
    return () => clearInterval(timer);
  }, [publish]);

  const legend = useMemo(() => {
    if (!mapData) return [];
    const seen = new Set(mapData.cells.map((cell) => cell.terrain));
    return TERRAIN_STYLE.filter((item) => seen.has(item.id));
  }, [mapData]);
  const blocked = assessments.filter((item) => item.decision.endsWith('Blocked')).length;
  const caution = assessments.filter((item) => item.decision.endsWith('Caution')).length;
  const latest = events.find((event) => event.reasoning?.steps?.length);
  const shown = events.find((event) => event.id === selectedId && event.reasoning?.steps?.length) || latest;
  const sensorNote = { fog: '雾里', night: '夜里', both: '雾和夜', normal: '正常' }[sensor.mode];

  const chooseGoal = useCallback((point) => {
    const sim = simRef.current;
    if (!sim) return;
    if (point.action === 'obstacle') {
      const result = sim.markObstacle(point.x, point.y);
      if (result.error) notify(result.error);
      else notify(`已把 ${point.x}, ${point.y} 标成障碍`);
      publish(sim);
      return;
    }
    const result = sim.setGoal(point.x + 0.5, point.y + 0.5);
    notify(result.error || '目标已设下');
    publish(sim);
  }, [notify, publish]);

  const paintRegion = useCallback((area) => {
    const sim = simRef.current;
    if (!sim) return;
    if (area.event_type === 'clear') {
      sim.clearRegion(area);
      notify('这块里的事件和手标障碍已擦掉');
    } else {
      const result = sim.addRegion(area.event_type, area);
      if (result.error) notify(result.error);
      else notify(`${EVENT_TOOLS.find((tool) => tool.id === area.event_type)?.name || '事件'}已画上`);
    }
    publish(sim);
  }, [notify, publish]);

  const setSystemRunning = (next) => {
    const sim = simRef.current;
    if (!sim || next === sim.vehicle.running) return;
    if (next && !sim.pathPoints.length) {
      notify('先点一个走得到的目标');
      return;
    }
    if (next) sim.start();
    else sim.stop();
    setRunning(sim.vehicle.running);
  };

  if (bootError) {
    return <main className="boot-error"><h1>推演没有启动</h1><p>{bootError}</p></main>;
  }

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark">Ontocar</div>
        <div>
          <h1>野外通行推演</h1>
          <p>把天气和灾害画到地图上，车只根据自己看见的部分做判断。</p>
        </div>
      </div>
      <div className="topbar-meta">
        <div className="clock"><span>推演时间</span><b>{formatSimulatorTime(simulatorTime)}</b></div>
        <div className="status"><i />本机推演</div>
      </div>
    </header>
    <div className="workspace">
      <section className="map-column">
        <div className="map-tools">
          <div className="tool-row">
            <button type="button" className="tool" aria-pressed={eventType === ''} onClick={() => setEventType('')}>目标</button>
            {EVENT_TOOLS.map((tool) => <button type="button" className="tool" key={tool.id} aria-pressed={eventType === tool.id} title={tool.owl} onClick={() => setEventType(tool.id)}><i style={{ background: cssColor(tool.stroke) }} />{tool.name}</button>)}
            <span className="tool-gap" />
            <button type="button" className="tool tool-clear" aria-pressed={eventType === 'clear'} onClick={() => setEventType('clear')}>清除</button>
            <span className="pan-note">右键拖动平移 · 滚轮缩放 · Shift 点击标障碍</span>
          </div>
          <p className="tool-hint">{inspect?.title || TOOL_HINTS[eventType] || TOOL_HINTS['']}</p>
          <p className="tool-def">{inspect?.definition || ''}</p>
        </div>
        <div className="map-frame">
          <PhaserMap mapData={mapData} semanticOverrides={overrides} regionEvents={regionEvents} worldRegionEvents={worldRegionEvents} waypoints={waypoints} path={path} vehicle={vehicle} running={running} eventType={eventType} sensorRadius={sensor.radius} sensorMode={sensor.mode} assessments={assessments} onAddWaypoint={chooseGoal} onRegionSelected={paintRegion} onInspect={setInspect} />
          {toast && <div className="toast" role="status">{toast}</div>}
        </div>
        <div className="dock">
          <div className="readings">
            <div><span>目标</span><b>{waypoints[0] ? `${waypoints[0].x.toFixed(1)}, ${waypoints[0].y.toFixed(1)}` : '未设'}</b></div>
            <div><span>禁行</span><b>{blocked}</b></div>
            <div><span>谨慎</span><b>{caution}</b></div>
            <div><span>半径</span><b>{sensor.radius.toFixed(1)} <em>{sensorNote}</em></b></div>
          </div>
          <div className="controls">
            <button type="button" className="start" onClick={() => setSystemRunning(true)} disabled={running}>启动</button>
            <button type="button" className="stop" onClick={() => setSystemRunning(false)} disabled={!running}>停止</button>
          </div>
        </div>
        <div className="legend" aria-label="地形">
          {legend.map((item) => <span key={item.id}><i style={{ background: cssColor(item.color) }} />{item.name}</span>)}
          <span className="legend-note">框是场上的范围，色块是车已经看到的。格底的橙线是谨慎，斜线是禁行。</span>
        </div>
      </section>
      <aside className="side-panel">
        <section className="inference">
          <div className="panel-head">
            <h2>这一拍</h2>
            {shown && latest && shown.id !== latest.id && <button type="button" className="text-button" onClick={() => setSelectedId(null)}>回到最新</button>}
          </div>
          {shown ? <>
            <p className="inference-summary">{shown.text}</p>
            <ol className="step-list">{shown.reasoning.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            <div className="rule-list">{shown.reasoning.rules.map((rule) => <article key={rule.rule} className={`rule ${rule.decision}`}><b>{rule.title}</b><span>{DECISION[rule.decision]} · {rule.cells} 格</span><span title={rule.iri}>{rule.owl}</span><span>{rule.effect}</span></article>)}</div>
          </> : <p className="empty-note">还没有判断。把事件画到车旁边，传感器下一拍会写下来。车停着也会看。</p>}
        </section>
        <section className="log">
          <div className="panel-head"><h2>记录</h2></div>
          <div className="event-list">
            {events.map((event) => <button type="button" className={`event-row ${event.type} ${shown?.id === event.id ? 'selected' : ''}`} key={event.id} onClick={() => event.reasoning && setSelectedId(event.id)}>
              <time>{event.time}</time>
              <span>
                <b>{event.code}</b>
                <span>{event.text}</span>
                <em>{event.type} · {SOURCE[event.source] || event.source}</em>
              </span>
            </button>)}
          </div>
        </section>
      </aside>
    </div>
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);

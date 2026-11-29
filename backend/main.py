from __future__ import annotations

import math
import asyncio
import json
from datetime import datetime, timezone
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Literal
from backend.planner import plan_path
from backend.geometry import subtract_area
from backend.reasoner import EventReasoner
from backend.observation import OBSERVATION_RADIUS, observe_events, observed_region_events

MAP_FILE = Path(__file__).resolve().parent.parent / "data" / "map.json"
map_document: dict = {}
terrain_grid: list[list[str]] = []
map_features: list[dict] = []


class MapCommand(BaseModel):
    x: int = Field(ge=0)
    y: int = Field(ge=0)
    action: str = "goal"


class GoalCommand(BaseModel):
    x: float = Field(ge=0)
    y: float = Field(ge=0)


class RegionEventCommand(BaseModel):
    event_type: Literal["rain", "collapse", "clear"]
    x: int = Field(ge=0)
    y: int = Field(ge=0)
    width: int = Field(ge=1)
    height: int = Field(ge=1)


clients: set[WebSocket] = set()
events: list[dict] = []
waypoints: list[dict] = []
path_points: list[dict] = []
overrides: dict[str, str] = {}
version = 1
vehicle = {"x": 7.5, "y": 24.5, "heading": 0.0}
vehicle_running = False
route_index = 0
region_events: list[dict] = []
reasoner: EventReasoner | None = None
assessments: dict[tuple[int, int], dict] = {}
known_event_cells: dict[tuple[int, int], tuple[tuple[str, str], ...]] = {}


async def simulation_loop() -> None:
    global route_index
    previous = asyncio.get_running_loop().time()
    while True:
        await asyncio.sleep(0.1)
        now = asyncio.get_running_loop().time()
        dt = min(now - previous, 0.25)
        previous = now
        previous_route_index = route_index
        if vehicle_running and route_index < len(path_points):
            target = path_points[route_index]
            dx, dy = target["x"] - vehicle["x"], target["y"] - vehicle["y"]
            distance = math.hypot(dx, dy)
            if distance < 0.08:
                route_index += 1
            elif distance:
                vehicle["heading"] = math.atan2(dy, dx)
                step = min(distance, 1.2 * dt)
                vehicle["x"] += dx / distance * step
                vehicle["y"] += dy / distance * step
        observation_changed = await process_observation()
        if not observation_changed and route_index != previous_route_index:
            await broadcast(route_update())
        if vehicle_running:
            await broadcast({"type": "vehicle.updated", "vehicle": vehicle.copy(), "running": vehicle_running, "route_index": route_index})


async def process_observation() -> bool:
    """Only the sensor tick may turn world events into planner knowledge."""
    if not refresh_observation():
        return False
    observation_event = add_event("MAP.EVENT_OBSERVED", "感知", "车辆观测到环境事件状态变化")
    observation_event["reasoning"] = {
        "steps": [
            "车辆传感器更新了观测范围内的事件格子。",
            "根据已观测事件重新计算通行性评估；垮塌禁行，降雨增加松散地形代价。",
            f"当前有 {len(assessments)} 个已知通行性评估单元。",
        ],
        "assessment_count": len(assessments),
    }
    replan_current_goal()
    await broadcast(event_layer_update())
    await broadcast(route_update(observation_event))
    return True


@asynccontextmanager
async def lifespan(_app: FastAPI):
    load_map()
    task = asyncio.create_task(simulation_loop())
    yield
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass


app = FastAPI(title="Ontocar Navigation API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def load_map() -> None:
    global map_document, terrain_grid, map_features, reasoner, assessments
    with MAP_FILE.open("r", encoding="utf-8") as map_file:
        map_document = json.load(map_file)
    width, height = int(map_document["width"]), int(map_document["height"])
    source = map_document.get("terrain") or []
    terrain_grid = [
        [source[y][x] if y < len(source) and x < len(source[y]) and source[y][x] else "unknown" for x in range(width)]
        for y in range(height)
    ]
    map_features = map_document.get("features", [])
    reasoner = EventReasoner()
    known_event_cells.clear()
    assessments = {}


def refresh_observation() -> bool:
    """Update the vehicle's local event knowledge and derived planning layer."""
    global assessments
    assert reasoner is not None
    height = len(terrain_grid)
    width = len(terrain_grid[0]) if height else 0
    changed = observe_events(known_event_cells, (vehicle["x"], vehicle["y"]), width, height, region_events)
    if changed:
        assessments = reasoner.assess(terrain_grid, observed_region_events(known_event_cells))
    return changed


def map_snapshot() -> dict:
    cells = []
    height, width = len(terrain_grid), len(terrain_grid[0]) if terrain_grid else 0
    for y in range(height):
        for x in range(width):
            cells.append({"x": x, "y": y, "terrain": terrain_grid[y][x]})
    return {
        "map_id": map_document.get("map_id"),
        "resolution": map_document.get("resolution", 1.0),
        "origin": map_document.get("origin", [0, 0]),
        "terrain_legend": map_document.get("terrain_legend", {}),
        "feature_legend": map_document.get("feature_legend", {}),
        "features": map_features,
        "cols": width,
        "rows": height,
        "cells": cells,
        "observation_radius": OBSERVATION_RADIUS,
    }


def snapshot() -> dict:
    """Mutable layers sent on WebSocket connect and reconnect."""
    return {
        "version": version,
        "semantic_overrides": overrides.copy(),
        "waypoints": waypoints,
        "path": path_points[route_index:],
        "route_index": route_index,
        "running": vehicle_running,
        "vehicle": vehicle.copy(),
        "events": events[:12],
        "region_events": observed_region_events(known_event_cells),
        "assessments": list(assessments.values()),
    }


def event_layer_update() -> dict:
    return {
        "type": "events.updated",
        "region_events": observed_region_events(known_event_cells),
        "assessments": list(assessments.values()),
    }


def route_update(event: dict | None = None) -> dict:
    update = {"type": "route.updated", "waypoints": waypoints, "path": path_points[route_index:], "route_index": route_index}
    if event is not None:
        update["event"] = event
    return update


async def broadcast(message: dict) -> None:
    stale = []
    for client in clients:
        try:
            await client.send_json(message)
        except Exception:
            stale.append(client)
    for client in stale:
        clients.discard(client)


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/api/map")
async def get_map() -> dict:
    return map_snapshot()


@app.get("/api/navigation/route")
async def get_route() -> dict:
    return {"waypoints": waypoints, "path": path_points[route_index:], "route_index": route_index}


@app.post("/api/events/map-click")
async def map_click(command: MapCommand) -> dict:
    global version
    if command.x >= len(terrain_grid[0]) or command.y >= len(terrain_grid):
        raise HTTPException(status_code=422, detail="格子坐标超出地图范围")
    if command.action == "goal":
        raise HTTPException(status_code=400, detail="目标点请通过前端路线编辑后发布")
    elif command.action == "obstacle":
        overrides[f"{command.x},{command.y}"] = "obstacle"
        code, kind, text = "MAP.OBSTACLE_MARKED", "感知", f"格子 ({command.x}, {command.y}) 已标记为障碍"
    else:
        raise HTTPException(status_code=400, detail="action 只支持 goal 或 obstacle")
    version += 1
    replan_current_goal()
    planner_event = events[0] if waypoints else None
    event = {
        "id": str(uuid4()), "code": code, "type": kind, "text": text,
        "time": datetime.now(timezone.utc).astimezone().strftime("%H:%M:%S"),
        "source": "user", "cell": {"x": command.x, "y": command.y},
    }
    events.insert(0, event)
    del events[12:]
    update = {"type": "map.updated", "version": version, "event": event, "cell": {"x": command.x, "y": command.y, "semantic": overrides.get(f"{command.x},{command.y}")}}
    await broadcast(update)
    await broadcast(route_update(planner_event))
    return update


@app.post("/api/vehicle/start")
async def start_vehicle() -> dict:
    global vehicle_running
    vehicle_running = True
    update = {"type": "vehicle.updated", "vehicle": vehicle.copy(), "running": vehicle_running, "route_index": route_index}
    await broadcast(update)
    return update


@app.post("/api/vehicle/stop")
async def stop_vehicle() -> dict:
    global vehicle_running
    vehicle_running = False
    update = {"type": "vehicle.updated", "vehicle": vehicle.copy(), "running": vehicle_running, "route_index": route_index}
    await broadcast(update)
    return update


@app.post("/api/navigation/goal")
async def set_goal(command: GoalCommand) -> dict:
    global waypoints
    x, y = command.x, command.y
    if x >= len(terrain_grid[0]) or y >= len(terrain_grid):
        raise HTTPException(status_code=422, detail="目标点超出地图范围")
    candidate = plan_path(terrain_grid, map_features, overrides, assessments, (vehicle["x"], vehicle["y"]), (x, y))
    if candidate is None:
        raise HTTPException(status_code=409, detail=f"目标点 ({x}, {y}) 不可达或位于障碍区域")
    waypoints = [{"x": x, "y": y}]
    set_path(candidate)
    add_event("NAV.GOAL_SET", "决策", f"导航目标已设置为 ({x:g}, {y:g})")
    update = route_update(events[0])
    await broadcast(update)
    return update


@app.post("/api/events/region")
async def create_region_event(command: RegionEventCommand) -> dict:
    global version
    height, width = len(terrain_grid), len(terrain_grid[0]) if terrain_grid else 0
    if command.x + command.width > width or command.y + command.height > height:
        raise HTTPException(status_code=422, detail="事件范围超出地图边界")
    event_id = str(uuid4())
    area = {"x": command.x, "y": command.y, "width": command.width, "height": command.height}
    if command.event_type == "clear":
        affected_regions = 0
        remaining_regions = []
        for region_event in region_events:
            pieces = subtract_area(region_event["area"], area)
            if len(pieces) != 1 or pieces[0] != region_event["area"]:
                affected_regions += 1
            for index, piece in enumerate(pieces):
                remaining_regions.append({**region_event, "id": region_event["id"] if index == 0 else str(uuid4()), "area": piece})
        region_events[:] = remaining_regions
        removed_obstacles = []
        for key in list(overrides):
            x, y = (int(value) for value in key.split(","))
            if area["x"] <= x < area["x"] + area["width"] and area["y"] <= y < area["y"] + area["height"]:
                removed_obstacles.append(key)
                del overrides[key]
        event = add_event("MAP.EVENTS_CLEARED", "系统", f"已清除范围内 {affected_regions} 个事件区域和 {len(removed_obstacles)} 个障碍标记", source="user")
        version += 1
        if removed_obstacles:
            replan_current_goal()
        update = {"type": "region.events.cleared", "version": version, "event": event, "area": area, "removed_obstacles": removed_obstacles}
        await broadcast(update)
        if removed_obstacles:
            await broadcast(route_update(events[0] if waypoints else None))
        return update

    labels = {"rain": ("ENV.RAIN_STARTED", "环境", "下雨"), "collapse": ("HAZARD.COLLAPSE", "安全", "垮塌")}
    code, kind, name = labels[command.event_type]
    region_event = {"id": event_id, "event_type": command.event_type, "area": area}
    region_events.append(region_event)
    event = add_event(code, kind, f"{name}事件已作用于 {command.width}×{command.height} 格区域", source="user")
    version += 1
    update = {"type": "region.event.created", "version": version, "event": event}
    await broadcast(update)
    return update


def set_path(new_path: list[dict]) -> None:
    global path_points, route_index
    path_points = new_path
    route_index = 0


def replan_current_goal() -> bool:
    if not waypoints:
        return True
    goal = waypoints[-1]
    new_path = plan_path(terrain_grid, map_features, overrides, assessments, (vehicle["x"], vehicle["y"]), (goal["x"], goal["y"]))
    if new_path is None:
        set_path([])
        add_event("PLANNER.NO_PATH", "规划", "环境变化后目标当前不可达")
        return False
    set_path(new_path)
    add_event("PLANNER.PATH_REPLANNED", "规划", f"环境变化后重新规划，路径经过 {len(new_path)} 个格子")
    return True


def add_event(code: str, kind: str, text: str, source: str = "backend") -> dict:
    event = {
        "id": str(uuid4()), "code": code, "type": kind, "text": text,
        "time": datetime.now(timezone.utc).astimezone().strftime("%H:%M:%S"),
        "source": source,
    }
    events.insert(0, event)
    del events[12:]
    return event


@app.websocket("/ws")
async def websocket_updates(websocket: WebSocket) -> None:
    await websocket.accept()
    clients.add(websocket)
    try:
        await websocket.send_json({"type": "snapshot", "data": snapshot()})
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        clients.discard(websocket)

"""Grid A* planner with mobility costs keyed by GOOSE semantic labels.

Ontology classes describe what a region is; these costs are the navigation
policy layered on top of those descriptions. They are deliberately kept here
so policy changes do not alter the source ontology or map annotations.
"""

from __future__ import annotations

import heapq
import math
from itertools import count


# PathRegion-like surfaces are cheap. Natural cover and loose surfaces cost
# more. Open water, rock, barriers and obstacle objects cannot be crossed.
TERRAIN_COST = {
    "asphalt": 1.0,
    "sidewalk": 1.0,
    "bridge": 1.0,
    "tunnel": 1.1,
    "cobble": 1.25,
    "gravel": 1.35,
    "soil": 1.5,
    "low_grass": 1.8,
    "moss": 2.0,
    "snow": 2.6,
    "high_grass": 3.0,
    "leaves": 2.2,
    "forest": 3.2,
    "bush": 4.0,
    "crops": 4.0,
    "rail_track": 2.0,
    "unknown": 2.5,
    "curb": 5.0,
}
BLOCKED_TERRAIN = {"water", "rock", "hedge"}
BLOCKED_FEATURES = {"rock", "tree_trunk", "tree_root", "fence", "debris"}
RAIN_SLOW_TERRAIN = {"soil", "gravel", "crops", "high_grass", "low_grass"}


def _octile(a: tuple[int, int], b: tuple[int, int]) -> float:
    dx, dy = abs(a[0] - b[0]), abs(a[1] - b[1])
    return max(dx, dy) + (math.sqrt(2) - 1) * min(dx, dy)


def plan_path(
    terrain: list[list[str]],
    features: list[dict],
    overrides: dict[str, str],
    region_events: list[dict],
    start: tuple[float, float],
    goal: tuple[float, float],
) -> list[dict] | None:
    """Return cell-center coordinates from the vehicle to the goal, or None."""
    height = len(terrain)
    width = len(terrain[0]) if height else 0
    if not width or not height:
        return None

    start_cell = (max(0, min(width - 1, int(start[0]))), max(0, min(height - 1, int(start[1]))))
    goal_cell = (int(goal[0]), int(goal[1]))
    if not (0 <= goal_cell[0] < width and 0 <= goal_cell[1] < height):
        return None

    blocked_cells = set()
    for feature in features:
        x, y = feature.get("cell", (-1, -1))
        label = feature.get("label")
        if label in BLOCKED_FEATURES:
            blocked_cells.add((x, y))
    for region_event in region_events:
        if region_event.get("event_type") != "collapse":
            continue
        area = region_event["area"]
        for y in range(area["y"], area["y"] + area["height"]):
            for x in range(area["x"], area["x"] + area["width"]):
                blocked_cells.add((x, y))

    rain_areas = [event["area"] for event in region_events if event.get("event_type") == "rain"]

    def cost_at(cell: tuple[int, int]) -> float | None:
        x, y = cell
        if cell != start_cell and (
            terrain[y][x] in BLOCKED_TERRAIN
            or overrides.get(f"{x},{y}") == "obstacle"
            or cell in blocked_cells
        ):
            return None
        cost = TERRAIN_COST.get(terrain[y][x], 2.5)
        if terrain[y][x] in RAIN_SLOW_TERRAIN and any(
            area["x"] <= x < area["x"] + area["width"] and area["y"] <= y < area["y"] + area["height"]
            for area in rain_areas
        ):
            cost *= 1.8
        return cost

    if cost_at(goal_cell) is None:
        return None

    neighbors = ((-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1))
    serial = count()
    frontier: list[tuple[float, int, tuple[int, int]]] = []
    heapq.heappush(frontier, (_octile(start_cell, goal_cell), next(serial), start_cell))
    came_from: dict[tuple[int, int], tuple[int, int] | None] = {start_cell: None}
    cost_so_far = {start_cell: 0.0}

    while frontier:
        _, _, current = heapq.heappop(frontier)
        if current == goal_cell:
            break
        for dx, dy in neighbors:
            nxt = (current[0] + dx, current[1] + dy)
            if not (0 <= nxt[0] < width and 0 <= nxt[1] < height):
                continue
            terrain_cost = cost_at(nxt)
            if terrain_cost is None:
                continue
            diagonal = dx != 0 and dy != 0
            if diagonal and (cost_at((current[0] + dx, current[1])) is None or cost_at((current[0], current[1] + dy)) is None):
                continue
            next_cost = cost_so_far[current] + terrain_cost * (math.sqrt(2) if diagonal else 1.0)
            if next_cost >= cost_so_far.get(nxt, math.inf):
                continue
            came_from[nxt] = current
            cost_so_far[nxt] = next_cost
            priority = next_cost + _octile(nxt, goal_cell)
            heapq.heappush(frontier, (priority, next(serial), nxt))
    else:
        return None

    cells = []
    current = goal_cell
    while current is not None:
        cells.append(current)
        current = came_from[current]
    cells.reverse()
    return [{"x": x + 0.5, "y": y + 0.5} for x, y in cells]

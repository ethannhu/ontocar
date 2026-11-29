"""Vehicle-local event observations, retained until a cell is seen again."""

import math

from backend.types import CellPosition, EventType, RegionEvent

OBSERVATION_RADIUS = 5.0  # Map cells; map.json currently uses 1 metre per cell.
FOG_RADIUS = 2.2
NIGHT_RADIUS = 3.0


def sensor_radius(position: tuple[float, float], known: dict[CellPosition, tuple[tuple[str, EventType], ...]], base: float = OBSERVATION_RADIUS) -> float:
    """Shrink vision only after the vehicle itself has seen fog or night."""
    kinds = {kind for _, kind in known.get((int(position[0]), int(position[1])), ())}
    radius = base
    if "fog" in kinds:
        radius = min(radius, FOG_RADIUS)
    if "night" in kinds:
        radius = min(radius, NIGHT_RADIUS)
    return radius


def visible_cells(position: tuple[float, float], width: int, height: int, radius: float = OBSERVATION_RADIUS) -> set[CellPosition]:
    """Cells whose centres are within the vehicle's circular sensor range."""
    px, py = position
    return {
        (x, y)
        for y in range(max(0, math.floor(py - radius - 0.5)), min(height, math.ceil(py + radius + 0.5)))
        for x in range(max(0, math.floor(px - radius - 0.5)), min(width, math.ceil(px + radius + 0.5)))
        if math.hypot(x + 0.5 - px, y + 0.5 - py) <= radius
    }


def observe_events(
    known: dict[CellPosition, tuple[tuple[str, EventType], ...]],
    position: tuple[float, float],
    width: int,
    height: int,
    active_events: list[RegionEvent],
    radius: float = OBSERVATION_RADIUS,
) -> bool:
    """Refresh visible cells from ground truth; retain observations elsewhere."""
    changed = False
    for x, y in visible_cells(position, width, height, radius):
        current = tuple(sorted(
            (event["id"], event["event_type"])
            for event in active_events
            if (event["area"]["x"] <= x < event["area"]["x"] + event["area"]["width"]
                and event["area"]["y"] <= y < event["area"]["y"] + event["area"]["height"])
        ))
        if known.get((x, y), ()) != current:
            changed = True
            if current:
                known[(x, y)] = current
            else:
                known.pop((x, y), None)
    return changed


def observed_region_events(known: dict[CellPosition, tuple[tuple[str, EventType], ...]]) -> list[RegionEvent]:
    """Represent known event cells as regions for the reasoner and map UI."""
    return [
        {"id": event_id, "event_type": event_type, "area": {"x": x, "y": y, "width": 1, "height": 1}}
        for (x, y), events in sorted(known.items())
        for event_id, event_type in events
    ]

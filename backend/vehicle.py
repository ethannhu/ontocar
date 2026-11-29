"""Vehicle state, local event knowledge, reasoning, and route planning."""

from __future__ import annotations

import math

from backend.observation import observed_region_events
from backend.planner import plan_path
from backend.reasoner import EventReasoner
from backend.types import Assessment, CellPosition, EventType, MapFeature, Point, VehicleState

MEMORY_TTL_SECONDS = 60.0


class Vehicle:
    """A vehicle reasons and plans from event observations supplied to it."""

    def __init__(self, x: float, y: float) -> None:
        self.x = x
        self.y = y
        self.heading = 0.0
        self.running = False
        self.sensor_radius = 5.0
        self.known_event_cells: dict[CellPosition, tuple[tuple[str, EventType], ...]] = {}
        self.event_last_seen: dict[CellPosition, float] = {}
        self.assessments: dict[CellPosition, Assessment] = {}

    @property
    def position(self) -> tuple[float, float]:
        return self.x, self.y

    def move_toward(self, target: Point, elapsed: float) -> bool:
        dx, dy = target["x"] - self.x, target["y"] - self.y
        distance = math.hypot(dx, dy)
        if distance < 0.08:
            return True
        if distance:
            self.heading = math.atan2(dy, dx)
            step = min(distance, 1.2 * elapsed)
            self.x += dx / distance * step
            self.y += dy / distance * step
        return False

    def to_dict(self) -> VehicleState:
        return {"x": self.x, "y": self.y, "heading": self.heading}

    def observe(
        self,
        observed_cells: dict[CellPosition, tuple[tuple[str, EventType], ...]],
        visible: set[CellPosition],
        terrain: list[list[str]],
        reasoner: EventReasoner,
        simulator_time: float,
    ) -> bool:
        """Refresh visible knowledge, retain unseen events briefly, then expire it."""
        timestamp = simulator_time
        previous = self.known_event_cells.copy()
        for cell in visible:
            if cell in observed_cells:
                self.event_last_seen[cell] = timestamp
            else:
                self.event_last_seen.pop(cell, None)
        self.known_event_cells = observed_cells.copy()
        expired = [cell for cell, seen_at in self.event_last_seen.items() if timestamp - seen_at >= MEMORY_TTL_SECONDS]
        for cell in expired:
            self.event_last_seen.pop(cell, None)
            self.known_event_cells.pop(cell, None)
        if self.known_event_cells == previous:
            return False
        self.assessments = reasoner.assess(terrain, observed_region_events(self.known_event_cells))
        return True

    def plan_route(
        self,
        goal: tuple[float, float],
        terrain: list[list[str]],
        features: list[MapFeature],
        overrides: dict[str, str],
    ) -> list[Point] | None:
        return plan_path(terrain, features, overrides, self.assessments, self.position, goal)

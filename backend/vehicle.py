"""Vehicle state, local event knowledge, reasoning, and route planning."""

from __future__ import annotations

import math

from backend.observation import observed_region_events
from backend.planner import plan_path
from backend.reasoner import EventReasoner

MEMORY_TTL_SECONDS = 60.0


class Vehicle:
    """A vehicle reasons and plans from event observations supplied to it."""

    def __init__(self, x: float, y: float) -> None:
        self.x = x
        self.y = y
        self.heading = 0.0
        self.running = False
        self.known_event_cells: dict[tuple[int, int], tuple[tuple[str, str], ...]] = {}
        self.event_last_seen: dict[tuple[int, int], float] = {}
        self.assessments: dict[tuple[int, int], dict] = {}

    @property
    def position(self) -> tuple[float, float]:
        return self.x, self.y

    def move_toward(self, target: dict, elapsed: float) -> bool:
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

    def to_dict(self) -> dict:
        return {"x": self.x, "y": self.y, "heading": self.heading}

    def observe(
        self,
        observed_cells: dict[tuple[int, int], tuple[tuple[str, str], ...]],
        visible: set[tuple[int, int]],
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
        features: list[dict],
        overrides: dict[str, str],
    ) -> list[dict] | None:
        return plan_path(terrain, features, overrides, self.assessments, self.position, goal)

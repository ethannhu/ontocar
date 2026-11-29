"""Shared shapes for map, event, and navigation data."""

from typing import Literal, NotRequired, TypedDict

CellPosition = tuple[int, int]
EventType = Literal["rain", "fog", "snow", "ice", "night", "flood", "collapse"]


class Point(TypedDict):
    x: float
    y: float


class VehicleState(Point):
    heading: float


class MapFeature(TypedDict):
    cell: list[int]
    label: str


class Area(TypedDict):
    x: int
    y: int
    width: int
    height: int


class RegionEvent(TypedDict):
    id: str
    event_type: EventType
    area: Area


Assessment = TypedDict("Assessment", {
    "x": int,
    "y": int,
    "class": str,
    "decision": str,
    "cost_multiplier": float | None,
    "event_ids": list[str],
    "rules": list[str],
})


class EventRecord(TypedDict):
    id: str
    code: str
    type: str
    text: str
    time: str
    source: str
    cell: NotRequired[dict[str, int]]
    reasoning: NotRequired[dict[str, object]]

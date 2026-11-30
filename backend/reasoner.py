"""Ontology-aligned traversability policy.

OWL supplies the vocabulary. The costs below are application policy and stay
in step with src/engine/reasoner.ts, which is what the browser demo runs.
"""

from __future__ import annotations

from pathlib import Path
from xml.etree import ElementTree as ET

from backend.types import Assessment, CellPosition, RegionEvent

CORE = "https://example.org/goose-semantic-map/core#"
ATLAS = "http://www.semanticweb.org/ATLAS/ontologies/2023/3/v205#"
LABEL = "https://example.org/goose-semantic-map/label#"
RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
RDFS = "http://www.w3.org/2000/01/rdf-schema#"
ONTOLOGY_FILE = Path(__file__).resolve().parent.parent / "goose_semantic_map_v2.0.owl"

RAIN_TERRAIN = {"soil", "gravel", "crops", "high_grass", "low_grass"}
ICE_TERRAIN = {"asphalt", "sidewalk", "cobble", "bridge", "curb", "tunnel", "snow"}
FLOOD_TERRAIN = {"soil", "gravel", "low_grass", "high_grass", "crops", "leaves", "moss", "forest", "bush", "rail_track"}
BLOCKED_TERRAIN = {"water", "rock", "hedge"}
RAIN_MULTIPLIER = 1.8
SNOW_MULTIPLIER = 2.05
ICE_MULTIPLIER = 2.7
CAUTION = CORE + "Caution"
BLOCKED = CORE + "Blocked"
SUPPORTED = {"rain", "fog", "snow", "ice", "night", "flood", "collapse"}


class EventReasoner:
    def __init__(self, ontology_file: Path = ONTOLOGY_FILE) -> None:
        root = ET.parse(ontology_file).getroot()
        descriptions = {
            node.get(f"{{{RDF}}}about"): node
            for node in root.findall(f"{{{RDF}}}Description")
            if node.get(f"{{{RDF}}}about")
        }
        required = (
            CORE + "Observation", CORE + "TraversabilityAssessment", CORE + "Blocked",
            CORE + "Caution", CORE + "Pass", CORE + "Unknown", CORE + "hasDecision",
            CORE + "waterDepthM", CORE + "maxWaterDepthM", LABEL + "water", LABEL + "snow",
            LABEL + "obstacle", ATLAS + "weather", ATLAS + "time_of_day", ATLAS + "H2O",
        )
        missing = [iri for iri in required if iri not in descriptions]
        if missing:
            raise ValueError(f"Ontology lacks required terms: {missing}")
        expected_parents = {
            ATLAS + "rain": ATLAS + "weather",
            ATLAS + "fog_haze": ATLAS + "weather",
            ATLAS + "snow_ice": ATLAS + "weather",
            ATLAS + "snow": ATLAS + "H2O",
            ATLAS + "night": ATLAS + "time_of_day",
        }
        for child, parent in expected_parents.items():
            parents = [
                node.get(f"{{{RDF}}}resource")
                for node in descriptions[child].findall(f"{{{RDFS}}}subClassOf")
            ]
            if parent not in parents:
                raise ValueError(f"Ontology does not classify {child} under {parent}")

    def assess(self, terrain: list[list[str]], region_events: list[RegionEvent]) -> dict[CellPosition, Assessment]:
        height = len(terrain)
        width = len(terrain[0]) if height else 0
        result: dict[CellPosition, Assessment] = {}
        for event in region_events:
            kind = event.get("event_type")
            if kind not in SUPPORTED:
                raise ValueError(f"Unsupported event type: {kind}")
            area = event["area"]
            for y in range(max(0, area["y"]), min(height, area["y"] + area["height"])):
                for x in range(max(0, area["x"]), min(width, area["x"] + area["width"])):
                    ground = terrain[y][x]
                    if kind in {"fog", "night"}:
                        continue
                    if kind == "rain" and ground not in RAIN_TERRAIN:
                        continue
                    if kind == "snow" and ground in BLOCKED_TERRAIN:
                        continue
                    if kind == "ice" and ground not in ICE_TERRAIN:
                        continue
                    if kind == "flood" and ground not in FLOOD_TERRAIN:
                        continue
                    cell = (x, y)
                    assessment = result.setdefault(cell, {
                        "x": x, "y": y, "class": CORE + "TraversabilityAssessment",
                        "decision": CAUTION, "cost_multiplier": 1.0,
                        "event_ids": [], "rules": [],
                    })
                    assessment["event_ids"].append(event["id"])
                    rule, multiplier, blocking = _effect(kind, ground)
                    if rule not in assessment["rules"]:
                        assessment["rules"].append(rule)
                    if blocking:
                        assessment["decision"] = BLOCKED
                        assessment["cost_multiplier"] = None
                    elif assessment["decision"] != BLOCKED:
                        assessment["cost_multiplier"] = max(assessment["cost_multiplier"] or 1.0, multiplier or 1.0)
        return result

    def explain(self, region_events: list[RegionEvent], assessments: dict[CellPosition, Assessment], radius: float, position: tuple[float, float]) -> dict[str, object]:
        blocked = sum(item["decision"] == BLOCKED for item in assessments.values())
        caution = sum(item["decision"] == CAUTION for item in assessments.values())
        fog_cells = _cells_of_kind(region_events, "fog")
        night_cells = _cells_of_kind(region_events, "night")
        here = (int(position[0]), int(position[1]))
        here_kinds = {event["event_type"] for event in region_events if event["area"]["x"] == here[0] and event["area"]["y"] == here[1]}
        steps = []
        if _count(assessments, "rain_slows_loose_terrain", blocked=False):
            steps.append(f"降雨把松散地表标成谨慎，代价 ×{RAIN_MULTIPLIER}。")
        if _count(assessments, "snow_cover_raises_cost", blocked=False):
            steps.append(f"积雪（snow ⊂ H2O）把可通行地表代价提到 ×{SNOW_MULTIPLIER}。")
        if _count(assessments, "ice_slows_hard_surface", blocked=False):
            steps.append(f"结冰（snow_ice ⊂ weather）把硬化路面代价提到 ×{ICE_MULTIPLIER}。")
        if _count(assessments, "standing_water_blocks", blocked=True):
            steps.append("积水按 waterDepthM 超过平台能力处理，低洼地表禁行。")
        if _count(assessments, "collapse_blocks", blocked=True):
            steps.append("垮塌按 Blocked 封死，并压过同一格上的谨慎。")
        if "fog" in here_kinds:
            steps.append(f"车在雾里，fog_haze 把观测半径收到 {radius:g}。")
        elif fog_cells:
            steps.append("看过雾，但车还在雾外，半径不变。")
        if "night" in here_kinds:
            steps.append(f"车在夜间区域里，观测半径为 {radius:g}。")
        elif night_cells:
            steps.append("看过夜间区域，车还在外面，半径不变。")
        if blocked and caution:
            steps.append("同一格上，禁行盖过谨慎。")
        if not steps:
            steps.append("这一拍没有改代价，也没有封路。")
        return {"steps": steps, "assessment_count": len(assessments), "blocked": blocked, "caution": caution, "radius": radius}


def _effect(kind: str, _ground: str) -> tuple[str, float | None, bool]:
    if kind == "rain":
        return "rain_slows_loose_terrain", RAIN_MULTIPLIER, False
    if kind == "snow":
        return "snow_cover_raises_cost", SNOW_MULTIPLIER, False
    if kind == "ice":
        return "ice_slows_hard_surface", ICE_MULTIPLIER, False
    if kind == "flood":
        return "standing_water_blocks", None, True
    return "collapse_blocks", None, True


def _count(assessments: dict[CellPosition, Assessment], rule: str, blocked: bool) -> int:
    decision = BLOCKED if blocked else CAUTION
    return sum(rule in item["rules"] and item["decision"] == decision for item in assessments.values())


def _cells_of_kind(region_events: list[RegionEvent], kind: str) -> int:
    return sum(event["event_type"] == kind for event in region_events)

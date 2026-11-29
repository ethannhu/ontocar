"""Small, ontology-aligned rule layer for active environmental events.

OWL supplies the vocabulary and rain's Weather classification. The effects
below are application policy; OWL alone does not imply navigation costs.
"""

from __future__ import annotations

from pathlib import Path
from xml.etree import ElementTree as ET

from backend.types import Assessment, CellPosition, RegionEvent

CORE = "https://example.org/goose-semantic-map/core#"
ATLAS = "http://www.semanticweb.org/ATLAS/ontologies/2023/3/v205#"
RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
RDFS = "http://www.w3.org/2000/01/rdf-schema#"
RAIN_SENSITIVE_TERRAIN = {"soil", "gravel", "crops", "high_grass", "low_grass"}
ONTOLOGY_FILE = Path(__file__).resolve().parent.parent / "goose_semantic_map_v2.0.owl"


class EventReasoner:
    def __init__(self, ontology_file: Path = ONTOLOGY_FILE) -> None:
        root = ET.parse(ontology_file).getroot()
        descriptions = {
            node.get(f"{{{RDF}}}about"): node
            for node in root.findall(f"{{{RDF}}}Description")
            if node.get(f"{{{RDF}}}about")
        }
        required = (CORE + "Observation", CORE + "TraversabilityAssessment",
                    CORE + "Blocked", CORE + "Caution", CORE + "hasDecision", ATLAS + "rain")
        missing = [iri for iri in required if iri not in descriptions]
        if missing:
            raise ValueError(f"Ontology lacks required terms: {missing}")
        rain_parent = descriptions[ATLAS + "rain"].find(f"{{{RDFS}}}subClassOf")
        if rain_parent is None or rain_parent.get(f"{{{RDF}}}resource") != ATLAS + "weather":
            raise ValueError("Ontology does not classify rain as weather")

    def assess(self, terrain: list[list[str]], region_events: list[RegionEvent]) -> dict[CellPosition, Assessment]:
        """Recompute current cell assessments from active events, with provenance."""
        height = len(terrain)
        width = len(terrain[0]) if height else 0
        result: dict[CellPosition, Assessment] = {}
        for event in region_events:
            kind = event.get("event_type")
            if kind not in {"rain", "collapse"}:
                raise ValueError(f"Unsupported event type: {kind}")
            area = event["area"]
            for y in range(max(0, area["y"]), min(height, area["y"] + area["height"])):
                for x in range(max(0, area["x"]), min(width, area["x"] + area["width"])):
                    if kind == "rain" and terrain[y][x] not in RAIN_SENSITIVE_TERRAIN:
                        continue
                    cell = (x, y)
                    assessment = result.setdefault(cell, {
                        "x": x, "y": y, "class": CORE + "TraversabilityAssessment",
                        "decision": CORE + "Caution", "cost_multiplier": 1.0,
                        "event_ids": [], "rules": [],
                    })
                    assessment["event_ids"].append(event["id"])
                    if kind == "collapse":
                        assessment["decision"] = CORE + "Blocked"
                        assessment["cost_multiplier"] = None
                        assessment["rules"].append("collapse_blocks")
                    else:
                        if assessment["decision"] != CORE + "Blocked":
                            assessment["cost_multiplier"] = 1.8
                        assessment["rules"].append("rain_slows_loose_terrain")
        return result

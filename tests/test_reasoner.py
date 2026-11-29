import unittest

from backend.geometry import subtract_area
from backend.planner import plan_path
from backend.reasoner import CORE, EventReasoner


class EventReasonerTests(unittest.TestCase):
    def setUp(self):
        self.reasoner = EventReasoner()
        self.terrain = [["soil", "asphalt", "soil"] for _ in range(3)]

    def test_rain_only_slows_sensitive_terrain(self):
        events = [{"id": "rain-1", "event_type": "rain", "area": {"x": 0, "y": 0, "width": 3, "height": 3}}]
        result = self.reasoner.assess(self.terrain, events)
        self.assertEqual(result[(0, 0)]["decision"], CORE + "Caution")
        self.assertEqual(result[(0, 0)]["cost_multiplier"], 1.8)
        self.assertNotIn((1, 0), result)

    def test_collapse_dominates_rain_and_blocks_route(self):
        terrain = [["soil"] * 3 for _ in range(3)]
        events = [
            {"id": "rain-1", "event_type": "rain", "area": {"x": 0, "y": 0, "width": 3, "height": 3}},
            {"id": "collapse-1", "event_type": "collapse", "area": {"x": 1, "y": 0, "width": 1, "height": 3}},
        ]
        result = self.reasoner.assess(terrain, events)
        self.assertEqual(result[(1, 1)]["decision"], CORE + "Blocked")
        self.assertEqual(result[(1, 1)]["event_ids"], ["rain-1", "collapse-1"])
        self.assertIsNone(plan_path(terrain, [], {}, result, (0.5, 1.5), (2.5, 1.5)))

    def test_weather_rules_diverge_by_terrain(self):
        terrain = [["asphalt", "soil", "water"]]
        ice = self.reasoner.assess(terrain, [{"id": "ice-1", "event_type": "ice", "area": {"x": 0, "y": 0, "width": 3, "height": 1}}])
        self.assertEqual(ice[(0, 0)]["cost_multiplier"], 2.7)
        self.assertNotIn((1, 0), ice)
        self.assertNotIn((2, 0), ice)
        snow = self.reasoner.assess(terrain, [
            {"id": "rain-1", "event_type": "rain", "area": {"x": 0, "y": 0, "width": 3, "height": 1}},
            {"id": "snow-1", "event_type": "snow", "area": {"x": 0, "y": 0, "width": 3, "height": 1}},
        ])
        self.assertEqual(snow[(1, 0)]["cost_multiplier"], 2.05)
        self.assertNotIn((2, 0), snow)
        flood = self.reasoner.assess(terrain, [{"id": "flood-1", "event_type": "flood", "area": {"x": 0, "y": 0, "width": 3, "height": 1}}])
        self.assertIsNone(flood[(1, 0)]["cost_multiplier"])
        self.assertNotIn((0, 0), flood)
        self.assertEqual(self.reasoner.assess(terrain, [{"id": "fog-1", "event_type": "fog", "area": {"x": 0, "y": 0, "width": 3, "height": 1}}]), {})

    def test_clearing_region_retracts_assessment(self):
        area = {"x": 0, "y": 0, "width": 3, "height": 3}
        cleared = {"x": 1, "y": 1, "width": 1, "height": 1}
        events = [{"id": "collapse-1", "event_type": "collapse", "area": piece}
                  for piece in subtract_area(area, cleared)]
        result = self.reasoner.assess(self.terrain, events)
        self.assertNotIn((1, 1), result)
        self.assertEqual(result[(0, 0)]["decision"], CORE + "Blocked")


if __name__ == "__main__":
    unittest.main()

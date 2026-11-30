import asyncio
import unittest

from backend import main
from backend.observation import observe_events, observed_region_events, sensor_radius, visible_cells
from backend.planner import plan_path
from backend.reasoner import EventReasoner


class ObservationTests(unittest.TestCase):
    def test_circular_range_and_retained_knowledge(self):
        self.assertIn((5, 0), visible_cells((0.5, 0.5), 12, 12))
        self.assertNotIn((5, 5), visible_cells((0.5, 0.5), 12, 12))
        event = {"id": "collapse-1", "event_type": "collapse", "area": {"x": 8, "y": 1, "width": 1, "height": 1}}
        known = {}
        self.assertFalse(observe_events(known, (0.5, 1.5), 12, 3, [event]))
        self.assertFalse(known)
        self.assertTrue(observe_events(known, (4.5, 1.5), 12, 3, [event]))
        self.assertIn((8, 1), known)
        self.assertFalse(observe_events(known, (0.5, 1.5), 12, 3, []))
        self.assertIn((8, 1), known)  # Clearing outside sensor range is not yet known.
        self.assertTrue(observe_events(known, (4.5, 1.5), 12, 3, []))
        self.assertNotIn((8, 1), known)

    def test_fog_and_night_shrink_only_the_occupied_cell(self):
        self.assertEqual(sensor_radius((1.5, 1.5), {(1, 1): (("fog-1", "fog"),)}), 2.2)
        self.assertEqual(sensor_radius((1.5, 1.5), {(1, 1): (("night-1", "night"), ("fog-1", "fog"))}), 2.2)
        self.assertEqual(sensor_radius((1.5, 1.5), {(4, 1): (("fog-1", "fog"),)}), 5.0)

    def test_route_changes_only_after_discovery(self):
        terrain = [["asphalt"] * 12 for _ in range(3)]
        event = {"id": "collapse-1", "event_type": "collapse", "area": {"x": 8, "y": 0, "width": 1, "height": 3}}
        known = {}
        observe_events(known, (0.5, 1.5), 12, 3, [event])
        unseen = EventReasoner().assess(terrain, observed_region_events(known))
        self.assertIsNotNone(plan_path(terrain, [], {}, unseen, (0.5, 1.5), (11.5, 1.5)))
        observe_events(known, (6.5, 1.5), 12, 3, [event])
        seen = EventReasoner().assess(terrain, observed_region_events(known))
        self.assertIsNone(plan_path(terrain, [], {}, seen, (6.5, 1.5), (11.5, 1.5)))

    def test_event_endpoint_updates_only_local_knowledge(self):
        main.region_events.clear()
        main.overrides.clear()
        main.waypoints.clear()
        main.vehicle.x, main.vehicle.y = 1.5, 1.5
        main.load_map()
        command = main.RegionEventCommand(event_type="collapse", x=20, y=20, width=1, height=1)
        asyncio.run(main.create_region_event(command))
        self.assertNotIn((20, 20), main.vehicle.assessments)
        self.assertEqual(main.snapshot()["region_events"], [])
        main.vehicle.x, main.vehicle.y = 19.5, 20.5
        self.assertTrue(asyncio.run(main.process_observation(0.1)))
        self.assertIn((20, 20), main.vehicle.assessments)
        asyncio.run(main.create_region_event(main.RegionEventCommand(event_type="clear", x=20, y=20, width=1, height=1)))
        self.assertIn((20, 20), main.vehicle.assessments)
        self.assertTrue(asyncio.run(main.process_observation(0.2)))
        self.assertNotIn((20, 20), main.vehicle.assessments)
        main.region_events.clear()


if __name__ == "__main__":
    unittest.main()

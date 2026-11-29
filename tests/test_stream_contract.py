import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from backend import main


class StreamContractTests(unittest.TestCase):
    def setUp(self):
        main.region_events.clear()
        main.overrides.clear()
        main.waypoints.clear()
        main.path_points.clear()
        main.events.clear()
        main.vehicle.update(x=7.5, y=24.5, heading=0.0)
        main.load_map()

    def tearDown(self):
        main.region_events.clear()
        main.overrides.clear()
        main.waypoints.clear()
        main.path_points.clear()
        main.events.clear()

    def test_static_map_and_reconnect_snapshot_have_separate_data(self):
        static = asyncio.run(main.get_map())
        state = main.snapshot()
        self.assertEqual(len(static["cells"]), static["cols"] * static["rows"])
        self.assertIn("features", static)
        self.assertNotIn("cells", state)
        self.assertNotIn("region_events", static)
        self.assertIn("region_events", state)
        self.assertIn("semantic_overrides", state)

    def test_observed_event_pushes_overlay_and_route(self):
        command = main.RegionEventCommand(event_type="rain", x=7, y=24, width=1, height=1)
        with patch.object(main, "broadcast", new_callable=AsyncMock) as broadcast:
            asyncio.run(main.create_region_event(command))
        updates = [call.args[0] for call in broadcast.await_args_list]
        self.assertEqual([update["type"] for update in updates], ["region.event.created", "events.updated", "route.updated"])
        self.assertEqual(updates[1]["region_events"][0]["event_type"], "rain")

    def test_semantic_change_pushes_overlay_without_new_terrain(self):
        with patch.object(main, "broadcast", new_callable=AsyncMock) as broadcast:
            asyncio.run(main.map_click(main.MapCommand(x=7, y=24, action="obstacle")))
        updates = [call.args[0] for call in broadcast.await_args_list]
        self.assertEqual([update["type"] for update in updates], ["map.updated", "route.updated"])
        self.assertEqual(updates[0]["cell"]["semantic"], "obstacle")
        self.assertNotIn("cells", updates[0])

    def test_invalid_coordinates_still_return_422(self):
        with self.assertRaises(HTTPException) as cell_error:
            asyncio.run(main.map_click(main.MapCommand(x=60, y=0, action="obstacle")))
        self.assertEqual(cell_error.exception.status_code, 422)
        with self.assertRaises(HTTPException) as region_error:
            asyncio.run(main.create_region_event(main.RegionEventCommand(event_type="rain", x=59, y=37, width=2, height=1)))
        self.assertEqual(region_error.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()

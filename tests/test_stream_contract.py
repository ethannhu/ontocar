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
        main.vehicle.x, main.vehicle.y, main.vehicle.heading = 7.5, 24.5, 0.0
        main.vehicle.running = False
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
        self.assertIn("world_region_events", state)
        self.assertIn("semantic_overrides", state)

    def test_event_submission_waits_for_sensor_tick(self):
        command = main.RegionEventCommand(event_type="rain", x=7, y=24, width=1, height=1)
        with patch.object(main, "broadcast", new_callable=AsyncMock) as broadcast:
            asyncio.run(main.create_region_event(command))
            self.assertEqual([call.args[0]["type"] for call in broadcast.await_args_list], ["region.event.created"])
            self.assertEqual(main.vehicle.assessments, {})
            self.assertEqual(main.snapshot()["region_events"], [])
            self.assertEqual(len(main.snapshot()["world_region_events"]), 1)
            asyncio.run(main.process_observation(0.1))
        updates = [call.args[0] for call in broadcast.await_args_list]
        self.assertEqual([update["type"] for update in updates], ["region.event.created", "events.updated", "route.updated"])
        self.assertEqual(updates[1]["region_events"][0]["event_type"], "rain")
        self.assertEqual(updates[2]["event"]["code"], "MAP.EVENT_OBSERVED")
        self.assertEqual(updates[0]["world_region_events"], main.snapshot()["world_region_events"])

    def test_clear_updates_world_outline_before_vehicle_observation(self):
        command = main.RegionEventCommand(event_type="collapse", x=7, y=24, width=1, height=1)
        with patch.object(main, "broadcast", new_callable=AsyncMock):
            asyncio.run(main.create_region_event(command))
            asyncio.run(main.process_observation(0.1))
            cleared = asyncio.run(main.create_region_event(main.RegionEventCommand(event_type="clear", x=7, y=24, width=1, height=1)))
        self.assertEqual(cleared["world_region_events"], [])
        self.assertEqual(len(main.snapshot()["region_events"]), 1)
        with patch.object(main, "broadcast", new_callable=AsyncMock):
            asyncio.run(main.process_observation(0.2))
        self.assertEqual(main.snapshot()["region_events"], [])

    def test_semantic_change_pushes_overlay_without_new_terrain(self):
        with patch.object(main, "broadcast", new_callable=AsyncMock) as broadcast:
            asyncio.run(main.map_click(main.MapCommand(x=7, y=24, action="obstacle")))
        updates = [call.args[0] for call in broadcast.await_args_list]
        self.assertEqual([update["type"] for update in updates], ["map.updated", "route.updated"])
        self.assertEqual(updates[0]["cell"]["semantic"], "obstacle")
        self.assertNotIn("cells", updates[0])

    def test_stopped_vehicle_sensor_tick_discovers_event(self):
        async def run_sensor_tick():
            await main.create_region_event(main.RegionEventCommand(event_type="collapse", x=7, y=24, width=1, height=1))
            task = asyncio.create_task(main.simulation_loop())
            try:
                await asyncio.sleep(0.15)
            finally:
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task

        with patch.object(main, "broadcast", new_callable=AsyncMock):
            asyncio.run(run_sensor_tick())
        self.assertIn((7, 24), main.vehicle.assessments)
        self.assertTrue(any(event["code"] == "MAP.EVENT_OBSERVED" for event in main.events))

    def test_invalid_coordinates_still_return_422(self):
        with self.assertRaises(HTTPException) as cell_error:
            asyncio.run(main.map_click(main.MapCommand(x=60, y=0, action="obstacle")))
        self.assertEqual(cell_error.exception.status_code, 422)
        with self.assertRaises(HTTPException) as region_error:
            asyncio.run(main.create_region_event(main.RegionEventCommand(event_type="rain", x=59, y=37, width=2, height=1)))
        self.assertEqual(region_error.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()

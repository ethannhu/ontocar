import unittest

from backend.planner import plan_path
from backend.vehicle import Vehicle


class ReplanningTests(unittest.TestCase):
    def test_replan_does_not_steer_back_to_current_cell_center(self):
        terrain = [["asphalt"] * 4]
        vehicle = Vehicle(1.8, 0.5)
        route = plan_path(terrain, [], {}, {}, vehicle.position, (3.5, 0.5))
        self.assertEqual(route, [{"x": 2.5, "y": 0.5}, {"x": 3.5, "y": 0.5}])
        vehicle.move_toward(route[0], 0.1)
        self.assertGreater(vehicle.x, 1.8)

    def test_goal_in_current_cell_still_has_destination(self):
        route = plan_path([["asphalt"]], [], {}, {}, (0.8, 0.5), (0.5, 0.5))
        self.assertEqual(route, [{"x": 0.5, "y": 0.5}])


if __name__ == "__main__":
    unittest.main()

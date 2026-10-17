import numpy as np

from uge_rl.evaluation import from_q_values, from_search_root, to_unit
from uge_rl.mcts import Node


def test_to_unit_maps_reward_scale_and_clips():
    np.testing.assert_allclose(to_unit(np.array([-1.0, 0.0, 1.0, 3.0, -2.0])), [0.0, 0.5, 1.0, 1.0, 0.0])


def test_from_search_root_uses_visited_edges_only():
    root = Node("{}", "p1", np.array([3, 7, 9]), np.zeros(4, dtype=np.float32))
    root.add_visit(0, 4, 2.0)  # Q = 0.5 → 0.75
    root.add_visit(2, 1, -1.0)  # Q = -1 → 0
    ev = from_search_root(root)
    assert ev.action_ids == [3, 9]
    np.testing.assert_allclose(ev.values, [0.75, 0.0])
    assert ev.visits == [4, 1]


def test_from_q_values_covers_legal_actions():
    q = np.array([0.2, -0.6, 5.0, 0.0])
    ev = from_q_values(q, np.array([1, 2]))
    assert ev.action_ids == [1, 2]
    np.testing.assert_allclose(ev.values, [0.2, 1.0])
    assert ev.visits == [1, 1]

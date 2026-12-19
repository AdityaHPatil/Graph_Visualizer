from math import isfinite
import unittest

from main import GraphRequest, detect_communities


class DetectCommunitiesTests(unittest.TestCase):
    def test_directed_weighted_graph_returns_a_membership_for_each_node(self):
        graph = GraphRequest.model_validate(
            {
                "directed": True,
                "nodes": [{"id": node_id} for node_id in ("a", "b", "c", "d")],
                "edges": [
                    {"id": "ab", "source": "a", "target": "b", "weight": 4},
                    {"id": "ba", "source": "b", "target": "a", "weight": 4},
                    {"id": "cd", "source": "c", "target": "d", "weight": 3},
                    {"id": "dc", "source": "d", "target": "c", "weight": 3},
                ],
            }
        )

        result = detect_communities(graph)

        self.assertEqual(set(result["membership"]), {"a", "b", "c", "d"})
        self.assertEqual(
            sorted(node_id for group in result["communities"] for node_id in group["nodes"]),
            ["a", "b", "c", "d"],
        )
        self.assertTrue(isfinite(result["quality"]))

    def test_edgeless_graph_returns_singleton_communities(self):
        graph = GraphRequest.model_validate(
            {
                "directed": False,
                "nodes": [{"id": "a"}, {"id": "b"}],
                "edges": [],
            }
        )

        result = detect_communities(graph)

        self.assertEqual(len(result["communities"]), 2)
        self.assertEqual(result["quality"], 0.0)

    def test_rejects_edges_with_unknown_endpoints(self):
        with self.assertRaises(ValueError):
            GraphRequest.model_validate(
                {
                    "directed": True,
                    "nodes": [{"id": "a"}],
                    "edges": [{"source": "a", "target": "missing", "weight": 1}],
                }
            )

    def test_rejects_non_positive_edge_weights(self):
        with self.assertRaises(ValueError):
            GraphRequest.model_validate(
                {
                    "directed": True,
                    "nodes": [{"id": "a"}, {"id": "b"}],
                    "edges": [{"source": "a", "target": "b", "weight": 0}],
                }
            )


if __name__ == "__main__":
    unittest.main()

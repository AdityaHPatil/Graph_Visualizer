from math import isfinite
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from main import (
    CommunityRequest,
    GraphRequest,
    detect_communities,
    find_communities,
)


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

    def test_graph_cache_identity_requires_both_graph_id_and_revision(self):
        with self.assertRaises(ValueError):
            CommunityRequest.model_validate(
                {
                    "directed": True,
                    "nodes": [],
                    "edges": [],
                    "graphId": "graph-1",
                }
            )

        request = CommunityRequest.model_validate(
            {
                "directed": True,
                "nodes": [],
                "edges": [],
                "graphId": "graph-1",
                "revision": 4,
            }
        )
        self.assertEqual(request.graph_id, "graph-1")


class CommunityCacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_saved_graph_results_use_revision_and_direction_cache_key(self):
        class FakeRedis:
            def __init__(self):
                self.values = {}
                self.writes = []

            async def get(self, key):
                return self.values.get(key)

            async def set(self, key, value, ex):
                self.values[key] = value
                self.writes.append((key, ex))

        redis = FakeRedis()
        graph_request = CommunityRequest.model_validate(
            {
                "directed": False,
                "nodes": [{"id": "a"}, {"id": "b"}],
                "edges": [{"source": "a", "target": "b", "weight": 1}],
                "graphId": "graph-1",
                "revision": 3,
            }
        )
        request = SimpleNamespace(
            app=SimpleNamespace(state=SimpleNamespace(redis=redis))
        )

        first_result = await find_communities(graph_request, request)
        cache_key = "communities:graph-1:r3:false"
        self.assertEqual(redis.writes[0][0], cache_key)
        self.assertIn("graph_hash", json.loads(redis.values[cache_key]))

        with patch("main.detect_communities", side_effect=AssertionError("cache miss")):
            cached_result = await find_communities(graph_request, request)
        self.assertEqual(cached_result, first_result)


if __name__ == "__main__":
    unittest.main()

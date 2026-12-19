from __future__ import annotations

from math import isfinite
from typing import Any

import igraph as ig
import leidenalg
from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class GraphNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=512)
    label: str | None = None


class GraphEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = None
    source: str = Field(min_length=1, max_length=512)
    target: str = Field(min_length=1, max_length=512)
    weight: float = Field(default=1.0, gt=0)

    @field_validator("weight")
    @classmethod
    def validate_finite_weight(cls, value: float) -> float:
        if not isfinite(value):
            raise ValueError("Edge weights must be finite")
        return value


class GraphRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nodes: list[GraphNode]
    edges: list[GraphEdge]
    directed: bool

    @model_validator(mode="after")
    def validate_graph(self) -> GraphRequest:
        node_ids = [node.id for node in self.nodes]
        if len(node_ids) != len(set(node_ids)):
            raise ValueError("Node IDs must be unique")

        known_ids = set(node_ids)
        if any(
            edge.source not in known_ids or edge.target not in known_ids
            for edge in self.edges
        ):
            raise ValueError("Every edge endpoint must refer to a node")

        return self


app = FastAPI(title="Graph Visualizer Leiden API")


def detect_communities(graph_data: GraphRequest) -> dict[str, Any]:
    node_ids = [node.id for node in graph_data.nodes]
    if not node_ids:
        return {"communities": [], "membership": {}, "quality": 0.0}

    index_by_id = {node_id: index for index, node_id in enumerate(node_ids)}
    edge_list = [
        (index_by_id[edge.source], index_by_id[edge.target])
        for edge in graph_data.edges
    ]

    graph = ig.Graph(
        n=len(node_ids),
        edges=edge_list,
        directed=graph_data.directed,
    )

    if graph_data.edges:
        graph.es["weight"] = [edge.weight for edge in graph_data.edges]

    if graph.ecount() == 0:
        partition_membership = list(range(graph.vcount()))
        quality = 0.0
    else:
        partition = leidenalg.find_partition(
            graph,
            leidenalg.ModularityVertexPartition,
            weights="weight" if graph_data.edges else None,
            n_iterations=2,
            seed=42,
        )
        partition_membership = partition.membership
        quality = float(partition.quality())

    grouped_nodes: dict[int, list[str]] = {}
    for node_id, community_id in zip(node_ids, partition_membership, strict=True):
        grouped_nodes.setdefault(community_id, []).append(node_id)

    ordered_groups = sorted(
        grouped_nodes.values(),
        key=lambda members: min(index_by_id[node_id] for node_id in members),
    )
    membership: dict[str, int] = {}
    communities = []

    for community_id, members in enumerate(ordered_groups):
        communities.append({"id": community_id, "nodes": members})
        membership.update({node_id: community_id for node_id in members})

    return {
        "communities": communities,
        "membership": membership,
        "quality": quality,
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/communities")
def find_communities(graph_data: GraphRequest) -> dict[str, Any]:
    return detect_communities(graph_data)

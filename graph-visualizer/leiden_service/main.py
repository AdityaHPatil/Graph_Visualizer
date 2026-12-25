from __future__ import annotations

import hashlib
import json
import logging
import os
from contextlib import asynccontextmanager
from math import isfinite
from typing import Any

import igraph as ig
import leidenalg
from fastapi import FastAPI, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from redis.asyncio import Redis
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)
COMMUNITY_CACHE_TTL_SECONDS = 3600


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


class CommunityRequest(GraphRequest):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    graph_id: str | None = Field(default=None, alias="graphId", min_length=1, max_length=512)
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def validate_cache_identity(self) -> CommunityRequest:
        if (self.graph_id is None) != (self.revision is None):
            raise ValueError("graphId and revision must be provided together")
        return self


@asynccontextmanager
async def lifespan(app: FastAPI):
    redis_url = os.getenv("REDIS_URL")
    app.state.redis = (
        Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=1,
            socket_timeout=1,
        )
        if redis_url
        else None
    )
    if app.state.redis:
        try:
            await app.state.redis.ping()
        except RedisError:
            logger.exception("Redis cache is unavailable; Leiden will run without caching")
    try:
        yield
    finally:
        if app.state.redis:
            await app.state.redis.aclose()


app = FastAPI(title="Graph Visualizer Leiden API", lifespan=lifespan)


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
async def find_communities(
    graph_data: CommunityRequest,
    request: Request,
) -> dict[str, Any]:
    redis: Redis | None = request.app.state.redis
    cache_key = None
    if graph_data.graph_id is not None and graph_data.revision is not None:
        directed = str(graph_data.directed).lower()
        cache_key = (
            f"communities:{graph_data.graph_id}:r{graph_data.revision}:{directed}"
        )
    graph_hash = hashlib.sha256(
        json.dumps(
            graph_data.model_dump(exclude={"graph_id", "revision"}),
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()

    if redis and cache_key:
        try:
            cached_result = await redis.get(cache_key)
            if cached_result is not None:
                cached_entry = json.loads(cached_result)
                if (
                    isinstance(cached_entry, dict)
                    and cached_entry.get("graph_hash") == graph_hash
                    and isinstance(cached_entry.get("result"), dict)
                ):
                    return cached_entry["result"]
        except (RedisError, json.JSONDecodeError):
            logger.exception("Could not read Leiden result from Redis cache")

    result = detect_communities(graph_data)
    if redis and cache_key:
        try:
            await redis.set(
                cache_key,
                json.dumps(
                    {"graph_hash": graph_hash, "result": result},
                    separators=(",", ":"),
                ),
                ex=COMMUNITY_CACHE_TTL_SECONDS,
            )
        except RedisError:
            logger.exception("Could not write Leiden result to Redis cache")
    return result

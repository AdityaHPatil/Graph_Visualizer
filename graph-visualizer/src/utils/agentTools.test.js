import assert from "node:assert/strict";
import test from "node:test";
import {
  agentTools,
  executeAgentTool,
  validateGraphScope,
} from "./agentTools.js";

const nodes = [
  { id: "a", label: "A" },
  { id: "b", label: "B" },
  { id: "c", label: "C" },
];

const undirectedPath = {
  nodes,
  edges: [
    { id: "ab", source: "a", target: "b", weight: 2 },
    { id: "bc", source: "b", target: "c", weight: 1 },
  ],
  directed: false,
};

test("agent tool catalog exposes each graph algorithm", () => {
  assert.deepEqual(
    agentTools.map((tool) => tool.function.name),
    [
      "analyze_degrees",
      "run_bfs",
      "run_dfs",
      "run_dijkstra",
      "run_kruskal_mst",
      "run_tarjan",
      "find_communities",
    ],
  );
});

test("validates graph scope and returns scoped BFS visualization", async () => {
  assert.equal(validateGraphScope(undirectedPath), true);
  assert.equal(
    validateGraphScope({
      ...undirectedPath,
      edges: [{ id: "invalid", source: "a", target: "missing" }],
    }),
    false,
  );

  const result = await executeAgentTool(
    "run_bfs",
    { start: "A" },
    undirectedPath,
  );

  assert.deepEqual(
    result.output.order.map((item) => item.label),
    ["A", "B", "C"],
  );
  assert.deepEqual(result.visualization.order, ["a", "b", "c"]);
  assert.equal(result.output.visitedCount, 3);

  const dfsResult = await executeAgentTool(
    "run_dfs",
    { start: "A" },
    undirectedPath,
  );
  const degreeResult = await executeAgentTool(
    "analyze_degrees",
    {},
    undirectedPath,
  );

  assert.deepEqual(
    dfsResult.output.order.map((item) => item.label),
    ["A", "B", "C"],
  );
  assert.deepEqual(degreeResult.visualization.degreeByNode, {
    a: 1,
    b: 2,
    c: 1,
  });
});

test("Tarjan highlights articulation points and bridges; Kruskal returns MST", async () => {
  const tarjanResult = await executeAgentTool(
    "run_tarjan",
    {},
    undirectedPath,
  );
  const mstResult = await executeAgentTool(
    "run_kruskal_mst",
    {},
    undirectedPath,
  );

  assert.deepEqual(tarjanResult.output.articulationPoints, [
    { id: "b", label: "B" },
  ]);
  assert.deepEqual(tarjanResult.visualization.bridges, ["bc", "ab"]);
  assert.equal(mstResult.output.totalWeight, 3);
  assert.equal(mstResult.visualization.edges.length, 2);
});

test("Dijkstra and Leiden return data and canvas visualizations", async () => {
  const directedGraph = {
    nodes,
    directed: true,
    edges: [
      { id: "ab", source: "a", target: "b", weight: 2 },
      { id: "bc", source: "b", target: "c", weight: 3 },
      { id: "ac", source: "a", target: "c", weight: 10 },
    ],
  };
  const shortestPath = await executeAgentTool(
    "run_dijkstra",
    { start: "A", target: "C" },
    directedGraph,
  );
  const communities = await executeAgentTool(
    "find_communities",
    {},
    directedGraph,
    {
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          communities: [["a", "b"], ["c"]],
          membership: { a: 0, b: 0, c: 1 },
        }),
      }),
    },
  );

  assert.deepEqual(shortestPath.output.shortestPath, {
    distance: 5,
    nodes: ["A", "B", "C"],
    edgeIds: ["ab", "bc"],
  });
  assert.deepEqual(shortestPath.visualization.pathEdgeIds, ["ab", "bc"]);
  assert.equal(communities.output.communityCount, 2);
  assert.deepEqual(communities.visualization.membership, {
    a: 0,
    b: 0,
    c: 1,
  });
});

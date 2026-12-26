import bfs from "../algorithms/bfs.js";
import dfs from "../algorithms/dfs.js";
import dijkstra from "../algorithms/dijkstra.js";
import Kruskal from "../algorithms/kruskal.js";
import tarjan from "../algorithms/tarjan.js";

export const MAX_NODES = 500;
export const MAX_EDGES = 2000;

//agentTools is a catalog (or menu) of capabilities that tells an AI model what actions it is allowed to take and how to ask for them.
// an array of plain JS objects 
export const agentTools = [
  {
    type: "function",
    function: {
      name: "analyze_degrees",
      description:
        "Calculate degree metrics (in-degree and out-degree for directed graphs, total degree for undirected graphs) for all nodes in the current graph scope.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_bfs",
      description:
        "Run Breadth-First Search (BFS) from a start node and highlight the BFS traversal coloring on the graph canvas. Returns traversal order, hop distances, and unreachable nodes.",
      parameters: {
        type: "object",
        properties: {
          start: {
            type: "string",
            description: "The label or ID of the start node for BFS.",
          },
        },
        required: ["start"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_dfs",
      description:
        "Run Depth-First Search (DFS) from a start node and highlight the DFS traversal coloring on the graph canvas. Returns traversal order, DFS depth distances, and unreachable nodes.",
      parameters: {
        type: "object",
        properties: {
          start: {
            type: "string",
            description: "The label or ID of the start node for DFS.",
          },
        },
        required: ["start"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_dijkstra",
      description:
        "Run Dijkstra's shortest-path algorithm from a start node (non-negative weights only) and highlight the result on the graph canvas. Optionally specify a target node to reconstruct and highlight the exact shortest path.",
      parameters: {
        type: "object",
        properties: {
          start: {
            type: "string",
            description: "The label or ID of the start node.",
          },
          target: {
            type: "string",
            description: "Optional label or ID of a destination node.",
          },
        },
        required: ["start"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_kruskal_mst",
      description:
        "Run Kruskal's Minimum Spanning Tree (MST) algorithm on an undirected weighted graph and highlight the MST edges in green on the graph canvas.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_tarjan",
      description:
        "Run Tarjan's algorithm on an undirected graph to find both articulation points (cut vertices, colored amber) and bridges (cut edges, colored green) and highlight them on the graph canvas.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_communities",
      description:
        "Run Leiden community detection via the Python FastAPI microservice (directed modularity, positive edge weights required) and color nodes by community membership on the graph canvas.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
    },
  },
];

export function validateGraphScope(scope) {
  if (!scope || typeof scope !== "object") return false;
  const { nodes, edges, directed } = scope;

  if (
    !Array.isArray(nodes) ||
    !Array.isArray(edges) ||
    typeof directed !== "boolean" ||
    nodes.length > MAX_NODES ||
    edges.length > MAX_EDGES
  ) {
    return false;
  }

  const ids = new Set();
  //every node must have a label and unique id
  for (const node of nodes) {
    if (
      !node ||
      typeof node.id !== "string" ||
      !node.id.trim() ||
      typeof node.label !== "string" ||
      ids.has(node.id)
    ) {
      return false;
    }
    ids.add(node.id);
  }

  // only those edges which have both ends in the lasso selection
  for (const edge of edges) {
    if (
      !edge ||
      typeof edge.id !== "string" ||
      !edge.id.trim() ||
      typeof edge.source !== "string" ||
      typeof edge.target !== "string" ||
      !ids.has(edge.source) ||
      !ids.has(edge.target)
    ) {
      return false;
    }

    //if edge weight is undefined or edge weight is null or edge weight is not a number or edge weight is +- inf return false 
    if (
      edge.weight !== undefined &&
      edge.weight !== null &&
      (typeof edge.weight !== "number" || !Number.isFinite(edge.weight))
    ) {
      return false;
    }
  }

  return true;
}

function getEdgeWeight(edge) {
  return typeof edge.weight === "number" && Number.isFinite(edge.weight)
    ? edge.weight
    : 1;
}

// addign weights for all edges
function buildNormalizedEdges(edges) {
  return edges.map((edge) => ({
    ...edge,
    weight: getEdgeWeight(edge),
  }));
}

// node id to node label
function makeLabelMap(nodes) {
  return new Map(nodes.map((node) => [node.id, node.label]));
}

export function resolveNode(nodes, ref) {
  if (typeof ref !== "string" || !ref.trim()) {
    return { error: "Missing start/target node reference." };
  }

  const query = ref.trim();
  const byId = nodes.find((node) => node.id === query);
  if (byId) return { node: byId };

  const exactLabel = nodes.filter((node) => node.label === query);
  if (exactLabel.length === 1) return { node: exactLabel[0] };
  if (exactLabel.length > 1) {
    return {
      error: `Multiple nodes share the label "${query}". Please specify the node ID.`,
    };
  }

  const lower = query.toLowerCase();
  const ciLabel = nodes.filter((node) => node.label.toLowerCase() === lower);
  if (ciLabel.length === 1) return { node: ciLabel[0] };
  if (ciLabel.length > 1) {
    return {
      error: `Multiple nodes match "${query}" (case-insensitive). Please specify the exact label or ID.`,
    };
  }

  const available = nodes.slice(0, 20).map((n) => n.label).join(", ");
  return {
    error: `Node "${query}" was not found in the current scope. Available labels include: ${available || "(none)"}`,
  };
}


//node---> {nodeid, nodelabel, inDegree, outDegree, totalDegree}
function computeDegrees(nodes, edges, directed) {
  const degrees = new Map();

  //if graph is directed
  if (directed) {
    for (const node of nodes) {
      degrees.set(node.id, { inDegree: 0, outDegree: 0 });
    }
    for (const edge of edges) {
      degrees.get(edge.source).outDegree += 1;
      degrees.get(edge.target).inDegree += 1;
    }
    return nodes.map((node) => {
      const counts = degrees.get(node.id);
      return {
        id: node.id,
        label: node.label,
        inDegree: counts.inDegree,
        outDegree: counts.outDegree,
        totalDegree: counts.inDegree + counts.outDegree,
      };
    });
  }

  //if graph is undirected
  for (const node of nodes) {
    degrees.set(node.id, 0);
  }
  for (const edge of edges) {
    degrees.set(edge.source, degrees.get(edge.source) + 1);
    if (edge.source !== edge.target) {
      degrees.set(edge.target, degrees.get(edge.target) + 1);
    }
  }
  return nodes.map((node) => ({
    id: node.id,
    label: node.label,
    degree: degrees.get(node.id),
    totalDegree: degrees.get(node.id),
  }));
}


// shortest path between two nodes startId, targetId and reconstructs the exact nodes and edges used in that path
function reconstructShortestPath(nodes, edges, startId, targetId, directed) {
  const adj = new Map(nodes.map((n) => [n.id, []]));

  // adj is a map 
  // "1" => [{ node: "2", weight: 2, id: "e1" }]
  for (const edge of edges) {
    adj.get(edge.source).push({ node: edge.target, weight: edge.weight, id: edge.id });
    if (!directed && edge.source !== edge.target) {
      adj.get(edge.target).push({ node: edge.source, weight: edge.weight, id: edge.id });
    }
  }

  const dist = new Map(nodes.map((n) => [n.id, Infinity]));
  const prev = new Map();
  const visited = new Set();
  dist.set(startId, 0);

  while (visited.size < nodes.length) {
    let bestNode = null;
    let bestDist = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < bestDist) {
        bestDist = d;
        bestNode = id;
      }
    }
    if (bestNode === null || bestNode === targetId) break;
    visited.add(bestNode);

    for (const next of adj.get(bestNode) || []) {
      const candidate = bestDist + next.weight;
      if (candidate < dist.get(next.node)) {
        dist.set(next.node, candidate);
        prev.set(next.node, { node: bestNode, edgeId: next.id });
      }
    }
  }

  if (!Number.isFinite(dist.get(targetId))) {
    return null;
  }

  const pathNodeIds = [];
  const pathEdgeIds = [];
  let cursor = targetId;
  while (cursor !== undefined) {
    pathNodeIds.push(cursor);
    const step = prev.get(cursor);
    if (!step) break;
    pathEdgeIds.push(step.edgeId);
    cursor = step.node;
  }
  pathNodeIds.reverse();
  pathEdgeIds.reverse();

  return {
    distance: dist.get(targetId),
    pathNodeIds,
    pathEdgeIds,
  };
}


//name- function name (like run_bfs)
export async function executeAgentTool(
  name,
  rawArgs,
  scope,
  { leidenApiUrl = process.env.LEIDEN_API_URL || "http://127.0.0.1:8000", fetchImpl = fetch } = {},
) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const { nodes, directed } = scope;
  const edges = buildNormalizedEdges(scope.edges);
  const labels = makeLabelMap(nodes);

  if (nodes.length === 0) {
    return {
      summary: `${name}: empty graph scope`,
      output: { error: "The selected graph scope has no nodes." },
      visualization: null,
    };
  }

  switch (name) {
    case "analyze_degrees": {
      const results = computeDegrees(nodes, edges, directed);

      // descending order of totalDegree
      const sorted = [...results].sort((a, b) => b.totalDegree - a.totalDegree);

      //node.id is mapped to node.totalDegree as a object 
      //{
      //   A: 3,
      //   B: 5,
      //   C: 2
      // }
      const degreeByNode = Object.fromEntries(results.map((item) => [item.id, item.totalDegree]));


      // finding the node with maximum degree witin the scope
      const maxDegree = sorted[0]?.totalDegree ?? 0;

      return {
        summary: `Analyzed degrees for ${nodes.length} nodes`,
        output: {
          directed,
          nodeCount: nodes.length,
          edgeCount: edges.length,
          maxDegree,
          nodes: sorted.map((item) =>
            directed
              ? {
                  id: item.id,
                  label: item.label,
                  inDegree: item.inDegree,
                  outDegree: item.outDegree,
                }
              : {
                  id: item.id,
                  label: item.label,
                  degree: item.degree,
                },
          ),
        },
        visualization: {
          type: "degrees",
          title: "Degree centrality",
          degreeByNode,
          maxDegree,
        },
      };
    }

    case "run_bfs": {
      const resolved = resolveNode(nodes, args.start);
      if (resolved.error) {
        return {
          summary: `BFS failed: ${resolved.error}`,
          output: { error: resolved.error },
          visualization: null,
        };
      }

      const result = bfs(nodes, edges, resolved.node.id, directed);
      if (result.error) {
        return {
          summary: `BFS failed: ${result.error}`,
          output: { error: result.error },
          visualization: null,
        };
      }

      const unreachable = nodes
        .filter((node) => result.distances[node.id] === -1)
        .map((node) => node.label);
      const orderWithLabels = result.order.map((id) => ({
        id,
        label: labels.get(id) ?? id,
        distance: result.distances[id],
      }));
      return {
        summary: `BFS from ${resolved.node.label} (${result.order.length}/${nodes.length} visited)`,
        output: {
          start: resolved.node.label,
          directed,
          visitedCount: result.order.length,
          order: orderWithLabels,
          unreachable,
        },
        visualization: {
          type: "bfs",
          title: `BFS from ${resolved.node.label}`,
          order: result.order,
          distances: result.distances,
          startId: resolved.node.id,
        },
      };
    }

    case "run_dfs": {
      const resolved = resolveNode(nodes, args.start);
      if (resolved.error) {
        return {
          summary: `DFS failed: ${resolved.error}`,
          output: { error: resolved.error },
          visualization: null,
        };
      }

      const result = dfs(edges, nodes, resolved.node.id, directed);
      if (result.error) {
        return {
          summary: `DFS failed: ${result.error}`,
          output: { error: result.error },
          visualization: null,
        };
      }

      const visitedSet = new Set(result.order);
      const unreachable = nodes
        .filter((node) => !visitedSet.has(node.id))
        .map((node) => node.label);

      return {
        summary: `DFS from ${resolved.node.label} (${result.order.length}/${nodes.length} visited)`,
        output: {
          start: resolved.node.label,
          directed,
          visitedCount: result.order.length,
          order: result.order.map((id) => ({
            id,
            label: labels.get(id) ?? id,
            depth: result.distances[id],
          })),
          unreachable,
        },
        visualization: {
          type: "dfs",
          title: `DFS from ${resolved.node.label}`,
          order: result.order,
          distances: result.distances,
          startId: resolved.node.id,
        },
      };
    }

    case "run_dijkstra": {
      if (edges.some((edge) => edge.weight < 0)) {
        const message =
          "Dijkstra requires non-negative edge weights, but this scope contains a negative edge weight.";
        return {
          summary: "Dijkstra failed: negative edge weight",
          output: { error: message },
          visualization: null,
        };
      }

      const resolvedStart = resolveNode(nodes, args.start);
      if (resolvedStart.error) {
        return {
          summary: `Dijkstra failed: ${resolvedStart.error}`,
          output: { error: resolvedStart.error },
          visualization: null,
        };
      }

      let resolvedTarget = null;
      if (typeof args.target === "string" && args.target.trim()) {
        resolvedTarget = resolveNode(nodes, args.target);
        if (resolvedTarget.error) {
          return {
            summary: `Dijkstra failed: ${resolvedTarget.error}`,
            output: { error: resolvedTarget.error },
            visualization: null,
          };
        }
      }

      const result = dijkstra(nodes, edges, resolvedStart.node.id, directed);
      if (result.error) {
        return {
          summary: `Dijkstra failed: ${result.error}`,
          output: { error: result.error },
          visualization: null,
        };
      }

      const distances = Object.fromEntries(
        nodes.map((node) => {
          const dist = result.distances[node.id];
          return [node.label, Number.isFinite(dist) ? dist : null];
        }),
      );
      const unreachable = nodes
        .filter((node) => !Number.isFinite(result.distances[node.id]))
        .map((node) => node.label);

      const pathInfo = resolvedTarget
        ? reconstructShortestPath(
            nodes,
            edges,
            resolvedStart.node.id,
            resolvedTarget.node.id,
            directed,
          )
        : null;

      const title = resolvedTarget
        ? `Dijkstra: ${resolvedStart.node.label} → ${resolvedTarget.node.label}`
        : `Dijkstra from ${resolvedStart.node.label}`;

      return {
        summary: resolvedTarget
          ? pathInfo
            ? `Shortest path ${resolvedStart.node.label} → ${resolvedTarget.node.label} (cost ${pathInfo.distance})`
            : `No path from ${resolvedStart.node.label} to ${resolvedTarget.node.label}`
          : `Dijkstra from ${resolvedStart.node.label} (${result.order.length}/${nodes.length} reached)`,
        output: {
          start: resolvedStart.node.label,
          target: resolvedTarget?.node.label ?? null,
          directed,
          order: result.order.map((id) => ({
            id,
            label: labels.get(id) ?? id,
            distance: result.distances[id],
          })),
          distances,
          unreachable,
          shortestPath: resolvedTarget
            ? pathInfo
              ? {
                  distance: pathInfo.distance,
                  nodes: pathInfo.pathNodeIds.map((id) => labels.get(id) ?? id),
                  edgeIds: pathInfo.pathEdgeIds,
                }
              : null
            : undefined,
        },
        visualization: {
          type: "dijkstra",
          title,
          order: result.order,
          distances: Object.fromEntries(
            Object.entries(result.distances).map(([id, d]) => [
              id,
              Number.isFinite(d) ? d : -1,
            ]),
          ),
          startId: resolvedStart.node.id,
          targetId: resolvedTarget?.node.id ?? null,
          pathNodeIds: pathInfo?.pathNodeIds ?? [],
          pathEdgeIds: pathInfo?.pathEdgeIds ?? [],
        },
      };
    }

    case "run_kruskal_mst": {
      const result = Kruskal(nodes, edges, directed);
      if (result.error) {
        return {
          summary: `MST failed: ${result.error}`,
          output: { error: result.error },
          visualization: null,
        };
      }

      const isConnected = result.edges.length === Math.max(0, nodes.length - 1);

      return {
        summary: `Kruskal MST: ${result.edges.length} edges, total weight ${result.totalWeight}`,
        output: {
          totalWeight: result.totalWeight,
          edgeCount: result.edges.length,
          nodeCount: nodes.length,
          isConnected,
          edges: result.edges.map((edge) => ({
            id: edge.id,
            source: labels.get(edge.source) ?? edge.source,
            target: labels.get(edge.target) ?? edge.target,
            weight: edge.weight,
          })),
        },
        visualization: {
          type: "mst",
          title: `Kruskal MST (weight ${result.totalWeight})`,
          edges: result.edges,
          totalWeight: result.totalWeight,
          isConnected,
        },
      };
    }

    case "run_tarjan": {
      const result = tarjan(nodes, edges, directed);
      if (result.error) {
        return {
          summary: `Tarjan failed: ${result.error}`,
          output: { error: result.error },
          visualization: null,
        };
      }

      const edgeById = new Map(edges.map((edge) => [edge.id, edge]));

      return {
        summary: `Tarjan: ${result.articulationPoints.length} articulation points, ${result.bridges.length} bridges`,
        output: {
          articulationPoints: result.articulationPoints.map((id) => ({
            id,
            label: labels.get(id) ?? id,
          })),
          bridges: result.bridges.map((edgeId) => {
            const edge = edgeById.get(edgeId);
            return {
              id: edgeId,
              source: edge ? (labels.get(edge.source) ?? edge.source) : null,
              target: edge ? (labels.get(edge.target) ?? edge.target) : null,
              weight: edge?.weight ?? null,
            };
          }),
        },
        visualization: {
          type: "tarjan",
          title: `Tarjan (${result.articulationPoints.length} cut vertices, ${result.bridges.length} bridges)`,
          articulationPoints: result.articulationPoints,
          bridges: result.bridges,
        },
      };
    }

    case "find_communities": {
      if (edges.some((edge) => edge.weight <= 0)) {
        const message =
          "Leiden community detection requires positive edge weights (> 0).";
        return {
          summary: "Leiden failed: non-positive edge weight",
          output: { error: message },
          visualization: null,
        };
      }

      try {
        const response = await fetchImpl(`${leidenApiUrl}/communities`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodes, edges, directed }),
          signal: AbortSignal.timeout(120000),
        });

        const result = await response.json();
        if (!response.ok) {
          const validationMessages = Array.isArray(result.detail)
            ? result.detail
                .map((issue) => issue.msg)
                .filter((msg) => typeof msg === "string")
                .join("; ")
            : "";
          const message =
            typeof result.detail === "string"
              ? result.detail
              : validationMessages || "Community detection request was rejected";
          return {
            summary: `Leiden failed: ${message}`,
            output: { error: message },
            visualization: null,
          };
        }

        const communitiesWithLabels = (result.communities || []).map(
          (members, index) => ({
            communityId: index,
            size: members.length,
            members: members.map((id) => labels.get(id) ?? id),
          }),
        );

        return {
          summary: `Leiden found ${communitiesWithLabels.length} communities`,
          output: {
            communityCount: communitiesWithLabels.length,
            communities: communitiesWithLabels,
            membershipCount: Object.keys(result.membership || {}).length,
          },
          visualization: {
            type: "communities",
            title: `Leiden (${communitiesWithLabels.length} communities)`,
            membership: result.membership,
            communityCount: communitiesWithLabels.length,
          },
        };
      } catch (error) {
        const message =
          error?.name === "TimeoutError"
            ? "Community detection timed out"
            : "Community detection service is unavailable (make sure the Python FastAPI Leiden service is running on port 8000).";
        return {
          summary: `Leiden unavailable`,
          output: { error: message },
          visualization: null,
        };
      }
    }

    default:
      return {
        summary: `Unsupported tool: ${name}`,
        output: { error: `Unsupported tool: ${name}` },
        visualization: null,
      };
  }
}

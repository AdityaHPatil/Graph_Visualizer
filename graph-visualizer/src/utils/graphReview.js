const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const GRAPH_PROPOSAL_FORMAT = "graph-visualizer-proposal";
export const GRAPH_PROPOSAL_VERSION = 1;

export function validateGraph(graph) {
  if (
    !graph ||
    !Array.isArray(graph.nodes) ||
    !Array.isArray(graph.edges) ||
    typeof graph.directed !== "boolean"
  ) {
    throw new Error("Invalid graph format");
  }

  const nodeIds = new Set();
  const labels = new Set();

  for (const node of graph.nodes) {
    if (
      !node ||
      typeof node.id !== "string" ||
      !UUID_PATTERN.test(node.id) ||
      typeof node.label !== "string" ||
      !node.label.trim() ||
      nodeIds.has(node.id) ||
      labels.has(node.label)
    ) {
      throw new Error("Graph has an invalid or duplicate vertex");
    }

    nodeIds.add(node.id);
    labels.add(node.label);
  }

  const edgeIds = new Set();

  for (const edge of graph.edges) {
    if (
      !edge ||
      typeof edge.id !== "string" ||
      !UUID_PATTERN.test(edge.id) ||
      edgeIds.has(edge.id) ||
      typeof edge.source !== "string" ||
      typeof edge.target !== "string" ||
      !Number.isFinite(edge.weight) ||
      !nodeIds.has(edge.source) ||
      !nodeIds.has(edge.target)
    ) {
      throw new Error("Graph has an invalid or duplicate edge");
    }

    edgeIds.add(edge.id);
  }

  return graph;
}

export function parseGraphProposal(proposal) {
  if (
    !proposal ||
    proposal.format !== GRAPH_PROPOSAL_FORMAT ||
    proposal.formatVersion !== GRAPH_PROPOSAL_VERSION ||
    typeof proposal.sourceGraphId !== "string" ||
    !proposal.sourceGraphId ||
    !Number.isSafeInteger(proposal.baseRevision) ||
    proposal.baseRevision < 1
  ) {
    throw new Error("Unsupported or invalid graph proposal file");
  }

  const graph = {
    nodes: proposal.nodes,
    edges: proposal.edges,
    directed: proposal.directed,
  };

  validateGraph(graph);
  return {
    sourceGraphId: proposal.sourceGraphId,
    baseRevision: proposal.baseRevision,
    graph,
  };
}

export function diffGraphs(baseGraph, proposedGraph) {
  validateGraph(baseGraph);
  validateGraph(proposedGraph);

  const baseNodes = new Map(baseGraph.nodes.map((node) => [node.id, node]));
  const proposedNodes = new Map(
    proposedGraph.nodes.map((node) => [node.id, node]),
  );
  const baseEdges = new Map(baseGraph.edges.map((edge) => [edge.id, edge]));
  const proposedEdges = new Map(
    proposedGraph.edges.map((edge) => [edge.id, edge]),
  );

  const changes = [];

  for (const node of proposedGraph.nodes) {
    const oldNode = baseNodes.get(node.id);

    if (!oldNode) {
      changes.push({ type: "node.add", node });
    } else if (oldNode.label !== node.label) {
      changes.push({ type: "node.update", previousNode: oldNode, node });
    }
  }

  if (baseGraph.directed !== proposedGraph.directed) {
    changes.push({
      type: "graph.setDirected",
      directed: proposedGraph.directed,
    });
  }

  for (const edge of proposedGraph.edges) {
    const oldEdge = baseEdges.get(edge.id);

    if (!oldEdge) {
      changes.push({ type: "edge.add", edge });
    } else if (
      oldEdge.source !== edge.source ||
      oldEdge.target !== edge.target ||
      oldEdge.weight !== edge.weight
    ) {
      changes.push({ type: "edge.update", previousEdge: oldEdge, edge });
    }
  }

  for (const edge of baseGraph.edges) {
    if (proposedEdges.has(edge.id)) {
      continue;
    }

    const endpointIsDeleted =
      !proposedNodes.has(edge.source) || !proposedNodes.has(edge.target);

    if (!endpointIsDeleted) {
      changes.push({ type: "edge.delete", edgeId: edge.id });
    }
  }

  for (const node of baseGraph.nodes) {
    if (!proposedNodes.has(node.id)) {
      const removedEdgeIds = baseGraph.edges
        .filter(
          (edge) =>
            (edge.source === node.id || edge.target === node.id) &&
            (!proposedEdges.has(edge.id) ||
              proposedEdges.get(edge.id).source === node.id ||
              proposedEdges.get(edge.id).target === node.id),
        )
        .map((edge) => edge.id);

      changes.push({
        type: "node.delete",
        nodeId: node.id,
        removedEdgeIds,
      });
    }
  }

  return changes;
}

export function describeGraphChange(change, graph) {
  const labelFor = (id) =>
    graph.nodes.find((node) => node.id === id)?.label ?? id;

  switch (change.type) {
    case "node.add":
      return `Add vertex "${change.node.label}"`;
    case "node.update":
      return `Rename "${change.previousNode.label}" to "${change.node.label}"`;
    case "node.delete":
      return `Delete "${labelFor(change.nodeId)}" and ${change.removedEdgeIds.length} connected edge(s)`;
    case "edge.add":
      return `Add edge ${labelFor(change.edge.source)} ${
        graph.directed ? "->" : "--"
      } ${labelFor(change.edge.target)} (weight ${change.edge.weight})`;
    case "edge.update":
      return `Update edge ${labelFor(change.previousEdge.source)} ${
        graph.directed ? "->" : "--"
      } ${labelFor(change.previousEdge.target)} (weight ${change.previousEdge.weight}) to ${labelFor(change.edge.source)} ${
        graph.directed ? "->" : "--"
      } ${labelFor(change.edge.target)} (weight ${change.edge.weight})`;
    case "edge.delete": {
      const edge = graph.edges.find((item) => item.id === change.edgeId);
      return edge
        ? `Delete edge ${labelFor(edge.source)} ${
            graph.directed ? "->" : "--"
          } ${labelFor(edge.target)} (weight ${edge.weight})`
        : "Delete edge";
    }
    case "graph.setDirected":
      return `Change graph to ${change.directed ? "directed" : "undirected"}`;
    default:
      return "Unknown graph change";
  }
}

export function applyGraphChange(graph, change) {
  const next = structuredClone(graph);

  switch (change.type) {
    case "node.add":
      if (next.nodes.some((node) => node.id === change.node.id)) {
        throw new Error("That vertex already exists");
      }
      next.nodes.push(change.node);
      break;

    case "node.update": {
      const index = next.nodes.findIndex((node) => node.id === change.node.id);
      if (index === -1) {
        throw new Error("Cannot update a vertex that does not exist");
      }
      next.nodes[index] = change.node;
      break;
    }

    case "node.delete":
      if (!next.nodes.some((node) => node.id === change.nodeId)) {
        throw new Error("Cannot delete a vertex that does not exist");
      }
      next.nodes = next.nodes.filter((node) => node.id !== change.nodeId);
      next.edges = next.edges.filter(
        (edge) =>
          edge.source !== change.nodeId && edge.target !== change.nodeId,
      );
      break;

    case "edge.add":
      if (next.edges.some((edge) => edge.id === change.edge.id)) {
        throw new Error("That edge already exists");
      }
      next.edges.push(change.edge);
      break;

    case "edge.update": {
      const index = next.edges.findIndex((edge) => edge.id === change.edge.id);
      if (index === -1) {
        throw new Error("Cannot update an edge that does not exist");
      }
      next.edges[index] = change.edge;
      break;
    }

    case "edge.delete":
      if (!next.edges.some((edge) => edge.id === change.edgeId)) {
        throw new Error("Cannot delete an edge that does not exist");
      }
      next.edges = next.edges.filter((edge) => edge.id !== change.edgeId);
      break;

    case "graph.setDirected":
      next.directed = change.directed;
      break;

    default:
      throw new Error(`Unknown graph change: ${change.type}`);
  }

  return validateGraph(next);
}
export default function tarjan(nodes, edges, directed) {
  if (directed) {
    return {
      error: "Tarjan bridge/ articulation works only for undirected graphs",
      bridges: [],
      articulationPoints: [],
      order: [],
    };
  }

  const adj = new Map();
  for (const node of nodes) {
    adj.set(node.id, []);
  }

  for (const edge of edges) {
    if (!adj.has(edge.source)) adj.set(edge.source, []);
    if (!adj.has(edge.target)) adj.set(edge.target, []);

    adj.get(edge.source).push({ node: edge.target, edgeId: edge.id });
    if (edge.source !== edge.target) {
      adj.get(edge.target).push({ node: edge.source, edgeId: edge.id });
    }
  }

  const visited = new Set();
  const disc = {};
  const low = {};
  const parent = {};
  const parentEdge = {};
  const articulationPoints = new Set();
  const bridges = [];

  let time = 0;

  for (const node of nodes) {
    if (visited.has(node.id)) continue;

    visited.add(node.id);
    disc[node.id] = time;
    low[node.id] = time;
    time += 1;
    parent[node.id] = undefined;
    parentEdge[node.id] = undefined;

    const stack = [{ u: node.id, nextIndex: 0, childCount: 0 }];

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const u = frame.u;
      const neighbours = adj.get(u) || [];

      if (frame.nextIndex < neighbours.length) {
        const { node: v, edgeId } = neighbours[frame.nextIndex];
        frame.nextIndex += 1;

        if (!visited.has(v)) {
          frame.childCount += 1;
          visited.add(v);
          disc[v] = time;
          low[v] = time;
          time += 1;
          parent[v] = u;
          parentEdge[v] = edgeId;
          stack.push({ u: v, nextIndex: 0, childCount: 0 });
        } else if (edgeId !== parentEdge[u]) {
          low[u] = Math.min(low[u], disc[v]);
        }
      } else {
        stack.pop();

        if (parent[u] === undefined) {
          if (frame.childCount > 1) {
            articulationPoints.add(u);
          }
        } else {
          const p = parent[u];
          low[p] = Math.min(low[p], low[u]);

          if (low[u] > disc[p]) {
            bridges.push(parentEdge[u]);
          }
          if (parent[p] !== undefined && low[u] >= disc[p]) {
            articulationPoints.add(p);
          }
        }
      }
    }
  }

  return {
    error: null,
    bridges: [...bridges],
    articulationPoints: [...articulationPoints],
    order: [...articulationPoints],
  };
}
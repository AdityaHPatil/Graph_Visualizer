import adjlistcreator from "./adjacencylist_creator.js";

export default function dfs(edges, nodes, start, directed) {
  const adj = adjlistcreator(nodes, edges, directed);

  // Validate start
  if (!start || !adj.has(start)) {
    return {
      error: `Start node '${start}' not found`,
      distances: {},
      order: [],
    };
  }

  const order = [];
  const distances = {};
  const globalVisited = new Set();
  const stack = [[start, 0]];

  while (stack.length > 0) {
    const [src, currentDistance] = stack.pop();
    if (globalVisited.has(src)) continue;

    globalVisited.add(src);
    order.push(src);
    distances[src] = currentDistance;

    const neighbors = adj.get(src) || [];
    for (let i = neighbors.length - 1; i >= 0; i -= 1) {
      const item = neighbors[i];
      const v = typeof item === "string" ? item : item.node;
      if (!globalVisited.has(v)) {
        stack.push([v, currentDistance + 1]);
      }
    }
  }

  return {
    error: null,
    distances: distances,
    order: order,
  };
}

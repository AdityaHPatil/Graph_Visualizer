import adjlistcreator from "./adjacencylist_creator.js";



class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(entry) {
    this.items.push(entry);
    this._siftUp(this.items.length - 1);
  }

  pop() {
    if (this.items.length === 0) return undefined;
    const min = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      this._siftDown(0);
    }
    return min;
  }

  _siftUp(index) {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent][0] <= this.items[i][0]) break;
      [this.items[parent], this.items[i]] = [this.items[i], this.items[parent]];
      i = parent;
    }
  }

  _siftDown(index) {
    let i = index;
    const n = this.items.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;

      if (left < n && this.items[left][0] < this.items[smallest][0]) {
        smallest = left;
      }
      if (right < n && this.items[right][0] < this.items[smallest][0]) {
        smallest = right;
      }
      if (smallest === i) break;

      [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
      i = smallest;
    }
  }
}

export default function dijkstra(nodes, edges, start, directed) {
  const adj = adjlistcreator(nodes, edges, directed);

  if (!start || !adj.has(start)) {
    return {
      error: `Start node '${start}' not found`,
      distances: {},
      order: [],
    };
  }

  const distances = {};
  const order = [];
  const pq = new MinHeap();

  for (const node of nodes) {
    distances[node.id] = Infinity;
  }

  distances[start] = 0;
  pq.push([0, start]);

  while (pq.size > 0) {
    const [currentDist, currentNode] = pq.pop();

    if (currentDist > distances[currentNode]) continue;

    order.push(currentNode);

    const neighbors = adj.get(currentNode) || [];
    for (const item of neighbors) {
      const neighborNode = item.node;
      const edgeWeight = item.weight;
      const nextDist = currentDist + edgeWeight;

      if (nextDist < distances[neighborNode]) {
        distances[neighborNode] = nextDist;
        pq.push([nextDist, neighborNode]);
      }
    }
  }

  return { error: null, distances, order };
}
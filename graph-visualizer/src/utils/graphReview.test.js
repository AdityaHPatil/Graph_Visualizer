import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGraphChange,
  diffGraphs,
  GRAPH_PROPOSAL_FORMAT,
  GRAPH_PROPOSAL_VERSION,
  parseGraphProposal,
} from "./graphReview.js";

const nodeA = {
  id: "20000000-0000-4000-8000-000000000001",
  label: "A",
};
const nodeB = {
  id: "20000000-0000-4000-8000-000000000002",
  label: "B",
};
const edgeAB = {
  id: "20000000-0000-4000-8000-000000000003",
  source: nodeA.id,
  target: nodeB.id,
  weight: 5,
};

test("diff and apply adds a vertex before its edge", () => {
  const base = { nodes: [nodeA], edges: [], directed: true };
  const proposed = {
    nodes: [nodeA, nodeB],
    edges: [edgeAB],
    directed: true,
  };
  const changes = diffGraphs(base, proposed);
  const result = changes.reduce(applyGraphChange, base);

  assert.deepEqual(result, proposed);
  assert.deepEqual(changes.map((change) => change.type), [
    "node.add",
    "edge.add",
  ]);
});

test("deleting a vertex also removes its connected edges", () => {
  const base = { nodes: [nodeA, nodeB], edges: [edgeAB], directed: true };
  const proposed = { nodes: [nodeA], edges: [], directed: true };
  const changes = diffGraphs(base, proposed);
  const result = changes.reduce(applyGraphChange, base);

  assert.deepEqual(result, proposed);
  assert.deepEqual(changes.map((change) => change.type), ["node.delete"]);
});

test("proposal metadata and graph data are validated", () => {
  const proposal = parseGraphProposal({
    format: GRAPH_PROPOSAL_FORMAT,
    formatVersion: GRAPH_PROPOSAL_VERSION,
    sourceGraphId: "saved-graph-id",
    baseRevision: 3,
    nodes: [nodeA, nodeB],
    edges: [edgeAB],
    directed: true,
  });

  assert.equal(proposal.sourceGraphId, "saved-graph-id");
  assert.equal(proposal.baseRevision, 3);
  assert.throws(
    () =>
      parseGraphProposal({
        ...proposal,
        baseRevision: 0,
      }),
    /invalid graph proposal/i,
  );
});

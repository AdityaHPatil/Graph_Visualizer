import "./App.css";
import GraphControls from "./components/GraphControls";
import useGraph from "./hooks/useGraph";
import useAuth from "./hooks/useAuth"; // Importing our custom hook
import Header from "./components/Header";
import AuthForm from "./components/AuthForm";
import Graph from "./components/Graph";
import AgentChat from "./components/AgentChat";
import { useEffect, useRef, useState } from "react";
import {API_URL} from "./constants/config";
import {
  applyGraphChange,
  describeGraphChange,
  diffGraphs,
  GRAPH_PROPOSAL_FORMAT,
  GRAPH_PROPOSAL_VERSION,
  parseGraphProposal,
} from "./utils/graphReview.js";

function getGraphData(graph) {
  return {
    nodes: graph.nodes,
    edges: graph.edges,
    directed: graph.directed,
  };
}

function graphSignature(graph) {
  const nodes = [...graph.nodes].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  const edges = [...graph.edges].sort((left, right) =>
    left.id.localeCompare(right.id),
  );

  return JSON.stringify({ nodes, edges, directed: graph.directed });
}

function applySelectedChanges(baseGraph, reviewChanges) {
  return reviewChanges.reduce(
    (draft, item) =>
      item.selected ? applyGraphChange(draft, item.change) : draft,
    baseGraph,
  );
}

export default function App() {
  const graph = useGraph();
  const auth = useAuth(); // All state variables & auth methods matching your style
  const [darkMode, setDarkMode] = useState(false);
  const [graphId,setGraphId] = useState("");
  const [graphRevision, setGraphRevision] = useState(null);
  const [remoteUpdate, setRemoteUpdate] = useState(null);
  const [reloadingGraph, setReloadingGraph] = useState(false);
  const [savedGraphSignature, setSavedGraphSignature] = useState(null);
  const [graphMessage,setGraphMessage]=useState("");
  const [proposalBase, setProposalBase] = useState(null);
  const [reviewBaseGraph, setReviewBaseGraph] = useState(null);
  const [reviewBaseRevision, setReviewBaseRevision] = useState(null);
  const [reviewChanges, setReviewChanges] = useState([]);
  const [reviewDraft, setReviewDraft] = useState(null);
  const [reviewMessage, setReviewMessage] = useState("");
  const [communityResult, setCommunityResult] = useState(null);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const [agentVisualization, setAgentVisualization] = useState(null);
  const [selectedSubgraph, setSelectedSubgraph] = useState({
    nodes: [],
    edges: [],
  });
  const { nodes, edges, ...controls } = graph;
  const selectedNodeIds = new Set(selectedSubgraph.nodes.map((node) => node.id));
  const currentSelection = {
    nodes: nodes.filter((node) => selectedNodeIds.has(node.id)),
    edges: edges.filter(
      (edge) =>
        selectedNodeIds.has(edge.source) && selectedNodeIds.has(edge.target),
    ),
  };
  const currentGraphSignature = graphSignature(getGraphData(graph));
  const currentSelectionKey = JSON.stringify(
    currentSelection.nodes.map((node) => node.id).sort(),
  );
  const currentCommunityResult =
    communityResult?.graphSignature === currentGraphSignature
      ? communityResult
      : null;

  const graphRevisionRef = useRef(graphRevision);

  useEffect(() => {
    graphRevisionRef.current = graphRevision;
  }, [graphRevision]);

  useEffect(() => {
    const activeGraphId = graphId.trim();
    if (!auth.user || !activeGraphId) {
      return;
    }

    const eventSource = new EventSource(
      `${API_URL}/api/graphs/${encodeURIComponent(activeGraphId)}/events`,
      { withCredentials: true },
    );

    const handleGraphUpdated = (event) => {
      try {
        const data = JSON.parse(event.data);
        const latestRevision = data?.revision;
        if (
          data?.graphId === activeGraphId &&
          Number.isSafeInteger(latestRevision) &&
          Number.isSafeInteger(graphRevisionRef.current) &&
          latestRevision > graphRevisionRef.current
        ) {
          setRemoteUpdate({ graphId: activeGraphId, revision: latestRevision });
        }
      } catch {
        // Ignore malformed SSE payloads.
      }
    };

    eventSource.addEventListener("graph-updated", handleGraphUpdated);

    return () => {
      eventSource.removeEventListener("graph-updated", handleGraphUpdated);
      eventSource.close();
    };
  }, [auth.user, graphId]);

  if (auth.loading) return <p>Checking authentication...</p>;

  if (!auth.user) {
    return <AuthForm auth={auth} />;
  }

  async function saveGraph(graphData = getGraphData(graph)){
    try {
      const currentGraphId = graphId.trim();
      const isUpdate = Boolean(currentGraphId);
      if (isUpdate && !Number.isSafeInteger(graphRevision)) {
        throw new Error("Load this graph before updating it");
      }

      const requestBody = {
        ...graphData,
        ...(isUpdate ? { expectedRevision: graphRevision } : {}),
        ...(proposalBase ? { proposalBase } : {}),
      };
      const response = await fetch(
        isUpdate
          ? `${API_URL}/api/graphs/${encodeURIComponent(currentGraphId)}`
          : `${API_URL}/api/graphs`,
        {
          method: isUpdate ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(requestBody),
        },
      );

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Could not save graph");
      }

      setGraphId(data.id);
      setGraphRevision(data.revision);
      graphRevisionRef.current = data.revision;
      setRemoteUpdate(null);
      setSavedGraphSignature(graphSignature(graphData));
      setGraphMessage(`Saved. Graph ID: ${data.id}, revision: ${data.revision}`);
      return data;
    } catch (error) {
      setGraphMessage(error instanceof Error ? error.message : "Could not save graph");
      return null;
    }
  }

  async function reloadGraph() {
    const currentGraphId = graphId.trim();
    if (!currentGraphId) return;

    setReloadingGraph(true);
    try {
      const response = await fetch(
        `${API_URL}/api/graphs/${encodeURIComponent(currentGraphId)}`,
        {
          credentials: "include",
        },
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Could not reload graph");
      }

      const loadedGraph = {
        nodes: data.nodes,
        edges: data.edges,
        directed: data.directed,
      };
      graph.replaceGraph(loadedGraph);
      setGraphId(data.id);
      setGraphRevision(data.revision);
      graphRevisionRef.current = data.revision;
      setRemoteUpdate(null);
      setSavedGraphSignature(graphSignature(loadedGraph));
      setProposalBase(data.proposalBase ?? null);
      clearReview();
      setGraphMessage(`Reloaded latest graph (revision ${data.revision}).`);
    } catch (error) {
      setGraphMessage(
        error instanceof Error ? error.message : "Could not reload graph",
      );
    } finally {
      setReloadingGraph(false);
    }
  }

  async function findCommunities() {
    setCommunityLoading(true);
    setCommunityError("");
    setCommunityResult(null);

    try {
      const response = await fetch(`${API_URL}/api/graphs/communities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...getGraphData(graph),
          ...(graphId.trim() &&
          Number.isSafeInteger(graphRevision) &&
          savedGraphSignature === currentGraphSignature
            ? { graphId: graphId.trim(), revision: graphRevision }
            : {}),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.message || "Could not detect communities");
      }

      setCommunityResult({
        ...data,
        graphSignature: currentGraphSignature,
      });
    } catch (error) {
      setCommunityError(
        error instanceof Error ? error.message : "Could not detect communities",
      );
    } finally {
      setCommunityLoading(false);
    }
  }

  function clearReview() {
    setReviewBaseGraph(null);
    setReviewBaseRevision(null);
    setReviewChanges([]);
    setReviewDraft(null);
    setReviewMessage("");
  }

  async function importJsonCopy(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    try {
      const proposal = parseGraphProposal(JSON.parse(await file.text()));
      graph.replaceGraph(proposal.graph);
      setGraphId("");
      setGraphRevision(null);
      setSavedGraphSignature(null);
      setProposalBase({
        sourceGraphId: proposal.sourceGraphId,
        baseRevision: proposal.baseRevision,
      });
      clearReview();
      setGraphMessage(
        "Loaded as an independent copy. Save it to store your own copy.",
      );
    } catch (error) {
      setGraphMessage(
        error instanceof Error ? error.message : "Could not import graph file",
      );
    } finally {
      input.value = "";
    }
  }

  async function exportProposal() {
    let sourceGraphId;
    let baseRevision;

    if (proposalBase) {
      ({ sourceGraphId, baseRevision } = proposalBase);
    } else if (
      graphId.trim() &&
      Number.isSafeInteger(graphRevision) &&
      savedGraphSignature === graphSignature(getGraphData(graph))
    ) {
      sourceGraphId = graphId.trim();
      baseRevision = graphRevision;
    } else {
      const saved = await saveGraph();
      if (!saved) return;
      sourceGraphId = saved.id;
      baseRevision = saved.revision;
    }

    const proposal = {
      format: GRAPH_PROPOSAL_FORMAT,
      formatVersion: GRAPH_PROPOSAL_VERSION,
      sourceGraphId,
      baseRevision,
      ...getGraphData(graph),
    };

    try {
      parseGraphProposal(proposal);
      const blob = new Blob([JSON.stringify(proposal, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `graph-${sourceGraphId}-r${baseRevision}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setGraphMessage(`Exported proposal based on revision ${baseRevision}`);
    } catch (error) {
      setGraphMessage(
        error instanceof Error ? error.message : "Could not export graph",
      );
    }
  }

  async function reviewProposalFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    try {
      if (!graphId.trim() || !Number.isSafeInteger(graphRevision)) {
        throw new Error("Load and save your graph before reviewing a proposal");
      }
      if (
        !savedGraphSignature ||
        graphSignature(getGraphData(graph)) !== savedGraphSignature
      ) {
        throw new Error("Save or reload your graph before reviewing a proposal");
      }

      const proposal = parseGraphProposal(JSON.parse(await file.text()));
      if (proposal.sourceGraphId !== graphId.trim()) {
        throw new Error(
          `This proposal is based on graph ${proposal.sourceGraphId}. Load that graph to review it.`,
        );
      }
      if (proposal.baseRevision !== graphRevision) {
        throw new Error(
          `Proposal is based on revision ${proposal.baseRevision}; your graph is at revision ${graphRevision}`,
        );
      }

      const baseGraph = structuredClone(getGraphData(graph));
      const changes = diffGraphs(baseGraph, proposal.graph);
      setReviewBaseGraph(baseGraph);
      setReviewBaseRevision(graphRevision);
      setReviewChanges(changes.map((change) => ({ change, selected: false })));
      setReviewDraft(baseGraph);
      setReviewMessage(
        changes.length
          ? `${changes.length} change(s) found. Select the changes to accept.`
          : "No graph changes found in this proposal.",
      );
    } catch (error) {
      clearReview();
      setGraphMessage(
        error instanceof Error ? error.message : "Could not review proposal",
      );
    } finally {
      input.value = "";
    }
  }

  function toggleReviewChange(index) {
    if (!reviewBaseGraph) return;

    const nextChanges = reviewChanges.map((item, itemIndex) =>
      itemIndex === index ? { ...item, selected: !item.selected } : item,
    );

    try {
      const draft = applySelectedChanges(reviewBaseGraph, nextChanges);
      setReviewChanges(nextChanges);
      setReviewDraft(draft);
      setReviewMessage("");
    } catch (error) {
      setReviewMessage(
        error instanceof Error ? error.message : "That change cannot be applied",
      );
    }
  }

  async function applyReviewedChanges() {
    if (!reviewBaseGraph || !reviewDraft || !graphId.trim()) return;

    if (graphRevision !== reviewBaseRevision) {
      setReviewMessage("The saved graph changed; reload it and review the proposal again.");
      return;
    }

    if (
      JSON.stringify(getGraphData(graph)) !==
      JSON.stringify(reviewBaseGraph)
    ) {
      setReviewMessage("The graph was edited during review; reload it and review again.");
      return;
    }

    if (!reviewChanges.some((item) => item.selected)) {
      setReviewMessage("Select at least one change to apply.");
      return;
    }

    const saved = await saveGraph(reviewDraft);
    if (!saved) return;

    graph.replaceGraph(reviewDraft);
    setProposalBase(null);
    clearReview();
    setGraphMessage(`Approved changes saved at revision ${saved.revision}`);
  }

  return (
    <div className={darkMode ? "app dark" : "app"}>
      <Header
        user={auth.user}
        handleLogout={auth.handleLogout}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
      />

      <main className="app-main">
        <GraphControls
          {...controls}
          bfsStep={graph.bfsStep}
          isBfsPlaying={graph.isBfsPlaying}
          nextBfsStep={graph.nextBfsStep}
          playBfs={graph.playBfs}
          pauseBfs={graph.pauseBfs}
          resetBfs={graph.resetBfs}
          dfsStep={graph.dfsStep}
          isDfsPlaying={graph.isDfsPlaying}
          nextDfsStep={graph.nextDfsStep}
          playDfs={graph.playDfs}
          pauseDfs={graph.pauseDfs}
          resetDfs={graph.resetDfs}
          dijkstraStep={graph.dijkstraStep}
          isDijkstraPlaying={graph.isDijkstraPlaying}
          nextDijkstraStep={graph.nextDijkstraStep}
          playDijkstra={graph.playDijkstra}
          pauseDijkstra={graph.pauseDijkstra}
          resetDijkstra={graph.resetDijkstra}
        />

        <section className="control-panel save-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Your work</p>
              <h2>Save and exchange graphs</h2>
              <p className="panel-description">
                Save your work or exchange graph proposals as JSON files.
              </p>
            </div>
          </div>

          <div className="save-actions">
            <button type="button" onClick={() => saveGraph()}>Save graph</button>
          </div>
          <div className="proposal-actions">
            <button type="button" className="button-secondary" onClick={exportProposal}>
              Export proposal JSON
            </button>
            <label className="proposal-file-action">
              Load JSON as independent copy
              <input
                type="file"
                accept=".json,application/json"
                aria-label="Load a graph JSON file as an independent copy"
                onChange={importJsonCopy}
              />
            </label>
            <label className="proposal-file-action">
              Review returned proposal
              <input
                type="file"
                accept=".json,application/json"
                aria-label="Choose a returned graph proposal to review"
                onChange={reviewProposalFile}
              />
            </label>
          </div>
          {remoteUpdate &&
            remoteUpdate.graphId === graphId.trim() &&
            Number.isSafeInteger(graphRevision) &&
            remoteUpdate.revision > graphRevision && (
              <div className="graph-update-banner" role="status" aria-live="polite">
                <span>
                  Graph updated to revision {remoteUpdate.revision} by another user —
                  reload?
                </span>
                <div className="graph-update-banner-actions">
                  <button
                    type="button"
                    onClick={reloadGraph}
                    disabled={reloadingGraph}
                  >
                    {reloadingGraph ? "Reloading..." : "Reload graph"}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => setRemoteUpdate(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          {Number.isSafeInteger(graphRevision) && (
            <p className="save-message">Current saved revision: {graphRevision}</p>
          )}
          {graphMessage && (
            <p className="save-message" role="status" aria-live="polite">
              {graphMessage}
            </p>
          )}
        </section>

        {reviewBaseGraph && reviewDraft && (
          <section className="control-panel review-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Proposal review</p>
                <h2>Choose changes to merge</h2>
                <p className="panel-description">
                  Each selected change is applied to a preview. Your saved graph
                  stays unchanged until you apply the selection.
                </p>
              </div>
            </div>

            {reviewChanges.length === 0 ? (
              <p>No changes were found in this proposal.</p>
            ) : (
              <>
                <div className="review-change-list">
                  {reviewChanges.map((item, index) => (
                    <label className="review-change" key={`${item.change.type}-${index}`}>
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => toggleReviewChange(index)}
                      />
                      <span>
                        {describeGraphChange(item.change, reviewBaseGraph)}
                      </span>
                    </label>
                  ))}
                </div>

                <div className="review-preview">
                  <p className="eyebrow">Selected-change preview</p>
                  <Graph
                    nodes={reviewDraft.nodes}
                    edges={reviewDraft.edges}
                    directed={reviewDraft.directed}
                  />
                </div>

                <div className="review-actions">
                  <button
                    type="button"
                    onClick={applyReviewedChanges}
                    disabled={!reviewChanges.some((item) => item.selected)}
                  >
                    Apply selected changes
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={clearReview}
                  >
                    Cancel review
                  </button>
                </div>
              </>
            )}

            {reviewMessage && (
              <p className="save-message" role="status" aria-live="polite">
                {reviewMessage}
              </p>
            )}
          </section>
        )}

        {graph.mstResult && (
          <div className="algorithm-result">
            <div>
              <p className="eyebrow">Algorithm result</p>
              <h2>Minimum spanning tree</h2>
            </div>
            <div className="result-stat">
              <span>Total weight</span>
              <strong>{graph.mstResult.totalWeight}</strong>
            </div>
            <div className="result-stat">
              <span>Edges selected</span>
              <strong>{graph.mstResult.edges.length}</strong>
            </div>
            {graph.mstResult.edges.length < nodes.length - 1 && (
              <p className="result-warning">
                Graph is disconnected. A complete MST could not be created.
              </p>
            )}
          </div>
        )}

        <section className="workspace-panel">
          <div className="graph-status">
            <div>
              <p className="eyebrow">Live workspace</p>
              <h2>Graph canvas</h2>
            </div>
            <div className="graph-metrics">
              <div className="metric-chip">
                <strong>{nodes.length}</strong>
                <span>Vertices</span>
              </div>
              <div className="metric-chip">
                <strong>{edges.length}</strong>
                <span>Edges</span>
              </div>
              <div className="metric-chip">
                <strong>{currentSelection.nodes.length}</strong>
                <span>Selected</span>
              </div>
              <span className="graph-type-badge">
                {graph.directed ? "Directed" : "Undirected"}
              </span>
              <button
                type="button"
                className="button-secondary community-button"
                onClick={findCommunities}
                disabled={communityLoading || nodes.length === 0}
              >
                {communityLoading ? "Finding communities..." : "Find communities"}
              </button>
            </div>
          </div>
          {communityError && (
            <p className="community-message community-error" role="alert">
              {communityError}
            </p>
          )}
          {communityLoading && (
            <p className="community-message" role="status">
              Running Leiden community detection…
            </p>
          )}
          {currentCommunityResult && (
            <p className="community-message" role="status">
              Found {currentCommunityResult.communities.length} communities
              using directed Leiden modularity. Node colors show membership.
            </p>
          )}
          <p className="selection-count" role="status" aria-live="polite">
            Lasso selection: {currentSelection.nodes.length} vertices,{" "}
            {currentSelection.edges.length} internal edges
          </p>

          <Graph
            onSelectionChange={setSelectedSubgraph}
            nodes={nodes}
            edges={edges}
            directed={graph.directed}
            bfsResult={graph.bfsResult}
            bfsStep={graph.bfsStep}
            dfsResult={graph.dfsResult}
            dfsStep={graph.dfsStep}
            dijkstraResult={graph.dijkstraResult}
            mstResult={graph.mstResult}
            tarjanResult={graph.tarjanResult}
            dijkstraStep={graph.dijkstraStep}
            communityMembership={currentCommunityResult?.membership ?? null}
            agentVisualization={agentVisualization}
            selectedNodeIdsKey={currentSelectionKey}
          />
          <AgentChat
            graph={getGraphData(graph)}
            selection={currentSelection}
            onVisualization={setAgentVisualization}
            visualization={agentVisualization}
          />
        </section>
      </main>
    </div>
  );
}

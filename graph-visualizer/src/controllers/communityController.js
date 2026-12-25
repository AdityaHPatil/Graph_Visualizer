import driver from "../../db/neo4j.js";

const leidenApiUrl = process.env.LEIDEN_API_URL || "http://127.0.0.1:8000";

export async function findCommunities(req, res) {
  const { nodes, edges, directed } = req.body ?? {};
  const graphId = req.body?.graphId;
  const revision = req.body?.revision;

  if (
    !Array.isArray(nodes) ||
    !Array.isArray(edges) ||
    typeof directed !== "boolean"
  ) {
    return res.status(400).json({ message: "Invalid graph data" });
  }

  if (
    (graphId === undefined) !== (revision === undefined) ||
    (graphId !== undefined &&
      (typeof graphId !== "string" ||
        !graphId.trim() ||
        !Number.isSafeInteger(revision) ||
        revision < 1))
  ) {
    return res.status(400).json({ message: "Invalid graph cache identity" });
  }

  if (graphId !== undefined) {
    const ownerId = String(req.user.id);
    const session = driver.session({
      database: process.env.NEO4J_DATABASE || "neo4j",
    });

    try {
      const graphResult = await session.executeRead((tx) =>
        tx.run(
          `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $graphId})
           RETURN coalesce(g.revision, 1) AS revision`,
          { ownerId, graphId },
        ),
      );

      if (graphResult.records.length === 0) {
        return res.status(404).json({ message: "Graph not found" });
      }

      const currentRevision =
        graphResult.records[0].get("revision").toNumber?.() ??
        graphResult.records[0].get("revision");
      if (currentRevision !== revision) {
        return res.status(409).json({
          message: "Graph revision changed. Save or reload the graph before detecting communities.",
        });
      }
    } catch (error) {
      console.error("Could not verify graph for community detection:", error);
      return res.status(500).json({ message: "Could not verify graph" });
    } finally {
      await session.close();
    }
  }

  try {
    const response = await fetch(`${leidenApiUrl}/communities`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nodes,
        edges,
        directed,
        ...(graphId !== undefined ? { graphId, revision } : {}),
      }),
      signal: AbortSignal.timeout(120000),
    });

    const result = await response.json();
    if (!response.ok) {
      const validationMessages = Array.isArray(result.detail)
        ? result.detail
            .map((issue) => issue.msg)
            .filter((message) => typeof message === "string")
            .join("; ")
        : "";
      const message =
        typeof result.detail === "string"
          ? result.detail
          : validationMessages || "Community detection request was rejected";
      return res.status(response.status).json({ message });
    }

    return res.json(result);
  } catch (error) {
    console.error("Could not reach Leiden service:", error);
    if (error.name === "TimeoutError") {
      return res.status(504).json({ message: "Community detection timed out" });
    }
    return res
      .status(503)
      .json({ message: "Community detection service is unavailable" });
  }
}

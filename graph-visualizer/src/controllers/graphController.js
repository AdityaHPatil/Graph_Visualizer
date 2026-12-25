import { randomUUID } from "node:crypto";
import driver from "../../db/neo4j.js";
import pool from "../../db/index.js";
import { getCachedJson, setCachedJson } from "../utils/redisCache.js";
import {
  addGraphSubscriber,
  ensureSubscriber,
  publishGraphUpdate,
  sendHeartbeat,
  sendSseEvent,
} from "../utils/graphEvents.js";

const GRAPH_CACHE_TTL_SECONDS = 3600;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toNumber(value) {
  return value.toNumber?.() ?? value;
}

function isValidGraph({ nodes, edges, directed }) {
  //checking if nodes and edges are arrays and directed is a boolean
  if (
    !Array.isArray(nodes) ||
    !Array.isArray(edges) ||
    typeof directed !== "boolean"
  ) {
    return false;
  }

  //checking if nodes have unique ids and valid labels, and edges have valid source, target, and weight
  const nodeIds = new Set();
  const labels = new Set();


  for (const node of nodes) {
    if (
      !node ||
      typeof node.id !== "string" ||
      !UUID_PATTERN.test(node.id) ||
      typeof node.label !== "string" ||
      !node.label.trim() ||
      nodeIds.has(node.id) ||
      labels.has(node.label)
    ) {
      return false;
    }

    nodeIds.add(node.id);
    labels.add(node.label);
  }

  const edgeIds = new Set();
  return edges.every((edge) => {
    if (
      edge &&
      typeof edge.id === "string" &&      //if the edge has a valid id
      UUID_PATTERN.test(edge.id) &&
      !edgeIds.has(edge.id) &&
      typeof edge.source === "string" &&    //if the edge has a valid source
      typeof edge.target === "string" &&     //if the edge has a valid target
      Number.isFinite(edge.weight) &&      //if the edge has a valid weight
      nodeIds.has(edge.source) &&     //if the edge source is in the node ids
      nodeIds.has(edge.target)       //if the edge target is in the node ids
    ) {
      edgeIds.add(edge.id);
      return true;
    }

    return false;
  });
}

export async function saveGraph(req, res) {
  const { nodes, edges, directed } = req.body ?? {};
  const proposalBase = req.body?.proposalBase ?? null;
  const expectedRevision = req.body?.expectedRevision;

  if (!isValidGraph({ nodes, edges, directed })) {
    return res.status(400).json({ message: "Invalid graph data" });
  }
  if (
    proposalBase !== null &&
    (typeof proposalBase.sourceGraphId !== "string" ||
      !proposalBase.sourceGraphId ||
      !Number.isSafeInteger(proposalBase.baseRevision) ||
      proposalBase.baseRevision < 1)
  ) {
    return res.status(400).json({ message: "Invalid proposal metadata" });
  }

  //Checks whether the URL includes a graph ID. If yes, this request is treated as an update; if not, it’s a new graph.
  //if graph ID is present, it will be used; otherwise, a new random UUID will be generated for the graph.
  const isUpdate = Boolean(req.params.id);
  if (
    isUpdate &&
    (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
  ) {
    return res
      .status(400)
      .json({ message: "A valid expectedRevision is required to update a graph" });
  }
  //Uses the provided ID for an update, or generates a new unique ID for a graph being created.
  const id = req.params.id || randomUUID();
  //Gets the ID of the signed-in user from the authenticated request. It’s converted to a string because the graph records store it as a string.
  //If req.user.id happens to be missing or undefined because of an authentication hiccup, trying to call a method like .toString() directly on it will instantly crash your server:
  const ownerId = String(req.user.id);
  //Opens a Neo4j session targeting the database named in NEO4J_DATABASE. If that setting isn’t provided, it uses Neo4j’s default database, neo4j. The session is used by later queries and should be closed when they finish.
  const session = driver.session({
    database: process.env.NEO4J_DATABASE || "neo4j",
  });

  let revision;

  try {
    await session.executeWrite(async (tx) => {
      //if it is an update and  not a new graph being stored into neo4j
      if (isUpdate) {
        const updated = await tx.run(
          `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
           SET g._lock = true
           WITH g
           WHERE coalesce(g.revision, 1) = $expectedRevision
           OPTIONAL MATCH (g)-[:HAS_VERTEX]->(v:GraphVertex)
           DETACH DELETE v
           WITH DISTINCT g
           SET g.directed = $directed,
               g.updatedAt = datetime(),
               g.proposalSourceGraphId = $proposalSourceGraphId,
               g.proposalBaseRevision = $proposalBaseRevision,
               g.revision = coalesce(g.revision, 1) + 1
           REMOVE g._lock
           RETURN g.revision AS revision`,
          {
            id,
            ownerId,
            expectedRevision,
            directed,
            proposalSourceGraphId: proposalBase?.sourceGraphId ?? null,
            proposalBaseRevision: proposalBase?.baseRevision ?? null,
          },
        );

        if (updated.records.length === 0) {
          const existing = await tx.run(
            `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
             RETURN coalesce(g.revision, 1) AS revision`,
            { id, ownerId },
          );

          if (existing.records.length === 0) {
            const error = new Error("Graph not found");
            error.statusCode = 404;
            throw error;
          }

          const currentRevision = toNumber(existing.records[0].get("revision"));
          const error = new Error(
            `Graph was modified by another user (current revision is ${currentRevision}, your revision is ${expectedRevision}). Reload the graph before saving.`,
          );
          error.statusCode = 409;
          error.currentRevision = currentRevision;
          throw error;
        }

        const revisionValue = updated.records[0].get("revision");
        revision = toNumber(revisionValue);
      } //if it a new graph being stored into neo4j
      else {
        const created = await tx.run(
           `MERGE (u:GraphUser {id: $ownerId})
           CREATE (g:SavedGraph {
             id: $id,
             directed: $directed,
             revision: 1,
             proposalSourceGraphId: $proposalSourceGraphId,
             proposalBaseRevision: $proposalBaseRevision,
             createdAt: datetime(),
             updatedAt: datetime()
           })
           CREATE (u)-[:OWNS]->(g)
           RETURN g.revision AS revision`,
          {
            id,
            ownerId,
            directed,
            proposalSourceGraphId: proposalBase?.sourceGraphId ?? null,
            proposalBaseRevision: proposalBase?.baseRevision ?? null,
          },
        );

        const revisionValue = created.records[0].get("revision");
        revision = revisionValue.toNumber?.() ?? revisionValue;
      }


      //add the nodes
      await tx.run(
        `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
         UNWIND $nodes AS node
         CREATE (g)-[:HAS_VERTEX]->(:GraphVertex {
           id: node.id,
           label: node.label
         })`,
        { id, ownerId, nodes },
      );

      //add the edges
      await tx.run(
        `UNWIND $edges AS edge
         MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
               -[:HAS_VERTEX]->(source:GraphVertex {id: edge.source})
         MATCH (g)-[:HAS_VERTEX]->(target:GraphVertex {id: edge.target})
         CREATE (source)-[:CONNECTED_TO {
           id: edge.id,
           weight: edge.weight
         }]->(target)`,
        { id, ownerId, edges },
      );
    });

    if (isUpdate) {
      await publishGraphUpdate({ graphId: id, revision });
    }

    return res.status(isUpdate ? 200 : 201).json({ id, revision });
  } catch (error) {
    console.error("Could not save graph:", error);
    return res.status(error.statusCode || 500).json({
      message: error.statusCode ? error.message : "Could not save graph",
      ...(error.currentRevision !== undefined
        ? { currentRevision: error.currentRevision }
        : {}),
    });
  } finally {
    await session.close();
  }
}

export async function loadGraph(req, res) {
  const id = req.params.id;
  const ownerId = String(req.user.id);
  const session = driver.session({
    database: process.env.NEO4J_DATABASE || "neo4j",
  });

  try {
    const graphMeta = await session.executeRead((tx) =>
      tx.run(
        `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
         RETURN coalesce(g.revision, 1) AS revision`,
        { id, ownerId },
      ),
    );

    if (graphMeta.records.length === 0) {
      return res.status(404).json({ message: "Graph not found" });
    }

    const requestedRevision = toNumber(graphMeta.records[0].get("revision"));
    const cacheKey = `graph:${id}:r${requestedRevision}`;
    const cachedGraph = await getCachedJson(cacheKey);
    if (cachedGraph && cachedGraph.revision === requestedRevision) {
      return res.json({ id, ...cachedGraph });
    }

    const graphData = await session.executeWrite(async (tx) => {
      const graphResult = await tx.run(
        `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
         RETURN g.directed AS directed, coalesce(g.revision, 1) AS revision,
                g.proposalSourceGraphId AS proposalSourceGraphId,
                g.proposalBaseRevision AS proposalBaseRevision`,
        { id, ownerId },
      );

      if (graphResult.records.length === 0) {
        return null;
      }

      const nodeResult = await tx.run(
        `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
               -[:HAS_VERTEX]->(v:GraphVertex)
         RETURN v.id AS id, v.label AS label
         ORDER BY v.id`,
        { id, ownerId },
      );

      const edgeResult = await tx.run(
        `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
               -[:HAS_VERTEX]->(source:GraphVertex)
               -[r:CONNECTED_TO]->(target:GraphVertex)
         MATCH (g)-[:HAS_VERTEX]->(target)
         RETURN elementId(r) AS relationshipId, r.id AS id,
                source.id AS source, target.id AS target,
                r.weight AS weight`,
        { id, ownerId },
      );

      const nodeIdMap = new Map();
      const nodes = nodeResult.records.map((record) => {
        const oldId = record.get("id");
        const newId =
          typeof oldId === "string" && UUID_PATTERN.test(oldId)
            ? oldId
            : randomUUID();
        nodeIdMap.set(oldId, newId);
        return { id: newId, label: record.get("label") };
      });

      let idsChanged = nodes.some(
        (node, index) => node.id !== nodeResult.records[index].get("id"),
      );
      const seenEdgeIds = new Set();
      const edges = edgeResult.records.map((record) => {
        const oldId = record.get("id");
        let newId =
          typeof oldId === "string" && UUID_PATTERN.test(oldId)
            ? oldId
            : randomUUID();

        if (seenEdgeIds.has(newId)) {
          newId = randomUUID();
        }
        seenEdgeIds.add(newId);
        if (newId !== oldId) {
          idsChanged = true;
        }

        const source = nodeIdMap.get(record.get("source"));
        const target = nodeIdMap.get(record.get("target"));
        if (!source || !target) {
          throw new Error("Graph contains an edge with a missing vertex");
        }

        return {
          relationshipId: record.get("relationshipId"),
          oldId,
          id: newId,
          source,
          target,
          weight: toNumber(record.get("weight")),
        };
      });

      let revision = toNumber(graphResult.records[0].get("revision"));

      if (idsChanged) {
        for (let index = 0; index < nodes.length; index += 1) {
          const oldId = nodeResult.records[index].get("id");
          if (nodes[index].id === oldId) {
            continue;
          }

          const updatedNode = await tx.run(
            `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
                   -[:HAS_VERTEX]->(v:GraphVertex {id: $oldId})
             SET v.id = $newId
             RETURN count(v) AS updatedCount`,
            { id, ownerId, oldId, newId: nodes[index].id },
          );
          if (toNumber(updatedNode.records[0].get("updatedCount")) !== 1) {
            throw new Error("Could not migrate a vertex ID");
          }
        }

        for (const edge of edges) {
          if (edge.id === edge.oldId) {
            continue;
          }

          const updatedEdge = await tx.run(
            `MATCH ()-[r:CONNECTED_TO]->()
             WHERE elementId(r) = $relationshipId
             SET r.id = $newId
             RETURN count(r) AS updatedCount`,
            { relationshipId: edge.relationshipId, newId: edge.id },
          );
          if (toNumber(updatedEdge.records[0].get("updatedCount")) !== 1) {
            throw new Error("Could not migrate an edge ID");
          }
        }

        const revisionResult = await tx.run(
          `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
           SET g.revision = coalesce(g.revision, 1) + 1,
               g.updatedAt = datetime()
           RETURN g.revision AS revision`,
          { id, ownerId },
        );
        revision = toNumber(revisionResult.records[0].get("revision"));
      }

      return {
        directed: graphResult.records[0].get("directed"),
        revision,
        proposalBase:
          graphResult.records[0].get("proposalSourceGraphId") &&
          graphResult.records[0].get("proposalBaseRevision") !== null
            ? {
                sourceGraphId: graphResult.records[0].get("proposalSourceGraphId"),
                baseRevision: toNumber(
                  graphResult.records[0].get("proposalBaseRevision"),
                ),
              }
            : null,
        nodes,
        edges: edges.map(({ id: edgeId, source, target, weight }) => ({
          id: edgeId,
          source,
          target,
          weight,
        })),
      };
    });

    if (!graphData) {
      return res.status(404).json({ message: "Graph not found" });
    }

    await setCachedJson(
      `graph:${id}:r${graphData.revision}`,
      graphData,
      GRAPH_CACHE_TTL_SECONDS,
    );
    return res.json({ id, ...graphData });
  } catch (error) {
    console.error("Could not load graph:", error);
    return res.status(500).json({ message: "Could not load graph" });
  } finally {
    await session.close();
  }
}

export async function shareGraph(req, res) {
  const email = req.body?.email;

  if (typeof email !== "string" || !email.trim()) {
    return res.status(400).json({ message: "A valid email is required" });
  }

  const ownerId = String(req.user.id);
  const graphId = req.params.id;
  const session = driver.session({
    database: process.env.NEO4J_DATABASE || "neo4j",
  });

  try {
    const userResult = await pool.query(
      "SELECT id FROM users WHERE email = $1",
      [email.trim().toLowerCase()],
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ message: "No user found with that email" });
    }

    const inviteeId = String(userResult.rows[0].id);
    const result = await session.executeWrite((tx) =>
      tx.run(
        `MATCH (owner:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $graphId})
         MERGE (invitee:GraphUser {id: $inviteeId})
         MERGE (invitee)-[:OWNS]->(g)
         RETURN g.id AS id`,
        { ownerId, inviteeId, graphId },
      ),
    );

    if (result.records.length === 0) {
      return res.status(404).json({ message: "Graph not found or not yours" });
    }

    return res.json({ message: "Graph shared successfully" });
  } catch (error) {
    console.error("Could not share graph:", error);
    return res.status(500).json({ message: "Could not share graph" });
  } finally {
    await session.close();
  }
}

export async function streamGraphEvents(req, res) {
  const id = req.params.id;
  const ownerId = String(req.user.id);
  const session = driver.session({
    database: process.env.NEO4J_DATABASE || "neo4j",
  });

  let currentRevision;

  try {
    const graphMeta = await session.executeRead((tx) =>
      tx.run(
        `MATCH (u:GraphUser {id: $ownerId})-[:OWNS]->(g:SavedGraph {id: $id})
         RETURN coalesce(g.revision, 1) AS revision`,
        { id, ownerId },
      ),
    );

    if (graphMeta.records.length === 0) {
      return res.status(404).json({ message: "Graph not found" });
    }

    currentRevision = toNumber(graphMeta.records[0].get("revision"));
  } catch (error) {
    console.error("Could not authorize graph event stream:", error);
    return res.status(500).json({ message: "Could not open graph event stream" });
  } finally {
    await session.close();
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const removeSubscriber = addGraphSubscriber(id, res);
  await ensureSubscriber();

  // Send the current revision right away so reconnecting clients catch missed updates.
  sendSseEvent(res, "graph-updated", {
    graphId: id,
    revision: currentRevision,
    initial: true,
  });

  const heartbeat = setInterval(() => {
    if (!sendHeartbeat(res)) {
      cleanup();
    }
  }, 25000);
  heartbeat.unref?.();

  let cleanedUp = false;
  function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(heartbeat);
    removeSubscriber();
  }

  req.on("close", cleanup);
  res.on("close", cleanup);
}
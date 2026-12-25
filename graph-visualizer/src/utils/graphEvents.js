import { createClient } from "redis";

const GRAPH_EVENTS_CHANNEL = "graph-events";

// Map<graphId, Set<express.Response>>
const subscribers = new Map();

let pubClient;
let subClient;
let pubConnectPromise;
let subConnectPromise;
let subscriberReady = false;
let reportedPubSubError = false;

function reportError(label, error) {
  if (!reportedPubSubError) {
    console.error(`${label}:`, error);
    reportedPubSubError = true;
  }
}

export function sendSseEvent(res, event, data) {
  if (res.destroyed || res.writableEnded) return false;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  return true;
}

export function sendHeartbeat(res) {
  if (res.destroyed || res.writableEnded) return false;
  res.write(": ping\n\n");
  return true;
}

function broadcastLocal(graphId, payload) {
  const clients = subscribers.get(graphId);
  if (!clients || clients.size === 0) return;

  for (const res of clients) {
    try {
      const wrote = sendSseEvent(res, "graph-updated", payload);
      if (!wrote) {
        clients.delete(res);
      }
    } catch {
      clients.delete(res);
    }
  }

  if (clients.size === 0) {
    subscribers.delete(graphId);
  }
}

function createRedisPubSubClient() {
  return createClient({
    url: process.env.REDIS_URL,
    socket: {
      connectTimeout: 1000,
      reconnectStrategy: false,
    },
  });
}

export async function ensureSubscriber() {
  if (!process.env.REDIS_URL) return false;
  if (subscriberReady && subClient?.isReady) return true;

  if (!subClient) {
    subClient = createRedisPubSubClient();
    subClient.on("error", (error) => {
      subscriberReady = false;
      reportError("Redis graph-events subscriber error", error);
    });
  }

  if (!subConnectPromise) {
    subConnectPromise = (async () => {
      try {
        if (!subClient.isOpen) {
          await subClient.connect();
        }
        await subClient.subscribe(GRAPH_EVENTS_CHANNEL, (rawMessage) => {
          try {
            const payload = JSON.parse(rawMessage);
            if (
              payload &&
              typeof payload.graphId === "string" &&
              Number.isSafeInteger(payload.revision)
            ) {
              broadcastLocal(payload.graphId, payload);
            }
          } catch (error) {
            console.error("Invalid graph-events Pub/Sub message:", error);
          }
        });
        subscriberReady = true;
        return true;
      } catch (error) {
        subscriberReady = false;
        reportError("Could not start Redis graph-events subscriber", error);
        return false;
      } finally {
        subConnectPromise = null;
      }
    })();
  }

  return subConnectPromise;
}

async function ensurePublisher() {
  if (!process.env.REDIS_URL) return null;
  if (pubClient?.isReady) return pubClient;

  if (!pubClient) {
    pubClient = createRedisPubSubClient();
    pubClient.on("error", (error) => {
      reportError("Redis graph-events publisher error", error);
    });
  }

  if (!pubConnectPromise) {
    pubConnectPromise = pubClient
      .connect()
      .then(() => pubClient)
      .catch((error) => {
        reportError("Could not start Redis graph-events publisher", error);
        return null;
      })
      .finally(() => {
        pubConnectPromise = null;
      });
  }

  return pubConnectPromise;
}

export function addGraphSubscriber(graphId, res) {
  let clients = subscribers.get(graphId);
  if (!clients) {
    clients = new Set();
    subscribers.set(graphId, clients);
  }
  clients.add(res);

  // Lazily attach Redis subscriber in the background so SSE works
  // immediately with in-memory fallback even if Redis is unavailable.
  void ensureSubscriber();

  return () => {
    const active = subscribers.get(graphId);
    if (!active) return;
    active.delete(res);
    if (active.size === 0) {
      subscribers.delete(graphId);
    }
  };
}

export async function publishGraphUpdate({ graphId, revision }) {
  const payload = { graphId, revision };

  if (process.env.REDIS_URL) {
    const hasSub = await ensureSubscriber();
    const publisher = await ensurePublisher();

    if (hasSub && publisher?.isReady) {
      try {
        await publisher.publish(GRAPH_EVENTS_CHANNEL, JSON.stringify(payload));
        return;
      } catch (error) {
        reportError("Could not publish graph update to Redis", error);
      }
    }
  }

  // Fallback when REDIS_URL is unset or Redis Pub/Sub is unavailable.
  broadcastLocal(graphId, payload);
}

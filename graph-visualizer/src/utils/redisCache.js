import { createClient } from "redis";

let client;
let connectionPromise;
let reportedCacheError = false;

function getClient() {
  if (!process.env.REDIS_URL) return null;

  if (!client) {
    client = createClient({
      url: process.env.REDIS_URL,
      socket: {
        connectTimeout: 1000,
        reconnectStrategy: false,
      },
    });
    client.on("error", (error) => {
      if (!reportedCacheError) {
        console.error("Redis cache is unavailable:", error);
        reportedCacheError = true;
      }
    });
  }

  return client;
}

async function connect() {
  const redis = getClient();
  if (!redis) return null;
  if (redis.isReady) return redis;

  if (!connectionPromise) {
    connectionPromise = redis
      .connect()
      .then(() => redis)
      .catch((error) => {
        if (!reportedCacheError) {
          console.error("Could not connect to Redis cache:", error);
          reportedCacheError = true;
        }
        return null;
      })
      .finally(() => {
        connectionPromise = null;
      });
  }

  return connectionPromise;
}

export async function getCachedJson(key) {
  try {
    const redis = await connect();
    if (!redis) return null;

    const value = await redis.get(key);
    return value === null ? null : JSON.parse(value);
  } catch (error) {
    if (!reportedCacheError) {
      console.error("Could not read Redis cache:", error);
      reportedCacheError = true;
    }
    return null;
  }
}

export async function setCachedJson(key, value, ttlSeconds) {
  try {
    const redis = await connect();
    if (!redis) return false;

    await redis.set(key, JSON.stringify(value), { EX: ttlSeconds });
    return true;
  } catch (error) {
    if (!reportedCacheError) {
      console.error("Could not write Redis cache:", error);
      reportedCacheError = true;
    }
    return false;
  }
}

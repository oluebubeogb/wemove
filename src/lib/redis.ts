import Redis from "ioredis";

declare global {
  // eslint-disable-next-line no-var
  var __wemoveRedis: Redis | undefined;
  // eslint-disable-next-line no-var
  var __wemoveRedisFailed: boolean | undefined;
}

function getRedis(): Redis | null {
  if (!process.env.REDIS_URL || globalThis.__wemoveRedisFailed) return null;
  if (!globalThis.__wemoveRedis) {
    try {
      const client = new Redis(process.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 1500,
        retryStrategy: () => null,
      });
      client.on("error", () => {
        globalThis.__wemoveRedisFailed = true;
      });
      globalThis.__wemoveRedis = client;
    } catch {
      globalThis.__wemoveRedisFailed = true;
      return null;
    }
  }
  return globalThis.__wemoveRedis;
}

/** Optional cache helper. Fails open: Redis is never required for core flows. */
export async function cacheGet<T>(key: string): Promise<T | null> {
  const r = getRedis();
  if (!r) return null;
  try {
    if (r.status === "wait") await r.connect();
    const value = await r.get(key);
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
  const r = getRedis();
  if (!r) return;
  try {
    if (r.status === "wait") await r.connect();
    await r.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // ignore cache failures
  }
}

export async function pingRedis(): Promise<boolean> {
  const r = getRedis();
  if (!r) return false;
  try {
    if (r.status === "wait") await r.connect();
    return (await r.ping()) === "PONG";
  } catch {
    return false;
  }
}

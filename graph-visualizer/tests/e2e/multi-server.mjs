import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const BASE_URL = process.env.E2E_BASE_URL || "http://localhost:8080";
const MODE = process.argv[2] || "main";

const results = [];

async function runTest(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", detail: detail || "" });
    console.log(`PASS: ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push({ name, status: "FAIL", detail: error.message });
    console.error(`FAIL: ${name} -> ${error.message}`);
  }
}

function extractCookie(response) {
  const setCookie = response.headers.getSetCookie?.() ?? [];
  if (setCookie.length === 0) {
    const raw = response.headers.get("set-cookie");
    if (!raw) return "";
    return raw.split(";")[0];
  }
  return setCookie.map((c) => c.split(";")[0]).join("; ");
}

async function api(path, { method = "GET", cookie = "", body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return {
    status: response.status,
    instance: response.headers.get("x-backend-instance") || "unknown",
    cookie: extractCookie(response),
    json,
    text,
  };
}

function openSse(path, cookie) {
  const controller = new AbortController();
  const events = [];
  let buffer = "";
  let currentEvent = "message";
  let instance = "unknown";

  const ready = (async () => {
    const response = await fetch(`${BASE_URL}${path}`, {
      headers: cookie ? { Cookie: cookie } : {},
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`SSE HTTP ${response.status}`);
    }
    instance = response.headers.get("x-backend-instance") || "unknown";

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              const raw = line.slice(5).trim();
              try {
                events.push({ event: currentEvent, data: JSON.parse(raw) });
              } catch {
                events.push({ event: currentEvent, data: raw });
              }
            } else if (line === "") {
              currentEvent = "message";
            }
          }
        }
      } catch (err) {
        if (err.name !== "AbortError") {
          console.error("SSE stream read error:", err.message);
        }
      }
    })();
  })();

  async function waitFor(predicate, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = events.find(predicate);
      if (match) return match;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(
      `Timed out waiting for SSE event. Received: ${JSON.stringify(events)}`,
    );
  }

  return {
    ready,
    events,
    getInstance: () => instance,
    waitFor,
    close: () => controller.abort(),
  };
}

function sampleGraph(labelA = "A", labelB = "B", weight = 5) {
  const nA = { id: randomUUID(), label: labelA };
  const nB = { id: randomUUID(), label: labelB };
  const e1 = { id: randomUUID(), source: nA.id, target: nB.id, weight };
  return { nodes: [nA, nB], edges: [e1], directed: true };
}

if (MODE === "failover") {
  await runTest("Gateway survives stopped backend-1", async () => {
    const seen = new Set();
    for (let i = 0; i < 12; i += 1) {
      const res = await api("/health");
      assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
      assert.equal(res.json?.status, "ok");
      seen.add(res.instance);
    }
    assert.equal(seen.has("backend-1"), false, "Stopped backend-1 should not respond");
    assert.ok(seen.size >= 1, "At least one healthy backend must respond");
    return `served by: ${[...seen].sort().join(", ")}`;
  });

  await runTest("Authenticated API works after backend-1 stopped", async () => {
    const email = `failover-${Date.now()}@example.com`;
    const signup = await api("/api/auth/signup", {
      method: "POST",
      body: { email, password: "password123" },
    });
    assert.equal(signup.status, 201);
    const me = await api("/api/auth/me", { cookie: signup.cookie });
    assert.equal(me.status, 200);
    assert.equal(me.json.email, email);
    return `signup=${signup.instance}, me=${me.instance}`;
  });
} else {
  const runId = Date.now();
  const userA = { email: `alice-${runId}@example.com`, password: "password123" };
  const userB = { email: `bob-${runId}@example.com`, password: "password123" };
  const userC = { email: `eve-${runId}@example.com`, password: "password123" };
  let cookieA = "";
  let cookieB = "";
  let cookieC = "";
  let graphId = "";
  let graph = sampleGraph();
  let currentRevision = 1;

  await runTest("Frontend served via Nginx gateway", async () => {
    const res = await api("/");
    assert.equal(res.status, 200);
    assert.match(res.text, /<div id="root"><\/div>/i);
    return "HTTP 200 HTML";
  });

  await runTest("Load balancer distributes requests across backend instances", async () => {
    const seen = new Set();
    for (let i = 0; i < 12; i += 1) {
      const res = await api("/health");
      assert.equal(res.status, 200);
      assert.equal(res.json?.status, "ok");
      seen.add(res.instance);
    }
    assert.ok(seen.size >= 3, `Expected 3 instances, saw: ${[...seen].join(", ")}`);
    return `instances: ${[...seen].sort().join(", ")}`;
  });

  await runTest("Auth signup/login/me works through gateway across backends", async () => {
    const sa = await api("/api/auth/signup", { method: "POST", body: userA });
    assert.equal(sa.status, 201);
    assert.ok(sa.cookie);

    const la = await api("/api/auth/login", { method: "POST", body: userA });
    assert.equal(la.status, 200);
    cookieA = la.cookie;

    const sb = await api("/api/auth/signup", { method: "POST", body: userB });
    assert.equal(sb.status, 201);
    cookieB = sb.cookie;

    const sc = await api("/api/auth/signup", { method: "POST", body: userC });
    assert.equal(sc.status, 201);
    cookieC = sc.cookie;

    const instances = new Set();
    for (let i = 0; i < 6; i += 1) {
      const me = await api("/api/auth/me", { cookie: cookieA });
      assert.equal(me.status, 200);
      assert.equal(me.json.email, userA.email);
      instances.add(me.instance);
    }
    return `cookie accepted by: ${[...instances].sort().join(", ")}`;
  });

  await runTest("User A creates, saves, and loads graph in Neo4j", async () => {
    const created = await api("/api/graphs", {
      method: "POST",
      cookie: cookieA,
      body: graph,
    });
    assert.equal(created.status, 201);
    assert.ok(created.json.id);
    assert.equal(created.json.revision, 1);
    graphId = created.json.id;
    currentRevision = created.json.revision;

    const loaded = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
      cookie: cookieA,
    });
    assert.equal(loaded.status, 200);
    assert.equal(loaded.json.id, graphId);
    assert.equal(loaded.json.revision, 1);
    assert.equal(loaded.json.nodes.length, 2);
    return `id=${graphId}, r=${loaded.json.revision}`;
  });

  await runTest("Ownership sharing works and unauthorized user is blocked", async () => {
    const share = await api(`/api/graphs/${encodeURIComponent(graphId)}/owners`, {
      method: "POST",
      cookie: cookieA,
      body: { email: userB.email },
    });
    assert.equal(share.status, 200);

    const bobLoad = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
      cookie: cookieB,
    });
    assert.equal(bobLoad.status, 200);
    assert.equal(bobLoad.json.id, graphId);

    const eveLoad = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
      cookie: cookieC,
    });
    assert.equal(eveLoad.status, 404);

    const eveEvents = await api(`/api/graphs/${encodeURIComponent(graphId)}/events`, {
      cookie: cookieC,
    });
    assert.equal(eveEvents.status, 404);

    return `owner=200, shared=200, unauth=404`;
  });

  await runTest("OCC rejects stale saves with 409 (sequential and concurrent)", async () => {
    // Concurrent save race at revision 1
    const graphA = { ...graph, nodes: [...graph.nodes, { id: randomUUID(), label: "CA" }] };
    const graphB = { ...graph, nodes: [...graph.nodes, { id: randomUUID(), label: "CB" }] };

    const [saveA, saveB] = await Promise.all([
      api(`/api/graphs/${encodeURIComponent(graphId)}`, {
        method: "PUT",
        cookie: cookieA,
        body: { ...graphA, expectedRevision: currentRevision },
      }),
      api(`/api/graphs/${encodeURIComponent(graphId)}`, {
        method: "PUT",
        cookie: cookieB,
        body: { ...graphB, expectedRevision: currentRevision },
      }),
    ]);

    const statuses = [saveA.status, saveB.status].sort();
    assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got ${JSON.stringify(statuses)}`);

    const winner = saveA.status === 200 ? saveA : saveB;
    const loser = saveA.status === 409 ? saveA : saveB;
    assert.equal(winner.json.revision, 2);
    assert.equal(loser.json.currentRevision, 2);
    currentRevision = 2;
    graph = saveA.status === 200 ? graphA : graphB;

    // Sequential stale save
    const stale = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
      method: "PUT",
      cookie: cookieA,
      body: { ...graph, expectedRevision: 1 },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.currentRevision, 2);

    return `winner=${winner.instance}(200,r2), loser=${loser.instance}(409)`;
  });

  await runTest("Redis Pub/Sub -> SSE notifies User B across instances and reload gets latest", async () => {
    const sse = openSse(`/api/graphs/${encodeURIComponent(graphId)}/events`, cookieB);
    try {
      await sse.ready;
      const initial = await sse.waitFor(
        (ev) => ev.event === "graph-updated" && ev.data?.initial === true,
      );
      assert.equal(initial.data.revision, currentRevision);

      const bobSseInstance = sse.getInstance();
      let saveInstance = bobSseInstance;

      // Perform up to 5 saves so we verify cross-instance Redis Pub/Sub delivery
      // (a save handled by a DIFFERENT backend instance than Bob's SSE connection).
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const nextGraph = {
          ...graph,
          nodes: [...graph.nodes, { id: randomUUID(), label: `N${attempt}` }],
        };
        const targetRevision = currentRevision + 1;
        const saved = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
          method: "PUT",
          cookie: cookieA,
          body: { ...nextGraph, expectedRevision: currentRevision },
        });
        assert.equal(saved.status, 200);
        assert.equal(saved.json.revision, targetRevision);

        const notified = await sse.waitFor(
          (ev) =>
            ev.event === "graph-updated" &&
            ev.data?.revision === targetRevision &&
            !ev.data?.initial,
        );
        assert.equal(notified.data.graphId, graphId);

        graph = nextGraph;
        currentRevision = targetRevision;
        saveInstance = saved.instance;

        if (saveInstance !== bobSseInstance) break;
      }

      assert.notEqual(
        saveInstance,
        bobSseInstance,
        `Did not hit a different instance than ${bobSseInstance}`,
      );

      // Simulate frontend reload fetching latest revision (also confirms Redis cache freshness)
      const reloaded = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
        cookie: cookieB,
      });
      assert.equal(reloaded.status, 200);
      assert.equal(reloaded.json.revision, currentRevision);
      assert.equal(reloaded.json.nodes.length, graph.nodes.length);

      return `sse=${bobSseInstance}, save=${saveInstance}, r=${currentRevision}`;
    } finally {
      sse.close();
    }
  });

  await runTest("Reconnecting SSE client detects missed updates immediately", async () => {
    // Save while Bob is disconnected
    const nextGraph = {
      ...graph,
      nodes: [...graph.nodes, { id: randomUUID(), label: "MissedUpdate" }],
    };
    const saved = await api(`/api/graphs/${encodeURIComponent(graphId)}`, {
      method: "PUT",
      cookie: cookieA,
      body: { ...nextGraph, expectedRevision: currentRevision },
    });
    assert.equal(saved.status, 200);
    const expectedLatest = saved.json.revision;

    // Reconnect and check initial event contains the missed revision
    const sse = openSse(`/api/graphs/${encodeURIComponent(graphId)}/events`, cookieB);
    try {
      await sse.ready;
      const initial = await sse.waitFor(
        (ev) => ev.event === "graph-updated" && ev.data?.initial === true,
      );
      assert.equal(initial.data.graphId, graphId);
      assert.equal(initial.data.revision, expectedLatest);
      return `reconnected=${sse.getInstance()}, detected r=${initial.data.revision}`;
    } finally {
      sse.close();
    }
  });
}

const failed = results.filter((r) => r.status === "FAIL");
console.log(`\nSummary (${MODE}): ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}

const leidenApiUrl = process.env.LEIDEN_API_URL || "http://127.0.0.1:8000";

export async function findCommunities(req, res) {
  const { nodes, edges, directed } = req.body ?? {};

  if (
    !Array.isArray(nodes) ||
    !Array.isArray(edges) ||
    typeof directed !== "boolean"
  ) {
    return res.status(400).json({ message: "Invalid graph data" });
  }

  try {
    const response = await fetch(`${leidenApiUrl}/communities`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodes, edges, directed }),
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

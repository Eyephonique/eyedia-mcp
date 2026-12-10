// HTTP liveness only; never invokes tools or calls external providers.
if (process.env.MODE === "stdio") process.exit(0);
try {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || "3000"}/health`, {
    signal: AbortSignal.timeout(3000),
  });
  const result = await response.json();
  process.exit(response.ok && result.status === "ok" && result.server === "eyedia-mcp" ? 0 : 1);
} catch {
  process.exit(1);
}

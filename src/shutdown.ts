/** Bounded termination for HTTP and stdio, without changing protocol responses. */
export function registerShutdown(close: () => Promise<void>): () => void {
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 20_000);
    deadline.unref();
    void close().then(() => {
      clearTimeout(deadline);
      process.exit(0);
    }, () => {
      console.error("eyedia-mcp shutdown failed");
      process.exit(1);
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return shutdown;
}

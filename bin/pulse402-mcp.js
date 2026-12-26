#!/usr/bin/env node
// Entry point for `npx pulse402-mcp`.
import { main } from "../src/server.js";

main().catch((err) => {
  console.error("pulse402-mcp failed to start:", err?.message ?? err);
  process.exit(1);
});

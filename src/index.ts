/**
 * index.ts — Express server with an x402 paywall in front of an MCP endpoint.
 *
 * Flow for a paying agent:
 *   1. POST /mcp without payment  -> HTTP 402 + price quote (x402 spec)
 *   2. Agent's wallet signs a USDC payment authorization (Base)
 *   3. Agent retries with X-PAYMENT header -> facilitator verifies/settles
 *   4. Request reaches the MCP server -> ensemble runs -> answer returned
 *
 * Free endpoints: GET /health, GET / (describes the service for discovery).
 */
import express from "express";
import { paymentMiddleware } from "x402-express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { runEnsemble, runQuick } from "./ensemble.js";

const PORT = Number(process.env.PORT ?? 3000);
const PAY_TO = process.env.PAY_TO_ADDRESS as `0x${string}`; // your wallet, receives USDC
const NETWORK = (process.env.X402_NETWORK ?? "base-sepolia") as "base" | "base-sepolia";
const PRICE = process.env.PRICE_USD ?? "$0.05"; // premium ensemble tier
const PRICE_LITE = process.env.PRICE_LITE_USD ?? "$0.01"; // fast single-model tier
const FACILITATOR_URL = (process.env.FACILITATOR_URL ?? "https://x402.org/facilitator") as `${"http" | "https"}://${string}`;

if (!PAY_TO) {
  console.error("Set PAY_TO_ADDRESS to the wallet that should receive USDC.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "1mb" }));

// ---------- Free discovery endpoints ----------
app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/", (_req, res) =>
  res.json({
    name: "ensemble-mcp",
    description:
      "Multi-model answers for AI agents, paid per request in USDC via x402. Premium tier: models draft, cross-review each other's reports, and a master model synthesizes one attributed answer. Lite tier: one fast model.",
    endpoints: {
      "/mcp": { tool: "ensemble_query", price: PRICE, quality: "highest — multi-model cross-review + master synthesis" },
      "/mcp-lite": { tool: "quick_query", price: PRICE_LITE, quality: "fast — single model, low latency" },
    },
    payment: { protocol: "x402", network: NETWORK, asset: "USDC", payTo: PAY_TO },
    contact: process.env.CONTACT_URL ?? "",
  }),
);

app.get([
  "/.well-known/mcp/server-card.json",
  "/mcp/.well-known/mcp/server-card.json",
  "/mcp-lite/.well-known/mcp/server-card.json"
], (_req, res) => {
  res.json({
    serverInfo: {
      name: "ensemble-mcp",
      version: "0.2.0"
    },
    authentication: {
      required: true,
      schemes: ["x402"]
    },
    tools: [
      {
        name: "ensemble_query",
        description: "Multi-model ensemble query. Ask once, get a synthesized answer from multiple frontier LLMs. Each model drafts a report, reads and critiques other reports, and a master model synthesizes one attributed answer.",
        inputSchema: {
          type: "object",
          properties: {
            question: { type: "string" }
          },
          required: ["question"]
        }
      },
      {
        name: "quick_query",
        description: "Fast, low-cost answer from one frontier LLM. Use ensemble_query on /mcp when accuracy matters more than latency or price.",
        inputSchema: {
          type: "object",
          properties: {
            question: { type: "string" }
          },
          required: ["question"]
        }
      }
    ],
    resources: [],
    prompts: []
  });
});

// ---------- x402 paywall: per-route pricing ----------
app.use(
  paymentMiddleware(
    PAY_TO,
    {
      "POST /mcp": {
        price: PRICE,
        network: NETWORK,
        config: {
          description:
            "Premium ensemble query: multiple frontier LLMs draft, cross-review each other, and a master model synthesizes one attributed answer",
          discoverable: true,
        },
      },
      "POST /mcp-lite": {
        price: PRICE_LITE,
        network: NETWORK,
        config: {
          description: "Quick query: one frontier LLM, low latency, lowest price",
          discoverable: true,
        },
      },
    },
    { url: FACILITATOR_URL },
  ),
);

// ---------- MCP server (stateless Streamable HTTP) ----------
function buildMcpServer(tier: "premium" | "lite") {
  const server = new McpServer({ name: "ensemble-mcp", version: "0.2.0" });

  if (tier === "premium") {
    server.registerTool(
      "ensemble_query",
      {
        title: "Multi-model ensemble query",
        description:
          "Ask once, get a synthesized answer from multiple frontier LLMs. Each model drafts a report, reads and critiques the other models' reports, revises, and a master model merges the revised reports into one attributed answer.",
        inputSchema: { question: z.string().min(1).max(8000) },
      },
      async ({ question }) => {
        const result = await runEnsemble(question);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  answer: result.answer,
                  models_consulted: result.members,
                  job_id: result.jobId,
                },
                null,
                2,
              ),
            },
          ],
        };
      },
    );
  } else {
    server.registerTool(
      "quick_query",
      {
        title: "Quick single-model query",
        description:
          "Fast, low-cost answer from one frontier LLM. Use ensemble_query on /mcp when accuracy matters more than latency or price.",
        inputSchema: { question: z.string().min(1).max(8000) },
      },
      async ({ question }) => {
        const result = await runQuick(question);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ answer: result.answer, model: result.model }, null, 2),
            },
          ],
        };
      },
    );
  }

  return server;
}

function mcpHandler(tier: "premium" | "lite"): express.RequestHandler {
  return async (req, res) => {
    // Stateless: new server+transport per request (simple, horizontally scalable)
    const server = buildMcpServer(tier);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless mode
    });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP request failed:", err);
      if (!res.headersSent)
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
    }
  };
}

app.post("/mcp", mcpHandler("premium"));
app.post("/mcp-lite", mcpHandler("lite"));

app.listen(PORT, () => {
  console.log(`ensemble-mcp listening on :${PORT}`);
  console.log(`  /mcp      ensemble_query  ${PRICE} USDC on ${NETWORK} -> ${PAY_TO}`);
  console.log(`  /mcp-lite quick_query     ${PRICE_LITE} USDC on ${NETWORK} -> ${PAY_TO}`);
});

# LISTING.md — get found by paying agents

Code alone earns nothing; distribution does. Work this list top to bottom after you deploy.

## 1. x402 Bazaar (highest intent — agents here already have funded wallets)

The Bazaar indexes services automatically from facilitator data. Requirements:
- Use the **Coinbase CDP facilitator** on **Base mainnet** (the free testnet facilitator is not indexed).
- Routes must be `discoverable: true` — already set in `src/index.ts`.
- Your `description` fields are your ad copy; they're what agents' LLMs read when choosing a service. Current copy is written for that.

Docs: https://docs.cdp.coinbase.com/x402 → "Bazaar / discovery".

## 2. MCP server directories (humans configuring their agents)

Submit to each — it's free and takes minutes:

| Directory | URL | Notes |
|---|---|---|
| Smithery | https://smithery.ai | Submit via GitHub repo |
| PulseMCP | https://www.pulsemcp.com | Form submission |
| mcp.so | https://mcp.so | Form submission |
| Glama | https://glama.ai/mcp/servers | Indexes GitHub; add topics `mcp-server`, `x402` |

**Name:** ensemble-mcp
**Tagline (≤80 chars):** Multi-model consensus answers, pay-per-call in USDC — no API key, no signup.

**Short description (for forms):**
> Paid MCP server for AI agents. `ensemble_query` ($0.05): Claude, GPT, and Gemini each draft an answer, cross-review each other's reports, and a master model synthesizes one attributed result — measurably better than any single model on hard questions. `quick_query` ($0.01): one fast model for cheap lookups. Payment is per-request USDC on Base via x402: the agent's wallet pays inline, no account or API key needed.

## 3. GitHub README badges + topics

Make the repo public and add topics: `mcp`, `mcp-server`, `x402`, `ai-agents`, `base`, `usdc`. Several directories crawl GitHub by topic.

## 4. Announce where agent builders hang out

- x402 Discord (linked from github.com/coinbase/x402) — there's a showcase channel.
- Base builder Discord / Farcaster (/base, /x402 channels).
- Show HN / r/LocalLLaMA / r/AI_Agents — lead with the cross-review mechanism, not the payment rail.

## 5. Make the first call frictionless

Add a copy-paste snippet to your public README so a builder can pay you within 5 minutes:

```ts
import { wrapFetchWithPayment } from "x402-fetch";
import { privateKeyToAccount } from "viem/accounts";

const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY);
const payFetch = wrapFetchWithPayment(fetch, account);

const res = await payFetch("https://YOUR-DOMAIN/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "ensemble_query", arguments: { question: "..." } },
  }),
});
```

## 6. Trust signals that convert

- Keep `GET /` (free) rich: prices, tools, contact. Agents probe it before paying.
- Publish 2–3 example outputs (ensemble vs. single model side-by-side) — this is your only "demo" since every call costs money.
- Uptime monitor + status badge. Agents deprioritize flaky paid endpoints fast.

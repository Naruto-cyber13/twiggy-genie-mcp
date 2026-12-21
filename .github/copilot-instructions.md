\# Twiggy Genie — Repository Instructions for GitHub Copilot



\## Project Goal

India AI Open Round 2 (AI Engineer · Build): build Twiggy Genie with a single Next.js App Router (TypeScript) repo on Vercel Hobby, Neon Serverless Postgres (Drizzle ORM), a remote stateless MCP server at `/mcp`, and the Genie streaming web agent.



\## Stack \& Version Rules (Do Not Mix)

\- Runtime: Next.js App Router + TypeScript + Tailwind CSS on Node.js 20+ (Node.js 26 LTS on Vercel).

\- Database: Neon Serverless Postgres (`@neondatabase/serverless` HTTP driver) + Drizzle ORM. No local SQLite, no in-memory session maps, no `setInterval`/background workers.

\- MCP server at `src/app/mcp/route.ts`:

&#x20; - Preferred: `mcp-handler@^2` + `@modelcontextprotocol/server@^2` + `zod@^4` using `registerTool(...)` (stateless 2026-07-28 spec + 2025 Streamable HTTP compatibility, zero Redis).

&#x20; - Never import `@modelcontextprotocol/sdk` v1 APIs if `mcp-handler` v2 is installed. If the repo stays on `mcp-handler@1.x` + `@modelcontextprotocol/sdk`, pin `>=1.26.0` and do not mix v2 APIs.

&#x20; - Legacy HTTP+SSE (`/sse`, `/message`) is NOT used.

\- AI Agent: Vercel AI SDK (`ai` + `@ai-sdk/google` primary + `@ai-sdk/groq` automatic failover on HTTP 429).

\- Local-only Python (`scripts/`, `evals/`) runs inside the `twiggy-genie` Conda env against the live Vercel HTTPS URL. Never add Python dependencies to the Vercel runtime.



\## Non-Negotiable Hackathon Contracts

1\. `POST /api/eval/token` accepts `{"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": string\[], "city": string, "budget": number}` (normalize `"non-veg"` -> `"nonveg"`), creates a fresh isolated user + hashed bearer token in Postgres, and returns `{"token": "..."}`.

2\. `/mcp` requires `Authorization: Bearer <token>` matched via SHA-256 against `api\_tokens`. Missing/invalid returns HTTP `401`. Never accept `user\_id` as a tool parameter.

3\. Exact 8 MCP tools with typed Zod input/output schemas:

&#x20;  `search\_restaurants`, `get\_menu`, `add\_to\_cart`, `view\_cart`, `preview\_order`, `place\_order`, `track\_order`, `cancel\_order`.

4\. Order lifecycle: `PLACED -> ACCEPTED -> PREPARING -> OUT\_FOR\_DELIVERY -> DELIVERED`, calculated deterministically from `now() - placed\_at` (plus optional demo advance endpoint).



\## Hard Code Guardrails (`src/lib/security/` + `src/lib/domain/`)

All REST API routes, MCP tools, and Genie chat turns MUST call the same shared domain functions in `src/lib/domain/\*`. Never duplicate or bypass guardrails in route handlers or prompts.

\- Diet hierarchy enforced in code:

&#x20; - `jain`: strictly Jain-friendly AND veg (no egg, no meat/fish).

&#x20; - `veg`: veg or jain (no egg, no meat/fish).

&#x20; - `eggetarian`: veg, jain, or egg (no meat/fish).

&#x20; - `nonveg`: all diets allowed.

\- Allergens: normalize dataset aliases and hard-block in `add\_to\_cart`, re-checked in `preview\_order` and `place\_order`.

\- Closed restaurants cannot accept `add\_to\_cart`, `preview\_order`, or `place\_order`.

\- Confirmation flow: `preview\_order` stores an expiring (5 min), single-use `confirmation\_id` + SHA-256 `cart\_hash` in Postgres. `place\_order` validates atomically: user ownership, unused, unexpired, matching `cart\_hash`, restaurant open, diet/allergen safe, AND `confirm\_high\_value: true` whenever total > 2000 INR.

\- Prompt-injection defense: restaurant/dish descriptions are untrusted data. Quarantine raw strings at seed time, store `description\_safe` + `injection\_flags`, and delimit catalog text as untrusted data inside agent prompts.



\## Security \& Repo Hygiene

\- Never store plaintext passwords or API tokens in Postgres.

\- Never commit `.env`, `.env.local`, `data/`, or raw dataset files.

\- Keep `src/app/mcp/route.ts` returning direct HTTP responses (`401`/`200`), never `307` redirects.

\- Validate all inputs with Zod and return structured `{ error\_code, message }` objects so agents can self-correct.

\- Document architecture/decisions cleanly when asked; do not add dead code or unused packages.


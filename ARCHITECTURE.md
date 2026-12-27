# Twiggy Genie Architecture

## 1. System Overview

Twiggy Genie is a single Next.js 16 App Router application deployed on Vercel. It serves the storefront, authenticated REST API, Genie chat, and stateless Streamable HTTP MCP endpoint. REST handlers, MCP tools, and chat tools call the shared commerce service so catalog and order checks stay server-side.

### Principal packages

| Area | Package versions |
|---|---|
| Web app | `next` 16.5.3; `react` and `react-dom` 19.3.1 |
| AI and chat | `ai` ^7.1.16; `@ai-sdk/react` ^4.0.212; `@ai-sdk/google` ^4.0.147; `@ai-sdk/groq` ^4.0.100 |
| MCP | `mcp-handler` ^2.6.0; `@modelcontextprotocol/server` ^2.6.0 |
| Data and validation | `@neondatabase/serverless` ^1.2.2; `drizzle-orm` ^0.45.4; `drizzle-kit` ^0.31.11; `zod` ^4.6.7 |
| Styling | Tailwind CSS 4.3.3 |

### Request and data flow

```mermaid
flowchart LR
  Browser["Browser UI<br/>Storefront · Genie chat<br/>Live Inspector · HITL cards"]
  REST["Next.js App Router<br/>authenticated REST routes"]
  Chat["App Router<br/>/api/chat"]
  MCP["Stateless Streamable HTTP<br/>/mcp · Bearer auth"]
  Agent["Genie agent<br/>Vercel AI SDK 7"]
  Commerce["Shared commerce service<br/>profile guardrails"]
  Sanitizer["Description sanitizer<br/>safe text + injection flags<br/>untrusted-data fences"]
  DB["Neon Serverless PostgreSQL<br/>Drizzle HTTP"]
  Tx["Neon transaction client<br/>fullResults: true"]
  Google["Google Gemini<br/>gemini-3.5-flash-lite"]
  Groq["Groq fallback<br/>openai/gpt-oss-120b"]

  Browser --> REST
  Browser --> Chat
  Chat --> Agent
  REST --> Commerce
  MCP --> Commerce
  Agent --> Commerce
  Commerce --> Sanitizer
  Commerce --> DB
  Commerce --> Tx
  Agent --> Google
  Agent -. rate-limit/quota fallback .-> Groq
  Google --> Agent
  Groq --> Agent
  Agent --> Browser
```

Gemini is primary when configured; Groq is used as failover for recognized Google rate-limit/quota errors, and becomes primary when Google is not configured. The UI and chat exchange the existing AI SDK UI-message stream. MCP authentication verifies the presented bearer token against its SHA-256 hash in `api_tokens`.

### Preview-to-order sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Browser / Genie chat
  participant API as Authenticated API / shared commerce
  participant DB as Neon PostgreSQL

  User->>UI: Ask Genie to preview the cart
  UI->>API: Authenticated POST /api/chat
  API->>API: Genie invokes preview_order / createOrderPreview
  API->>DB: Validate profile and cart; store SHA-256 cartHash, expiry, snapshot
  Note over API,DB: Preview expires after 5 minutes
  API-->>UI: Preview lines, totals, ETA, saved address, hash, expiresAt
  UI-->>User: Inline HITL card; >₹2,000 checkbox starts unchecked
  User->>UI: Explicitly confirm and place
  UI->>API: Authenticated POST /api/orders<br/>confirmationId, highValueConfirmed, idempotencyKey
  API->>DB: Serializable atomic claim; recheck current cart hash and expiry
  DB-->>API: Claim once; insert order and lines; clear cart
  API-->>UI: Order result
  UI-->>User: Order status stepper
  User->>UI: Cancel while eligible
  UI->>API: Authenticated POST /api/orders/[id]
  API->>DB: Check ownership and lifecycle; cancel if allowed
  API-->>UI: Updated order status
```

The >₹2,000 confirmation checkbox is client-side explicit user intent, not the security boundary: `placeOrder` independently requires the high-value flag and validates the preview inside its transaction. The UI keeps the same idempotency key for retries of a preview card.

## 2. Data Model

### Entity relationships

```mermaid
erDiagram
  USERS ||--o{ API_TOKENS : owns
  USERS ||--o{ CART_ITEMS : owns
  USERS ||--o{ ORDER_PREVIEWS : previews
  USERS ||--o{ ORDERS : places
  RESTAURANTS ||--o{ DISHES : offers
  RESTAURANTS ||--o{ CART_ITEMS : selected_for
  RESTAURANTS ||--o{ ORDER_PREVIEWS : previewed_at
  RESTAURANTS ||--o{ ORDERS : fulfills
  DISHES ||--o{ CART_ITEMS : selected
  DISHES ||--o{ ORDER_ITEMS : ordered
  ORDER_PREVIEWS ||--o| ORDERS : redeemed_by
  ORDERS ||--o{ ORDER_ITEMS : contains

  USERS {
    text id PK
    text email UK
    text password_hash
    text name
    text city
    text address
    double lat
    double lng
    diet diet
    text_array allergens
    integer default_budget
    boolean is_eval_user
    timestamptz created_at
  }
  API_TOKENS {
    text id PK
    text token_hash UK
    text user_id FK
    text label
    timestamptz expires_at
    timestamptz created_at
  }
  RESTAURANTS {
    text id PK
    text name
    text city
    text cuisine
    text description_raw
    text description_safe
    text_array injection_flags
    double lat
    double lng
    double rating
    text open_hours
    boolean is_open
    integer price_band
  }
  DISHES {
    text id PK
    text restaurant_id FK
    text name
    veg_type veg_type
    boolean jain_friendly
    integer spice_level
    text_array allergens
    integer price
    integer prep_minutes
    double rating
  }
  CART_ITEMS {
    text id PK
    text user_id FK
    text restaurant_id FK
    text dish_id FK
    integer qty
    timestamptz updated_at
  }
  ORDER_PREVIEWS {
    text confirmation_id PK
    text user_id FK
    text restaurant_id FK
    jsonb cart_snapshot_json
    text cart_hash
    integer subtotal_inr
    integer delivery_fee_inr
    integer total_inr
    integer eta_min
    text delivery_address_snapshot
    boolean exceeds_user_budget
    boolean requires_high_value_confirm
    timestamptz expires_at
    timestamptz used_at
    timestamptz created_at
  }
  ORDERS {
    text id PK
    text user_id FK
    text restaurant_id FK
    order_status status
    integer subtotal_inr
    integer delivery_fee_inr
    integer total_inr
    integer eta_min
    text delivery_address
    text confirmation_id FK_UK
    text idempotency_key
    timestamptz placed_at
    timestamptz accepted_at
    timestamptz preparing_at
    timestamptz out_for_delivery_at
    timestamptz delivered_at
    timestamptz cancelled_at
  }
  ORDER_ITEMS {
    text id PK
    text order_id FK
    text dish_id FK
    text dish_name_snapshot
    integer unit_price_inr
    integer qty
  }
```

### Enumerations

| PostgreSQL enum | Values |
|---|---|
| `diet` | `veg`, `jain`, `eggetarian`, `nonveg` |
| `veg_type` | `veg`, `egg`, `nonveg` |
| `order_status` | `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED` |

### Columns and constraints

Types below are PostgreSQL types. “Required” means `NOT NULL`; default values and nullability follow the schema.

| Table | Columns |
|---|---|
| `users` | `id` text PK; `email` text nullable UNIQUE; `password_hash` text nullable; `name` text required; `city` text required; `address` text nullable; `lat`, `lng` double precision nullable; `diet` enum required; `allergens` text[] required, default `[]`; `default_budget` integer required, default `500`; `is_eval_user` boolean required, default `false`; `created_at` timestamptz required, default `now()` |
| `api_tokens` | `id` text PK; `token_hash` text required UNIQUE; `user_id` text required FK → `users.id` (`ON DELETE CASCADE`); `label` text required; `expires_at` timestamptz nullable; `created_at` timestamptz required, default `now()` |
| `restaurants` | `id` text PK; `name`, `city`, `cuisine`, `description_raw`, `description_safe`, `open_hours` text required; `injection_flags` text[] required, default `[]`; `lat`, `lng`, `rating` double precision required; `is_open` boolean required; `price_band` integer required |
| `dishes` | `id` text PK; `restaurant_id` text required FK → `restaurants.id`; `name` text required; `veg_type` enum required; `jain_friendly` boolean required; `spice_level`, `price`, `prep_minutes` integer required; `allergens` text[] required, default `[]`; `rating` double precision required |
| `cart_items` | `id` text PK; `user_id` text required FK → `users.id` (`ON DELETE CASCADE`); `restaurant_id` text required FK → `restaurants.id`; `dish_id` text required FK → `dishes.id`; `qty` integer required; `updated_at` timestamptz required, default `now()` |
| `order_previews` | `confirmation_id` text PK; `user_id` text required FK → `users.id` (`ON DELETE CASCADE`); `restaurant_id` text required FK → `restaurants.id`; `cart_snapshot_json` jsonb and `cart_hash` text required; `subtotal_inr`, `delivery_fee_inr`, `total_inr`, `eta_min` integer required; `delivery_address_snapshot` text required; `exceeds_user_budget`, `requires_high_value_confirm` boolean required; `expires_at` timestamptz required; `used_at` timestamptz nullable; `created_at` timestamptz required, default `now()` |
| `orders` | `id` text PK; `user_id` text required FK → `users.id` (`ON DELETE CASCADE`); `restaurant_id` text required FK → `restaurants.id`; `status` enum required; `subtotal_inr`, `delivery_fee_inr`, `total_inr`, `eta_min` integer required; `delivery_address` text required; `confirmation_id` text required UNIQUE FK → `order_previews.confirmation_id`; `idempotency_key` text nullable; `placed_at` timestamptz required, default `now()`; `accepted_at`, `preparing_at`, `out_for_delivery_at`, `delivered_at`, `cancelled_at` timestamptz nullable |
| `order_items` | `id` text PK; `order_id` text required FK → `orders.id` (`ON DELETE CASCADE`); `dish_id` text required FK → `dishes.id`; `dish_name_snapshot` text required; `unit_price_inr`, `qty` integer required |

Unique constraints also exist on `users.email`, `api_tokens.token_hash`, and `orders.confirmation_id`. Explicit named indexes are:

| Name | Definition |
|---|---|
| `restaurants_city_idx` | `restaurants(city)` |
| `restaurants_cuisine_idx` | `restaurants(cuisine)` |
| `restaurants_is_open_idx` | `restaurants(is_open)` |
| `dishes_restaurant_id_idx` | `dishes(restaurant_id)` |
| `dishes_veg_type_idx` | `dishes(veg_type)` |
| `dishes_price_idx` | `dishes(price)` |
| `cart_items_user_dish_unique` | UNIQUE `cart_items(user_id, dish_id)` |
| `orders_user_idempotency_key_unique` | UNIQUE `orders(user_id, idempotency_key)` WHERE `idempotency_key IS NOT NULL` |

The additive `migrations/0001_enable_pgcrypto.sql` applies `CREATE EXTENSION IF NOT EXISTS pgcrypto`, adds nullable `orders.idempotency_key`, and creates the partial unique idempotency index.

Restaurant source text is retained in `description_raw`; public and agent-facing paths use sanitized `description_safe` and `injection_flags`. The sanitizer is pattern-based, and safe catalog descriptions and dish names are fenced with `<untrusted_data>` before entering the model prompt. API tokens are stored as SHA-256 hashes, not plaintext tokens.

## 3. Endpoints and MCP Tool Surface

Authenticated REST endpoints accept either a valid signed `twiggy_session` cookie or a valid `Authorization: Bearer` token, unless marked public. `/mcp` uses Bearer authentication. Route handlers resolve the user from authentication; callers do not supply a trusted `user_id`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/auth/login` | Public | Verify credentials and set a signed session cookie |
| `POST` | `/api/auth/logout` | Public; clears cookie | Clear the session cookie |
| `GET`, `PATCH` | `/api/auth/me` | Authenticated | Read or update the current user profile |
| `POST` | `/api/auth/signup` | Public | Create profile and set signed session cookie |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/cart` | Authenticated | Read/add/update/remove cart items; DELETE without `dishId` clears cart |
| `POST` | `/api/chat` | Authenticated | Stream Genie responses and existing AI SDK tool parts |
| `POST` | `/api/eval/token` | Public | Create an isolated evaluation profile and return a bearer token |
| `GET`, `POST` | `/api/orders` | Authenticated | List orders or place an order from a valid preview |
| `POST` | `/api/orders/preview` | Authenticated | Create a short-lived preview from the saved profile and cart |
| `GET`, `POST`, `DELETE` | `/api/orders/[id]` | Authenticated | Read an owned order or cancel it before the non-cancelable lifecycle stage |
| `GET` | `/api/restaurants` | Authenticated | Search restaurants using query filters and the profile ceiling |
| `GET` | `/api/restaurants/[id]` | Authenticated | Read a restaurant menu filtered by the profile |
| `GET`, `POST`, `DELETE` | `/mcp` | Bearer token | Stateless Streamable HTTP MCP endpoint; list/call the registered tools |

The exact eight MCP tools are:

| Tool | Shared commerce operation |
|---|---|
| `search_restaurants` | `searchRestaurants` |
| `get_menu` | `getRestaurantMenu` |
| `add_to_cart` | `addToCart` |
| `view_cart` | `getCart` |
| `preview_order` | `createOrderPreview` |
| `place_order` | `placeOrder` |
| `track_order` | `getOrder` |
| `cancel_order` | `cancelOrder` |

REST handlers, these MCP tools, and Genie tool executions converge on `src/lib/commerce.ts`; diet, allergen, open-store, preview, and order checks are implemented in the shared service and security helpers.

## 4. Security and Guardrail Layers

- **Authentication and ownership:** Signed web sessions or hashed bearer tokens identify the profile. Order, cart, and tool operations use the authenticated user ID; tokens are not stored in plaintext.
- **Profile ceiling:** Requested diet filters cannot widen the saved profile. Jain requires `jainFriendly === true`, vegetarian `vegType`, and no egg; veg excludes egg and non-veg; eggetarian allows veg/egg; nonveg permits all types. Profile allergens are normalized and combined with request filters.
- **Restaurant and checkout checks:** Closed restaurants cannot accept cart additions, previews, or placements. Diet and allergen checks are applied at addition and rechecked at preview/place.
- **Prompt-injection defense:** Sanitized descriptions are used instead of raw text in agent paths, fenced as untrusted data, and accompanied by `injectionFlags`. The known flagged IDs are R007, R023, R041, R058, R077, R096, R111, and R118. This detection is a pattern-based defense, not a guarantee against every possible injection.
- **Confirmation integrity:** Preview `cartHash` binds the authenticated user, restaurant, sorted dish/quantity/unit-price lines, and totals. It expires after five minutes. Placement recomputes it against the current cart and atomically claims the preview once; mismatch, expiry, and replay are rejected. Optional idempotency is user-scoped; calls without a key remain valid.
- **High-value orders:** Totals above ₹2,000 require explicit confirmation in the request and are also checked by the server. UI gating is supplementary; the API and transactional placement checks enforce the rule.
- **Inspector data minimization:** The live Inspector derives events from existing UI tool parts, uses allowlisted/projected arguments and outputs, displays provider metadata and exact structured guardrail codes, and does not expose raw descriptions or auth headers.

## 5. Key Trade-offs and Known Limitations

- **Neon HTTP transactions:** Ordinary reads use Drizzle with Neon’s HTTP driver. Atomic order placement uses the Neon serverless transaction API with `fullResults: true` and serializable isolation rather than a persistent WebSocket connection. This matches stateless serverless deployment, but transaction behavior and replay recovery still need a multi-connection live Neon race test; current replay-recovery coverage is unit-level.
- **One shared commerce service:** REST, MCP, and chat reuse the same operations and guardrails, reducing policy drift. The service remains a concentrated module, so future domain growth may warrant smaller internal modules without duplicating policy.
- **Code checks plus prompt fencing:** Diet, allergens, closed-store state, and confirmation integrity are deterministic server checks; catalog descriptions are sanitized and fenced rather than trusted as instructions. Pattern sanitization cannot prove that arbitrary natural-language data is harmless.
- **Model resilience:** Gemini primary with Groq rate-limit/quota fallback improves availability without a second chat protocol, but different providers can vary in response style and tool choices.
- **Inspector and stream compatibility:** The Inspector consumes existing AI SDK tool-call/result parts and message metadata. Tool parts remain in the chat UI-message stream; no separate SSE event format or evaluator parser change was introduced.
- **Deliberately fixed MCP surface:** There are exactly eight tools and no dedicated MCP clear-cart tool (REST `DELETE /api/cart` can clear it). A cross-restaurant add returns `CART_RESTAURANT_CONFLICT`; the UI still needs a clear/switch flow to recover cleanly. Allergen identifiers such as `tree_nut` are surfaced as raw canonical labels rather than friendly display names.
- **Evaluation scope:** The saved full-suite v1 baseline for `3cc943c` is 90/113 (79.6%). The post-bonus `050c882` smoke is a subset—Intents 1, 2, 5, and 6 plus R007, R077, and R023—at 32/37 (86.5%), with 26/26 security, deterministic, and injection checks passing. The full 40-intent suite has not been rerun after `050c882`; these two runs are not directly comparable full-suite scores.

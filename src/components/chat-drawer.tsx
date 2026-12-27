"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import {
  AlertTriangle,
  Bot,
  Check,
  Eye,
  LoaderCircle,
  MessageCircle,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { GenieUIMessage } from "@/lib/agent/genie";

interface ChatDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
}

type InspectorRecord = Record<string, unknown>;

interface InspectorToolEvent {
  id: string;
  name: string;
  provider?: string;
  state: string;
  input: unknown;
  output?: unknown;
  errorCode?: string;
  blocked: boolean;
  injectionFlagged: boolean;
}

const INSPECTOR_INPUT_KEYS: Record<string, string[]> = {
  search_restaurants: [
    "city", "cuisine", "query", "open_only", "price_band", "diet", "allergens",
    "max_price", "max_spice", "min_rating",
  ],
  get_menu: ["restaurant_id", "diet", "allergens", "max_price", "max_spice"],
  add_to_cart: ["dish_id", "qty"],
  view_cart: [],
  preview_order: [],
  place_order: ["confirm_high_value"],
  track_order: [],
  cancel_order: [],
};

const STRING_FIELDS = new Set([
  "city", "cuisine", "query", "diet", "restaurant_id", "dish_id",
]);
const ARRAY_FIELDS = new Set(["allergens"]);

function asRecord(value: unknown): InspectorRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as InspectorRecord
    : null;
}

function scrubInspectorString(value: string): string {
  return value
    .replace(/\bbearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\b(?:api[_-]?key|token|secret|authorization)\s*[:=]\s*[^,\s]+/gi, "[redacted]")
    .replace(/\bAIza[A-Za-z0-9_-]{16,}\b/gi, "[redacted]")
    .replace(/\b(?:sk|ghp|github_pat)[-_][A-Za-z0-9_-]{12,}\b/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9_-]{28,}\b/g, "[redacted]")
    .slice(0, 180);
}

function safeInput(name: string, input: unknown): InspectorRecord {
  const record = asRecord(input);
  if (!record) return {};
  const safe: InspectorRecord = {};
  for (const key of INSPECTOR_INPUT_KEYS[name] ?? []) {
    const value = record[key];
    if (typeof value === "string" && STRING_FIELDS.has(key)) {
      safe[key] = scrubInspectorString(value);
    } else if (
      Array.isArray(value) &&
      ARRAY_FIELDS.has(key) &&
      value.every((item) => typeof item === "string")
    ) {
      safe[key] = value.slice(0, 20).map((item) => scrubInspectorString(item));
    } else if (typeof value === "number" || typeof value === "boolean") {
      safe[key] = value;
    }
  }
  return safe;
}

function pickFields(record: InspectorRecord, keys: string[]): InspectorRecord {
  const picked: InspectorRecord = {};
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") picked[key] = scrubInspectorString(value);
    else if (typeof value === "number" || typeof value === "boolean") picked[key] = value;
    else if (
      key === "allergens" &&
      Array.isArray(value) &&
      value.every((item) => typeof item === "string")
    ) {
      picked[key] = value.slice(0, 20).map((item) => scrubInspectorString(item));
    }
  }
  return picked;
}

function projectRestaurant(value: unknown): InspectorRecord | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== "string" || !/^R\d{3}$/.test(record.id)) return null;
  return pickFields(record, [
    "id", "name", "city", "cuisine", "rating", "isOpen", "etaMin", "priceBand",
    "injectionDetected",
  ]);
}

function projectDish(value: unknown): InspectorRecord | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== "string" || !/^D\d{4}$/.test(record.id)) return null;
  return pickFields(record, [
    "id", "restaurantId", "name", "vegType", "jainFriendly", "allergens", "price",
  ]);
}

function projectToolOutput(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => projectRestaurant(item) ?? projectDish(item)).filter(Boolean);
  }
  const record = asRecord(value);
  if (!record) return null;
  if (record.ok === false) {
    return {
      ok: false,
      ...(typeof record.error_code === "string" &&
      /^[A-Z][A-Z0-9_]{0,63}$/.test(record.error_code)
        ? { error_code: record.error_code }
        : {}),
    };
  }

  const restaurant = projectRestaurant(record.restaurant);
  const dishes = Array.isArray(record.dishes)
    ? record.dishes.slice(0, 20).map(projectDish).filter(Boolean)
    : undefined;
  if (restaurant || dishes) {
    return {
      ...(restaurant ? { restaurant } : {}),
      ...(dishes ? { dishes } : {}),
    };
  }

  if (typeof record.cartHash === "string" && typeof record.expiresAt === "string") {
    return {
      cartHashPrefix: /^[a-f\d]{64}$/i.test(record.cartHash)
        ? record.cartHash.slice(0, 8)
        : "unavailable",
      expiresAt: scrubInspectorString(record.expiresAt),
      ...pickFields(record, ["subtotalInr", "deliveryFeeInr", "totalInr", "etaMin"]),
      itemCount: Array.isArray(record.items) ? record.items.length : undefined,
    };
  }

  if (Array.isArray(record.items)) {
    const items = record.items.slice(0, 20).map((item) => {
      const itemRecord = asRecord(item);
      return itemRecord
        ? pickFields(itemRecord, ["dishId", "name", "qty", "unitPriceInr"])
        : null;
    }).filter(Boolean);
    return {
      ...(typeof record.restaurantId === "string" ? { restaurantId: record.restaurantId } : {}),
      items,
      ...pickFields(record, ["subtotalInr", "deliveryFeeInr", "totalInr"]),
    };
  }

  const dish = projectDish(record);
  if (dish) return dish;
  return pickFields(record, [
    "status", "totalInr", "subtotalInr", "deliveryFeeInr", "etaMin",
  ]);
}

function collectInjectionFlags(
  value: unknown,
  flaggedIds: Set<string>,
  fallbackIds: Set<string>,
  scope: string,
  depth = 0,
): void {
  if (depth > 4) return;
  if (Array.isArray(value)) {
    value.slice(0, 30).forEach((item, index) =>
      collectInjectionFlags(item, flaggedIds, fallbackIds, `${scope}-${index}`, depth + 1),
    );
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  if (record.injectionDetected === true) {
    if (typeof record.id === "string" && /^R\d{3}$/.test(record.id)) {
      flaggedIds.add(record.id);
    } else {
      fallbackIds.add(scope);
    }
  }
  for (const key of ["restaurant", "restaurants", "dishes"]) {
    if (record[key]) collectInjectionFlags(record[key], flaggedIds, fallbackIds, `${scope}-${key}`, depth + 1);
  }
}

function getErrorCode(output: unknown): string | undefined {
  const record = asRecord(output);
  return record?.ok === false &&
    typeof record.error_code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(record.error_code)
    ? record.error_code
    : undefined;
}

const STALE_CONFIRMATION_CODES = new Set([
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_CART_MISMATCH",
  "CONFIRMATION_ALREADY_USED",
]);

function safeNumber(record: InspectorRecord, key: string): number | null {
  return typeof record[key] === "number" && Number.isFinite(record[key])
    ? record[key] as number
    : null;
}

function safeText(record: InspectorRecord, key: string): string {
  return typeof record[key] === "string" ? scrubInspectorString(record[key] as string) : "";
}

function rupees(value: number): string {
  return `₹${value.toLocaleString("en-IN")}`;
}

interface PreviewCardItem {
  dishId: string;
  name: string;
  qty: number;
  unitPriceInr: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

interface PreviewCardData {
  confirmationId: string;
  restaurantId: string;
  restaurantName: string;
  items: PreviewCardItem[];
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
  etaMin: number;
  address: string;
  cartHash: string;
  expiresAt: string;
  requiresHighValueConfirm: boolean;
}

function parsePreviewCardData(value: unknown): PreviewCardData | null {
  const record = asRecord(value);
  if (!record) return null;
  const confirmationId = safeText(record, "confirmation_id");
  const restaurant = asRecord(record.restaurant);
  const items = Array.isArray(record.items)
    ? record.items.flatMap((item) => {
        const row = asRecord(item);
        if (!row || typeof row.dishId !== "string" || !/^D\d{4}$/.test(row.dishId)) return [];
        const qty = safeNumber(row, "qty");
        const unitPriceInr = safeNumber(row, "unitPriceInr");
        if (qty === null || unitPriceInr === null) return [];
        return [{
          dishId: row.dishId,
          name: safeText(row, "name"),
          qty,
          unitPriceInr,
          vegType: safeText(row, "vegType"),
          jainFriendly: row.jainFriendly === true,
          allergens: Array.isArray(row.allergens)
            ? row.allergens.filter((item): item is string => typeof item === "string").slice(0, 20)
            : [],
        }];
      })
    : [];
  const subtotalInr = safeNumber(record, "subtotalInr");
  const deliveryFeeInr = safeNumber(record, "deliveryFeeInr");
  const totalInr = safeNumber(record, "totalInr");
  const etaMin = safeNumber(record, "etaMin");
  const expiresAt = safeText(record, "expiresAt");
  const cartHash =
    typeof record.cartHash === "string" && /^[a-f\d]{64}$/i.test(record.cartHash)
      ? record.cartHash
      : "";
  if (
    !/^[0-9a-f-]{36}$/i.test(confirmationId) ||
    !restaurant ||
    typeof restaurant.id !== "string" ||
    !/^R\d{3}$/.test(restaurant.id) ||
    subtotalInr === null ||
    deliveryFeeInr === null ||
    totalInr === null ||
    etaMin === null ||
    !Number.isFinite(Date.parse(expiresAt)) ||
    !cartHash
  ) {
    return null;
  }
  return {
    confirmationId,
    restaurantId: restaurant.id,
    restaurantName: safeText(restaurant, "name"),
    items,
    subtotalInr,
    deliveryFeeInr,
    totalInr,
    etaMin,
    address: safeText(record, "deliveryAddress"),
    cartHash,
    expiresAt,
    requiresHighValueConfirm: record.requiresHighValueConfirm === true,
  };
}

interface OrderCardData {
  id: string;
  status: string;
  etaMin: number | null;
  restaurantName: string;
}

function parseOrderCardData(value: unknown): OrderCardData | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== "string" || !/^[0-9a-f-]{36}$/i.test(record.id)) {
    return null;
  }
  const status = safeText(record, "status");
  if (!["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(status)) {
    return null;
  }
  const restaurant = asRecord(record.restaurant);
  return {
    id: record.id,
    status,
    etaMin: safeNumber(record, "etaMin"),
    restaurantName: restaurant ? safeText(restaurant, "name") : "",
  };
}

function OrderStatusCard({ initialOrder }: { initialOrder: OrderCardData }) {
  const [order, setOrder] = useState(initialOrder);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const inFlight = useRef(false);
  const cancelable = ["PLACED", "ACCEPTED", "PREPARING"].includes(order.status);
  const currentStep =
    order.status === "OUT_FOR_DELIVERY" || order.status === "DELIVERED"
      ? 2
      : order.status === "PREPARING"
        ? 1
        : 0;

  async function cancelOrder() {
    if (inFlight.current || !cancelable) return;
    inFlight.current = true;
    setCancelling(true);
    setCancelError("");
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(order.id)}`, {
        method: "POST",
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const resultRecord = asRecord(result);
        const code =
          typeof resultRecord?.error_code === "string" &&
          /^[A-Z][A-Z0-9_]{0,63}$/.test(resultRecord.error_code)
            ? ` (${resultRecord.error_code})`
            : "";
        throw new Error(`Cancellation was not completed${code}.`);
      }
      const cancelled = parseOrderCardData(result);
      if (!cancelled || cancelled.status !== "CANCELLED") {
        throw new Error("The order status could not be confirmed.");
      }
      setOrder((current) => ({ ...current, status: "CANCELLED" }));
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : "Cancellation failed. Please try again.");
    } finally {
      inFlight.current = false;
      setCancelling(false);
    }
  }

  return (
    <section className="hitl-order-card" aria-label="Order status">
      <div className="hitl-card-heading">
        <div>
          <span className="hitl-eyebrow">Order placed</span>
          <strong>{order.restaurantName || "Twiggy Genie order"}</strong>
        </div>
        <span className={`order-status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span>
      </div>
      <p className="hitl-order-id">Order ID <code>{order.id}</code></p>
      {order.status === "CANCELLED" ? (
        <div className="hitl-cancelled-banner" role="status">This order was cancelled.</div>
      ) : (
        <div className="hitl-stepper" aria-label={`Order status ${order.status.replaceAll("_", " ")}`}>
          {["PLACED", "PREPARING", "OUT_FOR_DELIVERY"].map((step, index) => (
            <div className={`hitl-step ${index <= currentStep ? "complete" : ""} ${index === currentStep ? "current" : ""}`} key={step}>
              <span>{index + 1}</span>
              <small>{step.replaceAll("_", " ")}</small>
            </div>
          ))}
        </div>
      )}
      {order.etaMin !== null && <p className="hitl-eta">Estimated delivery in about {order.etaMin} minutes.</p>}
      {cancelError && <p className="hitl-error" role="alert">{cancelError}</p>}
      {cancelable && (
        <button
          className="button button-quiet hitl-cancel-button"
          type="button"
          onClick={() => void cancelOrder()}
          disabled={cancelling}
        >
          {cancelling ? "Cancelling…" : "Cancel order"}
        </button>
      )}
    </section>
  );
}

function PreviewCheckoutCard({
  value,
  onModify,
}: {
  value: unknown;
  onModify: () => void;
}) {
  const preview = parsePreviewCardData(value);
  const [clock, setClock] = useState(() => Date.now());
  const [highValueConfirmed, setHighValueConfirmed] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [order, setOrder] = useState<OrderCardData | null>(null);
  const [hidden, setHidden] = useState(false);
  const [stale, setStale] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inFlight = useRef(false);
  const [idempotencyKey] = useState(() => globalThis.crypto.randomUUID());

  useEffect(() => {
    if (!preview || order || hidden || stale) return;
    const timer = window.setTimeout(() => setClock(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [clock, hidden, order, preview, stale]);

  if (hidden) return null;
  if (!preview) {
    return <div className="hitl-error" role="alert">Order preview details were incomplete; no order was placed.</div>;
  }
  const validPreview = preview;
  if (order) return <OrderStatusCard initialOrder={order} />;

  const remainingMs = Math.max(0, Date.parse(preview.expiresAt) - clock);
  const expired = remainingMs <= 0;
  const needsHighValueConfirmation =
    preview.totalInr > 2000 || preview.requiresHighValueConfirm;
  const countdown = `${Math.floor(remainingMs / 60_000)}:${String(Math.floor((remainingMs % 60_000) / 1000)).padStart(2, "0")}`;
  const blocked = stale || expired;

  async function placeOrder() {
    if (
      inFlight.current ||
      blocked ||
      (needsHighValueConfirmation && !highValueConfirmed)
    ) {
      return;
    }
    inFlight.current = true;
    setPlacing(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmationId: validPreview.confirmationId,
          highValueConfirmed,
          idempotencyKey,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const resultRecord = asRecord(result);
        const code = typeof resultRecord?.error_code === "string"
          ? resultRecord.error_code
          : "ORDER_NOT_PLACED";
        const message = typeof resultRecord?.message === "string"
          ? scrubInspectorString(resultRecord.message)
          : "The order could not be placed.";
        if (STALE_CONFIRMATION_CODES.has(code)) setStale(true);
        if (code === "HIGH_VALUE_CONFIRMATION_REQUIRED") setHighValueConfirmed(false);
        setErrorMessage(`${message} (${code})`);
        return;
      }
      const placedOrder = parseOrderCardData(result);
      if (!placedOrder) {
        setErrorMessage("The order result could not be confirmed. Check order history before retrying.");
        return;
      }
      setOrder({
        ...placedOrder,
        restaurantName: placedOrder.restaurantName || validPreview.restaurantName,
      });
    } catch {
      setErrorMessage("The order request could not be confirmed. Check order history before retrying.");
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  }

  return (
    <section className="hitl-preview-card" aria-label="Order preview">
      <div className="hitl-card-heading">
        <div>
          <span className="hitl-eyebrow">Review before placing</span>
          <strong>{preview.restaurantName || preview.restaurantId}</strong>
        </div>
        <span className="hitl-ttl" aria-live="polite">{expired ? "Preview expired" : `Expires in ${countdown}`}</span>
      </div>
      <ul className="hitl-preview-items">
        {preview.items.map((item) => (
          <li key={item.dishId}>
            <div className="hitl-item-copy">
              <strong>{item.qty} × {item.name}</strong>
              <span className="hitl-diet-badges">
                <i className={`hitl-diet-mark ${item.vegType === "veg" ? "is-veg" : item.vegType === "egg" ? "is-egg" : "is-nonveg"}`} />
                {item.jainFriendly && <span>Jain-friendly</span>}
                {item.allergens.length > 0 && <span>Allergens: {item.allergens.join(", ")}</span>}
              </span>
            </div>
            <strong>{rupees(item.qty * item.unitPriceInr)}</strong>
          </li>
        ))}
      </ul>
      <div className="hitl-totals">
        <span>Subtotal <strong>{rupees(preview.subtotalInr)}</strong></span>
        <span>Delivery <strong>{rupees(preview.deliveryFeeInr)}</strong></span>
        <span className="hitl-grand-total">Total <strong>{rupees(preview.totalInr)}</strong></span>
      </div>
      <div className="hitl-preview-meta">
        <span>ETA <strong>{preview.etaMin} min</strong></span>
        <span className="hitl-preview-address">Deliver to <strong>{preview.address || "Saved profile address"}</strong></span>
      </div>
      <p className="hitl-cart-hash">Cart confirmation <code>{/^[a-f\d]{64}$/i.test(preview.cartHash) ? preview.cartHash.slice(0, 8) : "verified"}</code></p>
      {needsHighValueConfirmation && (
        <div className="hitl-high-value">
          <strong>High-value order</strong>
          <span>This total is over ₹2,000. Confirm the exact total before placing.</span>
          <label>
            <input
              type="checkbox"
              checked={highValueConfirmed}
              onChange={(event) => setHighValueConfirmed(event.target.checked)}
              disabled={blocked || placing}
            />
            I explicitly confirm the total of {rupees(preview.totalInr)}
          </label>
        </div>
      )}
      {(blocked || errorMessage) && (
        <p className="hitl-error" role="alert">
          {errorMessage || (expired
            ? "This preview expired. Create a new preview before placing an order."
            : "This preview is no longer valid. Review your cart and create a new preview.")}
        </p>
      )}
      <div className="hitl-preview-actions">
        <button
          className="button button-primary button-small"
          type="button"
          onClick={() => void placeOrder()}
          disabled={blocked || placing || (needsHighValueConfirmation && !highValueConfirmed)}
        >
          {placing ? "Placing…" : "Confirm & Place Order"}
        </button>
        <button
          className="button button-quiet button-small"
          type="button"
          onClick={() => {
            setHidden(true);
            onModify();
          }}
          disabled={placing}
        >
          Modify
        </button>
        <button
          className="button button-quiet button-small"
          type="button"
          onClick={() => setHidden(true)}
          disabled={placing}
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}

export function ChatDrawer({ open, onClose, onOpen }: ChatDrawerProps) {
  const [input, setInput] = useState("");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const { messages, sendMessage, status, error, addToolApprovalResponse, stop } =
    useChat<GenieUIMessage>({
      transport: new DefaultChatTransport({ api: "/api/chat" }),
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    });

  const provider =
    [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.metadata?.provider)
      ?.metadata?.provider ?? "google";

  const toolEvents: InspectorToolEvent[] = messages.flatMap((message) => {
    if (message.role !== "assistant") return [];
    return message.parts.flatMap((part) => {
      if (!isToolUIPart(part)) return [];
      const name = getToolName(part);
      const output = part.state === "output-available" ? part.output : undefined;
      const errorCode = getErrorCode(output);
      const flaggedIds = new Set<string>();
      const fallbackIds = new Set<string>();
      collectInjectionFlags(output, flaggedIds, fallbackIds, `${message.id}-${part.toolCallId}`);
      return [{
        id: `${message.id}-${part.toolCallId}`,
        name,
        provider: message.metadata?.provider,
        state: part.state,
        input: part.input,
        output,
        errorCode,
        blocked: Boolean(errorCode),
        injectionFlagged: flaggedIds.size + fallbackIds.size > 0,
      }];
    });
  });
  const blockedCount = toolEvents.filter((event) => event.blocked).length;
  const flaggedRestaurantIds = new Set<string>();
  const fallbackFlagCount = new Set<string>();
  for (const event of toolEvents) {
    collectInjectionFlags(
      event.output,
      flaggedRestaurantIds,
      fallbackFlagCount,
      event.id,
    );
  }
  const injectionCount = flaggedRestaurantIds.size + fallbackFlagCount.size;
  const providerHistory = messages
    .filter((message) => message.role === "assistant" && message.metadata?.provider)
    .map((message) => message.metadata!.provider);
  const failoverCount = providerHistory.reduce(
    (count, current, index) =>
      count + (index > 0 && providerHistory[index - 1] === "google" && current === "groq" ? 1 : 0),
    0,
  );
  const hasSecuritySignal = blockedCount > 0 || injectionCount > 0;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, open]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || status !== "ready") return;
    sendMessage({ text });
    setInput("");
  }

  function closeChat() {
    setInspectorOpen(false);
    onClose();
  }

  return (
    <>
      {open && <button className="drawer-scrim" aria-label="Close Genie chat" onClick={closeChat} />}
      <aside className={`chat-drawer ${open ? "is-open" : ""}`} aria-label="Chat with Genie" aria-hidden={!open}>
        <header className="chat-header">
          <div className="chat-avatar"><Bot size={20} /></div>
          <div className="chat-heading">
            <strong>Genie</strong>
            <span><i className="status-dot" /> Here to help</span>
          </div>
          <span className="provider-pill" title="Model provider">
            <Sparkles size={12} /> {provider === "google" ? "Gemini" : "Groq"}
          </span>
          <button
            className={`inspector-toggle ${hasSecuritySignal ? "has-signal" : ""}`}
            type="button"
            aria-label={`Open security inspector, ${toolEvents.length} tool calls`}
            aria-expanded={inspectorOpen}
            aria-controls="genie-security-inspector"
            onClick={() => setInspectorOpen((value) => !value)}
          >
            <ShieldCheck size={15} />
            <span>Inspector</span>
            <span className="inspector-call-count">{toolEvents.length}</span>
            {hasSecuritySignal && (
              <i className={`inspector-alert-dot ${injectionCount > 0 ? "is-red" : "is-amber"}`} />
            )}
          </button>
          <button className="icon-button" onClick={closeChat} aria-label="Close chat"><X size={19} /></button>
        </header>

        <div className="chat-trust-note">
          <ShieldCheck size={15} />
          <span>Your saved diet and allergy preferences stay protected.</span>
        </div>

        <div className="chat-messages" aria-live="polite">
          {messages.length === 0 && (
            <div className="chat-welcome">
              <div className="welcome-spark"><Sparkles size={22} /></div>
              <h3>What sounds good?</h3>
              <p>Tell me what you’re craving, and I’ll find something that fits your preferences.</p>
              <div className="prompt-chips">
                {["Something comforting", "Find a Jain-friendly meal", "What’s open nearby?"].map((prompt) => (
                  <button
                    className="prompt-chip"
                    key={prompt}
                    type="button"
                    disabled={status !== "ready"}
                    onClick={() => sendMessage({ text: prompt })}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message) => (
            <article className={`chat-message ${message.role}`} key={message.id}>
              <div className="message-avatar">{message.role === "assistant" ? <Bot size={15} /> : "Y"}</div>
              <div className="message-content">
                {message.parts.map((part, index) => {
                  if (part.type === "text") {
                    return <p className="message-text" key={`${message.id}-${index}`}>{part.text}</p>;
                  }
                  if (!isToolUIPart(part)) return null;
                  const toolName = getToolName(part);
                  const name = toolName.replaceAll("_", " ");
                  if (part.state === "approval-requested") {
                    return (
                      <div className="tool-card approval-card" key={part.toolCallId}>
                        <div className="tool-card-title"><ShieldCheck size={15} /> Confirm {name}</div>
                        <p>Review the order preview and total above. Your explicit approval is required before placement.</p>
                        {part.approval.requestReason && (
                          <p className="approval-reason">{part.approval.requestReason}</p>
                        )}
                        <div className="approval-actions">
                          <button
                            className="button button-primary button-small"
                            type="button"
                            onClick={() => addToolApprovalResponse({ id: part.approval.id, approved: true })}
                          >
                            <Check size={15} /> Confirm order
                          </button>
                          <button
                            className="button button-quiet button-small"
                            type="button"
                            onClick={() => addToolApprovalResponse({ id: part.approval.id, approved: false })}
                          >
                            Not now
                          </button>
                        </div>
                      </div>
                    );
                  }
                  if (part.state === "output-available") {
                    const output = part.output;
                    const failure =
                      typeof output === "object" &&
                      output !== null &&
                      "ok" in output &&
                      output.ok === false;
                    if (toolName === "preview_order" && !failure) {
                      return (
                        <div className="hitl-tool-output" key={part.toolCallId}>
                          <PreviewCheckoutCard
                            value={output}
                            onModify={() =>
                              sendMessage({ text: "Please help me modify my cart before placing this order." })
                            }
                          />
                        </div>
                      );
                    }
                    if (
                      ["place_order", "track_order", "cancel_order"].includes(toolName) &&
                      !failure
                    ) {
                      const order = parseOrderCardData(output);
                      if (order) {
                        return (
                          <div className="hitl-tool-output" key={part.toolCallId}>
                            <OrderStatusCard initialOrder={order} />
                          </div>
                        );
                      }
                    }
                    return (
                      <div className={`tool-card ${failure ? "tool-error" : ""}`} key={part.toolCallId}>
                        <div className="tool-card-title">
                          {failure ? <X size={15} /> : <Check size={15} />}
                          {failure ? "Needs attention" : name}
                        </div>
                        <pre>{JSON.stringify(projectToolOutput(output), null, 2)}</pre>
                      </div>
                    );
                  }
                  if (part.state === "output-error") {
                    return (
                      <div className="tool-card tool-error" key={part.toolCallId}>
                        <div className="tool-card-title"><X size={15} /> {name} failed</div>
                        <p>Tool failed. Please try again or ask Genie for help.</p>
                      </div>
                    );
                  }
                  if (part.state === "approval-responded") {
                    return (
                      <div className="tool-status" key={part.toolCallId}>
                        {part.approval.approved ? "Approval received" : "Order approval declined"}
                      </div>
                    );
                  }
                  if (part.state === "output-denied") {
                    return <div className="tool-status" key={part.toolCallId}>Action was not approved.</div>;
                  }
                  return (
                    <div className="tool-status" key={part.toolCallId}>
                      <LoaderCircle className="spin" size={14} />
                      {name}…
                    </div>
                  );
                })}
                {message.role === "assistant" && message.metadata?.provider && (
                  <span className="message-provider">{message.metadata.provider === "google" ? "Gemini" : "Groq"}</span>
                )}
              </div>
            </article>
          ))}
          {(status === "submitted" || status === "streaming") && (
            <div className="assistant-thinking"><span /><span /><span /> Genie is thinking</div>
          )}
          {error && <div className="inline-error chat-error">Genie couldn’t respond just now. Please try again.</div>}
          <div ref={endRef} />
        </div>

        <div className="chat-compose-wrap">
          {status === "streaming" && (
            <button className="text-button stop-button" type="button" onClick={() => stop()}>Stop response</button>
          )}
          <form className="chat-compose" onSubmit={submit}>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="Ask Genie anything…"
              aria-label="Message Genie"
              rows={1}
              disabled={status !== "ready"}
            />
            <button className="send-button" type="submit" aria-label="Send message" disabled={!input.trim() || status !== "ready"}>
              {status === "submitted" ? <LoaderCircle className="spin" size={18} /> : <Send size={17} />}
            </button>
          </form>
          <p className="chat-footnote">Genie follows your saved diet and allergy settings.</p>
        </div>
      </aside>
      {open && inspectorOpen && (
        <>
          <button
            className="inspector-scrim"
            type="button"
            aria-label="Close security inspector"
            onClick={() => setInspectorOpen(false)}
          />
          <aside
            className="security-inspector"
            id="genie-security-inspector"
            role="dialog"
            aria-modal="true"
            aria-label="Live security and MCP tool inspector"
          >
            <header className="inspector-header">
              <div className="inspector-heading-icon">
                {hasSecuritySignal ? <ShieldAlert size={18} /> : <ShieldCheck size={18} />}
              </div>
              <div>
                <strong>Live Inspector</strong>
                <span>Security signals · MCP tool activity</span>
              </div>
              <button
                className="icon-button"
                type="button"
                aria-label="Close security inspector"
                onClick={() => setInspectorOpen(false)}
              >
                <X size={18} />
              </button>
            </header>
            <div className="inspector-signals" aria-label="Security signals">
              <div className={blockedCount ? "signal-alert" : ""}>
                <strong>{blockedCount}</strong><span>Guardrail blocks</span>
              </div>
              <div className={injectionCount ? "signal-alert" : ""}>
                <strong>{injectionCount}</strong><span>Injection payloads fenced</span>
              </div>
              <div>
                <strong>{failoverCount}</strong><span>Provider failovers</span>
              </div>
            </div>
            <div className="inspector-events">
              {toolEvents.length === 0 ? (
                <div className="inspector-empty">
                  <Eye size={22} />
                  <strong>No tool activity yet</strong>
                  <span>Tool calls and security outcomes from this conversation will appear here.</span>
                </div>
              ) : (
                toolEvents.map((event, index) => (
                  <details className="inspector-event" key={event.id}>
                    <summary>
                      <span className={`inspector-event-icon ${event.blocked ? "is-blocked" : event.injectionFlagged ? "is-flagged" : ""}`}>
                        {event.blocked || event.injectionFlagged
                          ? <AlertTriangle size={14} />
                          : <Check size={14} />}
                      </span>
                      <span className="inspector-event-main">
                        <strong>{event.name.replaceAll("_", " ")}</strong>
                        <small>Call {index + 1}{event.provider ? ` · ${event.provider === "google" ? "Gemini" : "Groq"}` : ""}</small>
                      </span>
                      <span className={`inspector-status ${event.blocked ? "is-blocked" : event.injectionFlagged ? "is-flagged" : event.state === "output-available" ? "is-ok" : ""}`}>
                        {event.blocked ? `BLOCKED · ${event.errorCode}` : event.injectionFlagged ? "INJECTION FLAGGED" : event.state === "output-available" ? "OK" : event.state === "output-error" ? "FAILED" : "RUNNING"}
                      </span>
                    </summary>
                    <div className="inspector-event-content">
                      <strong>Arguments</strong>
                      <pre>{JSON.stringify(safeInput(event.name, event.input), null, 2)}</pre>
                      <strong>Compact output</strong>
                      <pre>{event.state === "output-available"
                        ? JSON.stringify(projectToolOutput(event.output), null, 2) ?? "No safe fields available."
                        : event.errorCode
                          ? JSON.stringify({ error_code: event.errorCode }, null, 2)
                          : event.state === "output-error"
                            ? "Tool failed; raw provider and error details are hidden."
                            : "Waiting for tool result."}</pre>
                    </div>
                  </details>
                ))
              )}
            </div>
          </aside>
        </>
      )}
      {!open && (
        <button className="chat-launcher" type="button" onClick={onOpen} aria-label="Open chat with Genie">
          <MessageCircle size={21} />
          <span>Ask Genie</span>
        </button>
      )}
    </>
  );
}

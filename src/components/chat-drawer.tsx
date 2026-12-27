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
                  const name = getToolName(part).replaceAll("_", " ");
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

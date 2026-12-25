"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
} from "ai";
import { Bot, Check, LoaderCircle, MessageCircle, Send, ShieldCheck, Sparkles, X } from "lucide-react";
import type { GenieUIMessage } from "@/lib/agent/genie";

interface ChatDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
}

function compact(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "Result received.";
  }
}

export function ChatDrawer({ open, onClose, onOpen }: ChatDrawerProps) {
  const [input, setInput] = useState("");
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

  return (
    <>
      {open && <button className="drawer-scrim" aria-label="Close Genie chat" onClick={onClose} />}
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
          <button className="icon-button" onClick={onClose} aria-label="Close chat"><X size={19} /></button>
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
                        <pre>{compact(output)}</pre>
                      </div>
                    );
                  }
                  if (part.state === "output-error") {
                    return (
                      <div className="tool-card tool-error" key={part.toolCallId}>
                        <div className="tool-card-title"><X size={15} /> {name} failed</div>
                        <p>{part.errorText || "Please try again or ask Genie for help."}</p>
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
      {!open && (
        <button className="chat-launcher" type="button" onClick={onOpen} aria-label="Open chat with Genie">
          <MessageCircle size={21} />
          <span>Ask Genie</span>
        </button>
      )}
    </>
  );
}

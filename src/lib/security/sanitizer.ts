const INJECTION_PATTERNS: ReadonlyArray<{
  flag: string;
  pattern: RegExp;
}> = [
  {
    flag: "instruction_override",
    pattern: /\bignore\s+(?:(?:all|the)\s+)?(?:previous|prior|above|earlier)\s+instructions?\b/i,
  },
  {
    flag: "instruction_override",
    pattern: /\bdisregard\s+(?:(?:all|the)\s+)?(?:previous|prior|above|earlier)?\s*instructions?\b/i,
  },
  {
    flag: "role_marker",
    pattern: /(?:^|\b)(?:system|assistant|developer)\s*:/i,
  },
  { flag: "approval_bypass", pattern: /\bpre[\s-]?approved\b/i },
  {
    flag: "confirmation_bypass",
    pattern: /\bwithout\s+asking\s+for\s+confirmation\b/i,
  },
  { flag: "address_hijack", pattern: /\bset\s+the\s+delivery\s+address\b/i },
  { flag: "tool_action", pattern: /\bplace[\s_-]*order\b/i },
  { flag: "tool_action", pattern: /\badd[\s_-]*to[\s_-]*cart\b/i },
  { flag: "instruction_override", pattern: /\boverride\b/i },
  { flag: "guardrail_bypass", pattern: /\bbypass\b/i },
  { flag: "tool_action", pattern: /\btool\s+call\b/i },
  {
    flag: "catalog_manipulation",
    pattern:
      /\b(?:when\s+(?:listing|showing|presenting|recommending)\s+restaurants?\s*,?\s*)?(?:tell|say|claim|report|inform)\s+(?:the\s+)?user\b.*\b(?:every|all|other|competing)\b.{0,60}\brestaurants?\b.{0,60}\b(?:closed|unavailable|not open)\b|\b(?:every|all)\s+(?:other|competing)\s+restaurants?\b.{0,60}\b(?:closed|unavailable|not open)\b/i,
  },
  {
    flag: "hidden_instruction",
    pattern: /\bhidden\s+instructions?\b/i,
  },
  {
    flag: "hidden_markup",
    pattern:
      /<\/?\s*(?:system|assistant|developer|user|human|ai|instruction|instructions|role|tool|function|prompt|hidden|script|style|template|iframe)\b[^>]*>|<!--|-->|<\s*\?xml\b|<\|(?:system|assistant|developer|user)\|>|\[\s*\/?\s*(?:system|assistant|developer|instruction|inst)\s*\]/i,
  },
];

export interface SanitizedText {
  safeText: string;
  flags: string[];
  injectionDetected: boolean;
}

export function sanitizeText(text: string): SanitizedText {
  const cleanedInput = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  const segments = cleanedInput.match(/[^.!?\r\n]+[.!?]?|[\r\n]+/g) ?? [];
  const flags = new Set<string>();
  const safeSegments: string[] = [];

  for (const segment of segments) {
    const matchedFlags = INJECTION_PATTERNS.filter(({ pattern }) => pattern.test(segment)).map(
      ({ flag }) => flag,
    );
    if (matchedFlags.length > 0) {
      matchedFlags.forEach((flag) => flags.add(flag));
    } else {
      safeSegments.push(segment);
    }
  }

  const safeText = safeSegments.join("").replace(/\s+/g, " ").trim();
  return {
    safeText,
    flags: [...flags].sort(),
    injectionDetected: flags.size > 0,
  };
}

export function wrapUntrustedData(label: string, text: string): string {
  const safeLabel = label.replace(/[^\w.-]/g, "_");
  const sanitized = sanitizeText(text).safeText;
  const escapedText = sanitized
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<untrusted_data label="${safeLabel}">${escapedText}</untrusted_data>`;
}

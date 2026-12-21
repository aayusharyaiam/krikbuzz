import type { LlmClient } from "./llm.js";

export interface ModerationResult {
  blocked: boolean;
  reason?: string;
  source: "heuristic" | "llm" | "none";
}

const ABUSIVE_PATTERNS: RegExp[] = [
  /\b(fuck|fucked|fucking|fck|fuk|shit|shitty|bullshit)\b/i,
  /\b(bitch|bitches|bastard|asshole|arsehole|cunt|dickhead|prick)\b/i,
  /\b(slut|whore|retard|retarded|moron|idiot|stupid|dumbass|scumbag)\b/i,
  /\b(nigger|nigga|faggot|fag|chink|paki|kike|spic|tranny)\b/i,
  /\b(kill yourself|kys|go die|go and die)\b/i,
  /\b(i will kill you|i'?ll kill you|i will hurt you|i'?ll hurt you)\b/i,
  /\b(hate you|you suck|shut up)\b/i,
];

/** Basic leetspeak normalization so "f4ck" does not slip through. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@]/g, "a")
    .replace(/[0]/g, "o")
    .replace(/[1!|]/g, "i")
    .replace(/[3]/g, "e")
    .replace(/[$5]/g, "s")
    .replace(/[7]/g, "t")
    .replace(/\s+/g, " ")
    .trim();
}

const MODERATION_SYSTEM = `You are a strict but fair chat moderator for a cricket fan app.
Classify the message as SAFE or ABUSE. Abuse includes insults, harassment, hate speech,
sexual content, threats and spam. Reply with exactly one word: SAFE or ABUSE.`;

/**
 * Moderation runs before a message is stored or broadcast. The heuristic is
 * instant and always available; the LLM adds nuance when a provider is
 * configured. If the model fails, the message is allowed rather than blocking
 * chat entirely.
 */
export class ModerationService {
  constructor(private readonly llm: LlmClient) {}

  async check(text: string): Promise<ModerationResult> {
    const normalized = normalize(text);
    for (const pattern of ABUSIVE_PATTERNS) {
      if (pattern.test(normalized) || pattern.test(text)) {
        return { blocked: true, reason: "Abusive language is not allowed in fan chat.", source: "heuristic" };
      }
    }

    if (this.llm.enabled) {
      const verdict = await this.llm.complete(MODERATION_SYSTEM, text, {
        maxTokens: 5,
        temperature: 0,
      });
      if (verdict && /^abuse\b/i.test(verdict.trim())) {
        return { blocked: true, reason: "The message was flagged by AI moderation.", source: "llm" };
      }
    }

    return { blocked: false, source: this.llm.enabled ? "llm" : "none" };
  }
}

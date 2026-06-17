/**
 * providers.ts — uniform adapters over each LLM vendor.
 *
 * Every provider exposes the same shape: complete(system, user) -> string.
 * Add/remove ensemble members by editing ENSEMBLE_MEMBERS at the bottom.
 */
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";

export interface Provider {
  /** Short id used in report filenames, e.g. "claude" */
  id: string;
  /** Vendor model string */
  model: string;
  complete(system: string, user: string): Promise<string>;
}

// ---------- Anthropic (Claude) ----------
function claudeProvider(model: string, id: string): Provider {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  return {
    id,
    model,
    async complete(system, user) {
      const res = await client.messages.create({
        model,
        max_tokens: 2048,
        system,
        messages: [{ role: "user", content: user }],
      });
      return res.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
    },
  };
}

// ---------- OpenAI (GPT) ----------
function openaiProvider(model: string, id: string): Provider {
  const client = new OpenAI(); // reads OPENAI_API_KEY
  return {
    id,
    model,
    async complete(system, user) {
      const res = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      });
      return res.choices[0]?.message?.content ?? "";
    },
  };
}

// ---------- Google (Gemini) ----------
function geminiProvider(model: string, id: string): Provider {
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return {
    id,
    model,
    async complete(system, user) {
      const res = await client.models.generateContent({
        model,
        contents: user,
        config: { systemInstruction: system },
      });
      return res.text ?? "";
    },
  };
}

/**
 * The ensemble. Each member drafts independently, then revises after
 * reading the others' reports. Only members whose API key is present
 * are activated, so the server still runs with a single key.
 */
export function getEnsembleMembers(): Provider[] {
  const members: Provider[] = [];
  if (process.env.ANTHROPIC_API_KEY)
    members.push(claudeProvider("claude-sonnet-4-6", "claude"));
  if (process.env.OPENAI_API_KEY)
    members.push(openaiProvider(process.env.OPENAI_MODEL ?? "gpt-4o", "gpt"));
  if (process.env.GEMINI_API_KEY)
    members.push(
      geminiProvider(process.env.GEMINI_MODEL ?? "gemini-2.0-flash", "gemini"),
    );
  return members;
}

/** The master/synthesizer model. Defaults to Claude; falls back to any member. */
export function getMasterModel(): Provider {
  if (process.env.ANTHROPIC_API_KEY)
    return claudeProvider(
      process.env.MASTER_MODEL ?? "claude-sonnet-4-6",
      "master",
    );
  const members = getEnsembleMembers();
  if (members.length === 0)
    throw new Error("No model API keys configured. Set at least one of ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY.");
  return { ...members[0], id: "master" };
}

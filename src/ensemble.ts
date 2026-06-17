/**
 * ensemble.ts — the paid capability.
 *
 * Pipeline ("models learn from each other"):
 *   Round 1 (DRAFT):   every member answers independently
 *                      -> reports/<jobId>/<model>.round1.md
 *   Round 2 (REVIEW):  every member reads the OTHER members' drafts,
 *                      critiques them, and revises its own answer
 *                      -> reports/<jobId>/<model>.round2.md
 *   Round 3 (MASTER):  the master model reads all round-2 reports and
 *                      synthesizes one final answer with attribution
 *                      -> reports/<jobId>/master.md
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getEnsembleMembers, getMasterModel, type Provider } from "./providers.js";

const REPORTS_DIR = process.env.REPORTS_DIR ?? "./reports";

export interface EnsembleResult {
  jobId: string;
  answer: string;
  members: string[];
  reportDir: string;
}

async function saveReport(dir: string, name: string, body: string) {
  await writeFile(join(dir, `${name}.md`), body, "utf8");
}

function reviewPrompt(question: string, self: Provider, peers: { id: string; text: string }[]) {
  const peerBlock = peers
    .map((p) => `### Report from model "${p.id}"\n${p.text}`)
    .join("\n\n---\n\n");
  return [
    `Original question:\n${question}`,
    `Below are draft reports from other models in the ensemble.`,
    peerBlock,
    `Task: (1) briefly note anything the other reports got right that your draft missed, and anything they got wrong; (2) produce your REVISED final report. Adopt good ideas from peers, fix errors, and be concrete. Output only the revised report.`,
  ].join("\n\n");
}

function masterPrompt(question: string, finals: { id: string; text: string }[]) {
  const block = finals
    .map((f) => `### Final report from model "${f.id}"\n${f.text}`)
    .join("\n\n---\n\n");
  return [
    `You are the master synthesizer of a multi-model ensemble.`,
    `Original question:\n${question}`,
    block,
    `Task: synthesize ONE authoritative answer. Where models disagree, weigh the evidence and say which view you adopted and why (one line each). End with a "Confidence" line (high/medium/low) and a one-line attribution of which model contributed which key point.`,
  ].join("\n\n");
}

/** Cheap tier: one model, no rounds, no report files. */
export async function runQuick(question: string): Promise<{ answer: string; model: string }> {
  const master = getMasterModel();
  const answer = await master.complete(
    "You are a fast, accurate assistant. Be concise and concrete. Say so explicitly when unsure.",
    question,
  );
  return { answer, model: master.model };
}

export async function runEnsemble(question: string): Promise<EnsembleResult> {
  const members = getEnsembleMembers();
  if (members.length === 0)
    throw new Error("No ensemble members configured — set at least one model API key.");

  const jobId = randomUUID().slice(0, 8);
  const dir = join(REPORTS_DIR, jobId);
  await mkdir(dir, { recursive: true });

  const system =
    "You are one expert member of a multi-model ensemble. Be accurate, concise, and concrete. Say so explicitly when you are unsure.";

  // ---- Round 1: independent drafts (parallel) ----
  const drafts = await Promise.all(
    members.map(async (m) => {
      const text = await m.complete(system, question).catch((e) => `ERROR: ${e.message}`);
      await saveReport(dir, `${m.id}.round1`, `# Draft — ${m.id} (${m.model})\n\n${text}`);
      return { id: m.id, text };
    }),
  );

  // ---- Round 2: cross-review — each model learns from the others (parallel) ----
  // With a single member, skip review (no peers to learn from).
  const finals =
    members.length === 1
      ? drafts
      : await Promise.all(
          members.map(async (m) => {
            const peers = drafts.filter((d) => d.id !== m.id);
            const text = await m
              .complete(system, reviewPrompt(question, m, peers))
              .catch((e) => drafts.find((d) => d.id === m.id)!.text + `\n\n(review failed: ${e.message})`);
            await saveReport(dir, `${m.id}.round2`, `# Revised — ${m.id} (${m.model})\n\n${text}`);
            return { id: m.id, text };
          }),
        );

  // ---- Round 3: master synthesis ----
  const master = getMasterModel();
  const answer = await master.complete(
    "You are the master synthesizer. Produce the single best final answer.",
    masterPrompt(question, finals),
  );
  await saveReport(dir, "master", `# Master synthesis (${master.model})\n\n${answer}`);

  return { jobId, answer, members: members.map((m) => m.id), reportDir: dir };
}

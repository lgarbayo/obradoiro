import { open } from "node:fs/promises";
import { join } from "node:path";

/** The end of a transcript is enough: what was said right before this step is there. */
const TAIL = 64 * 1024;

export interface Words {
  id: string;
  text: string;
  /** Epoch milliseconds. */
  at: number;
}

/**
 * The last thing an agent of Claude Code has said. Hooks tell what it does, and the words in between
 * are only in the file where it keeps the conversation. That is not a public format, so finding
 * nothing in there is not a problem.
 */
export async function lastSaid(
  transcript: string | null | undefined,
  agentId?: string,
): Promise<Words | undefined> {
  if (!transcript) return undefined;
  const file = agentId
    ? join(transcript.replace(/\.jsonl$/, ""), "subagents", `agent-${agentId}.jsonl`)
    : transcript;
  try {
    const lines = (await tailOf(file)).split("\n").reverse();
    for (const line of lines) {
      const words = wordsIn(line, agentId !== undefined);
      if (words) return words;
    }
  } catch {
    // It may not be there yet.
  }
  return undefined;
}

function wordsIn(line: string, isHelper: boolean): Words | undefined {
  // The first line of the tail is usually cut in half.
  if (!line.startsWith("{") || !line.endsWith("}")) return undefined;
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(line);
  } catch {
    return undefined;
  }
  const { type, uuid, timestamp, isSidechain, message } = entry;
  if (type !== "assistant" || typeof uuid !== "string" || (isSidechain && !isHelper)) {
    return undefined;
  }
  const { content } = (message ?? {}) as { content?: unknown };
  const text = (Array.isArray(content) ? content : [])
    .flatMap((block) =>
      block?.type === "text" && typeof block.text === "string" ? [block.text] : [],
    )
    .join("\n\n")
    .trim();
  return text ? { id: uuid, text, at: Date.parse(String(timestamp)) || 0 } : undefined;
}

async function tailOf(path: string): Promise<string> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const length = Math.min(size, TAIL);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.toString("utf8", 0, bytesRead).trimEnd();
  } finally {
    await file.close();
  }
}

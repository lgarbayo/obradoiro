import { connect, disconnect, isInstalled, TOOLS, type Tool } from "./connectors/install.ts";
import { findT3 } from "./connectors/t3-code.ts";
import { type Home, openHome } from "./home.ts";
import { command as typed } from "./place.ts";
import { findOpen } from "./start.ts";

type Command = "connect" | "disconnect";
/** A name, and what there is to say about it. */
type Row = [name: string, ...lines: string[]];

const ALL = Object.keys(TOOLS) as Tool[];
const ABSENT = "Not on this machine.";
const CONNECTED: Record<Tool, string> = {
  claude: "Connected. Your next message to it opens its office.",
  codex: "One step left: open a new Codex, and trust the hooks it asks you about.",
};

/**
 * Connects or disconnects one tool, or everything there is on this machine. Tells how it went with
 * each of them, and what is left for you to do.
 */
export async function setUp(
  command: string,
  only?: string,
): Promise<{ text: string; failed: boolean }> {
  if (command !== "connect" && command !== "disconnect") {
    throw new Error(`There is no "${command}" command. Try --help.`);
  }
  if (only !== undefined && !ALL.includes(only as Tool)) {
    const names = ALL.join(" or ");
    throw new Error(
      `"${only}" is not one to ${command}. Say ${names}, or nothing for all of them.`,
    );
  }
  const isConnecting = command === "connect";
  /** Without a name, it finds out what there is. */
  const isLooking = isConnecting && only === undefined;
  const home = openHome();
  const rows: Row[] = [];
  const done: Tool[] = [];
  let failed = false;

  const hasT3 = isLooking && findT3() !== undefined;
  if (isLooking) {
    rows.push(["T3 Code", hasT3 ? "Connected. Its threads come in on their own." : ABSENT]);
  }
  for (const tool of only ? [only as Tool] : ALL) {
    if (isLooking && !isInstalled(tool)) {
      rows.push([TOOLS[tool], ABSENT]);
      continue;
    }
    // Trouble with one of them is no reason to leave the others out.
    try {
      rows.push([TOOLS[tool], ...change(command, tool, home)]);
      done.push(tool);
    } catch (error) {
      rows.push([TOOLS[tool], `Not ${command}ed. ${(error as Error).message}`]);
      failed = true;
    }
  }

  const lines = layOut(rows);
  if (isConnecting && (done.length || hasT3)) {
    lines.push(...(await advice(home, done.length > 0, only)));
  } else if (isConnecting && !failed) {
    lines.push("", "Anything else can come in over HTTP. The README has an example.");
  }
  return { text: lines.map((line) => `  ${line}`.trimEnd()).join("\n"), failed };
}

/** What to know, and to do next, once something is connected. */
async function advice(home: Home, hasHooks: boolean, only = ""): Promise<string[]> {
  const link = await findOpen(home);
  const aboutHooks = [
    "",
    "While the office is on your screen, agents that finish wait there for your verdict.",
    `To undo this: ${typed(`disconnect ${only}`)}`,
  ];
  return [
    "",
    "This goes for all your projects, and there is nothing to add to them. Work where you always",
    "do, and every conversation with an agent gets an office.",
    ...(hasHooks ? aboutHooks : []),
    "",
    link ? `The office is open: ${link}` : `Now open the office: ${typed()}`,
  ];
}

function change(command: Command, tool: Tool, home: Home): string[] {
  if (command === "disconnect") {
    const { file, found } = disconnect(tool, home);
    return found ? ["Disconnected.", `Hooks removed from ${file}`] : ["It was not connected."];
  }
  const { file, backup } = connect(tool, home);
  const lines = [CONNECTED[tool], `Hooks added to ${file}`];
  return backup ? [...lines, `As it was before: ${backup}`] : lines;
}

/** Names in one column, and what there is to say about them in the next. */
function layOut(rows: Row[]): string[] {
  const width = Math.max(...rows.map(([name]) => name.length)) + 2;
  return rows.flatMap(([name, ...lines]) =>
    lines.map((line, i) => (i ? "" : name).padEnd(width) + line),
  );
}

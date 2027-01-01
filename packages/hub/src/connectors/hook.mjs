/**
 * Claude Code and Codex run this on every step they take, and it tells the office about it.
 * `obradoiro connect` put it here. While the office is closed it does nothing at all, and
 * nothing that goes wrong in here is ever a reason to bother the agent.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";

const at = Date.now();
const [source, mode] = process.argv.slice(2);

// What Obradoiro runs itself brings its own hooks. The ones you have connected would be one too many.
if (process.env.OBRADOIRO_RUN && !["run", "stop"].includes(mode)) process.exit();

let text = "";
for await (const chunk of process.stdin) text += chunk;

try {
  const input = JSON.parse(text);
  if (mode === "stop") await stop(input);
  else await tell(input);
} catch {
  // The office is closed.
}

async function tell(input) {
  const { url, token } = read("hub.json");
  const call = {
    source,
    at,
    canWait: mode === "wait",
    thread: process.env.T3CODE_THREAD_ID,
    input,
  };
  const { output, error, exitCode } = await ask(`${url}/api/hooks`, token, JSON.stringify(call));
  if (output) process.stdout.write(output);
  if (error) process.stderr.write(error);
  process.exitCode = exitCode ?? 0;
}

/** Only runs while there is somebody to stop. It may be this one, and it may be somebody else. */
async function stop(input) {
  const until = read("stop.json")[input.agent_id ?? input.session_id];
  if (!(until > at)) return;
  const reason = "The user has stopped this agent from Obradoiro.";
  process.stdout.write(
    JSON.stringify({
      continue: false,
      stopReason: reason,
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    }),
  );
  await tell({ ...input, hook_event_name: "Stopped" });
}

function read(file) {
  return JSON.parse(readFileSync(join(import.meta.dirname, file), "utf8"));
}

/** The answer can take minutes: it may be waiting for somebody to read a report. */
function ask(url, token, body) {
  return new Promise((resolve, reject) => {
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const post = request(url, { method: "POST", headers }, async (response) => {
      try {
        let answer = "";
        for await (const chunk of response) answer += chunk;
        resolve(response.statusCode === 200 ? JSON.parse(answer) : {});
      } catch (error) {
        reject(error);
      }
    });
    post.on("error", reject);
    post.end(body);
  });
}

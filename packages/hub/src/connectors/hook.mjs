/**
 * Claude Code and Codex run this on every step they take, and it tells the office about it.
 * `agent-factory connect` put it here. While the office is closed it does nothing at all, and
 * nothing that goes wrong in here is ever a reason to bother the agent.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";

const at = Date.now();
const [source, mode] = process.argv.slice(2);

let input = "";
for await (const chunk of process.stdin) input += chunk;

try {
  const { url, token } = JSON.parse(readFileSync(join(import.meta.dirname, "hub.json"), "utf8"));
  const call = {
    source,
    at,
    canWait: mode === "wait",
    thread: process.env.T3CODE_THREAD_ID,
    input: JSON.parse(input),
  };
  const { output, error, exitCode } = await ask(`${url}/api/hooks`, token, JSON.stringify(call));
  if (output) process.stdout.write(output);
  if (error) process.stderr.write(error);
  process.exitCode = exitCode ?? 0;
} catch {
  // The office is closed.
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

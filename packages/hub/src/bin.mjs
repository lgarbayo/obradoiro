#!/usr/bin/env node
/** The door of the package. Older versions of Node cannot even read the rest. */
const [major, minor] = process.versions.node.split(".").map(Number);
if (major > 22 || (major === 22 && minor >= 13)) {
  await import("./cli.js");
} else {
  console.error(`Obradoiro needs Node 22.13 or newer, and this is ${process.versions.node}.`);
  process.exitCode = 1;
}

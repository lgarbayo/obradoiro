# Agent Factory

Your coding agents as a company you can watch.

If you work with an orchestrator that launches other agents, you already run a small company: one
boss, a few specialists, work going out and coming back. Agent Factory draws it as a live 3D office.

- **The CEO is your orchestrator.** Every prompt you send is an instruction to the CEO.
- **Every sub-agent is an employee.** It gets hired, briefed, given a desk, and you see what it is doing.
- **Finished work goes to the meeting room.** The employee tells the CEO, they sit down together, and
  you read the result. Approve it, or say what to change and it goes back to the agent.

It is meant to work with whatever you use to run agents, not with one tool.

## Status

Early work, built in small versions:

| Version | What it adds                                                      |
| ------- | ----------------------------------------------------------------- |
| v0.0    | Repository, tooling and CI                                        |
| v0.1    | The hub: a local server with events, state and a live stream      |
| v0.2    | The 3D office, the CEO and the employees                          |
| v0.3    | Company life: hiring, desk work, meetings, and a demo company     |
| v0.4    | Connectors for T3 Code, Claude Code, Codex, and an open HTTP API  |
| v0.5    | The review loop: approve or request changes from the meeting room |

## Try it

Requires Node 22.18 or newer.

```sh
npm install
npm run build
npm start
```

It prints a link with a key. Open that one: the key lets your browser in, and nobody else.

To see a company at work without any agents, run `npm start -- --demo`.

## Connect your agents

| You use     | What to do                                                                      |
| ----------- | ------------------------------------------------------------------------------- |
| **T3 Code** | Nothing. If it is on the same machine, every thread that gives out work is there |

## Development

```sh
npm run dev     # hub and office with live reload
npm run check   # lint, types and tests
```

Commits use [Conventional Commits](https://www.conventionalcommits.org) with the version being worked
on as the scope, for example `feat(v0.2): draw the meeting room`. A git hook checks it.

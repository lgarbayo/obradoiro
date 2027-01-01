# Obradoiro

The workshop where your coding agents work. **[See one in your browser](https://obradoiro.lgarbayo.com)**,
with a made-up company and nothing to install.

![An office drawn in ink. Three employees are at their desks, one is resting on the sofa and a new one is coming out of the hiring machine. The CEO is in the meeting room with somebody who has finished, and the next one waits outside.](.github/media/office.png)

If you work with an orchestrator that launches other agents, you already run a small company: one
boss, a few specialists, work going out and coming back. Obradoiro draws it as a live 3D office.

- **The CEO is your orchestrator.** Every prompt you send is an instruction to the CEO.
- **Every agent it launches is an employee.** It gets hired, briefed, given a desk, and you see what it
  is doing.
- **Finished work goes to the meeting room.** The employee tells the CEO, they sit down together, and
  you read the result. Approve it, or say what to change and it goes back to the agent.

It is meant to work with whatever you use to run agents, not with one tool.

_Obradoiro_ is the Galician word for the workshop of a craftsperson. Say it _oh-bra-DOY-ro_.

## Status

Built in small versions. All of these are in:

| Version | What it adds                                                      |
| ------- | ----------------------------------------------------------------- |
| v0.0    | Repository, tooling and CI                                        |
| v0.1    | The hub: a local server with events, state and a live stream      |
| v0.2    | The 3D office, the CEO and the employees                          |
| v0.3    | Company life: hiring, desk work, meetings, and a demo company     |
| v0.4    | Connectors for T3 Code, Claude Code, Codex, and an open HTTP API  |
| v0.5    | The review loop: approve or request changes from the meeting room |
| v0.6    | A setup in one command, which connects every tool on your machine |
| v0.7    | T3 Code threads launched by another thread are its employees too  |
| v0.8    | A name of its own: Obradoiro                                      |
| v0.9    | A package with everything in it, ready for npm                    |
| v0.10   | A demo that is only a web page, to try the office before anything |
| v1.0    | Open to everybody: public code, on npm, and the demo on the web   |
| v1.1    | The work of every agent, step by step, and how its plan is going  |
| v1.2    | Letting people go: agents can be stopped from the office          |
| v1.3    | Hiring, opening offices and talking to the CEO from the office    |

## Get started

Obradoiro is an app of its own. You need it once on your computer, however many projects you have,
and there is nothing to add to any of them.

**1. Set it up, once.** On the computer where your agents run, with Node 22.13 or newer, in any folder:

```sh
npx obradoiro connect
```

It finds T3 Code, Claude Code and Codex, connects the ones you have, and tells you if there is anything
left to do. For Claude Code and Codex that means [adding hooks to your settings](#connect-your-agents).

**2. Open the office, whenever you want to watch.** Also in any folder:

```sh
npx obradoiro
```

Leave it running and open the link it prints. The link has a key that lets your browser in, and nobody
else.

**3. Work as always.** Go back to your own projects and talk to your agents where you always do. Every
conversation gets an office by itself: the agent you talk to is the CEO, and the agents it launches are
its employees. To see somebody get hired right away, ask for this in any of them:

> Use a sub-agent to count the files in this folder.

You can also start from the office itself: press [**Hire**](#hire-from-the-office).

To see a company at work without any agents, run `npx obradoiro --demo`.

Only this machine can open it. To come in from your phone or another computer, say which address to
listen on: the one this machine has on your private network, Tailscale for example.

```sh
npx obradoiro --host 100.101.102.103
```

There is nothing to update: `npx` brings the newest version each time.

## Follow the work

Click on anybody, in the office or in the list, to open their file. It says what they are doing right
now, what they have planned and how much of it is done, and every step so far: what they said, which
files they changed, which commands they ran. Click on a step to read all of it.

## Hire from the office

Press **Hire**, say what needs doing, and choose where:

- **In this office.** In T3 Code, somebody new starts right away in a thread of their own. In Claude Code
  and Codex, the CEO gets what you wrote and hires somebody for it.
- **In a new office.** Choose the tool, the folder and the model, and a new CEO gets to work there. In T3
  Code it is a thread like any other, and you will find it there too.

To talk to the CEO, open its file and write at the bottom. Its answer comes back to the same place. In T3
Code you can talk to the threads it has launched too. A conversation that you began yourself in Claude
Code or Codex hears you while it works, and in Claude Code for an hour after that.

The offices that you open here in Claude Code and Codex have no window, so there is nobody to ask for
permission. They can change the files in their folder, and for the rest they follow your settings of each
tool. They stop when you close Obradoiro. To go on another day, open it and talk to the CEO.

## Review the work

![A meeting seen from close by. The CEO has a hand up, and next to them is the report of the employee, with a box to say what should change and buttons to approve it or ask for changes.](.github/media/review.png)

When somebody finishes, the CEO meets them and puts a hand up: that one is for you. Open it with
**Review**, or click on anybody to read their file. Then:

- **Approve**, and they get a break.
- **Ask for changes**, and your notes go back to that agent. It returns to its desk, and comes back
  with another round.

If you would rather not check everything, click on the CEO and let them approve the work.

## Let somebody go

If an agent is on the wrong track, or you do not need it any more, open its file and press **Let go**.
It is really stopped first, and then it packs its things. Its boss hears that it was stopped and goes on
with the rest. In the file of the CEO the button says **Stop**: it drops what it is doing, and you can
carry on with it afterwards. An office that you opened from here in Claude Code or Codex can be closed
from there too, once it is at rest.

- **In T3 Code** they stop right away.
- **In Claude Code** they stop the next time they use a tool. If you connected it before v1.2, run
  `npx obradoiro connect` once more for this.
- **In Codex** nothing can stop them from outside. Do it there, and then you can send them home.

## Connect your agents

The setup connects every tool it finds on the machine. If you install another one later, run just that
part again, with the office open or closed:

```sh
npx obradoiro connect
```

`npx obradoiro disconnect` undoes it. For only one tool, add its name: `connect claude` or
`connect codex`.

**T3 Code** comes in on its own. Every thread you open is an office while it is working or has given
work to others. Its employees are the sub-agents it uses and the threads it launches, and those can have
sub-agents of their own. Obradoiro reads its database and never writes to it: to open a thread,
or to stop it, it asks T3 Code. What you say about a report goes out as a message: straight to a launched
thread, and for a sub-agent, to the thread that gave it the work.

**Claude Code and Codex** come in through hooks. They are added to your own settings
(`~/.claude/settings.json` and `~/.codex/hooks.json`), next to whatever you have there, and a copy of
the file is kept. They do nothing while the office is closed. Claude Code notices them right away,
even in a conversation that is already open. Codex needs your word first: open a new one, and trust the
hooks it asks you about. Until then it skips them.

An agent that finishes while the office is on your screen waits up to ten minutes for your verdict, so
your notes reach the very same agent. If you look away for more than two minutes, it goes on without
one. Notes that come later go to the orchestrator: Claude Code wakes up to read them, and Codex gets
them at the end of its next turn.

**Anything else** that can make an HTTP request can work here too:

```sh
hub() {
  curl -s "http://localhost:4517/api/$1" -d "$2" -H "content-type: application/json" \
    -H "authorization: Bearer $(cat ~/.obradoiro/token)"
}

hub events '[
  { "type": "office.opened", "office": { "id": "shop", "title": "New checkout", "source": "my-tool" }, "ceo": { "id": "boss" } },
  { "type": "ceo.prompted", "officeId": "shop", "text": "Fix the payment form" },
  { "type": "agent.hired", "officeId": "shop", "agent": { "id": "a1", "name": "Find the bug" } },
  { "type": "agent.activity", "officeId": "shop", "agentId": "a1", "activity": { "kind": "read", "label": "Reading PaymentForm.tsx" } }
]'

# Hands in the work. Answers once you have reviewed it: { "verdict": "approved" }
hub reports '{ "officeId": "shop", "report": { "id": "r1", "agentId": "a1", "summary": "It was a typo." } }'
```

[`events.ts`](packages/protocol/src/events.ts) has every event there is.

## Contributing

Ideas, bugs and connectors for other tools are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to
run it from the code and where everything is. If you find a security problem, follow
[SECURITY.md](SECURITY.md) instead of opening an issue.

## License

[MIT](LICENSE). The font of the titles is [Departure Mono](https://departuremono.com), under the SIL
Open Font License.

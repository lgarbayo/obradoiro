# Contributing

Thank you for coming in. Bugs, ideas and connectors for other tools are all welcome. For anything
bigger than a fix, open an issue first, so that nobody works for nothing.

## Run it from the code

You need Node 22.18 or newer.

```sh
git clone https://github.com/lgarbayo/obradoiro.git
cd obradoiro
npm install
npm run dev
```

`npm run dev` opens the hub and the office with live reload. It shows your own agents, so close
Obradoiro first if you have it open. For a made-up company, use `npm run dev -- --demo`.

```sh
npm run check   # lint, types and tests
npm run e2e     # the whole thing in a browser, once you have run: npx playwright install chromium
npm run package # makes the package for npm, in dist
npm run demo    # the demo for the web, in dist/demo. Any static host can serve that folder
```

## Where everything is

| Folder              | What is in it                                                                |
| ------------------- | ---------------------------------------------------------------------------- |
| `packages/protocol` | The events, and the one function that turns them into the state of a company |
| `packages/hub`      | The local server, the connectors and the command                             |
| `apps/office`       | The page: the 3D office, the people and the reviews                          |
| `e2e`               | Tests in a real browser                                                      |

A connector watches a tool and tells the hub what happens in it, with the events in
[`events.ts`](packages/protocol/src/events.ts). The office does not know which tool they come from. To
see if yours would work, try the [HTTP API](README.md#connect-your-agents) first: it takes the same
events and needs no code here.

## Commits

They use [Conventional Commits](https://www.conventionalcommits.org) with the version being worked on as
the scope, for example `feat(v0.2): draw the meeting room`. A git hook checks it.

Run `npm run check` before you open a pull request. If you change something you can see, add a
picture.

# Security

Obradoiro reads what your agents do and can send them messages, so problems here matter. Please report
them [in private](https://github.com/lgarbayo/obradoiro/security/advisories/new), not in an issue. Only
the latest version gets fixes.

What it is meant to guarantee:

- **It stays on your machine.** It listens on `127.0.0.1` unless you use `--host`, and sends nothing to
  anybody.
- **Nobody comes in without the key.** The key is in the link and in `~/.obradoiro/token`, which only
  your user can read. Whoever has it can read your company and answer your agents, so do not share it.
- **It only changes what it says.** `connect` adds hooks to the settings of Claude Code and Codex and
  keeps a copy. The database of T3 Code is only read.

The connection is not encrypted. If you use `--host`, do it in a private network you trust, such as
Tailscale, and not on the open internet.

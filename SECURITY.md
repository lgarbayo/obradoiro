# Security

Obradoiro reads what your agents do, can send them messages and can stop them, so problems here matter.
Please report them [in private](https://github.com/lgarbayo/obradoiro/security/advisories/new), not in
an issue. Only the latest version gets fixes.

What it is meant to guarantee:

- **It stays on your machine.** It listens on `127.0.0.1` unless you use `--host`, and sends nothing to
  anybody.
- **Nobody comes in without the key.** The key is in the link and in `~/.obradoiro/token`, which only
  your user can read. Whoever has it can read your company, answer your agents and stop them, so do not
  share it.
- **It only changes what it says.** `connect` adds hooks to the settings of Claude Code and Codex and
  keeps a copy. The database of T3 Code is only read. To stop an agent there, it asks T3 Code itself, with
  a pass that T3 Code gives to your user and that ends after five minutes.

The connection is not encrypted. If you use `--host`, do it in a private network you trust, such as
Tailscale, and not on the open internet.

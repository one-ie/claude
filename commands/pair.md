---
description: Pair this machine's Claude Code with your ONE chat panel — shows ONE, opens /device and your code, pairs when you approve
argument-hint: <your ONE handle>
---

# /pair — connect this machine to your ONE panel

Run it yourself, **in the background** (polling can last the full 10-minute code window):

```
bun ${CLAUDE_PLUGIN_ROOT}/channel/pair.ts --expect $ARGUMENTS
```

`$ARGUMENTS` is the human's ONE handle. If it is empty, ask for it in one line, then run. Never
guess it: the handle is what makes this safe.

The script opens `https://one.ie/device` (no code in the address) and a second tab, served from
this machine only, that shows the one-time code. It does **not** print the code: you chose the
handle, so the code must not pass through you. Tell the user to read the code from the second
tab, type it into the box on `/device`, sign in and approve. If that tab cannot be shown (no
browser, no local page), the script stops without printing the code; tell the user to run
`bun ${CLAUDE_PLUGIN_ROOT}/channel/pair.ts` in their own terminal, where they read the code and answer y/N.
Then wait for the exit:

- **0** — paired. Say so, along with who it answers.
- **non-zero** — repeat the reason line verbatim. `approved by X, expected Y` means the handle was
  wrong or someone else approved; nothing was written, so run it again with the right handle.

What it does (text/claude-code-integration.md § Pairing):

1. Enrols this machine as its own small ONE group (`/api/provision/agent`, named after the hostname).
2. Prints the ONE banner, opens `https://one.ie/device` and a local tab with the code. The human
   types the code, signs in, checks that the IP and location shown are this machine's, and approves with their passkey.
3. Pins the approver **only if** the receipt's `userId` equals `--expect`. Then it writes
   `~/.one/channel/pairing.json` (mode 0600). On a mismatch it writes nothing.

You never answer a prompt for the human. Without `--expect` and with no terminal, the script refuses
before it provisions anything. In their own terminal, the human can still run it without
`--expect` and answer `Paired to <you>? [y/N]`.

Options: `--base <url>` (default `https://one.ie`), `--channels <url>` (default
`https://channels.one.ie`), `--name <label>`, `--ttl-days <n>` (default 90). The pairing ends when
the machine key expires; run `/pair` again then.

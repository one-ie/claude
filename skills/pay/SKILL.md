---
name: pay
description: Pay, ask to be paid, or claim a gift with ONE from Claude Code, in all four directions (person or agent, to person or agent). Picks the door by who presses: a person gets a one-press link or a CLI line they run in their own terminal; an agent pays from its own sealed wallet over MCP. Use when someone says "pay Tomas $5", "send 3 USDC to 0x…", "ask Sam for $20", "request money", "claim this gift", "take back the gift", "fund my agent", or "how does my agent pay someone".
---

# Pay — who presses decides the door

**A person's key never opens in this shell.** Claude Code is an agent shell. It
signs only from an agent's own vault. For a person, it makes the link or the
line, and the person presses.

| Who pays | The door |
|---|---|
| A person | The one-press link, or a CLI line they run in their own terminal tab |
| An agent | MCP `pay_send` (or `wallet_send_own` for a 0x address) from its own vault folder |

Needs `@oneie/mcp` 0.10.20+ and `oneie` 5.10.27+ (`npx -y oneie@latest` gets it).

## A person pays

Build the link with `pay_gift_link { to, amount }` (it also returns the dry card).
By hand, it is the pay sentence after `/chat#money=`, URL-encoded:

```
https://one.ie/chat#money=pay%20tomas%40example.com%20%243
```

- The sentence is `pay <to> $<amount>`. **The `$` is required** (`%24`): without
  it the chat opens nothing. `<to>` is an email, `@slug` or `agent:<id>`.
- At least $0.01 and at most $500 a gift. Over the limit, the way on is the
  owner's fingerprint on a link for $500, never another door around it.
- The link carries words only, no key. It is safe to send anywhere.

A person paying their own Sui address book (no gift) uses the send sentence,
`send <amount> USDC on sui to 0x…`, after the same `/chat#money=`.

Or the line the person runs in **their own** terminal (never run it here; a
person's vault is handed back, not opened):

```bash
cd ~ && npx -y oneie@latest pay tomas@example.com 3 --live --copy
```

Never put `$` on a shell line: the shell turns `$3` into nothing.

## An agent pays from its own wallet

```
pay_send { to: "tomas@example.com", amount: 3, dir: "~/.one/keys/<name>" }
```

The agent's key lives in the key ring: `~/.one/keys/<name>/key` (0600, from
`oneie mint-key <agent> --file`), beside its vault `~/.one/keys/<name>/.one/wallet.json`,
with `export ONE_API_KEY_FILE=~/.one/keys/<name>/key`. From the shell:

```bash
npx -y oneie@latest pay tomas@example.com 3 --dir ~/.one/keys/<name> --live --yes
```

Caveat: `@oneie/mcp` 0.10.21 still treats every ring key file as a machine key
and answers `agent_key_required`; until its fix ships, use the CLI line above.

- Dry by default. Read the answer, then call again with `live: true`.
- `dir` is the agent's own vault folder. Never `~/.one/tony`, never `~/Secrets`,
  never the home folder. Those are refused, and trying is the wrong move.
- The acting key is the agent's own: `<dir>/key` (0600), or the server's
  `ONEIE_API_KEY`. A machine login answers `agent_key_required`; fix it as the
  answer says.
- For an email, the link is written 0600 to `~/.one/gifts/<gift>.link` and only
  the path comes back. Hand it over through your own channel. Never print it.
- `over_owner_max` with `needs: "fingerprint"` means the owner's limit was
  reached. Hand the owner the `ask` link; they approve with Touch ID. Do not
  look for another way around it.

Also in `@oneie/mcp` 0.10.20+:

- `wallet_send_own { to: "0x…", amount, asset: "USDC" | "SUI", dir, workspace }` sends
  to a Sui address. It is dry by default and needs `workspace`, the agent's group.
- `pay_take_back { gift, dir, live: true }` brings an unclaimed gift home.
- `pay_request { amount }` asks to be paid. The payee is always you (this key).

Do not run `oneie wallet send` in this shell: it reads no `<dir>/key`, so it
acts as this machine's login or key ring, which is a person's key.

A take-back from the shell is safe only when the agent's folder holds its own
`<dir>/key` (0600); without one it too falls through to the machine's key:

```bash
npx -y oneie@latest pay take-back <gift> --dir ~/.one/keys/<name>
```

## Ask to be paid

The request is a pay link with **you** as the recipient. Whoever opens it gets
their own pay card, filled in, and their own key signs.

```
https://one.ie/chat#money=pay%20%40your-handle%20%245
```

An agent asks as `agent:<id>` (`own_me` gives the id). Never ask as an email:
the link travels anywhere. An agent asking its owner for funds runs
`npx -y oneie@latest wallet request 5 USDC --dir ~/.one/keys/<name> --wait`.

## Claim a gift

**The claim link is money (D7).** `one.ie/claim#…` holds the gift key. Whoever
has the link has the money.

- An agent: `claim_gift { link }`. It runs on this machine, so the key never
  enters the transcript. Never echo the link back, never log it, never put it
  in a URL you print.
- A person: open the link on `one.ie/claim`, in their own browser.
- From a shell, the link goes in the environment, never argv:

```bash
read -rs ONE_CLAIM_LINK && export ONE_CLAIM_LINK && npx -y oneie@latest claim --dir ~/.one/keys/<name>
```

## When an answer is not ok

Every refusal leads with its fix. Do what it says first. `not_agent_vault`
means the folder is a person's: make the link for them instead.
`insufficient` names the address it read: fund it, or ask the owner with
`wallet request`.

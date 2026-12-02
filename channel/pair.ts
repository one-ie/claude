// /pair — enrol this machine as its own small group and have the human adopt it
// (text/claude-code-integration.md § Pairing, steps 1-6). The human runs it in a terminal:
//
//   bun ${CLAUDE_PLUGIN_ROOT}/channel/pair.ts [--expect <handle>] [--base https://one.ie] [--channels https://channels.one.ie]
//
// Two ways to confirm who may drive this session, and the model answers neither:
//   · in a terminal, the human types y at "Paired to <userId>? [y/N]";
//   · with --expect <handle> (what /pair passes — the handle the human gave), no question is
//     asked and the receipt's userId must EQUAL that handle, or nothing is written. The passkey
//     at /device is the human gate; the match stops a guessed code approved by someone else.
// No terminal and no --expect → refuse before anything is minted.
//
// packages/cli/src/device-flow.ts is NOT reused: it sends no grant_type or bearer and reads a 200
// without access_token as an error, after token.ts has already burned the row.
//
// Only node:* and pairing-file.ts — this runs before the MCP server ever starts.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { hostname, platform } from 'node:os'
import { createInterface } from 'node:readline'
import { pairingPath, readPairing, writePairing } from './pairing-file.ts'

const CLIENT_ID = 'one-channel'
const DEFAULT_BASE = 'https://one.ie'
const DEFAULT_CHANNELS = 'https://channels.one.ie'
const DEFAULT_TTL_DAYS = 90 // provision/agent.ts's own default; the key and the pairing end together
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type PairOptions = { baseUrl: string; channelsUrl: string; name: string; ttlDays: number; expect?: string }
export type PairIO = {
  input: NodeJS.ReadableStream
  isTty: boolean
  out: (s: string) => void
  err: (s: string) => void
}
type CodePage = { url: string; stop: () => void }
type Deps = {
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  openUrl?: (url: string) => boolean
  /** Show the one-time code to the person on their own screen, outside this process's output. null = it could not. */
  showCode?: (userCode: string, approveUrl: string, openUrl: (url: string) => boolean) => Promise<CodePage | null>
}

// ONE, 34 columns — fits a phone-width terminal.
export const BANNER = [
  '   ██████   ███    ██  ███████',
  '  ██    ██  ████   ██  ██',
  '  ██    ██  ██ ██  ██  █████',
  '  ██    ██  ██  ██ ██  ██',
  '   ██████   ██   ████  ███████',
].join('\n')

/** Best effort. false → in a terminal the caller prints the code; with --expect it stops instead. */
function openInBrowser(url: string): boolean {
  const cmd = platform() === 'darwin' ? 'open' : platform() === 'win32' ? 'explorer' : 'xdg-open'
  try {
    const child = spawn(cmd, [url], { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

// The regKey rides as a bearer to both hosts, so neither may be plain http off this machine.
function safeUrl(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) return null
  return u.origin
}

async function postJson(url: string, body: unknown, bearer?: string) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return { status: res.status, ok: res.ok, body: json ?? {} }
}

function readLine(input: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input, terminal: false })
    let answered = false
    rl.once('line', (line) => {
      answered = true
      rl.close()
      resolve(line)
    })
    rl.once('close', () => {
      if (!answered) resolve('')
    })
  })
}

/**
 * Show the code to the person without printing it. /device never takes the code from the address (2026-11-30: a link
 * that carried it put an Approve button in front of the owner for a terminal he had not started), so the person must
 * TYPE it, and with --expect this output is read by the model, which must not be handed the code: an injected agent
 * could pass it on to someone who then approves. So the code is served by this process, on 127.0.0.1 only, at a path
 * nobody was told (a random token), and opened in the person's own browser. The page is a screen to read from; the
 * code is no secret from the person, and nothing else can load the page without the token. It closes with the pairing.
 */
export async function serveCodePage(userCode: string, approveUrl: string, openUrl: (url: string) => boolean): Promise<CodePage | null> {
  const token = randomUUID()
  const where = approveUrl.replace(/[<>&"]/g, '')
  const code = userCode.replace(/[^A-Za-z0-9-]/g, '')
  const html =
    '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Your pairing code</title>' +
    '<body style="font-family:system-ui;max-width:28rem;margin:4rem auto;text-align:center">' +
    `<p>Type this code into the box on <b>${where}</b>, then approve with your passkey.</p>` +
    `<p style="font-size:2.5rem;letter-spacing:.2em;font-family:ui-monospace,monospace">${code}</p>` +
    '<p>Approve only if this is the machine you just ran /pair on. The page shows its IP and place.</p></body>'
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== `/${token}`) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(html)
  })
  const port = await new Promise<number | null>((resolve) => {
    server.once('error', () => resolve(null))
    server.listen(0, '127.0.0.1', () => {
      const a = server.address()
      resolve(typeof a === 'object' && a ? a.port : null)
    })
  })
  if (port === null) return null
  server.unref()
  const url = `http://127.0.0.1:${port}/${token}`
  if (!openUrl(url)) {
    server.close()
    return null
  }
  return { url, stop: () => void server.close() }
}

/** Returns the exit code. 0 only when the human said yes and the pairing file was written. */
export async function pair(opts: PairOptions, io: PairIO, deps: Deps = {}): Promise<number> {
  const closers: Array<() => void> = []
  try {
    return await pairRun(opts, io, deps, closers)
  } finally {
    for (const close of closers) close()
  }
}

async function pairRun(opts: PairOptions, io: PairIO, deps: Deps, closers: Array<() => void>): Promise<number> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const fail = (msg: string) => {
    io.err(`pair: ${msg}\n`)
    return 1
  }

  const expect = opts.expect?.trim() || ''
  if (!io.isTty && !expect) {
    io.err(
      `pair: stdin is not a terminal and no --expect <handle> was given. Run it in a terminal (bun ${import.meta.path}), or pass the ONE handle that will approve: --expect <handle>\nNothing was provisioned and nothing was pinned.\n`,
    )
    return 2
  }
  const base = safeUrl(opts.baseUrl)
  const channelsUrl = safeUrl(opts.channelsUrl)
  if (!base) return fail(`refusing base URL ${opts.baseUrl} — https only (plain http to loopback is allowed)`)
  if (!channelsUrl) return fail(`refusing channels URL ${opts.channelsUrl} — https only (plain http to loopback is allowed)`)

  // 1. Enrol. Keep uid + regKey; the scoped apiKey is a second live credential the channel never needs.
  const prov = await postJson(`${base}/api/provision/agent`, { name: opts.name, ttlDays: opts.ttlDays })
  const uid = typeof prov.body.uid === 'string' ? prov.body.uid : ''
  const regKey = typeof prov.body.regKey === 'string' ? prov.body.regKey : ''
  if (!prov.ok || !UID.test(uid) || !regKey) {
    return fail(`enrolment failed (HTTP ${prov.status}${typeof prov.body.error === 'string' ? `, ${prov.body.error}` : ''})`)
  }
  // The pin, the stream and the divert all key on uid as the group; a different workspace breaks all three.
  if (prov.body.workspace !== undefined && prov.body.workspace !== uid) {
    return fail(`enrolment answered workspace ${String(prov.body.workspace)} for machine ${uid}; refusing to pair a split identity`)
  }

  // 2. Ask for an adopt code for this machine's OWN group — the SELF case at device/code.ts.
  const code = await postJson(
    `${base}/api/auth/mcp/device/code`,
    { client_id: CLIENT_ID, grant_type: 'adopt', requester_workspace: uid },
    regKey,
  )
  const deviceCode = typeof code.body.device_code === 'string' ? code.body.device_code : ''
  const userCode = typeof code.body.user_code === 'string' ? code.body.user_code : ''
  if (!code.ok || !deviceCode || !userCode) {
    return fail(`adopt code refused (HTTP ${code.status}${typeof code.body.error === 'string' ? `, ${code.body.error}` : ''})`)
  }

  // 3. Open where to approve it. The address is built from OUR base, never the server's verification_uri, so a bad
  //    answer cannot send the browser somewhere else. It carries NO code: /device ignores one in the address and the
  //    person types it. With --expect the agent is reading this output, and the agent chose the handle: printing the
  //    code too would let an injected agent hand both to an attacker. So with --expect the code goes only to a local
  //    page on the person's own screen (serveCodePage). When that page cannot be shown, --expect STOPS: the code is
  //    never printed where the agent reads it, and the person runs pair in their own terminal (the y/N path) instead.
  const approveUrl = `${base}/device`
  io.out(`\n${BANNER}\n\n`)
  io.out(`Machine "${opts.name}" is enrolled as ${uid}.\n`)
  const openUrl = deps.openUrl ?? openInBrowser
  const opened = openUrl(approveUrl)
  const page = expect && opened ? await (deps.showCode ?? serveCodePage)(userCode, approveUrl, openUrl) : null
  if (page) closers.push(page.stop)
  if (expect && !page) {
    return fail(
      `could not show the code on your own screen${opened ? '' : ' (no browser opened)'}, and with --expect it is never printed here, where the agent reads it. Run it yourself in a terminal: bun ${import.meta.path}\nNothing was pinned; the unused code expires on its own.`,
    )
  }
  if (page) {
    io.out(`Opened ${approveUrl} in your browser, and a second tab that shows your code. Type that code into the box, sign in and approve with your passkey.\n`)
  } else {
    io.out(`Open ${approveUrl}\nSign in, type this code into the box and approve with your passkey:\n\n    ${userCode}\n\n`)
  }
  io.out(`The page shows this machine's IP and location. Approve only if they are this machine.\n`)
  if (expect) io.out(`Only ${expect} can pair it — any other approver pins nothing.\n`)
  io.out(`Waiting…\n`)

  // 4. Poll. Every non-receipt answer is HTTP 400 with an OAuth error body — branch on the body.
  let intervalMs = Math.max(1, Number(code.body.interval) || 5) * 1000
  const deadline = now() + Math.max(1, Number(code.body.expires_in) || 600) * 1000
  let receipt: Record<string, unknown> | null = null
  while (now() < deadline) {
    await sleep(intervalMs)
    const t = await postJson(`${base}/api/auth/mcp/device/token`, { device_code: deviceCode, client_id: CLIENT_ID })
    if (t.body.granted !== undefined) {
      receipt = t.body
      break
    }
    const e = t.body.error
    if (e === 'authorization_pending') continue
    if (e === 'slow_down') {
      intervalMs += 5000
      continue
    }
    if (e === 'access_denied') return fail('the adoption was denied at /device. Nothing was pinned.')
    if (e === 'expired_token') return fail('the code expired before anyone approved it. Nothing was pinned.')
    return fail(`unexpected answer from device/token (HTTP ${t.status}${typeof e === 'string' ? `, ${e}` : ''}). Nothing was pinned.`)
  }
  if (!receipt) return fail('the code expired before anyone approved it. Nothing was pinned.')

  const userId = receipt.userId
  if (receipt.granted !== 'adopt' || receipt.workspace !== uid || typeof userId !== 'string' || !userId || userId.trim() !== userId) {
    return fail('the approval receipt does not name this machine and one person. Nothing was pinned.')
  }

  // 5. Confirm who approved. Whoever wins a guessed code would otherwise become the one sender
  //    this session obeys (threat model, "A guessed adopt code"): the handle the human gave
  //    must match, or the human answers y in the terminal.
  const current = readPairing()
  if (current) io.out(`This replaces the current pairing (sender ${current.sender}).\n`)
  if (expect) {
    if (userId !== expect) {
      io.err(`\nNot pinned — approved by ${userId}, expected ${expect}. Nothing was written. ${userId} owns machine group ${uid} on ONE until its key expires.\n`)
      return 1
    }
  } else {
    io.out(`Paired to ${userId}? [y/N] `)
    const answer = (await readLine(io.input)).trim().toLowerCase()
    if (answer !== 'y' && answer !== 'yes') {
      io.err(`\nNot pinned — nothing was written. ${userId} still owns machine group ${uid} on ONE until its key expires.\n`)
      return 1
    }
  }

  // 6. Pin userId as the only sender this channel forwards.
  writePairing({ uid, regKey, sender: userId, pairedAt: now(), channelsUrl })
  io.out(`\n${BANNER}\n\nPaired. This machine answers ${userId} in the ONE panel — no one else. Pairing: ${pairingPath()}\n`)
  return 0
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

/** The command line as the entrypoint reads it. Nothing here can touch the terminal check, and
 *  --expect comes from argv only — never an env var a neighbour could set. */
export function resolveArgs(args: string[], env: Record<string, string | undefined> = process.env): PairOptions {
  const ttl = Number(flag(args, '--ttl-days'))
  const expect = flag(args, '--expect')
  return {
    ...(expect && !expect.startsWith('--') ? { expect } : {}),
    baseUrl: flag(args, '--base') ?? env.ONE_BASE_URL ?? DEFAULT_BASE,
    channelsUrl: flag(args, '--channels') ?? env.ONE_CHANNELS_URL ?? DEFAULT_CHANNELS,
    name: flag(args, '--name') ?? hostname(),
    ttlDays: Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_TTL_DAYS,
  }
}

if (import.meta.main) {
  const code = await pair(
    resolveArgs(process.argv.slice(2)),
    {
      input: process.stdin,
      // Read from the process, never from a flag or env var: an override would be a bypass.
      isTty: process.stdin.isTTY === true,
      out: (s) => process.stdout.write(s),
      err: (s) => process.stderr.write(s),
    },
  )
  process.exit(code)
}

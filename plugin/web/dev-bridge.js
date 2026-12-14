// Dev-only bridge so `npm run dev` behaves like the EvoBuddy workbench host.
// Vite runs this in serve mode only (`apply: 'serve'`), so no line of it can
// reach a production bundle that gets mounted by the real host.
//
// It mirrors, byte for byte where observable from the page:
//   * the host bridge API and its relative `./rpc` / `./events` / `./action` URLs
//   * the `<script src="__eb_bridge.js">` injection into every served document
//   * SSE framing (`event: <topic>\ndata: <json>\n\n`, leading `: ok`, `: ping` heartbeat)
//   * NDJSON JSON-RPC to the plugin backend, including the `system.init` negotiation
//   * the host timeouts: 15s init, 60s RPC, 2s shutdown courtesy window
//   * file references: params above the inline limit travel as `$eb_file`, and
//     only when the handshake granted the `file.ref` capability
//   * the `host.action` type set: unknown or malformed actions come back as a
//     `plugin.action_rejected` event instead of being dropped in silence
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const INIT_TIMEOUT_MS = 15_000;
const RPC_TIMEOUT_MS = 60_000;
const SHUTDOWN_GRACE_MS = 2_000;
const SSE_HEARTBEAT_MS = 15_000;
const PROTOCOL_VERSION = 1;
// Mirror of the host's spool::INLINE_LIMIT and spool::REF_KEY.
const INLINE_LIMIT = 1024 * 1024;
const REF_KEY = '$eb_file';
// Mirror of runtime.rs::MAX_FRAME, HOST_CAPABILITIES and BASELINE_CAPABILITIES.
const MAX_FRAME = 8 * 1024 * 1024;
const HOST_CAPABILITIES = ['rpc.invoke', 'event.emit', 'host.action', 'file.ref'];
const BASELINE_CAPABILITIES = ['rpc.invoke', 'event.emit'];
// Mirror of runtime.rs::parse_host_action, reasons included.
const HOST_ACTION_TYPES = ['draft_chat_prompt', 'open_eb_action'];

/** Mirror of runtime.rs::negotiate: a foreign version degrades, it never dies. */
function negotiate(result) {
  const protocol =
    typeof result?.supported_protocol === 'number' ? result.supported_protocol : PROTOCOL_VERSION;
  const allowed = protocol === PROTOCOL_VERSION ? HOST_CAPABILITIES : BASELINE_CAPABILITIES;
  // A plugin that predates capability negotiation keeps the whole host set.
  if (!Array.isArray(result?.capabilities)) return { protocol, capabilities: [...allowed] };
  return { protocol, capabilities: allowed.filter((name) => result.capabilities.includes(name)) };
}

/** Whether a frame carries a reference the reader would otherwise ignore. */
function hasReference(value) {
  if (Array.isArray(value)) return value.some(hasReference);
  if (value === null || typeof value !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(value, REF_KEY) ||
    Object.values(value).some(hasReference)
  );
}

/**
 * Validate one `host.action` payload. Returns `{ kind, delivered }` holding only
 * the member the host named; throws with the reason the host reports back.
 */
function parseHostAction(params) {
  const kind = typeof params?.type === 'string' ? params.type : '';
  if (!HOST_ACTION_TYPES.includes(kind)) {
    throw new Error(`未知的 host.action type '${kind}'，宿主只认 ${HOST_ACTION_TYPES.join(' / ')}`);
  }
  if (kind === 'draft_chat_prompt') {
    const prompt = params?.prompt;
    if (typeof prompt !== 'string' || !prompt) {
      throw new Error('draft_chat_prompt 缺少非空的 prompt 字符串');
    }
    return { kind, delivered: { prompt } };
  }
  const uri = params?.uri;
  if (typeof uri !== 'string' || !uri) {
    throw new Error('open_eb_action 缺少非空的 uri 字符串');
  }
  if (!uri.startsWith('eb-action:')) {
    throw new Error(`open_eb_action 的 uri 必须以 eb-action: 开头，收到 '${uri}'`);
  }
  return { kind, delivered: { uri } };
}

/** Spill a serialized payload into the spool dir and return its reference. */
function writeSpill(spoolDir, text) {
  mkdirSync(spoolDir, { recursive: true });
  const path = join(spoolDir, `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(path, text);
  return { [REF_KEY]: { path, bytes: Buffer.byteLength(text) } };
}

/**
 * Host rule: `rpc.invoke` keeps `cmd` inline and spills only `args`; params
 * without an `args` member are spilled whole.
 */
function spillParams(spoolDir, params) {
  const isObject = params !== null && typeof params === 'object' && !Array.isArray(params);
  if (isObject && 'args' in params) {
    const text = JSON.stringify(params.args);
    if (text.length <= INLINE_LIMIT) return params;
    return { ...params, args: writeSpill(spoolDir, text) };
  }
  const text = JSON.stringify(params);
  if (text.length <= INLINE_LIMIT) return params;
  return writeSpill(spoolDir, text);
}

/**
 * Claim every reference in a frame the plugin sent. Same checks as the host:
 * the path must stay inside the spool dir, be a regular file of exactly the
 * declared length, and is deleted once read.
 */
function resolveRefs(spoolDir, value) {
  if (Array.isArray(value)) return value.map((item) => resolveRefs(spoolDir, item));
  if (value === null || typeof value !== 'object') return value;
  if (Object.prototype.hasOwnProperty.call(value, REF_KEY)) return readRef(spoolDir, value);
  const out = {};
  for (const [key, member] of Object.entries(value)) out[key] = resolveRefs(spoolDir, member);
  return out;
}

function readRef(spoolDir, members) {
  if (Object.keys(members).length !== 1) {
    throw new Error(`malformed ${REF_KEY} reference: unexpected extra members`);
  }
  const body = members[REF_KEY];
  if (body === null || typeof body !== 'object') {
    throw new Error(`malformed ${REF_KEY} reference: expected an object`);
  }
  const { path, bytes } = body;
  if (typeof path !== 'string') throw new Error(`malformed ${REF_KEY} reference: missing path`);
  if (!Number.isInteger(bytes)) throw new Error(`malformed ${REF_KEY} reference: missing bytes`);
  const root = realpathSync(spoolDir);
  const full = realpathSync(path);
  if (!full.startsWith(root + sep)) {
    throw new Error(`${REF_KEY} path ${path} is outside the spool dir`);
  }
  const stat = statSync(full);
  if (!stat.isFile()) throw new Error(`${REF_KEY} path ${path} is not a regular file`);
  if (stat.size !== bytes) {
    throw new Error(`${REF_KEY} path ${path} is ${stat.size} bytes, the frame declared ${bytes}`);
  }
  const value = JSON.parse(readFileSync(full, 'utf8'));
  unlinkSync(full);
  return value;
}

// Byte-for-byte mirror of the host's crates/eb/assets/eb-bridge.js, served at
// the same path so a page cannot tell the dev bridge from the real host.
const BRIDGE_JS = readFileSync(join(HERE, 'eb-bridge.js'), 'utf8');

function readManifest() {
  const raw = JSON.parse(readFileSync(join(REPO, 'plugin.json'), 'utf8'));
  return {
    id: raw.id,
    command: resolve(REPO, raw.backend.command),
    args: raw.backend.args || [],
  };
}

/** One plugin backend on NDJSON stdio, correlating requests by JSON-RPC id. */
class Backend {
  constructor(manifest, logger) {
    this.logger = logger;
    this.nextId = 1;
    this.pending = new Map();
    this.topics = new Set();
    this.stdoutBuf = '';
    const dataDir = join(homedir(), '.evobuddy', 'plugin-data', manifest.id);
    // Same layout as the host: <data_dir>/spool, created before the handshake.
    this.spoolDir = join(dataDir, 'spool');
    // Empty until `system.init` is answered: nothing optional is available
    // before the handshake, exactly as in the host runtime.
    this.negotiation = null;
    mkdirSync(this.spoolDir, { recursive: true });
    logger.info(`[dev-bridge] spawn ${manifest.command} ${manifest.args.join(' ')}`);
    this.child = spawn(manifest.command, manifest.args, { cwd: REPO, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onChunk(chunk));
    this.child.stderr.setEncoding('utf8');
    // The host drains stderr into ~/.evobuddy/logs/plugin-<id>.log; dev shows it inline.
    this.child.stderr.on('data', (chunk) => logger.info(`[dev-bridge][stderr] ${chunk.trimEnd()}`));
    this.child.on('exit', (code, signal) => {
      logger.info(`[dev-bridge] backend exited (${signal ?? code})`);
      for (const waiter of this.pending.values()) waiter.reject(new Error('plugin backend exited'));
      this.pending.clear();
    });
  }

  onChunk(chunk) {
    this.stdoutBuf += chunk;
    let cut;
    while ((cut = this.stdoutBuf.indexOf('\n')) >= 0) {
      const line = this.stdoutBuf.slice(0, cut).trim();
      this.stdoutBuf = this.stdoutBuf.slice(cut + 1);
      if (!line) continue;
      let frame;
      try {
        frame = JSON.parse(line);
      } catch {
        this.logger.warn(`[dev-bridge] dropped non-JSON line: ${line.slice(0, 120)}`);
        continue;
      }
      this.onFrame(frame);
    }
  }

  /** Whether the handshake granted a capability. */
  hasCapability(name) {
    return this.negotiation?.capabilities.includes(name) ?? false;
  }

  /**
   * Record the handshake result and, like the host, announce a downgrade on the
   * plugin's own event stream rather than failing the start.
   */
  acceptNegotiation(result) {
    this.negotiation = negotiate(result);
    if (this.negotiation.protocol === PROTOCOL_VERSION) return null;
    const dropped = HOST_CAPABILITIES.filter((name) => !this.negotiation.capabilities.includes(name));
    const reason =
      `插件声明协议 ${this.negotiation.protocol}，宿主只懂 ${PROTOCOL_VERSION}；已降级为基线能力` +
      `（${this.negotiation.capabilities.join(' / ') || '无'}），${dropped.join(' / ')} 停用`;
    this.publish('plugin.degraded', {
      reason,
      host_protocol: PROTOCOL_VERSION,
      plugin_protocol: this.negotiation.protocol,
      capabilities: this.negotiation.capabilities,
    });
    return reason;
  }

  /** Mirror of runtime.rs::inline_references, capability gate included. */
  inlineRefs(value) {
    if (!this.hasCapability('file.ref')) {
      if (hasReference(value)) {
        throw new Error('插件发来 file-ref，但握手结果不含 file.ref 能力');
      }
      return value;
    }
    return resolveRefs(this.spoolDir, value);
  }

  /** Mirror of runtime.rs::spill_params, capability gate included. */
  spill(params) {
    if (!this.hasCapability('file.ref')) return params;
    return spillParams(this.spoolDir, params);
  }

  onFrame(frame) {
    let resolved;
    try {
      resolved = this.inlineRefs(frame);
    } catch (error) {
      // A response whose payload cannot be inlined fails its waiter; a
      // notification is dropped. The backend stays up either way.
      const id = frame?.id;
      if (id !== undefined && this.pending.has(id)) {
        const { reject, timer } = this.pending.get(id);
        this.pending.delete(id);
        clearTimeout(timer);
        reject(Object.assign(new Error(error.message), { code: -32000 }));
      } else {
        this.logger.warn(`[dev-bridge] dropped a frame with an unusable reference: ${error.message}`);
      }
      return;
    }
    if (resolved.id !== undefined && this.pending.has(resolved.id)) {
      const { resolve: done, reject, timer } = this.pending.get(resolved.id);
      this.pending.delete(resolved.id);
      clearTimeout(timer);
      if (resolved.error) reject(Object.assign(new Error(resolved.error.message), { code: resolved.error.code }));
      else done(resolved.result ?? {});
      return;
    }
    if (resolved.method === 'event.emit') {
      const topic = resolved.params?.topic;
      if (typeof topic === 'string') this.publish(topic, resolved.params?.payload ?? {});
      return;
    }
    if (resolved.method === 'host.action') {
      // One routing path for both origins, as in the host.
      this.applyAction(resolved.params);
      return;
    }
    this.logger.warn(
      `[dev-bridge] ignored frame without a matching id: ${JSON.stringify({ id: resolved.id, method: resolved.method })}`,
    );
  }

  /**
   * Apply one of the host's built-in actions. Mirrors
   * plugin_web_server.rs::apply_action, which serves the page's `/action`
   * endpoint and backend frames through the same queues. Returns false for a
   * type the host does not know.
   */
  routeAction(kind, value) {
    if (kind === 'draft_chat_prompt') {
      // No composer exists outside EvoBuddy: the log line stands in for the
      // draft queue the host drains on refresh.
      if (typeof value?.prompt === 'string' && value.prompt) {
        this.logger.info(`[dev-bridge] draft_chat_prompt: ${value.prompt}`);
      }
      return true;
    }
    if (kind === 'open_eb_action') {
      const uri = typeof value?.uri === 'string' ? value.uri : '';
      if (!uri.startsWith('eb-action:')) return true;
      // Mirrors shell.rs::parse_eb_action_uri + route_eb_action_uri: only the
      // `workbench/<id>` grammar routes, the payload is the decoded query map,
      // and it lands on the *target* plugin's stream as `host.context_open`.
      this.logger.info(`[dev-bridge] open_eb_action: ${uri}`);
      const target = parseEbAction(uri);
      if (target) this.publish('host.context_open', target.params);
      return true;
    }
    return false;
  }

  /**
   * Backend `host.action` frame: capability gate, type set, payload check, then
   * the same routing the page's action takes. A refusal is reported back as a
   * `plugin.action_rejected` event instead of vanishing.
   */
  applyAction(raw) {
    const kind = typeof raw?.type === 'string' ? raw.type : '';
    let parsed = null;
    let reason = null;
    if (this.hasCapability('host.action')) {
      try {
        parsed = parseHostAction(raw);
      } catch (error) {
        reason = error.message;
      }
    } else {
      reason = '握手结果不含 host.action 能力，宿主忽略该动作';
    }
    if (!parsed) {
      this.logger.warn(`[dev-bridge] rejected host.action: ${reason}`);
      this.publish('plugin.action_rejected', { type: kind, reason });
      return false;
    }
    this.routeAction(parsed.kind, parsed.delivered);
    return true;
  }

  /** Subscribe to event.emit topics; returns an unsubscribe fn. */
  onEvent(listener) {
    this.topics.add(listener);
    return () => this.topics.delete(listener);
  }

  publish(topic, payload) {
    for (const listener of [...this.topics]) listener(topic, payload);
  }

  request(method, params, timeoutMs = RPC_TIMEOUT_MS) {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolvePromise, reject, timer });
      let payload;
      try {
        payload = this.spill(params);
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(Object.assign(new Error(error.message), { code: -32603 }));
        return;
      }
      const line = JSON.stringify({ jsonrpc: '2.0', id, method, params: payload });
      // Mirror of runtime.rs::check_frame_size: without file.ref the frame
      // limit is a wall, so this request fails instead of wedging the pipe.
      const bytes = Buffer.byteLength(line);
      if (!this.hasCapability('file.ref') && bytes > MAX_FRAME) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(
          Object.assign(
            new Error(`请求 ${bytes} 字节，超过 ${MAX_FRAME} 字节帧上限，且握手未授予 file.ref 能力`),
            { code: -32000 },
          ),
        );
        return;
      }
      this.child.stdin.write(`${line}\n`, (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  async shutdown(logger) {
    this.child.kill('SIGTERM');
    await new Promise((done) => {
      const timer = setTimeout(() => {
        logger.info('[dev-bridge] backend ignored SIGTERM; sending SIGKILL');
        this.child.kill('SIGKILL');
        done();
      }, SHUTDOWN_GRACE_MS);
      this.child.once('exit', () => {
        clearTimeout(timer);
        done();
      });
    });
  }
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Vite plugin: the EvoBuddy workbench contract, minus the EvoBuddy binary. */
export function evobuddyDevBridge() {
  return {
    name: 'evobuddy-dev-bridge',
    apply: 'serve',
    configureServer(server) {
      const manifest = readManifest();
      const backend = new Backend(manifest, server.config.logger);

      backend
        .request('system.init', {
          data_dir: join(homedir(), '.evobuddy', 'plugin-data', manifest.id),
          spool_dir: backend.spoolDir,
          inline_limit: INLINE_LIMIT,
          host_version: 'dev-bridge',
          protocol_version: PROTOCOL_VERSION,
          capabilities: HOST_CAPABILITIES,
        }, INIT_TIMEOUT_MS)
        .then((result) => {
          const reason = backend.acceptNegotiation(result);
          if (reason) {
            server.config.logger.warn(`[dev-bridge] ${reason}`);
          }
          server.config.logger.info(
            `[dev-bridge] plugin ready (${backend.negotiation.capabilities.join(' / ') || 'no capabilities'}) — open the dev URL in a browser`,
          );
        })
        .catch((error) => server.config.logger.error(`[dev-bridge] init failed: ${error.message}`));

      server.middlewares.use('/__eb_bridge.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(BRIDGE_JS);
      });

      server.middlewares.use('/rpc', async (req, res) => {
        if (req.method !== 'POST') return void send(res, 405, 'method not allowed', 'text/plain; charset=utf-8');
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return void send(res, 400, 'bad json', 'text/plain; charset=utf-8');
        }
        try {
          const result = await backend.request('rpc.invoke', { cmd: body.cmd, args: body.args ?? {} });
          send(res, 200, JSON.stringify({ result }), 'application/json');
        } catch (error) {
          // Same shape as the host: HTTP 200 with an `error` member, so the
          // page's bridge can surface `err.code` rather than an opaque fetch failure.
          send(
            res,
            200,
            JSON.stringify({ error: { code: error.code ?? -32603, message: error.message } }),
            'application/json',
          );
        }
      });

      server.middlewares.use('/action', async (req, res) => {
        if (req.method !== 'POST') return void send(res, 405, 'method not allowed', 'text/plain; charset=utf-8');
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return void send(res, 400, 'bad json', 'text/plain; charset=utf-8');
        }
        // Mirrors action_response: the built-in types route, anything else is
        // the host shell's business (400 here, since dev has no shell).
        const kind = typeof body?.type === 'string' ? body.type : '';
        if (backend.routeAction(kind, body)) {
          res.statusCode = 204;
          res.end();
        } else {
          send(res, 400, 'unknown action', 'text/plain; charset=utf-8');
        }
      });

      server.middlewares.use('/events', (req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
        });
        res.write(': ok\n\n');
        const off = backend.onEvent((topic, payload) => {
          res.write(`event: ${topic}\ndata: ${JSON.stringify(payload)}\n\n`);
        });
        const ping = setInterval(() => res.write(': ping\n\n'), SSE_HEARTBEAT_MS);
        req.on('close', () => {
          clearInterval(ping);
          off();
          res.end();
        });
      });

      // Same rule the host applies to every document it serves.
      server.httpServer?.on('close', () => {
        void backend.shutdown(server.config.logger);
      });
    },

    // Same rule the host applies to every document it serves. `apply: 'serve'`
    // above already keeps this out of `vite build`.
    transformIndexHtml(html) {
      if (html.includes('__eb_bridge.js')) return html;
      const tag = '<script src="./__eb_bridge.js"></script>';
      const lowered = html.toLowerCase();
      const delimiters = ['>', ' ', '\t', '\n', '\r', '/'];
      for (const name of ['<head', '<html']) {
        let from = 0;
        for (;;) {
          const at = lowered.indexOf(name, from);
          if (at < 0) break;
          from = at + name.length;
          // `<head` must not match `<header`.
          if (!delimiters.includes(lowered[from])) continue;
          const end = html.indexOf('>', at);
          if (end >= 0) return html.slice(0, end + 1) + tag + html.slice(end + 1);
        }
      }
      return tag + html;
    },
  };
}

function send(res, status, body, contentType) {
  res.statusCode = status;
  res.setHeader('Content-Type', contentType);
  res.end(status === 204 ? undefined : body);
}

function pct(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** `eb-action://workbench/<id>?<query>` → `{ id, params }`, else null. */
function parseEbAction(uri) {
  const prefix = 'eb-action://workbench/';
  if (!uri.startsWith(prefix)) return null;
  const rest = uri.slice(prefix.length);
  const cut = rest.indexOf('?');
  const id = cut < 0 ? rest : rest.slice(0, cut);
  if (!id || id.includes('/') || id.includes('?')) return null;
  const params = {};
  for (const pair of (cut < 0 ? '' : rest.slice(cut + 1)).split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    params[pct(eq < 0 ? pair : pair.slice(0, eq))] = eq < 0 ? '' : pct(pair.slice(eq + 1));
  }
  return { id, params };
}

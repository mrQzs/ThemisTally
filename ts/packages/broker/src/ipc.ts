import { createHash, randomBytes } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseJson } from '@themis/base/jcs';
import { V2_IPC_FRAME_MAX_BYTES } from '@themis/contracts/quizs/v2-launch-manifest';

export class FrameLimitError extends Error {
  override readonly name = 'FrameLimitError';
}

export class RpcHandlerError extends Error {
  readonly code: number;
  readonly data?: Record<string, unknown>;
  readonly closeConnection: boolean;

  constructor(code: number, message: string, data?: Record<string, unknown>, closeConnection = false) {
    super(message);
    this.code = code;
    if (data !== undefined) this.data = data;
    this.closeConnection = closeConnection;
  }
}

export interface PeerIdentity {
  readonly clientPid: number | null;
  readonly processStartId: string | null;
}

export interface RpcResponseEnvelope {
  readonly result: unknown;
  readonly state_version: number;
  readonly event_seq: number;
}

export type RpcMethodHandler = (
  method: string,
  params: Record<string, unknown>,
  peer: PeerIdentity,
) => Promise<RpcResponseEnvelope> | RpcResponseEnvelope;

export function encodeRpcFrame(payload: unknown): Buffer {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, 'utf8');
  if (body.byteLength === 0 || body.byteLength > V2_IPC_FRAME_MAX_BYTES) {
    throw new FrameLimitError(`IPC frame size ${body.byteLength} exceeds 1 MiB limit`);
  }
  const frame = Buffer.allocUnsafe(4 + body.byteLength);
  frame.writeUInt32BE(body.byteLength, 0);
  body.copy(frame, 4);
  return frame;
}

export class FrameDecoder {
  #chunks: Buffer[] = [];
  #totalBytes = 0;

  push(chunk: Uint8Array): Buffer[] {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (buf.byteLength > 0) {
      this.#chunks.push(buf);
      this.#totalBytes += buf.byteLength;
    }
    const frames: Buffer[] = [];
    while (this.#totalBytes >= 4) {
      const merged = this.#chunks.length === 1 ? this.#chunks[0]! : Buffer.concat(this.#chunks, this.#totalBytes);
      const len = merged.readUInt32BE(0);
      if (len === 0 || len > V2_IPC_FRAME_MAX_BYTES) {
        this.#chunks = [];
        this.#totalBytes = 0;
        throw new FrameLimitError(`Incoming IPC frame length ${len} exceeds 1 MiB limit`);
      }
      if (merged.byteLength < 4 + len) {
        this.#chunks = [merged];
        this.#totalBytes = merged.byteLength;
        break;
      }
      const payload = Buffer.from(merged.subarray(4, 4 + len));
      frames.push(payload);
      const rest = merged.subarray(4 + len);
      if (rest.byteLength > 0) {
        this.#chunks = [Buffer.from(rest)];
        this.#totalBytes = rest.byteLength;
      } else {
        this.#chunks = [];
        this.#totalBytes = 0;
      }
    }
    return frames;
  }
}

export interface BrokerIpcEndpoint {
  readonly pipePath: string;
  readonly peer: PeerIdentity;
  start(): Promise<void>;
  close(): Promise<void>;
}

async function handleJsonRpcPayload(
  rawPayload: Buffer,
  peer: PeerIdentity,
  handler: RpcMethodHandler,
): Promise<{ response: Record<string, unknown>; closeAfter: boolean }> {
  let parsed: unknown;
  try {
    parsed = parseJson(rawPayload.toString('utf8'), V2_IPC_FRAME_MAX_BYTES);
  } catch {
    return {
      response: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      closeAfter: false,
    };
  }
  if (Array.isArray(parsed)) {
    return {
      response: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'JSON-RPC batch is forbidden' } },
      closeAfter: false,
    };
  }
  if (parsed === null || typeof parsed !== 'object') {
    return {
      response: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } },
      closeAfter: false,
    };
  }
  const req = parsed as Record<string, unknown>;
  const id = req['id'];
  const idValid = typeof id === 'string' || typeof id === 'number';
  if (req['jsonrpc'] !== '2.0' || !idValid || typeof req['method'] !== 'string') {
    return {
      response: {
        jsonrpc: '2.0',
        id: idValid ? id : null,
        error: { code: -32600, message: 'Invalid Request (notifications and non-2.0 envelopes forbidden)' },
      },
      closeAfter: false,
    };
  }
  const method = req['method'];
  const rawParams = req['params'];
  if (rawParams !== undefined && (rawParams === null || typeof rawParams !== 'object' || Array.isArray(rawParams))) {
    return {
      response: { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params' } },
      closeAfter: false,
    };
  }
  const params = (rawParams ?? {}) as Record<string, unknown>;

  try {
    const result = await handler(method, params, peer);
    return {
      response: { jsonrpc: '2.0', id, result },
      closeAfter: false,
    };
  } catch (error) {
    if (error instanceof RpcHandlerError) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: {
            code: error.code,
            message: error.message,
            ...(error.data !== undefined ? { data: error.data } : {}),
          },
        },
        closeAfter: error.closeConnection,
      };
    }
    const msg = error instanceof Error ? error.message : 'Internal error';
    return {
      response: {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: msg },
      },
      closeAfter: false,
    };
  }
}

function isOutOfBandRpcFrame(frame: Buffer): boolean {
  try {
    const parsed = parseJson(frame.toString('utf8'), V2_IPC_FRAME_MAX_BYTES) as Record<string, unknown>;
    return parsed['method'] === 'worker.heartbeat';
  } catch {
    return false;
  }
}

export class WindowsPipeBrokerServer implements BrokerIpcEndpoint {
  readonly pipePath: string;
  readonly #brokerPipeExe: string;
  readonly #handler: RpcMethodHandler;
  #child: ChildProcessWithoutNullStreams | null = null;
  #decoder = new FrameDecoder();
  #peer: PeerIdentity = { clientPid: null, processStartId: null };
  #peerBound = false;
  #closed = false;
  #queue: Promise<void> = Promise.resolve();

  constructor(options: { brokerPipeExe: string; attemptId: string; handler: RpcMethodHandler }) {
    if (!existsSync(options.brokerPipeExe)) {
      throw new Error(`broker-pipe.exe not found at ${options.brokerPipeExe}`);
    }
    const safeAttempt = options.attemptId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
    const suffix = randomBytes(4).toString('hex');
    this.pipePath = `\\\\.\\pipe\\themis-broker-${process.pid}-${safeAttempt}-${suffix}`;
    this.#brokerPipeExe = options.brokerPipeExe;
    this.#handler = options.handler;
  }

  get peer(): PeerIdentity {
    return this.#peer;
  }

  start(): Promise<void> {
    if (this.#child) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let listening = false;
      const child = spawn(
        this.#brokerPipeExe,
        ['--pipe-name', this.pipePath, '--parent-pid', String(process.pid)],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
      );
      this.#child = child;
      let stderrText = '';
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrText.length < 4096) stderrText += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        if (!listening) reject(err);
      });
      child.stdin.on('error', () => {
        // Ignore broken stdin when pipe closes.
      });
      child.on('exit', (code) => {
        this.#closed = true;
        if (!listening) {
          reject(new Error(`broker-pipe.exe exited before listening (code=${String(code)}): ${stderrText.trim()}`));
        }
      });

      const timer = setTimeout(() => {
        if (!listening) {
          void this.close();
          reject(new Error('broker-pipe.exe startup timeout'));
        }
      }, 10_000);

      child.stdout.on('data', (chunk: Buffer) => {
        let frames: Buffer[];
        try {
          frames = this.#decoder.push(chunk);
        } catch {
          clearTimeout(timer);
          void this.close();
          if (!listening) reject(new Error('broker-pipe.exe emitted invalid frame'));
          return;
        }
        for (const frame of frames) {
          if (!listening) {
            try {
              const msg = parseJson(frame.toString('utf8')) as { event?: unknown };
              if (msg?.event === 'listening') {
                listening = true;
                clearTimeout(timer);
                resolve();
                continue;
              }
            } catch {
              clearTimeout(timer);
              void this.close();
              reject(new Error('broker-pipe.exe emitted invalid listening frame'));
              return;
            }
          }
          // Check control frames from broker-pipe.exe (freeze #peer after first peer_connected)
          try {
            const maybeCtrl = parseJson(frame.toString('utf8'), V2_IPC_FRAME_MAX_BYTES) as Record<string, unknown>;
            if (!this.#peerBound && maybeCtrl['jsonrpc'] === undefined && maybeCtrl['event'] === 'peer_connected') {
              this.#peerBound = true;
              this.#peer = {
                clientPid: typeof maybeCtrl['client_pid'] === 'number' ? maybeCtrl['client_pid'] : null,
                processStartId: typeof maybeCtrl['process_start_id'] === 'string' ? maybeCtrl['process_start_id'] : null,
              };
              continue;
            }
          } catch {
            // Let JSON-RPC handler emit -32700
          }
          const dispatchFrame = async () => {
            if (this.#closed) return;
            const { response, closeAfter } = await handleJsonRpcPayload(frame, this.#peer, this.#handler);
            if (this.#closed) return;
            try {
              const out = encodeRpcFrame(response);
              child.stdin.write(out);
            } catch {
              // Ignore write error on closed pipe
            }
            if (closeAfter) {
              setTimeout(() => {
                void this.close();
              }, 20);
            }
          };
          if (isOutOfBandRpcFrame(frame)) {
            void dispatchFrame();
          } else {
            this.#queue = this.#queue.then(dispatchFrame);
          }
        }
      });
    });
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const child = this.#child;
    this.#child = null;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill();
          } catch {
            // ignore
          }
          resolve();
        }, 500);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

interface PosixPeerVerifier {
  verify(fd: number): PeerIdentity | null;
  close(): void;
}

const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function readLinuxProcStartId(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rparen = stat.lastIndexOf(')');
    if (rparen === -1) return null;
    const fields = stat.slice(rparen + 2).trim().split(/\s+/);
    // Field 1-2 are pid & comm; field 3 is state (fields[0]); field 22 is starttime (fields[19]).
    const startTicks = fields[19];
    return startTicks && /^[0-9]+$/.test(startTicks) ? `linux-proc:${pid}:${startTicks}` : null;
  } catch {
    return null;
  }
}

async function createPosixPeerVerifier(): Promise<PosixPeerVerifier | null> {
  if (typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
    return null;
  }
  try {
    const ffi = await import('bun:ffi');
    const T = ffi.FFIType;

    if (process.platform === 'linux') {
      const libs = ['libc.so.6', 'libc.so'];
      let libc: ReturnType<typeof ffi.dlopen> | null = null;
      for (const lib of libs) {
        try {
          libc = ffi.dlopen(lib, {
            getsockopt: { args: [T.i32, T.i32, T.i32, T.ptr, T.ptr], returns: T.i32 },
          });
          break;
        } catch {
          // try next libc name
        }
      }
      if (!libc) return null;
      const sym = libc.symbols as unknown as {
        getsockopt(fd: number, level: number, optname: number, optval: Uint8Array, optlen: Uint32Array): number;
      };
      const solSocket = process.arch === 'mips' || process.arch === 'mipsel' ? 0xffff : 1;
      const soPeercred =
        process.arch === 'mips' || process.arch === 'mipsel'
          ? 0x1011
          : process.arch === 'ppc64'
            ? 21
            : 17;

      return {
        verify(fd: number): PeerIdentity | null {
          const credBuf = new Uint8Array(12);
          const lenBuf = new Uint32Array([12]);
          const rc = sym.getsockopt(fd, solSocket, soPeercred, credBuf, lenBuf);
          if (rc !== 0 || lenBuf[0]! < 8) return null;
          const view = new DataView(credBuf.buffer, credBuf.byteOffset, credBuf.byteLength);
          const pid = view.getInt32(0, HOST_LITTLE_ENDIAN);
          const uid = view.getUint32(4, HOST_LITTLE_ENDIAN);
          const expectedUid = process.getuid?.();
          if (pid <= 0 || typeof expectedUid !== 'number' || uid !== expectedUid) {
            return null;
          }
          return {
            clientPid: pid,
            processStartId: readLinuxProcStartId(pid),
          };
        },
        close() {
          libc?.close();
        },
      };
    }

    if (process.platform === 'darwin') {
      const libs = ['libc.dylib', 'libSystem.B.dylib'];
      let libc: ReturnType<typeof ffi.dlopen> | null = null;
      for (const lib of libs) {
        try {
          libc = ffi.dlopen(lib, {
            getsockopt: { args: [T.i32, T.i32, T.i32, T.ptr, T.ptr], returns: T.i32 },
            getpeereid: { args: [T.i32, T.ptr, T.ptr], returns: T.i32 },
          });
          break;
        } catch {
          // try next dylib name
        }
      }
      if (!libc) return null;
      const sym = libc.symbols as unknown as {
        getsockopt(fd: number, level: number, optname: number, optval: Int32Array, optlen: Uint32Array): number;
        getpeereid(fd: number, euid: Uint32Array, egid: Uint32Array): number;
      };
      const SOL_LOCAL = 0;
      const LOCAL_PEERPID = 0x002;

      return {
        verify(fd: number): PeerIdentity | null {
          const pidBuf = new Int32Array(1);
          const pidLen = new Uint32Array([4]);
          const rcPid = sym.getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, pidBuf, pidLen);
          const euidBuf = new Uint32Array(1);
          const egidBuf = new Uint32Array(1);
          const rcUid = sym.getpeereid(fd, euidBuf, egidBuf);
          if (rcPid !== 0 || pidLen[0] !== 4 || rcUid !== 0) return null;
          const pid = pidBuf[0]!;
          const uid = euidBuf[0]!;
          const expectedUid = process.getuid?.();
          if (pid <= 0 || typeof expectedUid !== 'number' || uid !== expectedUid) {
            return null;
          }
          return {
            clientPid: pid,
            processStartId: null,
          };
        },
        close() {
          libc?.close();
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}

export const POSIX_SUN_PATH_SAFE_MAX_BYTES = 96;

export function resolvePosixSocketPath(stateDir: string, attemptId: string, tmpBase?: string): string {
  const sockDir = join(stateDir, 'sockets');
  const safeAttempt = attemptId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 48);
  const suffix = randomBytes(4).toString('hex');
  const primary = join(sockDir, `${safeAttempt}-${suffix}.sock`);
  if (Buffer.byteLength(primary, 'utf8') <= POSIX_SUN_PATH_SAFE_MAX_BYTES) {
    mkdirSync(sockDir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(sockDir, 0o700);
    } catch {
      // ignore on unsupported fs
    }
    return primary;
  }

  const hash = createHash('sha256').update(`${stateDir}\0${attemptId}`).digest('hex').slice(0, 12);
  const shortName = `${hash}-${suffix}.sock`;
  const preferredBase = tmpBase ?? tmpdir();
  const baseDir =
    Buffer.byteLength(join(preferredBase, 'tb-XXXXXX', shortName), 'utf8') > POSIX_SUN_PATH_SAFE_MAX_BYTES &&
    process.platform !== 'win32'
      ? '/tmp'
      : preferredBase;
  mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  const targetDir = mkdtempSync(join(baseDir, 'tb-'));
  try {
    chmodSync(targetDir, 0o700);
  } catch {
    // ignore on unsupported fs
  }
  const st = lstatSync(targetDir);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Refusing unsafe POSIX socket directory: ${targetDir}`);
  }
  const finalName =
    Buffer.byteLength(join(targetDir, shortName), 'utf8') > POSIX_SUN_PATH_SAFE_MAX_BYTES
      ? `${hash.slice(0, 8)}-${suffix}.sock`
      : shortName;
  return join(targetDir, finalName);
}

export class PosixUdsBrokerServer implements BrokerIpcEndpoint {
  readonly pipePath: string;
  readonly #handler: RpcMethodHandler;
  #server: Server | null = null;
  #activeSocket: Socket | null = null;
  #verifier: PosixPeerVerifier | null = null;
  #peer: PeerIdentity = { clientPid: null, processStartId: null };
  #peerBound = false;
  #closed = false;

  constructor(options: { stateDir: string; attemptId: string; handler: RpcMethodHandler }) {
    this.pipePath = resolvePosixSocketPath(options.stateDir, options.attemptId);
    this.#handler = options.handler;
  }

  get peer(): PeerIdentity {
    return this.#peer;
  }

  async start(): Promise<void> {
    if (this.#server) return;
    const verifier = await createPosixPeerVerifier();
    this.#verifier = verifier;
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => {
        if (this.#activeSocket) {
          socket.destroy();
          return;
        }
        const fd = (socket as unknown as { _handle?: { fd?: number } })._handle?.fd;
        const verified =
          this.#verifier && typeof fd === 'number' && Number.isInteger(fd) && fd >= 0
            ? this.#verifier.verify(fd)
            : null;
        if (!verified || verified.clientPid === null) {
          socket.destroy();
          return;
        }
        if (this.#peerBound && this.#peer.clientPid !== verified.clientPid) {
          socket.destroy();
          return;
        }
        const connectionPeer: PeerIdentity = {
          clientPid: verified.clientPid,
          processStartId: verified.processStartId,
        };
        if (!this.#peerBound) {
          this.#peer = connectionPeer;
          this.#peerBound = true;
        }
        this.#activeSocket = socket;
        const decoder = new FrameDecoder();
        let queue = Promise.resolve();
        socket.on('data', (chunk: Buffer) => {
          let frames: Buffer[];
          try {
            frames = decoder.push(chunk);
          } catch {
            socket.destroy();
            return;
          }
          for (const frame of frames) {
            const dispatchFrame = async () => {
              if (this.#closed || socket.destroyed) return;
              const { response, closeAfter } = await handleJsonRpcPayload(frame, connectionPeer, this.#handler);
              if (this.#closed || socket.destroyed) return;
              socket.write(encodeRpcFrame(response));
              if (closeAfter) {
                socket.end();
              }
            };
            if (isOutOfBandRpcFrame(frame)) {
              void dispatchFrame();
            } else {
              queue = queue.then(dispatchFrame);
            }
          }
        });
        socket.on('close', () => {
          if (this.#activeSocket === socket) this.#activeSocket = null;
        });
      });
      server.maxConnections = 1;
      server.on('error', (err) => {
        this.#verifier?.close();
        this.#verifier = null;
        reject(err);
      });
      server.listen(this.pipePath, () => {
        try {
          chmodSync(this.pipePath, 0o600);
        } catch {
          // ignore on unsupported fs
        }
        this.#server = server;
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#activeSocket) {
      this.#activeSocket.destroy();
      this.#activeSocket = null;
    }
    const server = this.#server;
    this.#server = null;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    this.#verifier?.close();
    this.#verifier = null;
    try {
      unlinkSync(this.pipePath);
    } catch {
      // ignore
    }
  }
}

export function createBrokerIpcEndpoint(options: {
  stateDir: string;
  attemptId: string;
  brokerPipeExe?: string;
  handler: RpcMethodHandler;
}): BrokerIpcEndpoint {
  if (process.platform === 'win32') {
    if (!options.brokerPipeExe) {
      throw new Error('brokerPipeExe is required on Windows');
    }
    return new WindowsPipeBrokerServer({
      brokerPipeExe: options.brokerPipeExe,
      attemptId: options.attemptId,
      handler: options.handler,
    });
  }
  return new PosixUdsBrokerServer({
    stateDir: options.stateDir,
    attemptId: options.attemptId,
    handler: options.handler,
  });
}

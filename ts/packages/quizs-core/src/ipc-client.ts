import { connect, type Socket } from 'node:net';
import { parseJson } from '@themis/base/jcs';
import { V2_IPC_FRAME_MAX_BYTES } from '@themis/contracts/quizs/v2-launch-manifest';

export class IpcRpcError extends Error {
  readonly code: number;
  readonly data: Record<string, unknown> | undefined;

  constructor(code: number, message: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'IpcRpcError';
    this.code = code;
    this.data = data;
  }
}

export interface RpcEnvelope<T = unknown> {
  readonly result: T;
  readonly state_version: number;
  readonly event_seq: number;
}

class ClientFrameDecoder {
  #chunks: Buffer[] = [];
  #total = 0;

  push(chunk: Buffer): Buffer[] {
    if (chunk.byteLength > 0) {
      this.#chunks.push(chunk);
      this.#total += chunk.byteLength;
    }
    const frames: Buffer[] = [];
    while (this.#total >= 4) {
      const merged = this.#chunks.length === 1 ? this.#chunks[0]! : Buffer.concat(this.#chunks, this.#total);
      const len = merged.readUInt32BE(0);
      if (len === 0 || len > V2_IPC_FRAME_MAX_BYTES) {
        this.#chunks = [];
        this.#total = 0;
        throw new Error(`IPC frame length ${len} exceeds 1 MiB limit`);
      }
      if (merged.byteLength < 4 + len) {
        this.#chunks = [merged];
        this.#total = merged.byteLength;
        break;
      }
      frames.push(Buffer.from(merged.subarray(4, 4 + len)));
      const rest = merged.subarray(4 + len);
      if (rest.byteLength > 0) {
        this.#chunks = [Buffer.from(rest)];
        this.#total = rest.byteLength;
      } else {
        this.#chunks = [];
        this.#total = 0;
      }
    }
    return frames;
  }
}

export class BrokerIpcClient {
  readonly #pipePath: string;
  #socket: Socket | null = null;
  #decoder = new ClientFrameDecoder();
  #nextId = 1;
  #pending = new Map<number, { resolve: (v: RpcEnvelope<unknown>) => void; reject: (e: Error) => void }>();
  #closed = false;

  constructor(pipePath: string) {
    this.#pipePath = pipePath;
  }

  connect(timeoutMs = 10_000): Promise<void> {
    if (this.#socket) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(new Error(`Timed out connecting to Broker IPC ${this.#pipePath}`));
      }, timeoutMs);

      const socket = connect(this.#pipePath);
      this.#socket = socket;

      socket.once('connect', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });

      socket.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
          return;
        }
        this.failAll(err instanceof Error ? err : new Error(String(err)));
      });

      socket.on('close', () => {
        this.#closed = true;
        this.failAll(new Error('Broker IPC connection closed'));
      });

      socket.on('data', (chunk: Buffer) => {
        let frames: Buffer[];
        try {
          frames = this.#decoder.push(chunk);
        } catch (err) {
          socket.destroy();
          this.failAll(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        for (const frame of frames) {
          this.handleResponseFrame(frame);
        }
      });
    });
  }

  private handleResponseFrame(frame: Buffer): void {
    let msg: Record<string, unknown>;
    try {
      msg = parseJson(frame.toString('utf8'), V2_IPC_FRAME_MAX_BYTES) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = msg['id'];
    if (typeof id !== 'number') return;
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);

    if (msg['error'] && typeof msg['error'] === 'object') {
      const errObj = msg['error'] as Record<string, unknown>;
      const code = typeof errObj['code'] === 'number' ? errObj['code'] : -32603;
      const message = typeof errObj['message'] === 'string' ? errObj['message'] : 'RPC error';
      const data = errObj['data'] && typeof errObj['data'] === 'object' ? (errObj['data'] as Record<string, unknown>) : undefined;
      pending.reject(new IpcRpcError(code, message, data));
      return;
    }
    pending.resolve(msg['result'] as RpcEnvelope<unknown>);
  }

  call<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = 120_000): Promise<RpcEnvelope<T>> {
    if (this.#closed || !this.#socket || this.#socket.destroyed) {
      return Promise.reject(new Error('Broker IPC is not connected'));
    }
    const id = this.#nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const body = Buffer.from(payload, 'utf8');
    if (body.byteLength > V2_IPC_FRAME_MAX_BYTES) {
      return Promise.reject(new IpcRpcError(-32600, `Outgoing RPC frame (${body.byteLength} bytes) exceeds 1 MiB limit`, { code: 'PAYLOAD_TOO_LARGE' }));
    }
    const frame = Buffer.allocUnsafe(4 + body.byteLength);
    frame.writeUInt32BE(body.byteLength, 0);
    body.copy(frame, 4);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#pending.delete(id)) {
          reject(new Error(`RPC call ${method} timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);

      this.#pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as RpcEnvelope<T>);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.#socket!.write(frame, (err) => {
        if (err && this.#pending.delete(id)) {
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  private failAll(err: Error): void {
    for (const [id, entry] of this.#pending) {
      this.#pending.delete(id);
      entry.reject(err);
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const sock = this.#socket;
    this.#socket = null;
    if (sock && !sock.destroyed) {
      await new Promise<void>((resolve) => {
        sock.end(() => resolve());
        setTimeout(() => {
          sock.destroy();
          resolve();
        }, 200);
      });
    }
    this.failAll(new Error('Broker IPC client closed'));
  }
}

/// <reference types="node" />

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  SCHEMA_VERSION,
  type RoomState,
  type SessionDescription,
} from '@webdrop/shared';
import {
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type MockInstance,
} from 'vitest';
import type { CreatePeer, Peer, PeerOptions } from '../src/peer';
import { createSignallingClient } from '../src/signaling.client';
import { CHUNK_SIZE, decodeFrame, type Frame } from '../src/transfer/chunker';
import {
  onIncomingTransfer,
  OPEN_TIMEOUT_MS,
  sendFiles,
} from '../src/transfer/controller';
import type { TransferOutcome } from '../src/transfer/transfer';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cleanup: (() => void | Promise<void>)[] = [];
let serverLogs: string[];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => (resolve = done));
  return { promise, resolve };
}

async function freePort() {
  const reservation = createServer();
  try {
    await once(reservation.listen(0, '127.0.0.1'), 'listening');
    const address = reservation.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected a TCP port');
    return address.port;
  } finally {
    await new Promise<void>(resolve => reservation.close(() => resolve()));
  }
}

async function startServer(port: number) {
  const url = `http://127.0.0.1:${port}`;
  const logs = serverLogs;
  const child = spawn(
    `${root}node_modules/.bin/tsx`,
    [
      '--tsconfig',
      'apps/signalling/tsconfig.json',
      'apps/signalling/src/server.ts',
    ],
    {
      cwd: root,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        DOTENV_CONFIG_OVERRIDE: '',
        PORT: String(port),
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
        CLIENT_IP_HEADER: '',
        CORS_ORIGINS: '',
        TRUST_PROXY_HOPS: '0',
        CLOUDFLARE_TURN_KEY_ID: '',
        CLOUDFLARE_TURN_API_TOKEN: '',
      },
    },
  );
  const listening = deferred<boolean>();
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (data: string) => {
    logs.push(data);
    stdout += data;
    if (stdout.includes('signalling server listening')) listening.resolve(true);
  });
  child.stderr
    .setEncoding('utf8')
    .on('data', (data: string) => logs.push(data));
  child.on('error', error => logs.push(error.message));
  const closed = deferred<void>();
  child.once('close', () => {
    listening.resolve(false);
    closed.resolve();
  });
  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= stopChild());
  async function stopChild() {
    child.kill('SIGTERM');
    const force = setTimeout(() => {
      // tsx runs Node in a subprocess, so terminate the group on Unix.
      if (process.platform === 'win32' || !child.pid) {
        child.kill('SIGKILL');
        return;
      }
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }, 1_000);
    await closed.promise.finally(() => clearTimeout(force));
  }
  cleanup.push(stop);
  if (!(await listening.promise))
    throw new Error('Signalling exited before listening');
  await vi.waitFor(async () => {
    const response = await fetch(`${url}/health`, {
      headers: { Connection: 'close' },
      signal: AbortSignal.timeout(250),
    });
    await response.body?.cancel();
    expect(response.status).toBe(200);
  });
  return { url, stop };
}

function device(url: string, label: string) {
  const client = createSignallingClient({ url, autoConnect: false });
  const { socket } = client;
  // Reconnect on the test's cue, while the real client still handles rejoining.
  socket.io.reconnection(false);
  cleanup.push(() => {
    client.disconnect();
    socket.removeAllListeners();
  });
  const deviceUuid = randomUUID();
  let room: RoomState | undefined;
  socket.on('room:peers', state => (room = state));

  return {
    client,
    socket,
    deviceUuid,
    get roomId() {
      if (!room) throw new Error('No room:peers push received');
      return room.roomKey;
    },
    peerOf: (id: string) => room?.peers.find(peer => peer.id === id),
    async join() {
      const connected = new Promise<void>(resolve =>
        socket.once('connect', resolve),
      );
      socket.connect();
      await connected;
      await client.joinRoom({
        schemaVersion: SCHEMA_VERSION,
        deviceUuid,
        label,
        platform: 'android',
        clientKind: 'E2E test',
      });
    },
    waitForPeers(matches: (state: RoomState) => boolean) {
      return new Promise<RoomState>(resolve => {
        const onPeers = (state: RoomState) => {
          if (!matches(state)) return;
          socket.off('room:peers', onPeers);
          resolve(state);
        };
        socket.on('room:peers', onPeers);
      });
    },
  };
}

type Device = ReturnType<typeof device>;

function together(a: Device, b: Device) {
  return Promise.all(
    [a, b].map(current =>
      current.waitForPeers(({ peers }) =>
        [a, b].every(({ socket, deviceUuid }) =>
          peers.some(
            peer => peer.id === socket.id && peer.deviceUuid === deviceUuid,
          ),
        ),
      ),
    ),
  );
}

/** Only the RTC peer is simulated. Both remote descriptions and ICE must be
 * relayed before opening, and closing drops anything still in the buffer. */
function dataChannels() {
  const peers = new Map<string, BufferedPeer>();
  let beforeDelivery: (frame: Frame) => boolean = () => false;

  class BufferedPeer implements Peer {
    state: Peer['state'] = 'new';
    bufferedAmount = 0;
    private readonly local = String(peers.size);
    private remote?: string;
    private hasIce = false;
    private other?: BufferedPeer;
    private low?: ReturnType<typeof deferred<void>>;

    constructor(private readonly options: PeerOptions) {
      peers.set(this.local, this);
    }

    get peerId() {
      return this.options.peerId;
    }

    private async describe(type: SessionDescription['type']) {
      await this.options.getTurnIceServers?.();
      this.options.handlers.onIceCandidate?.({ candidate: this.local });
      return { type, sdp: this.local };
    }

    createOffer() {
      return this.describe('offer');
    }

    async createAnswer(offer: SessionDescription) {
      this.remote = offer.sdp;
      return this.describe('answer');
    }

    async setRemoteDescription(answer: SessionDescription) {
      this.remote = answer.sdp;
    }

    async addIceCandidate({ candidate }: { candidate: string }) {
      if (candidate !== this.remote)
        throw new Error('ICE arrived before its description');
      this.hasIce = true;
      const other = peers.get(candidate);
      if (this.state === 'closed' || other?.state !== 'new' || !other.hasIce)
        return;
      this.other = other;
      other.other = this;
      this.state = other.state = 'connected';
      this.options.handlers.onOpen?.();
      other.options.handlers.onOpen?.();
    }

    send(data: ArrayBuffer) {
      const { other } = this;
      if (!other || this.state !== 'connected')
        throw new Error('Channel is closed');
      this.bufferedAmount += data.byteLength;
      queueMicrotask(() => {
        this.bufferedAmount -= data.byteLength;
        if (this.bufferedAmount <= 262_144) {
          this.low?.resolve();
          this.low = undefined;
        }
        if (this.state === 'closed' || other.state === 'closed') return;
        const frame = decodeFrame(data);
        if (frame && beforeDelivery(frame)) this.close();
        else other.options.handlers.onData?.(data);
      });
    }

    drained() {
      this.low ??= deferred<void>();
      return this.low.promise;
    }

    close() {
      if (this.state === 'closed') return;
      this.state = 'closed';
      this.low?.resolve();
      this.other?.close();
      this.options.handlers.onClose?.();
    }
  }

  const createPeer: CreatePeer = options => new BufferedPeer(options);
  cleanup.push(() => peers.forEach(peer => peer.close()));
  return {
    createPeer,
    cutBefore(matches: (frame: Frame) => boolean, disconnect: () => void) {
      beforeDelivery = frame => {
        if (!matches(frame)) return false;
        beforeDelivery = () => false;
        disconnect();
        return true;
      };
    },
  };
}

const largeFile = Uint8Array.from(
  { length: 56 * CHUNK_SIZE },
  (_, index) => (index + (index >>> 16)) % 251,
).buffer;
const sha256 = (bytes: ArrayBuffer) =>
  createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const chunksBeforeCut = 21;
const resumeAt = chunksBeforeCut * CHUNK_SIZE;
const nextBlock = 32 * CHUNK_SIZE;
const defaultFile = largeFile.slice(0, nextBlock);

function transferEvents() {
  const interrupted = deferred<void>();
  const ended = deferred<TransferOutcome>();
  return {
    interrupted: interrupted.promise,
    ended: ended.promise,
    onInterrupted: vi.fn(() => interrupted.resolve()),
    onEnd: vi.fn((outcome: TransferOutcome) => {
      ended.resolve(outcome);
      interrupted.resolve(); // Let an unexpected terminal outcome fail immediately.
    }),
    onHashes: vi.fn(),
  };
}

async function setup(content = defaultFile) {
  const port = await freePort();
  const server = await startServer(port);
  const sender = device(server.url, 'Sender');
  const receiver = device(server.url, 'Receiver');
  const joined = together(sender, receiver);
  await Promise.all([sender.join(), receiver.join(), joined]);
  const channels = dataChannels();
  const digest = sha256(content);
  const sent = transferEvents();
  const received = transferEvents();
  const onFile = vi.fn<(file: unknown, data: ArrayBuffer) => void>();
  const read = vi.fn(async (start: number, end: number) =>
    content.slice(start, end),
  );
  const offer = vi.fn();
  const unsubscribe = onIncomingTransfer(
    { ...receiver, createPeer: channels.createPeer },
    incoming => {
      offer();
      cleanup.push(incoming.accept({ ...received, onFile }).cancel);
    },
  );
  cleanup.push(unsubscribe);

  return {
    server,
    port,
    sender,
    receiver,
    channels,
    sent,
    received,
    content,
    digest,
    onFile,
    read,
    offer,
    send() {
      cleanup.push(
        sendFiles(
          { ...sender, createPeer: channels.createPeer, paceSend: true },
          receiver.socket.id!,
          [
            {
              name: 'transfer.bin',
              mime: 'application/octet-stream',
              size: content.byteLength,
              sha256: digest,
              read,
            },
          ],
          sent,
        ).cancel,
      );
    },
  };
}

type Transfer = Awaited<ReturnType<typeof setup>>;

const beforeChunk22 = (frame: Frame) =>
  frame.kind === 'chunk' && frame.index === chunksBeforeCut;

function disconnectSender(
  { sender, receiver, channels }: Transfer,
  cutBefore = beforeChunk22,
) {
  const oldId = sender.socket.id;
  const left = receiver.waitForPeers(
    ({ peers }) => !peers.some(peer => peer.id === oldId),
  );
  channels.cutBefore(cutBefore, () => sender.socket.disconnect());
  return async () => {
    await left;
    const joined = together(sender, receiver);
    sender.socket.connect();
    return joined;
  };
}

function expectInterrupted({ sent, received }: Transfer) {
  expect(sent.onInterrupted).toHaveBeenCalledOnce();
  expect(received.onInterrupted).toHaveBeenCalledOnce();
  expect(sent.onEnd).not.toHaveBeenCalled();
  expect(received.onEnd).not.toHaveBeenCalled();
}

async function expectDone({
  offer,
  sent,
  received,
  onFile,
  content,
  digest,
}: Transfer) {
  expect(await Promise.all([sent.ended, received.ended])).toEqual([
    'done',
    'done',
  ]);
  expect(sent.onEnd.mock.calls).toEqual([['done']]);
  expect(received.onEnd.mock.calls).toEqual([['done']]);
  expect(offer).toHaveBeenCalledOnce();
  expect(sent.onHashes).toHaveBeenLastCalledWith([digest]);
  expect(received.onHashes).toHaveBeenCalledExactlyOnceWith([digest]);
  expect(onFile).toHaveBeenCalledOnce();
  const [, bytes] = onFile.mock.calls[0];
  expect(sha256(bytes)).toBe(digest);
  expect(Buffer.from(bytes).equals(Buffer.from(content))).toBe(true);
}

let warn: MockInstance<typeof console.warn>;
let timeouts: MockInstance<typeof setTimeout>;

beforeEach(({ onTestFailed }) => {
  serverLogs = [];
  const logs = serverLogs;
  onTestFailed(() => {
    // Report only known messages and error codes from the captured output.
    const diagnostics = logs
      .join('')
      .match(
        /signalling server listening|shutting down|Invalid environment configuration|\b(?:ERR_[A-Z_]+|EADDRINUSE|EACCES|ENOENT)\b/g,
      );
    console.error(
      'Signalling child:',
      diagnostics?.join(', ') ?? 'no startup or shutdown diagnostics',
    );
  });
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  timeouts = vi.spyOn(globalThis, 'setTimeout');
});

afterEach(async () => {
  try {
    for (const dispose of cleanup.splice(0).reverse()) await dispose();
  } finally {
    // The controller leaves a real 5 s close fallback after its final frame.
    timeouts.mock.calls.forEach(([, delay], index) => {
      if (delay === OPEN_TIMEOUT_MS)
        clearTimeout(timeouts.mock.results[index].value);
    });
    vi.restoreAllMocks();
  }
});

test('resumes a paced file after a socket disconnect and a non-checkpoint channel cut', async () => {
  const transfer = await setup(largeFile);
  const { sender, sent, received, read } = transfer;
  const oldId = sender.socket.id;
  const reconnect = disconnectSender(transfer);
  transfer.send();
  await Promise.all([sent.interrupted, received.interrupted]);
  expectInterrupted(transfer);
  read.mockClear();
  const [room] = await reconnect();
  expect(sender.socket.id).not.toBe(oldId);
  expect(room.peers.some(peer => peer.id === sender.socket.id)).toBe(true);
  await expectDone(transfer);
  expect(read).toHaveBeenNthCalledWith(1, resumeAt, nextBlock);
  expect(warn.mock.calls.length).toBe(0);
});

test('resumes after the signalling process restarts on the same port with a new room', async () => {
  const transfer = await setup();
  const { sender, receiver, server, port, sent, received, channels } = transfer;
  const oldRoom = sender.roomId;
  const offline = Promise.all(
    [sender, receiver].map(
      ({ socket }) =>
        new Promise<void>(resolve =>
          socket.once('disconnect', () => resolve()),
        ),
    ),
  );
  const shuttingDown = deferred<Promise<void>>();
  channels.cutBefore(beforeChunk22, () => shuttingDown.resolve(server.stop()));
  transfer.send();
  await Promise.all([
    sent.interrupted,
    received.interrupted,
    offline,
    shuttingDown.promise,
  ]);
  expectInterrupted(transfer);
  await startServer(port);
  const joined = together(sender, receiver);
  sender.socket.connect();
  receiver.socket.connect();
  const [a, b] = await joined;
  expect(a.roomKey).not.toBe(oldRoom);
  expect(b.roomKey).toBe(a.roomKey);
  await expectDone(transfer);
  expect(warn.mock.calls.length).toBe(0);
});

test('finishes the sender with the same-device done ack after the original ack is lost', async () => {
  const transfer = await setup(largeFile.slice(0, CHUNK_SIZE));
  const { sent, received, onFile } = transfer;
  const reconnect = disconnectSender(
    transfer,
    frame => frame.kind === 'done' && frame.sha256.length === 0,
  );
  transfer.send();
  expect(await received.ended).toBe('done');
  await sent.interrupted;
  expect(sent.onInterrupted).toHaveBeenCalledOnce();
  expect(received.onInterrupted).not.toHaveBeenCalled();
  expect(sent.onEnd).not.toHaveBeenCalled();
  expect(onFile).toHaveBeenCalledOnce();
  await reconnect();
  await expectDone(transfer);
  expect(warn.mock.calls.length).toBe(0);
});

test('delivers a buffered cancel to the receiver when the resumed source read rejects', async () => {
  const transfer = await setup();
  const { sent, received, read, onFile } = transfer;
  const reconnect = disconnectSender(transfer);
  transfer.send();
  await Promise.all([sent.interrupted, received.interrupted]);
  expectInterrupted(transfer);
  const canaries = ['/private/e2e/file.bin', 'private-token', '192.0.2.1'];
  read
    .mockClear()
    .mockRejectedValueOnce(
      Object.assign(new Error(canaries.join(' ')), { code: 'ENOENT' }),
    );
  await reconnect();
  expect(await Promise.all([sent.ended, received.ended])).toEqual([
    'cancelled',
    'cancelled',
  ]);
  expect(sent.onEnd.mock.calls).toEqual([['cancelled']]);
  expect(received.onEnd.mock.calls).toEqual([['cancelled']]);
  expect(sent.onInterrupted).toHaveBeenCalledOnce();
  expect(received.onInterrupted).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledExactlyOnceWith(resumeAt, nextBlock);
  expect(onFile).not.toHaveBeenCalled();
  const warnings = JSON.stringify(warn.mock.calls);
  expect(canaries.some(value => warnings.includes(value))).toBe(false);
  expect(warn.mock.calls).toEqual([
    [
      'transfer: source read failed',
      { at: resumeAt, end: nextBlock, code: 'ENOENT' },
    ],
    [
      'transfer: short source read',
      { at: resumeAt, end: nextBlock, got: 0, expected: nextBlock - resumeAt },
    ],
    ['transfer: remote cancel'],
  ]);
});

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransferOffer } from '@webdrop/shared';
import { CHUNK_SIZE, chunksOf, decodeFrame, encodeFrame } from './chunker';
import {
  HIGH_WATER,
  createReceiver,
  createSender,
  type Channel,
} from './transfer';

const ids = [
  '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  '2b3c4d5e-6f70-4b8c-9d0e-1f2a3b4c5d6e',
];
const bytes = (n: number) =>
  Uint8Array.from({ length: n }, (_, i) => i % 251).buffer;
const offerOf = (sizes: number[]): TransferOffer => ({
  offerId: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  files: sizes.map((size, i) => ({
    fileId: ids[i],
    name: `f${i}`,
    size,
    mime: 'application/octet-stream',
  })),
  totalBytes: sizes.reduce((a, b) => a + b, 0),
  expiresAt: Date.now() + 60_000,
});

/** A channel that records what is sent and never pushes back. */
const recorder = () => {
  const frames: ReturnType<typeof decodeFrame>[] = [];
  const channel: Channel = {
    bufferedAmount: 0,
    send: b => void frames.push(decodeFrame(b)),
    drained: () => Promise.resolve(),
  };
  return { channel, frames };
};

/** Sender and receiver wired back to back, delivering synchronously. */
function wire(sizes: number[]) {
  const offer = offerOf(sizes);
  const files = sizes.map((n, i) => ({ fileId: ids[i], data: bytes(n) }));
  const got = new Map<string, ArrayBuffer>();
  const ends = { sender: '', receiver: '' };
  let sender: ReturnType<typeof createSender>;
  const receiver = createReceiver(
    {
      bufferedAmount: 0,
      send: b => sender.receive(b),
      drained: async () => {},
    },
    offer,
    {
      onFile: (file, data) => got.set(file.fileId, data),
      onEnd: o => (ends.receiver = o),
    },
  );
  sender = createSender(
    {
      bufferedAmount: 0,
      send: b => receiver.receive(b),
      drained: async () => {},
    },
    files,
    { onEnd: o => (ends.sender = o) },
  );
  return { sender, receiver, files, got, ends };
}

afterEach(() => vi.useRealTimers());

describe('sender → receiver', () => {
  it('delivers every file byte for byte, then both sides end done', async () => {
    const t = wire([2 * CHUNK_SIZE + 1, 0]);
    await t.sender.start();

    expect(new Uint8Array(t.got.get(ids[0])!)).toEqual(
      new Uint8Array(t.files[0].data),
    );
    expect(t.got.get(ids[1])!.byteLength).toBe(0);
    expect(t.ends).toEqual({ sender: 'done', receiver: 'done' });
  });

  it('pauses above HIGH_WATER until the channel drains', async () => {
    let drain!: () => void;
    const { channel, frames } = recorder();
    channel.drained = () => new Promise<void>(r => (drain = r));
    Object.assign(channel, { bufferedAmount: HIGH_WATER + 1 });

    const sending = createSender(
      channel,
      [{ fileId: ids[0], data: bytes(10) }],
      {
        onEnd: () => {},
      },
    ).start();
    await Promise.resolve();
    expect(frames).toEqual([]);

    Object.assign(channel, { bufferedAmount: 0 });
    drain();
    await sending;
    expect(frames.map(f => f?.kind)).toEqual(['chunk', 'done']);
  });

  it('ends CHANNEL_LOST when the channel closes mid-send', async () => {
    const onEnd = vi.fn();
    const channel: Channel = {
      bufferedAmount: 0,
      send: () => {
        throw new Error('data channel not open');
      },
      drained: async () => {},
    };
    await createSender(channel, [{ fileId: ids[0], data: bytes(10) }], {
      onEnd,
    }).start();
    expect(onEnd).toHaveBeenCalledWith('CHANNEL_LOST');
  });

  it('stops sending when the receiver cancels', async () => {
    const t = wire([3 * CHUNK_SIZE]);
    const first = t.receiver.receive.bind(t.receiver);
    let n = 0;
    t.receiver.receive = b => {
      first(b);
      if (++n === 1) t.receiver.cancel();
    };
    await t.sender.start();

    expect(n).toBe(1);
    expect(t.got.size).toBe(0);
    expect(t.ends).toEqual({ sender: 'cancelled', receiver: 'cancelled' });
  });
  it('ignores frames that arrive after it ended', async () => {
    const onProgress = vi.fn();
    const onEnd = vi.fn();
    const s = createSender(recorder().channel, [], { onProgress, onEnd });
    s.receive(encodeFrame({ kind: 'cancel' }));
    s.receive(
      encodeFrame({ kind: 'progress', percent: 1, speed: 1, secondsLeft: 1 }),
    );
    s.receive(encodeFrame({ kind: 'done', sha256: [] }));
    expect(onProgress).not.toHaveBeenCalled();
    expect(onEnd.mock.calls).toEqual([['cancelled']]);
  });
});

describe('sender hashing (DESIGN §2.1)', () => {
  it("ends with a done carrying each file's SHA-256, in offer order", async () => {
    const { channel, frames } = recorder();
    const s = createSender(
      channel,
      [
        { fileId: ids[0], data: Uint8Array.of(97, 98, 99).buffer }, // "abc"
        { fileId: ids[1], data: new ArrayBuffer(0) },
      ],
      { onEnd: () => {} },
    );

    await s.start();

    // FIPS 180-2 test vectors
    expect(frames.at(-1)).toEqual({
      kind: 'done',
      sha256: [
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      ],
    });
  });
});

describe('receiver', () => {
  const chunk = (fileId: string, size: number) =>
    [...chunksOf(fileId, bytes(size))].map(encodeFrame);
  const done = encodeFrame({ kind: 'done', sha256: [] });
  const doneFor = (size: number) =>
    encodeFrame({
      kind: 'done',
      sha256: [bytesToHex(sha256(new Uint8Array(bytes(size))))],
    });

  it('ignores a repeated index and chunks for files not in the offer', () => {
    const onFile = vi.fn();
    const { channel, frames } = recorder();
    const r = createReceiver(channel, offerOf([10]), {
      onFile,
      onEnd: () => {},
    });

    vi.useFakeTimers();
    const [c] = chunk(ids[0], 10);
    r.receive(c);
    vi.advanceTimersByTime(300);
    r.receive(c);
    r.receive(chunk(ids[1], 10)[0]);
    r.receive(doneFor(10));

    expect(onFile.mock.calls[0][1].byteLength).toBe(10);
    // the repeat isn't counted: no second progress at 200%
    expect(frames.map(f => f?.kind)).toEqual(['progress', 'done']);
  });

  it('reports HASH_MISMATCH to both when chunks are missing', () => {
    const onFile = vi.fn();
    const onEnd = vi.fn();
    const { channel, frames } = recorder();
    const r = createReceiver(channel, offerOf([2 * CHUNK_SIZE]), {
      onFile,
      onEnd,
    });

    r.receive(chunk(ids[0], 2 * CHUNK_SIZE)[0]);
    r.receive(done);

    expect(onFile).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledWith('HASH_MISMATCH');
    expect(frames.at(-1)).toEqual({ kind: 'error', code: 'HASH_MISMATCH' });
  });

  it('reports HASH_MISMATCH when the bytes are whole but the digest differs', () => {
    const onFile = vi.fn();
    const onEnd = vi.fn();
    const { channel, frames } = recorder();
    const r = createReceiver(channel, offerOf([10]), { onFile, onEnd });

    r.receive(chunk(ids[0], 10)[0]);
    r.receive(encodeFrame({ kind: 'done', sha256: ['00'.repeat(32)] }));

    expect(onFile).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledWith('HASH_MISMATCH');
    expect(frames.at(-1)).toEqual({ kind: 'error', code: 'HASH_MISMATCH' });
  });

  it('sends progress back at most every 250 ms', () => {
    vi.useFakeTimers();
    const { channel, frames } = recorder();
    const onProgress = vi.fn();
    const r = createReceiver(channel, offerOf([4 * CHUNK_SIZE]), {
      onFile: () => {},
      onProgress,
      onEnd: () => {},
    });
    const chunks = chunk(ids[0], 4 * CHUNK_SIZE);

    r.receive(chunks[0]); // t = 0: first sample
    vi.advanceTimersByTime(100);
    r.receive(chunks[1]); // too soon
    vi.advanceTimersByTime(150);
    r.receive(chunks[2]); // t = 250

    const progress = frames.filter(f => f?.kind === 'progress');
    expect(progress).toHaveLength(2);
    expect(progress[1]).toMatchObject({ percent: 75 });
    // 2 chunks in 250 ms after the first sample
    expect(progress[1]).toMatchObject({ speed: (2 * CHUNK_SIZE) / 0.25 });
    expect(onProgress).toHaveBeenCalledTimes(2);
  });
});

describe('onHashes (transfer history)', () => {
  it('both sides report each file SHA-256 once the transfer is whole', async () => {
    const offer = offerOf([3, 0]);
    const files = [
      { fileId: ids[0], data: Uint8Array.of(97, 98, 99).buffer }, // "abc"
      { fileId: ids[1], data: new ArrayBuffer(0) },
    ];
    const heard = { sender: [] as string[], receiver: [] as string[] };
    let sender: ReturnType<typeof createSender>;
    const receiver = createReceiver(
      {
        bufferedAmount: 0,
        send: b => sender.receive(b),
        drained: async () => {},
      },
      offer,
      {
        onFile: () => {},
        onHashes: h => (heard.receiver = h),
        onEnd: () => {},
      },
    );
    sender = createSender(
      {
        bufferedAmount: 0,
        send: b => receiver.receive(b),
        drained: async () => {},
      },
      files,
      { onHashes: h => (heard.sender = h), onEnd: () => {} },
    );
    await sender.start();

    const expected = [
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    ];
    expect(heard).toEqual({ sender: expected, receiver: expected });
  });

  it('the receiver reports nothing when the check fails', () => {
    const onHashes = vi.fn();
    const r = createReceiver(recorder().channel, offerOf([10]), {
      onFile: () => {},
      onHashes,
      onEnd: () => {},
    });
    r.receive(encodeFrame({ kind: 'done', sha256: ['00'] }));
    expect(onHashes).not.toHaveBeenCalled();
  });
});

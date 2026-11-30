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

  it('waits for actual receive progress when the receiver requests pacing', async () => {
    const { channel, frames } = recorder();
    const size = 2 * 1024 * 1024 + 1;
    const sender = createSender(
      channel,
      [{ fileId: ids[0], data: bytes(size) }],
      { onEnd: () => {} },
    );
    sender.receive(encodeFrame({ kind: 'paced-receive' }));
    const sending = sender.start();

    expect(frames).toHaveLength(32);
    expect(frames.at(-1)).toMatchObject({ kind: 'chunk', index: 31 });
    sender.receive(
      encodeFrame({ kind: 'progress', percent: 25, speed: 1, secondsLeft: 1 }),
    );
    await sending;

    expect(frames.at(-2)).toMatchObject({ kind: 'chunk', index: 32 });
    expect(frames.at(-1)).toMatchObject({ kind: 'done' });
  });

  it('unblocks a paced sender without sending more data when cancelled', async () => {
    const { channel, frames } = recorder();
    const onEnd = vi.fn();
    const sender = createSender(
      channel,
      [{ fileId: ids[0], data: new ArrayBuffer(3 * 1024 * 1024) }],
      { onEnd },
    );
    sender.receive(encodeFrame({ kind: 'paced-receive' }));
    const sending = sender.start();

    sender.cancel();
    await sending;

    expect(frames).toHaveLength(33);
    expect(frames.at(-1)).toEqual({ kind: 'cancel' });
    expect(onEnd).toHaveBeenCalledExactlyOnceWith('cancelled');
  });

  it('stops without ending when the channel closes mid-send', async () => {
    // The controller decides: interrupted (resumable) or CHANNEL_LOST.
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
    expect(onEnd).not.toHaveBeenCalled();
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

describe('resume after the channel drops', () => {
  const size = 20 * 1_048_576; // 320 chunks
  const big = () => {
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) out[i] = (i * 7) % 251;
    return out.buffer;
  };

  /** A link that goes down after the receiver has `cut` chunks. */
  function droppingLink(data: ArrayBuffer, cut: number, prehash?: string) {
    let up = true;
    let dropped = false;
    const sent: number[] = [];
    const ends = { sender: '', receiver: '' };
    let got: ArrayBuffer | undefined;
    let senderEnded!: () => void;
    const senderDone = new Promise<void>(r => (senderEnded = r));
    let sender: ReturnType<typeof createSender>;
    const receiver = createReceiver(
      {
        bufferedAmount: 0,
        drained: async () => {},
        send: b => {
          if (!up) throw new Error('data channel not open');
          sender.receive(b);
        },
      },
      offerOf([size]),
      { onFile: (_, d) => (got = d), onEnd: o => (ends.receiver = o) },
    );
    sender = createSender(
      {
        bufferedAmount: 0,
        drained: async () => {},
        send: b => {
          if (!up) throw new Error('data channel not open');
          const frame = decodeFrame(b);
          if (frame?.kind === 'chunk') sent.push(frame.index);
          receiver.receive(b);
          if (!dropped && frame?.kind === 'chunk' && frame.index === cut - 1) {
            dropped = true;
            up = false;
          }
        },
      },
      [{ fileId: ids[0], data, ...(prehash ? { sha256: prehash } : {}) }],
      {
        onEnd: o => {
          ends.sender = o;
          senderEnded();
        },
      },
    );
    /** A new channel: the receiver says where it is. */
    const reconnect = () => {
      up = true;
      sent.length = 0;
      receiver.resume();
    };
    return { sender, sent, ends, got: () => got, senderDone, reconnect };
  }

  it.each([
    [160, 160], // on a checkpoint: nothing is sent twice
    [165, 160], // between: back to the 1 MB checkpoint, repeats ignored
  ])(
    'a 20 MB file cut after %i chunks resumes from %i and arrives whole',
    async (cut, from) => {
      const data = big();
      const t = droppingLink(data, cut);

      await t.sender.start();
      expect(t.ends).toEqual({ sender: '', receiver: '' });

      t.reconnect();
      await t.senderDone;

      expect(t.sent[0]).toBe(from);
      expect(t.sent).toHaveLength(320 - from);
      expect(t.ends).toEqual({ sender: 'done', receiver: 'done' });
      // toEqual walks 20 M indexes and runs out of memory; a digest won't.
      const digest = (b: ArrayBuffer) => bytesToHex(sha256(new Uint8Array(b)));
      expect(digest(t.got()!)).toBe(digest(data));
    },
  );

  it('resumes at the exact requested chunk when hashes are precomputed', async () => {
    const data = big();
    const expected = bytesToHex(sha256(new Uint8Array(data)));
    const t = droppingLink(data, 165, expected);

    await t.sender.start();
    expect(t.ends).toEqual({ sender: '', receiver: '' });

    t.reconnect();
    await t.senderDone;

    expect(t.sent[0]).toBe(165);
    expect(t.sent).toHaveLength(320 - 165);
    expect(t.ends).toEqual({ sender: 'done', receiver: 'done' });
    expect(bytesToHex(sha256(new Uint8Array(t.got()!)))).toBe(expected);
  });

  const token = ids[1];

  it('ignores a resume point it never sent', () => {
    const { channel, frames } = recorder();
    const s = createSender(
      channel,
      [{ fileId: ids[0], data: bytes(20 * CHUNK_SIZE) }],
      { onEnd: () => {} },
    );
    for (const [file, chunk] of [
      [0, 16], // nothing sent yet: no checkpoint there
      [0, 500], // past the file's 20 chunks
      [1, 0], // file 0 isn't done
      [5, 0], // no such file
    ]) {
      s.receive(encodeFrame({ kind: 'resume', file, chunk, token }));
    }
    expect(frames).toEqual([]);
  });

  it("only the first channel's receiver can resume it (its token)", () => {
    const { channel, frames } = recorder();
    const onEnd = vi.fn();
    const s = createSender(channel, [{ fileId: ids[0], data: bytes(10) }], {
      onEnd,
    });
    const resume = (t: string) =>
      s.receive(encodeFrame({ kind: 'resume', file: 0, chunk: 0, token: t }));

    resume(token);
    resume(token); // the same receiver, again: fine
    expect(onEnd).not.toHaveBeenCalled();
    const sent = frames.length;

    // Someone else claiming that device, or the receiver after a reload
    // (its chunks are gone): no bytes, and no channel left hanging.
    resume(ids[0]);
    expect(frames.slice(sent)).toEqual([{ kind: 'cancel' }]);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith('cancelled');
  });

  it('a resume stops the loop still waiting on the old channel', async () => {
    let drain!: () => void;
    const { channel, frames } = recorder();
    Object.assign(channel, { bufferedAmount: HIGH_WATER + 1 });
    channel.drained = () => new Promise<void>(r => (drain = r));
    const s = createSender(channel, [{ fileId: ids[0], data: bytes(10) }], {
      onEnd: () => {},
    });
    const first = s.start(); // parked: the old channel never drains

    Object.assign(channel, { bufferedAmount: 0 });
    s.receive(encodeFrame({ kind: 'resume', file: 0, chunk: 0, token }));
    const sent = frames.length;
    drain();
    await first;

    expect(sent).toBe(2); // chunk + done from the new loop
    expect(frames).toHaveLength(sent); // the old one sent nothing more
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

  it('sends precomputed digests verbatim and a receiver accepts end to end', async () => {
    const sentinel = 'aa'.repeat(32);
    const { channel, frames } = recorder();
    const onHashes = vi.fn();
    await createSender(
      channel,
      [{ fileId: ids[0], data: bytes(10), sha256: sentinel }],
      { onHashes, onEnd: () => {} },
    ).start();
    expect(frames.at(-1)).toEqual({ kind: 'done', sha256: [sentinel] });
    expect(onHashes).toHaveBeenCalledExactlyOnceWith([sentinel]);

    const sizes = [2 * CHUNK_SIZE + 1, 0];
    const files = sizes.map((n, i) => {
      const data = bytes(n);
      return {
        fileId: ids[i],
        data,
        sha256: bytesToHex(sha256(new Uint8Array(data))),
      };
    });
    const got = new Map<string, ArrayBuffer>();
    const ends = { sender: '', receiver: '' };
    let doneFrame: ReturnType<typeof decodeFrame>;
    let sender: ReturnType<typeof createSender>;
    const receiver = createReceiver(
      {
        bufferedAmount: 0,
        send: b => sender.receive(b),
        drained: async () => {},
      },
      offerOf(sizes),
      {
        onFile: (file, data) => got.set(file.fileId, data),
        onEnd: o => (ends.receiver = o),
      },
    );
    sender = createSender(
      {
        bufferedAmount: 0,
        send: b => {
          const f = decodeFrame(b);
          if (f?.kind === 'done') doneFrame = f;
          receiver.receive(b);
        },
        drained: async () => {},
      },
      files,
      { onEnd: o => (ends.sender = o) },
    );
    await sender.start();

    expect(doneFrame).toEqual({
      kind: 'done',
      sha256: files.map(f => f.sha256),
    });
    expect(new Uint8Array(got.get(ids[0])!)).toEqual(
      new Uint8Array(files[0].data),
    );
    expect(got.get(ids[1])!.byteLength).toBe(0);
    expect(ends).toEqual({ sender: 'done', receiver: 'done' });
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

  it('checks the whole file with a native sha256 instead of per chunk', async () => {
    const native = async (data: ArrayBuffer) =>
      bytesToHex(sha256(new Uint8Array(data)));
    for (const [hash, outcome] of [
      [native, 'done'],
      [async () => 'bad', 'HASH_MISMATCH'],
    ] as const) {
      const onFile = vi.fn();
      const onEnd = vi.fn();
      const { channel, frames } = recorder();
      const r = createReceiver(channel, offerOf([CHUNK_SIZE + 5]), {
        onFile,
        onEnd,
        sha256: hash,
      });
      chunk(ids[0], CHUNK_SIZE + 5).forEach(c => r.receive(c));
      r.receive(doneFor(CHUNK_SIZE + 5));
      r.receive(doneFor(CHUNK_SIZE + 5)); // a repeat while hashing
      await vi.waitFor(() => expect(onEnd).toHaveBeenCalledExactlyOnceWith(outcome));
      expect(onFile).toHaveBeenCalledTimes(outcome === 'done' ? 1 : 0);
      expect(frames.at(-1)?.kind).toBe(outcome === 'done' ? 'done' : 'error');
    }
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

  it('reports the tail of a burst after the 250 ms sampling interval', () => {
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
    vi.advanceTimersByTime(149);
    r.receive(chunks[2]); // t = 249: no more data until the sender has credit
    expect(onProgress).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);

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

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransferOffer } from '@webdrop/shared';
import { CHUNK_SIZE, chunksOf, decodeFrame, encodeFrame } from './chunker';
import {
  HIGH_WATER,
  createReceiver,
  createSender,
  sizeOf,
  type Channel,
  type SourceFile,
} from './transfer';

const ids = [
  '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  '2b3c4d5e-6f70-4b8c-9d0e-1f2a3b4c5d6e',
];
const bytes = (n: number) =>
  Uint8Array.from({ length: n }, (_, i) => i % 251).buffer;
const offerOf = (sizes: number[], fileIds = ids): TransferOffer => ({
  offerId: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  files: sizes.map((size, i) => ({
    fileId: fileIds[i],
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
  it('says a cancel came from the other side, on both sides', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const cancel = encodeFrame({ kind: 'cancel' });
      createSender(recorder().channel, [], { onEnd: () => {} }).receive(cancel);
      expect(warn.mock.calls).toEqual([['transfer: remote cancel']]);
      createReceiver(recorder().channel, offerOf([10]), {
        onFile: () => {},
        onEnd: () => {},
      }).receive(cancel);
      expect(warn.mock.calls).toEqual([
        ['transfer: remote cancel'],
        ['transfer: remote cancel'],
      ]);
    } finally {
      warn.mockRestore();
    }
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

  /** A link that goes down after the receiver has `cut` chunks of the last file. */
  function droppingLink(
    files: ({ fileId: string } & SourceFile)[],
    cut: number,
    paceSend = false,
  ) {
    let up = true;
    let dropped = false;
    const sent: number[] = [];
    const ends = { sender: '', receiver: '' };
    const got = new Map<string, ArrayBuffer>();
    const hashes: string[][] = [];
    let senderEnded!: () => void;
    const senderDone = new Promise<void>(r => (senderEnded = r));
    const last = files[files.length - 1].fileId;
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
      offerOf(
        files.map(sizeOf),
        files.map(f => f.fileId),
      ),
      {
        onFile: (f, d) => got.set(f.fileId, d),
        onHashes: h => hashes.push(h),
        onEnd: o => (ends.receiver = o),
      },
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
          if (
            !dropped &&
            frame?.kind === 'chunk' &&
            frame.fileId === last &&
            frame.index === cut - 1
          ) {
            dropped = true;
            up = false;
          }
        },
      },
      files,
      {
        onEnd: o => {
          ends.sender = o;
          senderEnded();
        },
      },
      paceSend,
    );
    /** A new channel: the receiver says where it is. */
    const reconnect = () => {
      up = true;
      sent.length = 0;
      receiver.resume();
    };
    return { sender, sent, ends, got, hashes, senderDone, reconnect };
  }
  const digest = (b: ArrayBuffer) => bytesToHex(sha256(new Uint8Array(b)));

  it.each([
    [160, 160], // on a checkpoint: nothing is sent twice
    [165, 160], // between: back to the 1 MB checkpoint, repeats ignored
  ])(
    'a 20 MB file cut after %i chunks resumes from %i and arrives whole',
    async (cut, from) => {
      const data = big();
      const t = droppingLink([{ fileId: ids[0], data }], cut);

      await t.sender.start();
      expect(t.ends).toEqual({ sender: '', receiver: '' });

      t.reconnect();
      await t.senderDone;

      expect(t.sent[0]).toBe(from);
      expect(t.sent).toHaveLength(320 - from);
      expect(t.ends).toEqual({ sender: 'done', receiver: 'done' });
      // toEqual walks 20 M indexes and runs out of memory; a digest won't.
      expect(digest(t.got.get(ids[0])!)).toBe(digest(data));
    },
  );

  it('a paced, prehashed read resumes mid-block from the exact chunk', async () => {
    const C = CHUNK_SIZE;
    const size = 80 * C + 5; // 81 chunks: past the 2 MB pacing window
    const data = bytes(size);
    const read = vi.fn(async (start: number, end: number) =>
      data.slice(start, end),
    );
    const t = droppingLink(
      [{ fileId: ids[0], size, read, sha256: digest(data) }],
      21, // not on a 16-chunk checkpoint
      true,
    );

    await t.sender.start();
    t.reconnect();
    await t.senderDone;

    expect(t.sent[0]).toBe(21);
    expect(read.mock.calls).toEqual([
      [0, 16 * C],
      [16 * C, 32 * C],
      [21 * C, 32 * C], // the resume reads from its chunk, not the block
      [32 * C, 48 * C],
      [48 * C, 64 * C],
      [64 * C, 80 * C],
      [80 * C, size],
    ]);
    expect(t.ends).toEqual({ sender: 'done', receiver: 'done' });
    expect(digest(t.got.get(ids[0])!)).toBe(digest(data));
  });

  it('an empty first file neither stalls the resume nor its digest', async () => {
    const empty = new ArrayBuffer(0);
    const data = bytes(20 * CHUNK_SIZE + 7); // 21 chunks
    const t = droppingLink(
      [
        { fileId: ids[0], data: empty },
        { fileId: ids[1], data },
      ],
      18, // past the 16-chunk checkpoint
    );

    t.reconnect(); // the receiver opens with where it is: past file 0
    await vi.waitFor(() => expect(t.sent.length).toBeGreaterThan(0));
    t.reconnect();
    await t.senderDone;

    expect(t.sent[0]).toBe(16);
    expect(t.ends).toEqual({ sender: 'done', receiver: 'done' });
    expect(t.got.get(ids[0])!.byteLength).toBe(0);
    expect(digest(t.got.get(ids[1])!)).toBe(digest(data));
    expect(t.hashes).toEqual([[digest(empty), digest(data)]]);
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

  const done = encodeFrame({ kind: 'done', sha256: [] });

  it('ignores a done after its own done failed to send', async () => {
    const onEnd = vi.fn();
    let fail = true;
    const channel: Channel = {
      bufferedAmount: 0,
      send: b => {
        if (fail && decodeFrame(b)?.kind === 'done') throw new Error('closed');
      },
      drained: async () => {},
    };
    const s = createSender(channel, [{ fileId: ids[0], data: bytes(10) }], {
      onEnd,
    });
    await s.start();
    fail = false;

    s.receive(done);

    expect(onEnd).not.toHaveBeenCalled();
  });

  it('a prehashed file resumes only from a point it already sent', async () => {
    const C = CHUNK_SIZE;
    const data = bytes(20 * C);
    // The first 16-chunk block is read; the next never comes back.
    const read = vi.fn((start: number, end: number) =>
      start < 16 * C
        ? Promise.resolve(data.slice(start, end))
        : new Promise<ArrayBuffer>(() => {}),
    );
    const { channel, frames } = recorder();
    const onEnd = vi.fn();
    const s = createSender(
      channel,
      [
        {
          fileId: ids[0],
          size: data.byteLength,
          read,
          sha256: 'ab'.repeat(32),
        },
      ],
      { onEnd },
    );
    const resume = (file: number, chunk: number) =>
      s.receive(encodeFrame({ kind: 'resume', file, chunk, token }));

    resume(1, 0); // all in: nothing sent yet
    resume(0, 1);
    expect(read).not.toHaveBeenCalled();
    expect(frames).toEqual([]);
    expect(s.pinned).toBe(false);

    resume(0, 0);
    await vi.waitFor(() => expect(frames).toHaveLength(16));
    resume(0, 17); // past what was sent: ignored
    resume(0, 16);

    expect(read.mock.calls).toEqual([
      [0, 16 * C],
      [16 * C, 20 * C], // first loop: parked
      [16 * C, 20 * C], // the resume from chunk 16
    ]);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('ignores a done before it sent its own', () => {
    const onEnd = vi.fn();
    const s = createSender(
      recorder().channel,
      [{ fileId: ids[0], data: bytes(10) }],
      { onEnd },
    );
    s.receive(done);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("after a pause, only a done behind the receiver's token ends it done", () => {
    const sent = () => {
      const { channel, frames } = recorder();
      const onEnd = vi.fn();
      const s = createSender(channel, [{ fileId: ids[0], data: bytes(10) }], {
        onEnd,
      });
      s.receive(encodeFrame({ kind: 'resume', file: 0, chunk: 0, token }));
      s.pause(); // the channel went after our done: a re-offer follows
      return { s, onEnd, frames };
    };
    const allIn = (t: string) =>
      encodeFrame({ kind: 'resume', file: 1, chunk: 0, token: t });

    const a = sent();
    expect(a.frames.map(f => f?.kind)).toEqual(['chunk', 'done']);
    a.s.receive(done); // anyone answering the re-offer
    expect(a.onEnd).not.toHaveBeenCalled();
    a.s.receive(allIn(token));
    expect(a.frames.map(f => f?.kind)).toEqual(['chunk', 'done', 'done']);
    a.s.receive(done);
    expect(a.onEnd).toHaveBeenCalledExactlyOnceWith('done');

    const b = sent();
    b.s.receive(allIn(ids[0]));
    b.s.receive(done);
    expect(b.onEnd).toHaveBeenCalledExactlyOnceWith('cancelled');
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
    r.receive(chunks[2]); // t = 249: reported when the 250 ms are up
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

describe('streaming (large files)', () => {
  const hex = (b: ArrayBuffer) => bytesToHex(sha256(new Uint8Array(b)));
  /** A sink that records writes, and hashes like native code would. */
  const sinkFor = (nativeHash?: (b: ArrayBuffer) => string) => {
    const written: Uint8Array[] = [];
    const all = () => {
      const out = new Uint8Array(written.reduce((n, w) => n + w.length, 0));
      written.reduce((at, w) => (out.set(w, at), at + w.length), 0);
      return out.buffer;
    };
    const sink = {
      write: vi.fn(async (d: ArrayBuffer) => {
        await Promise.resolve(); // async, like a disk write
        written.push(new Uint8Array(d));
      }),
      sha256: nativeHash && (async () => nativeHash(all())),
      save: vi.fn(async () => {}),
      discard: vi.fn(),
    };
    return { sink, all };
  };

  function streamed(size: number, nativeHash?: (b: ArrayBuffer) => string) {
    const data = bytes(size);
    const { sink, all } = sinkFor(nativeHash);
    const ends = { sender: '', receiver: '' };
    let sender: ReturnType<typeof createSender>;
    const receiver = createReceiver(
      {
        bufferedAmount: 0,
        send: b => sender.receive(b),
        drained: async () => {},
      },
      offerOf([size]),
      { open: () => sink, onEnd: o => (ends.receiver = o) },
    );
    const read = vi.fn(async (start: number, end: number) =>
      data.slice(start, end),
    );
    sender = createSender(
      {
        bufferedAmount: 0,
        send: b => receiver.receive(b),
        drained: async () => {},
      },
      [{ fileId: ids[0], size, read, sha256: nativeHash && hex(data) }],
      { onEnd: o => (ends.sender = o) },
    );
    receiver.resume(); // the receiver opens with where it is: the start
    return { data, sink, all, ends, read };
  }

  it('reads a block at a time and writes the checked file to the sink', async () => {
    const size = 3 * 1024 * 1024 + 5; // three 1 MB blocks and a tail
    const { data, sink, all, ends, read } = streamed(size);
    await vi.waitFor(() => expect(ends.receiver).toBe('done'));
    expect(ends.sender).toBe('done');
    expect(read).toHaveBeenCalledTimes(4);
    // By hash: toEqual on 3 MB compares byte by byte, seconds on CI.
    expect(hex(all())).toBe(hex(data));
    expect(sink.save).toHaveBeenCalledOnce();
    expect(sink.discard).not.toHaveBeenCalled();
  });

  it('checks with the native hashes on both sides', async () => {
    const { sink, ends } = streamed(CHUNK_SIZE + 7, hex);
    await vi.waitFor(() => expect(ends.receiver).toBe('done'));
    expect(sink.save).toHaveBeenCalledOnce();
  });

  it('discards, never saves, a file whose native hash is wrong', async () => {
    const { sink, ends } = streamed(CHUNK_SIZE + 7, () => 'bad');
    await vi.waitFor(() => expect(ends.receiver).toBe('HASH_MISMATCH'));
    expect(ends.sender).toBe('HASH_MISMATCH');
    expect(sink.save).not.toHaveBeenCalled();
    expect(sink.discard).toHaveBeenCalledOnce();
  });

  it('cancels when a write fails, keeping nothing', async () => {
    const { sink } = sinkFor();
    sink.write.mockRejectedValue(new Error('disk full'));
    const onEnd = vi.fn();
    const { channel, frames } = recorder();
    const r = createReceiver(channel, offerOf([10]), {
      open: () => sink,
      onEnd,
    });
    [...chunksOf(ids[0], bytes(10))].forEach(c => r.receive(encodeFrame(c)));
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledWith('cancelled'));
    expect(frames.at(-1)).toEqual({ kind: 'cancel' });
    expect(sink.discard).toHaveBeenCalledOnce();
  });

  it('cancels when the file can no longer be read whole', async () => {
    const { channel, frames } = recorder();
    const onEnd = vi.fn();
    const s = createSender(
      channel,
      [{ fileId: ids[0], size: 100, read: async () => new ArrayBuffer(40) }],
      { onEnd },
    );
    await s.start();
    expect(onEnd).toHaveBeenCalledWith('cancelled');
    expect(frames).toEqual([{ kind: 'cancel' }]);
  });

  // The controller pauses on a lost channel: a read still in flight there
  // must not end a transfer that can resume.
  it.each([
    ['fails', () => Promise.reject(new Error('gone'))],
    ['comes back short', async () => new ArrayBuffer(40)],
  ])('a read that %s after a pause does not cancel', async (_, outcome) => {
    let finishRead!: () => void;
    const { channel, frames } = recorder();
    const onEnd = vi.fn();
    const read = () => new Promise<void>(r => (finishRead = r)).then(outcome);
    const s = createSender(channel, [{ fileId: ids[0], size: 100, read }], {
      onEnd,
    });
    const sending = s.start();
    s.pause();
    finishRead();
    await sending;
    expect(onEnd).not.toHaveBeenCalled();
    expect(frames).toEqual([]);
  });

  it('ends done when the channel goes before its last done frame', async () => {
    const { sink } = sinkFor();
    const onEnd = vi.fn();
    const unhandled = vi.fn();
    // Node's, untyped here: no @types/node in this package.
    const { process } = globalThis as unknown as {
      process: Record<'on' | 'off', (e: string, fn: () => void) => void>;
    };
    process.on('unhandledRejection', unhandled);
    try {
      const channel: Channel = {
        bufferedAmount: 0,
        send: b => {
          if (decodeFrame(b)?.kind === 'done') throw new Error('closed');
        },
        drained: async () => {},
      };
      const data = bytes(10);
      const r = createReceiver(channel, offerOf([10]), {
        open: () => sink,
        onEnd,
      });
      [...chunksOf(ids[0], data)].forEach(c => r.receive(encodeFrame(c)));
      r.receive(encodeFrame({ kind: 'done', sha256: [hex(data)] }));
      await vi.waitFor(() => expect(onEnd).toHaveBeenCalledWith('done'));
      await new Promise(res => setTimeout(res, 0));
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
    expect(sink.save).toHaveBeenCalledOnce();
  });

  it('a cancel from onHashes keeps the file unsaved', async () => {
    const { sink } = sinkFor();
    const onEnd = vi.fn();
    const { channel, frames } = recorder();
    const data = bytes(10);
    const r = createReceiver(channel, offerOf([10]), {
      open: () => sink,
      onHashes: () => r.cancel(),
      onEnd,
    });
    [...chunksOf(ids[0], data)].forEach(c => r.receive(encodeFrame(c)));
    r.receive(encodeFrame({ kind: 'done', sha256: [hex(data)] }));
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
    await new Promise(res => setTimeout(res, 0));

    expect(onEnd.mock.calls).toEqual([['cancelled']]);
    expect(sink.save).not.toHaveBeenCalled();
    expect(sink.discard).toHaveBeenCalledOnce();
    expect(frames.some(f => f?.kind === 'done')).toBe(false);
  });

  it('a cancel while handing over files stops at that file', () => {
    const got: string[] = [];
    const onEnd = vi.fn();
    const { channel, frames } = recorder();
    const files = [bytes(10), bytes(20)];
    const r = createReceiver(channel, offerOf([10, 20]), {
      onFile(file) {
        got.push(file.fileId);
        r.cancel();
      },
      onEnd,
    });
    files.forEach((f, i) =>
      [...chunksOf(ids[i], f)].forEach(c => r.receive(encodeFrame(c))),
    );
    r.receive(encodeFrame({ kind: 'done', sha256: files.map(hex) }));

    expect(got).toEqual([ids[0]]);
    expect(onEnd.mock.calls).toEqual([['cancelled']]);
    expect(frames.some(f => f?.kind === 'done')).toBe(false);
  });

  it('stop discards unsaved sinks, once', () => {
    const { sink } = sinkFor();
    const r = createReceiver(recorder().channel, offerOf([10]), {
      open: () => sink,
      onEnd: () => {},
    });
    r.stop();
    r.stop();
    r.cancel();
    expect(sink.discard).toHaveBeenCalledOnce();
  });

  it('stop waits out a write in flight, then skips the rest and discards', async () => {
    const order: string[] = [];
    let finishWrite!: () => void;
    const sink = {
      write: vi.fn(() => {
        order.push('write');
        return new Promise<void>(r => (finishWrite = r));
      }),
      save: vi.fn(async () => {}),
      discard: vi.fn(() => void order.push('discard')),
    };
    const onProgress = vi.fn();
    const data = bytes(CHUNK_SIZE + 1);
    const r = createReceiver(recorder().channel, offerOf([CHUNK_SIZE + 1]), {
      open: () => sink,
      onProgress,
      onEnd: () => {},
    });
    [...chunksOf(ids[0], data)].forEach(c => r.receive(encodeFrame(c)));
    await vi.waitFor(() => expect(sink.write).toHaveBeenCalledOnce());

    r.stop();
    expect(sink.discard).not.toHaveBeenCalled(); // a native write still runs

    finishWrite();
    await vi.waitFor(() => expect(sink.discard).toHaveBeenCalledOnce());
    await new Promise(res => setTimeout(res, 0));
    expect(order).toEqual(['write', 'discard']);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('warns without the error text: it may hold a file path', async () => {
    const secret = () =>
      Object.assign(new Error('ENOENT: /private/var/secret/file.bin'), {
        code: 'ENOENT',
      });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await createSender(
        recorder().channel,
        [{ fileId: ids[0], size: 100, read: () => Promise.reject(secret()) }],
        { onEnd: () => {} },
      ).start();
      const data = bytes(10);
      for (const which of ['write', 'save'] as const) {
        const { sink } = sinkFor();
        sink[which].mockRejectedValue(secret());
        const onEnd = vi.fn();
        const r = createReceiver(recorder().channel, offerOf([10]), {
          open: () => sink,
          onEnd,
        });
        [...chunksOf(ids[0], data)].forEach(c => r.receive(encodeFrame(c)));
        r.receive(encodeFrame({ kind: 'done', sha256: [hex(data)] }));
        await vi.waitFor(() => expect(onEnd).toHaveBeenCalledWith('cancelled'));
      }
      const said = warn.mock.calls.map(([m]) => m);
      expect(said).toEqual(
        expect.arrayContaining([
          'transfer: source read failed',
          'transfer: sink write failed',
          'transfer: sink save failed',
        ]),
      );
      for (const [m, info] of warn.mock.calls) {
        if (/failed$/.test(m)) expect(info).toMatchObject({ code: 'ENOENT' });
      }
      const all = JSON.stringify(warn.mock.calls);
      expect(all).not.toContain('/private/var/secret');
      expect(all).not.toContain('ENOENT:');
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    [
      'an Error',
      Object.assign(new TypeError('x'), { code: 'E /tmp/a b' }),
      'TypeError',
    ],
    ['anything else', { code: '/private/var/secret' }, 'unknown'],
    [
      'a PIN-shaped code',
      Object.assign(new Error('x'), { code: '1234' }),
      'Error',
    ],
    ['a token-shaped code', { code: 'tok_ab12' }, 'unknown'],
    ['a bare PIN-shaped code', { code: '1234' }, 'unknown'],
    [
      'a custom name',
      Object.assign(new Error('x'), { name: '/private/var/secret/file.bin' }),
      'unknown',
    ],
    [
      'an iOS domain code',
      { code: 'ENSPOSIXERRORDOMAIN24' },
      'ENSPOSIXERRORDOMAIN24',
    ],
    ['an unknown domain code', { code: 'EUNKNOWNDOMAIN4' }, 'unknown'],
    [
      'a non-numeric domain code',
      { code: 'ENSCOCOAERRORDOMAIN/secret' },
      'unknown',
    ],
  ])(
    'logs the name, not a code that may hold a path, of %s',
    async (_, err, code) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await createSender(
          recorder().channel,
          [{ fileId: ids[0], size: 100, read: () => Promise.reject(err) }],
          { onEnd: () => {} },
        ).start();
        expect(warn).toHaveBeenCalledWith('transfer: source read failed', {
          at: 0,
          end: 100,
          code,
        });
      } finally {
        warn.mockRestore();
      }
    },
  );

  /** An error whose `code` getter throws: logging it must not. */
  const trap = () =>
    Object.defineProperty(new Error('x'), 'code', {
      get() {
        throw new Error('/private/var/secret');
      },
    });

  // No Node types in this package: the test runner's process, typed here.
  type On = (e: 'unhandledRejection', f: () => void) => void;
  const { process } = globalThis as unknown as {
    process: { on: On; off: On };
  };

  /** Receives a 10-byte file whose sink fails to save with `err`. */
  async function failedSave(err: unknown) {
    const { sink } = sinkFor();
    sink.save.mockRejectedValue(err);
    const onEnd = vi.fn();
    const { channel, frames } = recorder();
    const r = createReceiver(channel, offerOf([10]), {
      open: () => sink,
      onEnd,
    });
    const data = bytes(10);
    [...chunksOf(ids[0], data)].forEach(c => r.receive(encodeFrame(c)));
    r.receive(encodeFrame({ kind: 'done', sha256: [hex(data)] }));
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
    await new Promise(res => setTimeout(res, 0));
    expect(onEnd.mock.calls).toEqual([['cancelled']]);
    expect(frames.at(-1)).toEqual({ kind: 'cancel' });
  }

  it('a failed save logs its iOS domain code, not its message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await failedSave(
        Object.assign(
          new Error("The file '/private/var/secret' couldn't be moved"),
          { code: 'ENSCOCOAERRORDOMAIN4' },
        ),
      );
      expect(warn).toHaveBeenCalledWith('transfer: sink save failed', {
        code: 'ENSCOCOAERRORDOMAIN4',
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(
        '/private/var/secret',
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('a failed save whose error name throws on read still cancels', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await failedSave(
        Object.defineProperty(new Error('x'), 'name', {
          get() {
            throw new Error('/private/var/secret');
          },
        }),
      );
      expect(warn).toHaveBeenCalledWith('transfer: sink save failed', {
        code: 'unknown',
      });
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
      warn.mockRestore();
    }
  });

  it('a failed write whose error throws on read still cancels, unsaved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const { sink } = sinkFor();
      sink.write.mockRejectedValue(trap());
      const onEnd = vi.fn();
      const { channel, frames } = recorder();
      const r = createReceiver(channel, offerOf([10]), {
        open: () => sink,
        onEnd,
      });
      const data = bytes(10);
      [...chunksOf(ids[0], data)].forEach(c => r.receive(encodeFrame(c)));
      r.receive(encodeFrame({ kind: 'done', sha256: [hex(data)] }));
      await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
      await new Promise(res => setTimeout(res, 0));

      expect(onEnd.mock.calls).toEqual([['cancelled']]);
      expect(warn).toHaveBeenCalledWith('transfer: sink write failed', {
        code: 'unknown',
      });
      expect(frames.at(-1)).toEqual({ kind: 'cancel' });
      expect(sink.save).not.toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
      warn.mockRestore();
    }
  });

  it('a failed read whose error throws on read still cancels', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const onEnd = vi.fn();
      const { channel, frames } = recorder();
      await createSender(
        channel,
        [{ fileId: ids[0], size: 100, read: () => Promise.reject(trap()) }],
        { onEnd },
      ).start();

      expect(warn).toHaveBeenCalledWith('transfer: source read failed', {
        at: 0,
        end: 100,
        code: 'unknown',
      });
      expect(onEnd.mock.calls).toEqual([['cancelled']]);
      expect(frames).toEqual([{ kind: 'cancel' }]);
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps at most 2 MB ahead of a receiver that paces', async () => {
    const { channel, frames } = recorder();
    const s = createSender(
      channel,
      [{ fileId: ids[0], data: bytes(2 * 1024 * 1024 + 1) }],
      { onEnd: () => {} },
    );
    s.receive(encodeFrame({ kind: 'paced-receive' }));
    const sending = s.start();
    await Promise.resolve();
    expect(frames).toHaveLength(32); // 2 MB of chunks, then it waits
    s.receive(
      encodeFrame({ kind: 'progress', percent: 25, speed: 1, secondsLeft: 1 }),
    );
    await sending;
    expect(frames.at(-2)).toMatchObject({ kind: 'chunk', index: 32 });
    expect(frames.at(-1)).toMatchObject({ kind: 'done' });
  });

  it('waits for receiver progress when the sender enables pacing', async () => {
    const { channel, frames } = recorder();
    const data = bytes(3 * 1024 * 1024);
    const s = createSender(
      channel,
      [{ fileId: ids[0], data }],
      { onEnd: () => {} },
      true,
    );
    const sending = s.start();
    await Promise.resolve();
    const windowChunks = (2 * 1024 * 1024) / CHUNK_SIZE;
    const sentChunks = frames.filter(f => f?.kind === 'chunk').length;
    expect(sentChunks).toBeGreaterThanOrEqual(windowChunks);
    expect(sentChunks).toBeLessThanOrEqual(windowChunks + 1);

    s.receive(
      encodeFrame({ kind: 'progress', percent: 50, speed: 1, secondsLeft: 1 }),
    );
    await sending;

    const hash = sha256.create();
    for (const frame of frames) {
      if (frame?.kind === 'chunk') hash.update(new Uint8Array(frame.data));
    }
    const expected = hex(data);
    expect(bytesToHex(hash.digest())).toBe(expected);
    expect(frames.at(-1)).toEqual({ kind: 'done', sha256: [expected] });
  });
});

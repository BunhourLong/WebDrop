/**
 * Splits a file into ordered chunks for the data channel and reassembles them
 * on the far side. Platform-agnostic: operates on ArrayBuffer only, so the
 * same code runs on Android and web.
 *
 * Stub.
 */
export interface ChunkMeta {
  transferId: string;
  index: number;
  total: number;
  size: number;
}

export interface Chunk {
  meta: ChunkMeta;
  data: ArrayBuffer;
}

export interface ChunkerOptions {
  /** Bytes per chunk. Keep under the data channel's max message size. */
  chunkSize: number;
}

export interface Chunker {
  split(transferId: string, data: ArrayBuffer): Iterable<Chunk>;
  join(chunks: Chunk[]): ArrayBuffer;
}

export function createChunker(_options: ChunkerOptions): Chunker {
  throw new Error('transfer/chunker: not implemented');
}

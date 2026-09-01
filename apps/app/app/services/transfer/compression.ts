/**
 * Optional compression applied before chunking. Platform-agnostic.
 *
 * Stub.
 */
export type CompressionAlgorithm = 'none' | 'gzip' | 'deflate';

export interface Compressor {
  readonly algorithm: CompressionAlgorithm;
  compress(data: ArrayBuffer): Promise<ArrayBuffer>;
  decompress(data: ArrayBuffer): Promise<ArrayBuffer>;
}

export function createCompressor(
  _algorithm: CompressionAlgorithm,
): Compressor {
  throw new Error('transfer/compression: not implemented');
}

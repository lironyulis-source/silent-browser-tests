// A short silent WAV (8 kHz, mono, 8-bit PCM, every sample at the midpoint 128) as a data: URL.
// Pure: no I/O, no audio device.

/** @param {number} [samples] number of samples (default 4000 = 0.5 s) */
export function silentWavBytes(samples = 4000) {
  const b = Buffer.alloc(44 + samples, 128);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + samples, 4);
  b.write('WAVEfmt ', 8, 'ascii');
  b.writeUInt32LE(16, 16); // fmt chunk size
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(8000, 24); // sample rate
  b.writeUInt32LE(8000, 28); // byte rate
  b.writeUInt16LE(1, 32); // block align
  b.writeUInt16LE(8, 34); // bits per sample
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(samples, 40);
  return b;
}

export function silentWavDataUrl(samples) {
  return 'data:audio/wav;base64,' + silentWavBytes(samples).toString('base64');
}

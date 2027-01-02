// Synthetic PCM16 fixture with a canonical 44-byte WAV header.
function wav(samples = 16000, rate = 16000, channels = 1) {
  const block = channels * 2;
  const bytes = Buffer.alloc(44 + samples * block, 8);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * block, 28);
  bytes.writeUInt16LE(block, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * block, 40);
  return bytes;
}

module.exports = { wav };

export function originalWave(seconds = 1, sampleRate = 16000, bits = 16) {
  const samples = seconds * sampleRate;
  const bytesPerSample = bits / 8;
  const dataBytes = samples * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * bytesPerSample, 28);
  buffer.writeUInt16LE(bytesPerSample, 32);
  buffer.writeUInt16LE(bits, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let sample = 0; sample < samples; sample++) {
    const phase = Math.sin(sample * Math.PI * 440 / sampleRate);
    if (bits === 8) buffer[44 + sample] = Math.round(128 + 9 * phase);
    else buffer.writeInt16LE(Math.round(550 * phase), 44 + sample * 2);
  }
  return buffer;
}

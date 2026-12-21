// Minimal PE headers for verifier fixtures only. These bytes are never executed.
export function fixtureWindowsX64Pe(dll = false) {
  const bytes = Buffer.alloc(512);
  bytes.writeUInt16LE(0x5a4d, 0);
  bytes.writeUInt32LE(128, 0x3c);
  bytes.writeUInt32LE(0x00004550, 128);
  bytes.writeUInt16LE(0x8664, 132);
  bytes.writeUInt16LE(240, 148);
  bytes.writeUInt16LE(dll ? 0x2002 : 0x0002, 150);
  bytes.writeUInt16LE(0x20b, 152);
  return bytes;
}

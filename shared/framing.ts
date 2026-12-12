export const MAX_FRAME = 64 * 1024 * 1024;

export function encodeFrame(obj: unknown): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(obj));
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, body.length, true);
  out.set(body, 4);
  return out;
}

export function createFrameDecoder(onMessage: (msg: unknown) => void): { push(chunk: Uint8Array): void } {
  let buf = new Uint8Array(0);
  const td = new TextDecoder();
  return {
    push(chunk) {
      const merged = new Uint8Array(buf.length + chunk.length);
      merged.set(buf);
      merged.set(chunk, buf.length);
      buf = merged;
      let off = 0;
      while (buf.length - off >= 4) {
        const len = new DataView(buf.buffer, buf.byteOffset + off, 4).getUint32(0, true);
        if (len > MAX_FRAME) throw new Error(`frame too large: ${len} bytes`);
        if (buf.length - off - 4 < len) break;
        const msg = JSON.parse(td.decode(buf.subarray(off + 4, off + 4 + len)));
        off += 4 + len;
        onMessage(msg);
      }
      buf = buf.slice(off);
    },
  };
}

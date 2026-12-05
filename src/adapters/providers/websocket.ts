import { randomBytes } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';

const maxMessage = 16 * 1024 * 1024;

function unmask(payload: Buffer, mask: Buffer): Buffer {
  for (const [index, byte] of payload.entries()) payload[index] = byte ^ (mask[index % 4] ?? 0);
  return payload;
}

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  const size = length < 126 ? 2 : length < 65536 ? 4 : 10;
  const head = Buffer.alloc(size);
  head[0] = 0x80 | opcode;
  head[1] = 0x80 | (size === 2 ? length : size === 4 ? 126 : 127);
  if (size === 4) head.writeUInt16BE(length, 2);
  if (size === 10) head.writeBigUInt64BE(BigInt(length), 2);
  // A client masks every frame it sends (RFC 6455 5.3).
  const mask = randomBytes(4);
  return Buffer.concat([head, mask, unmask(Buffer.from(payload), mask)]);
}

/**
 * A WebSocket client over a byte stream: `codex app-server proxy` relays its stdio to the Codex
 * daemon's control socket, which speaks WebSocket, not line-delimited JSON. Text messages only;
 * pings are answered and fragments joined. `closed` runs on a refused upgrade, a close frame or a
 * message over the limit.
 */
export function websocket(
  output: Writable,
  input: Readable,
  receive: (text: string) => void,
  closed: (error: Error) => void,
) {
  let buffer = Buffer.alloc(0);
  let open = false;
  let done = false;
  let fragments: Buffer[] = [];
  let fragmentBytes = 0;
  let seen = Date.now();
  let pongs = 0;
  const waiting: Buffer[] = [];
  const write = (opcode: number, payload: Buffer) => {
    if (done) return;
    const bytes = frame(opcode, payload);
    if (open) output.write(bytes);
    else waiting.push(bytes);
  };
  const close = (error: Error) => {
    if (done) return;
    done = true;
    closed(error);
  };
  output.write(
    `GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
  );
  input.on('data', (chunk: unknown) => {
    if (done) return;
    seen = Date.now();
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))]);
    if (!open) {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) {
        if (buffer.length > 16384)
          close(new Error('Codex shared server sent no WebSocket upgrade'));
        return;
      }
      if (!/^HTTP\/1\.1 101 /.test(buffer.subarray(0, end).toString('latin1'))) {
        close(new Error('Codex shared server refused the WebSocket upgrade'));
        return;
      }
      buffer = buffer.subarray(end + 4);
      open = true;
      for (const bytes of waiting.splice(0)) output.write(bytes);
    }
    while (buffer.length >= 2 && !done) {
      const first = buffer[0] ?? 0;
      const second = buffer[1] ?? 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        const long = buffer.readBigUInt64BE(2);
        length = long > BigInt(maxMessage) ? maxMessage + 1 : Number(long);
        offset = 10;
      }
      if (length > maxMessage) {
        close(new Error('Codex message exceeded size limit'));
        return;
      }
      const mask = second & 0x80 ? buffer.subarray(offset, offset + 4) : null;
      if (mask) offset += 4;
      if (buffer.length < offset + length) return;
      const copy = Buffer.from(buffer.subarray(offset, offset + length));
      const payload = mask ? unmask(copy, mask) : copy;
      buffer = buffer.subarray(offset + length);
      const opcode = first & 0x0f;
      if (opcode === 9) write(10, payload);
      else if (opcode === 10) pongs++;
      else if (opcode === 8) close(new Error('Codex shared server closed the connection'));
      else if (opcode <= 2) {
        fragmentBytes += payload.length;
        if (fragmentBytes > maxMessage) {
          close(new Error('Codex message exceeded size limit'));
          return;
        }
        fragments.push(payload);
        if (first & 0x80) {
          const text = Buffer.concat(fragments).toString('utf8');
          fragments = [];
          fragmentBytes = 0;
          receive(text);
        }
      }
    }
  });
  return {
    send: (text: string) => write(1, Buffer.from(text, 'utf8')),
    ping: () => write(9, Buffer.alloc(0)),
    /** Milliseconds since the last bytes arrived; a ping's pong counts. */
    idle: () => Date.now() - seen,
    /** Whether the server has answered a ping, so its silence can mean it is gone. */
    answersPings: () => pongs > 0,
  };
}

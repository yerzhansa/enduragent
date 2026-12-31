import { describe, expect, it } from "vitest";
import type {
  ClockPort,
  CryptoPort,
  DirEntry,
  FileStat,
  FileSystemPort,
  HttpPort,
  HttpRequest,
  HttpResponse,
} from "../src/ports/index.js";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

class FakeFileSystem implements FileSystemPort {
  private readonly files = new Map<string, Uint8Array>();
  private readonly dirs = new Set<string>();

  async readFile(path: string): Promise<Uint8Array> {
    const data = this.files.get(path);
    if (!data) throw new Error(`no such file: ${path}`);
    return data;
  }
  async readTextFile(path: string): Promise<string> {
    return utf8Decoder.decode(await this.readFile(path));
  }
  async writeFile(path: string, data: Uint8Array | string): Promise<void> {
    this.files.set(path, typeof data === "string" ? utf8Encoder.encode(data) : data);
  }
  async rename(from: string, to: string): Promise<void> {
    this.files.set(to, await this.readFile(from));
    this.files.delete(from);
  }
  async mkdir(path: string): Promise<void> {
    this.dirs.add(path);
  }
  async list(path: string): Promise<readonly DirEntry[]> {
    return [...this.files.keys()]
      .filter((p) => p.startsWith(`${path}/`))
      .map((p) => ({ name: p.slice(path.length + 1), kind: "file" as const }));
  }
  async stat(path: string): Promise<FileStat | undefined> {
    const data = this.files.get(path);
    if (data) return { kind: "file", size: data.byteLength, mtimeMs: 0 };
    if (this.dirs.has(path)) return { kind: "directory", size: 0, mtimeMs: 0 };
    return undefined;
  }
}

class FakeClock implements ClockPort {
  private mono = 0;
  constructor(private readonly epochMs: number) {}
  now(): number {
    return this.epochMs;
  }
  monotonicNow(): number {
    this.mono += 1;
    return this.mono;
  }
}

class StubCrypto implements CryptoPort {
  async sha256(): Promise<Uint8Array> {
    return new Uint8Array(32);
  }
  async randomBytes(length: number): Promise<Uint8Array> {
    return new Uint8Array(length);
  }
  async pbkdf2(): Promise<Uint8Array> {
    return new Uint8Array(32);
  }
  async aesGcmEncrypt(): Promise<Uint8Array> {
    return new Uint8Array(0);
  }
  async aesGcmDecrypt(): Promise<Uint8Array> {
    return new Uint8Array(0);
  }
}

class StubHttp implements HttpPort {
  async fetch(request: HttpRequest): Promise<HttpResponse> {
    return {
      status: 200,
      headers: { "x-echo": request.method },
      body: utf8Encoder.encode(request.url),
    };
  }
}

describe("kernel ports", () => {
  it("FileSystemPort round-trips text and resolves undefined for an absent path", async () => {
    const fs: FileSystemPort = new FakeFileSystem();
    await fs.mkdir("/store");
    await fs.writeFile("/store/a.txt", "hello");
    expect(await fs.readTextFile("/store/a.txt")).toBe("hello");
    expect(await fs.stat("/store/missing")).toBeUndefined();
    expect((await fs.list("/store")).map((e) => e.name)).toContain("a.txt");
  });

  it("ClockPort exposes wall-clock and a monotonic counter", () => {
    const clock: ClockPort = new FakeClock(1_700_000_000_000);
    expect(clock.now()).toBe(1_700_000_000_000);
    const first = clock.monotonicNow();
    const second = clock.monotonicNow();
    expect(first).toBeLessThan(second);
  });

  it("CryptoPort and HttpPort are implementable with the WebCrypto-subset / fetch-shaped surface", async () => {
    const crypto: CryptoPort = new StubCrypto();
    expect((await crypto.sha256(new Uint8Array([1, 2, 3]))).byteLength).toBe(32);
    expect((await crypto.randomBytes(12)).byteLength).toBe(12);
    const http: HttpPort = new StubHttp();
    const res = await http.fetch({ method: "GET", url: "http://127.0.0.1/healthz" });
    expect(res.status).toBe(200);
    expect(res.headers["x-echo"]).toBe("GET");
    expect(utf8Decoder.decode(res.body)).toBe("http://127.0.0.1/healthz");
  });
});

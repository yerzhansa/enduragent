import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ASAR_BUNDLED_CATALOG_ENTRY,
  writeBundledCatalogArtifact,
} from "./bundled-model-catalog-artifact.js";
import {
  assertArtifactMatchesGroup,
  extractBundledCatalog,
  normalizeAsarEntryPath,
} from "./extract-bundled-model-catalog.js";
import { jsonBytes, sha256 } from "./model-catalog-bytes.js";
import type { ModelCatalogPublicationFile } from "./model-catalog-publication.js";
import {
  CatalogDigestSchema,
  createMemoryReleasePinStore,
  MATERIALIZED_MODEL_CATALOG_SEED_PATH,
  materializeReleaseCatalog,
  prepareReleaseGroup,
  type PreparedRelease,
} from "./model-catalog-release-pin.js";
import { packAsar, writeWindowsUnpackedCatalog } from "./windows-unpacked-catalog-fixture.js";

const nextWriteFile = vi.hoisted((): { failure: Error | undefined } => ({ failure: undefined }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: async (...args: Parameters<typeof actual.writeFile>) => {
      const failure = nextWriteFile.failure;
      nextWriteFile.failure = undefined;
      if (failure !== undefined) throw failure;
      return actual.writeFile(...args);
    },
  };
});

const SOURCE_COMMIT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ACQUIRED_AT = "1998-09-14T10:00:00.000Z";
const SEED_ESTABLISHED_AT = "1998-01-01T00:00:00.000Z";
const VERIFIED_AT = "1998-09-14T08:00:00.000Z";
const TRACKED_SEED = fileURLToPath(
  new URL("../packages/core/src/model-catalog-seed.generated.ts", import.meta.url),
);
const OTHER_DIGEST = CatalogDigestSchema.parse("ab".repeat(32));

function publicationFile(modelId: string): ModelCatalogPublicationFile {
  return {
    catalog: {
      schemaVersion: 1,
      providers: [
        {
          providerId: "openai",
          label: "Synthetic provider",
          order: 0,
          recommendedModelId: modelId,
          models: [
            {
              modelId,
              label: "Synthetic model",
              order: 0,
              compatibilityProfile: "openai-ai-sdk-v1",
              contextWindow: { kind: "known", tokens: 100_000 },
              imageInput: "supported",
              pricing: {
                kind: "token-rates",
                inputUsdPerMillion: 1,
                outputUsdPerMillion: 2,
                cacheReadUsdPerMillion: 0.5,
                cacheWriteUsdPerMillion: 1.5,
              },
            },
          ],
        },
      ],
    },
    evidence: [
      {
        providerId: "openai",
        modelId,
        connections: [
          {
            connectionId: "api-key",
            textCall: { verifiedAt: VERIFIED_AT, reference: "record:text-call" },
            toolCall: { verifiedAt: VERIFIED_AT, reference: "record:tool-call" },
            imageCall: { verifiedAt: VERIFIED_AT, reference: "record:image-call" },
          },
        ],
        limitsSource: "https://example.com/models/synthetic/limits",
        pricingSource: "https://example.com/models/synthetic/pricing",
      },
    ],
  };
}

function seedSnapshot(modelId = "synthetic-seed") {
  return {
    schemaVersion: 1 as const,
    revision: 1,
    provenance: { kind: "bundled-seed" as const, establishedAt: SEED_ESTABLISHED_AT },
    providers: publicationFile(modelId).catalog.providers,
  };
}

function generatorWrapper(snapshot: unknown): string {
  return `export const GENERATED_MODEL_CATALOG_SEED = ${JSON.stringify(snapshot, null, 2)} as const;\n`;
}

describe("materialize and bundled catalog extract", () => {
  const trackedBefore = readFileSync(TRACKED_SEED);
  const workspaceRoot = mkdtempSync(join(tmpdir(), "catalog-materialize-"));
  const artifactRoot = mkdtempSync(join(tmpdir(), "catalog-artifacts-"));
  let prepared: PreparedRelease;
  let sealedBytes: Uint8Array;
  let asarPath: string;

  beforeAll(async () => {
    const materializedPath = resolve(join(workspaceRoot, MATERIALIZED_MODEL_CATALOG_SEED_PATH));
    if (materializedPath === resolve(TRACKED_SEED)) {
      throw new Error("test setup would dirty the tracked seed");
    }
    prepared = await prepareReleaseGroup({
      sourceCommit: SOURCE_COMMIT,
      store: createMemoryReleasePinStore(),
      acquisitionTime: ACQUIRED_AT,
      seed: seedSnapshot(),
    });
    await materializeReleaseCatalog({ prepared, workspaceRoot });
    sealedBytes = jsonBytes(prepared.snapshot);
    const asarSource = join(artifactRoot, "asar-src");
    writeBundledCatalogArtifact(
      join(asarSource, "node_modules/@enduragent/core/dist"),
      prepared.snapshot,
    );
    asarPath = join(artifactRoot, "app.asar");
    await packAsar(asarSource, asarPath);
  });

  afterAll(() => {
    rmSync(workspaceRoot, { force: true, recursive: true });
    rmSync(artifactRoot, { force: true, recursive: true });
    expect(readFileSync(TRACKED_SEED).equals(trackedBefore)).toBe(true);
  });

  it("materialize writes the generator wrapper; read-back digest equals pin; second materialize is idempotent", async () => {
    const path = join(workspaceRoot, MATERIALIZED_MODEL_CATALOG_SEED_PATH);
    const first = readFileSync(path, "utf8");
    expect(first).toBe(generatorWrapper(prepared.snapshot));
    const firstDigest = CatalogDigestSchema.parse((await sha256(jsonBytes(prepared.snapshot))).hex);
    expect(firstDigest).toBe(prepared.record.digest);
    const before = statSync(path);
    const second = await materializeReleaseCatalog({ prepared, workspaceRoot });
    expect(second.digest).toBe(prepared.record.digest);
    expect(second.revision).toBe(prepared.record.revision);
    expect(readFileSync(path, "utf8")).toBe(first);
    expect(statSync(path).mtimeMs).toBe(before.mtimeMs);
  });

  it("materialize keeps the write error when the temporary seed cannot be removed", async () => {
    const root = mkdtempSync(join(tmpdir(), "catalog-materialize-blocked-"));
    try {
      mkdirSync(`${join(root, MATERIALIZED_MODEL_CATALOG_SEED_PATH)}.tmp`, { recursive: true });
      await expect(
        materializeReleaseCatalog({ prepared, workspaceRoot: root }),
      ).rejects.toMatchObject({
        code: "EISDIR",
        syscall: "open",
        cause: expect.objectContaining({ code: "ERR_FS_EISDIR" }),
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("materialize reports both failures when the write error already has a cause", async () => {
    const root = mkdtempSync(join(tmpdir(), "catalog-materialize-blocked-"));
    const writeCause = new Error("synthetic write cause");
    const writeFailure = new Error("synthetic write failure", { cause: writeCause });
    try {
      mkdirSync(`${join(root, MATERIALIZED_MODEL_CATALOG_SEED_PATH)}.tmp`, { recursive: true });
      nextWriteFile.failure = writeFailure;
      const rejection = materializeReleaseCatalog({ prepared, workspaceRoot: root });
      await expect(rejection).rejects.toBeInstanceOf(AggregateError);
      await expect(rejection).rejects.toHaveProperty("errors", [
        writeFailure,
        expect.objectContaining({ code: "ERR_FS_EISDIR" }),
      ]);
      expect(writeFailure.cause).toBe(writeCause);
    } finally {
      nextWriteFile.failure = undefined;
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("materialize does not change the git-tracked seed", () => {
    expect(readFileSync(TRACKED_SEED).equals(trackedBefore)).toBe(true);
    expect(resolve(join(workspaceRoot, MATERIALIZED_MODEL_CATALOG_SEED_PATH))).not.toBe(
      resolve(TRACKED_SEED),
    );
  });

  it("macOS zip with Enduragent.app asar extracts the same digest from core dist", async () => {
    const appRoot = join(artifactRoot, "macos");
    mkdirSync(join(appRoot, "Enduragent.app/Contents/Resources"), { recursive: true });
    writeFileSync(
      join(appRoot, "Enduragent.app/Contents/Resources/app.asar"),
      readFileSync(asarPath),
    );
    const zipPath = join(artifactRoot, "Enduragent-mac.zip");
    execFileSync("zip", ["-q", "-r", zipPath, "Enduragent.app"], { cwd: appRoot });
    const extracted = await extractBundledCatalog({ kind: "macos-zip", path: zipPath });
    expect(extracted.digest).toBe(prepared.record.digest);
    expect(extracted.revision).toBe(prepared.record.revision);
    assertArtifactMatchesGroup(extracted, prepared.binding);
  });

  it(
    "macOS zip extract streams an asar larger than execFile maxBuffer",
    { timeout: 30_000 },
    async () => {
      const previousUnzipMaxBuffer = 32 * 1024 * 1024;
      const macosAsarEntry = "Enduragent.app/Contents/Resources/app.asar";
      const largeRoot = mkdtempSync(join(tmpdir(), "catalog-macos-large-"));
      try {
        const asarSource = join(largeRoot, "asar-src");
        writeBundledCatalogArtifact(
          join(asarSource, "node_modules/@enduragent/core/dist"),
          prepared.snapshot,
        );
        writeFileSync(join(asarSource, "padding.bin"), Buffer.alloc(previousUnzipMaxBuffer + 1));
        const largeAsar = join(largeRoot, "app.asar");
        await packAsar(asarSource, largeAsar);
        expect(statSync(largeAsar).size).toBeGreaterThan(previousUnzipMaxBuffer);

        const appRoot = join(largeRoot, "macos");
        mkdirSync(join(appRoot, "Enduragent.app/Contents/Resources"), { recursive: true });
        writeFileSync(join(appRoot, macosAsarEntry), readFileSync(largeAsar));
        const zipPath = join(largeRoot, "Enduragent-mac-large.zip");
        execFileSync("zip", ["-q", "-r", zipPath, "Enduragent.app"], { cwd: appRoot });

        expect(() =>
          execFileSync("unzip", ["-p", zipPath, macosAsarEntry], {
            encoding: "buffer",
            maxBuffer: previousUnzipMaxBuffer,
          }),
        ).toThrow(/stdout maxBuffer length exceeded|ENOBUFS/);

        const extracted = await extractBundledCatalog({ kind: "macos-zip", path: zipPath });
        expect(extracted.digest).toBe(prepared.record.digest);
        expect(extracted.revision).toBe(prepared.record.revision);
        assertArtifactMatchesGroup(extracted, prepared.binding);
      } finally {
        rmSync(largeRoot, { force: true, recursive: true });
      }
    },
  );

  it("windows-unpacked resources/app.asar extracts the same digest", async () => {
    const unpacked = join(artifactRoot, "windows-unpacked");
    mkdirSync(join(unpacked, "resources"), { recursive: true });
    writeFileSync(join(unpacked, "resources/app.asar"), readFileSync(asarPath));
    const extracted = await extractBundledCatalog({ kind: "windows-unpacked", path: unpacked });
    expect(extracted.digest).toBe(prepared.record.digest);
    expect(extracted.revision).toBe(prepared.record.revision);
    assertArtifactMatchesGroup(extracted, prepared.binding);
  });

  it("normalizes ASAR catalog entry paths to platform separators for Windows lookups", () => {
    expect(normalizeAsarEntryPath(ASAR_BUNDLED_CATALOG_ENTRY, "\\")).toBe(
      "node_modules\\@enduragent\\core\\dist\\bundled-model-catalog.json",
    );
    expect(normalizeAsarEntryPath(ASAR_BUNDLED_CATALOG_ENTRY, "/")).toBe(
      "node_modules/@enduragent/core/dist/bundled-model-catalog.json",
    );
  });

  it("assertArtifactMatchesGroup throws on revision mismatch and digest mismatch", async () => {
    const path = await writeWindowsUnpackedCatalog(join(artifactRoot, "assert-match"), {
      [ASAR_BUNDLED_CATALOG_ENTRY]: sealedBytes,
    });
    const extracted = await extractBundledCatalog({ kind: "windows-unpacked", path });
    try {
      assertArtifactMatchesGroup(extracted, {
        ...prepared.binding,
        revision: prepared.binding.revision + 1,
      });
      throw new Error("expected revision mismatch");
    } catch (error) {
      expect(error).toMatchObject({
        name: "BundledCatalogExtractError",
        code: "mismatch",
        message: "artifact revision does not match the release group",
      });
    }
    try {
      assertArtifactMatchesGroup(extracted, { ...prepared.binding, digest: OTHER_DIGEST });
      throw new Error("expected digest mismatch");
    } catch (error) {
      expect(error).toMatchObject({
        name: "BundledCatalogExtractError",
        code: "mismatch",
        message: "artifact digest does not match the release group",
      });
    }
  });

  it("unreadable artifact (missing, invalid JSON, non-catalog JSON) fails; JavaScript is ignored", async () => {
    const coreDist = "node_modules/@enduragent/core/dist";
    const empty = await writeWindowsUnpackedCatalog(join(artifactRoot, "empty-catalog"), {
      [`${coreDist}/index.js`]:
        "export const GENERATED_MODEL_CATALOG_SEED = { revision: 1 };\n",
    });
    const invalid = await writeWindowsUnpackedCatalog(join(artifactRoot, "invalid-catalog"), {
      [ASAR_BUNDLED_CATALOG_ENTRY]: "not-json",
    });
    const other = await writeWindowsUnpackedCatalog(join(artifactRoot, "other-json"), {
      [ASAR_BUNDLED_CATALOG_ENTRY]: `${JSON.stringify({ revision: 2 }, null, 2)}\n`,
    });
    for (const path of [empty, invalid, other]) {
      await expect(extractBundledCatalog({ kind: "windows-unpacked", path })).rejects.toMatchObject(
        { name: "BundledCatalogExtractError", code: "unreadable" },
      );
    }

    const extracted = await extractBundledCatalog({
      kind: "windows-unpacked",
      path: await writeWindowsUnpackedCatalog(join(artifactRoot, "js-mismatch"), {
        [ASAR_BUNDLED_CATALOG_ENTRY]: sealedBytes,
        [`${coreDist}/index.js`]: `var GENERATED_MODEL_CATALOG_SEED = ${JSON.stringify(seedSnapshot("synthetic-b"))};\n`,
      }),
    });
    expect(extracted.digest).toBe(prepared.record.digest);
    expect(extracted.revision).toBe(prepared.record.revision);
  });
});

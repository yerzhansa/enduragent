import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  COACH_TIMELINE_FIXTURE_DIR,
  listHomeFiles,
  type FixtureGolden,
  type FixtureSeed,
} from "../../../../tools/build-coach-timeline-fixtures.js";

export const COACH_TIMELINE_FIXTURE_NAMES = [
  "three-conversations",
  "deleted-past-chat-windows",
  "never-reset",
] as const;
export type CoachTimelineFixtureName = (typeof COACH_TIMELINE_FIXTURE_NAMES)[number];

export interface CopiedFixtureHome {
  readonly root: string;
  readonly home: string;
  readonly seed: FixtureSeed;
  readonly golden: FixtureGolden;
}

export function copyFixtureHome(name: CoachTimelineFixtureName): CopiedFixtureHome {
  const source = join(COACH_TIMELINE_FIXTURE_DIR, name);
  const root = mkdtempSync(join(tmpdir(), `coach-timeline-${name}-`));
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  for (const [relative, bytes] of listHomeFiles(join(source, "home"))) {
    const parts = relative.split("/");
    let directory = home;
    for (const part of parts.slice(0, -1)) {
      directory = join(directory, part);
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      chmodSync(directory, 0o700);
    }
    const target = join(home, relative);
    writeFileSync(target, bytes, { mode: 0o600 });
    chmodSync(target, 0o600);
  }
  return {
    root,
    home,
    seed: JSON.parse(readFileSync(join(source, "seed.json"), "utf8")) as FixtureSeed,
    golden: JSON.parse(readFileSync(join(source, "golden.json"), "utf8")) as FixtureGolden,
  };
}

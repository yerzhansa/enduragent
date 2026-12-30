import { homedir } from "node:os";
import { resolve, join } from "node:path";

import { bundledAcceptedCatalog, loadConfig, resolveConfigSecrets, CoachAgent, USAGE_LEDGER_FILE } from "@enduragent/core";
import { expandTilde } from "../packages/core/src/coach-home.js";
import { cyclingSport } from "@enduragent/sport-cycling";
import { realCoachFolderOf } from "./real-coach-folder.js";

const HAIKU = "claude-haiku-4-5-20251001";

const rawHome = process.env.CYCLING_COACH_HOME;
if (rawHome === undefined || rawHome.trim() === "") {
  console.error(
    "REFUSING TO RUN: CYCLING_COACH_HOME is not set.\n" +
      "This tool writes synthetic turns and must target an isolated dir.\n" +
      "For codex, first copy auth-profiles.json from your real data dir into it.\n" +
      "Set CYCLING_COACH_HOME to a throwaway absolute path, e.g.:\n" +
      "  CYCLING_COACH_HOME=$(mktemp -d) pnpm exec tsx --env-file=.env tools/seed-usage-ledger.ts",
  );
  process.exit(1);
}
const isolatedHome = resolve(expandTilde(rawHome.trim()));
const realFolder = realCoachFolderOf(isolatedHome, homedir());
if (realFolder !== undefined) {
  console.error(
    `REFUSING TO RUN: CYCLING_COACH_HOME (${isolatedHome}) is in the real data dir ${realFolder}.\n` +
      "This tool writes made-up chats and can replace a saved plan. Point it at a throwaway dir instead.",
  );
  process.exit(1);
}

const MESSAGES = [
  "Hey coach, did 90 minutes endurance this morning, legs felt good.",
  "What should tomorrow look like if I want to keep building base?",
  "I'm a bit sore in the quads, normal?",
  "My FTP is 247W. Is that something I should retest soon?",
  "Slept badly last night, only 5 hours. Should I still ride hard today?",
  "Planning a 4-hour gravel ride Saturday — how do I fuel it?",
  "Felt flat on the bike all week. Overtraining or just life?",
  "Quick one: zone 2 power range for me?",
];

async function main(): Promise<void> {
  const loaded = loadConfig();
  if (loaded.llm.provider === "anthropic" && !process.env.LLM_MODEL) {
    loaded.llm.model = HAIKU;
    if (!process.env.LLM_FLUSH_MODEL) loaded.llm.flushModel = HAIKU;
  }
  const config = await resolveConfigSecrets(loaded);

  if (resolve(config.dataDir) !== isolatedHome) {
    console.error(
      `REFUSING TO RUN: resolved config.dataDir (${config.dataDir}) != isolated home (${isolatedHome}).\n` +
        "loadConfig did not honor CYCLING_COACH_HOME as expected — aborting to avoid touching the real ledger.\n" +
        "Pass an ABSOLUTE path (mktemp -d gives one).",
    );
    process.exit(1);
  }
  if (config.llm.provider !== "openai-codex" && !config.llm.apiKey) {
    console.error(
      `No API key for provider '${config.llm.provider}'. Set the provider's key in .env, ` +
        "or use the codex auth profile. Aborting.",
    );
    process.exit(1);
  }
  console.log(`Provider: ${config.llm.provider}  model: ${config.llm.model}`);

  const agent = new CoachAgent(cyclingSport, config, { catalog: bundledAcceptedCatalog() });
  const chatId = "seed-smoke";

  console.log(`Seeding ${MESSAGES.length} Haiku turns into ${config.dataDir} ...`);
  for (let i = 0; i < MESSAGES.length; i++) {
    const msg = MESSAGES[i];
    process.stdout.write(`  [${i + 1}/${MESSAGES.length}] `);
    try {
      const reply = await agent.chat({ chatId, message: msg });
      console.log(`ok (${reply.text.length} chars)`);
    } catch (err) {
      console.log(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const ledgerPath = join(config.dataDir, USAGE_LEDGER_FILE);
  console.log("\nDone. Isolated ledger written to:");
  console.log(`  ${ledgerPath}`);
  console.log(
    "\nCAVEAT: back-to-back turns share a warm prompt cache (~5-min TTL), so the\n" +
      "cache-read ratio here is inflated vs real spaced usage. Smoke-test, not a baseline.\n" +
      `Summarize it with: pnpm usage:baseline --data-dir ${config.dataDir}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

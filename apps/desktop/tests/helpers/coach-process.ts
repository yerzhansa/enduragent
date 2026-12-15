import { expect, type ElectronApplication } from "@playwright/test";

function coachPid(application: ElectronApplication): Promise<number | undefined> {
  return application.evaluate(
    ({ app }) =>
      app
        .getAppMetrics()
        .find((metric) => metric.type === "Utility" && metric.name === "enduragent serve")?.pid,
  );
}

export async function killCoach(application: ElectronApplication): Promise<number> {
  const pid = await coachPid(application);
  if (pid === undefined) throw new Error("The coach process is not running.");
  process.kill(pid, "SIGKILL");
  return pid;
}

export async function waitForNewCoach(
  application: ElectronApplication,
  previous: number,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const pid = await coachPid(application);
        return pid !== undefined && pid !== previous;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

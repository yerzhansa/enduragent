import { describe, expect, it } from "vitest";
import { renderBoards, type BoardBrowser, type BoardJob, type BoardPage } from "./render-boards.ts";

interface FakePage {
  readonly viewports: { width: number; height: number }[];
  readonly shots: string[];
  closed: boolean;
}

function fakeBrowser(): { browser: BoardBrowser; pages: FakePage[] } {
  const pages: FakePage[] = [];
  const browser: BoardBrowser = {
    async newPage() {
      const fake: FakePage = { viewports: [], shots: [], closed: false };
      pages.push(fake);
      const page: BoardPage = {
        async setViewportSize(size) {
          fake.viewports.push(size);
        },
        async setContent() {},
        async screenshot({ path }) {
          fake.shots.push(path);
        },
        async evaluate<R>() {
          return {} as R;
        },
        async close() {
          fake.closed = true;
        },
      };
      return page;
    },
  };
  return { browser, pages };
}

function job(pngPath: string, width: number, height: number): BoardJob {
  return { html: "<p>board</p>", width, height, fullPage: true, pngPath };
}

describe("renderBoards", () => {
  it("paints each board on a fresh page, so a smaller board after a large one is not tiled", async () => {
    const { browser, pages } = fakeBrowser();

    await renderBoards(browser, [job("D06.png", 1600, 1431), job("N01.png", 760, 600)], {});

    expect(pages).toEqual([
      { viewports: [{ width: 1600, height: 1431 }], shots: ["D06.png"], closed: true },
      { viewports: [{ width: 760, height: 600 }], shots: ["N01.png"], closed: true },
    ]);
  });
});

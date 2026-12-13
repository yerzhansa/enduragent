export const ACCOUNT = "i424242";

export function fakeIntervals(options: {
  readonly stopsDuplicates: boolean;
  readonly deletes?: boolean | "hides";
  readonly secondWrite?: "refused" | "late";
  readonly drifts?: boolean;
  readonly onWrite?: (writes: number) => void;
  readonly saves?: (event: Record<string, unknown>) => Record<string, unknown>;
}) {
  const events = new Map<number, Record<string, unknown>>();
  const writtenAs = new Map<unknown, number>();
  const late: (() => unknown)[] = [];
  const hidden = new Map<number, Record<string, unknown> | undefined>();
  const requests: string[] = [];
  let nextId = 1;
  let writes = 0;
  let onTheirWay = 0;
  let mostAtOnce = 0;
  let secondIsHere = (): void => undefined;
  const second = new Promise<void>((resolve) => (secondIsHere = resolve));
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const save = (id: number, body: Record<string, unknown>) => {
    const event = { ...body, id, athlete_id: ACCOUNT, icu_training_load: 38, workout_doc: {} };
    events.set(id, options.saves?.(event) ?? event);
    return events.get(id);
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
    if (request.method === "POST") {
      const body = (await request.json()) as Record<string, unknown>;
      const isSecond = ++writes % 2 === 0;
      options.onWrite?.(writes);
      onTheirWay += 1;
      mostAtOnce = Math.max(mostAtOnce, onTheirWay);
      if (writes === 3) await second;
      if (writes === 4) secondIsHere();
      onTheirWay -= 1;
      const same =
        options.stopsDuplicates && url.searchParams.get("upsertOnUid") === "true"
          ? writtenAs.get(body.uid)
          : undefined;
      const arrive = () => {
        const id = same ?? nextId++;
        writtenAs.set(body.uid, id);
        return save(id, body);
      };
      if (isSecond && options.secondWrite === "refused") return json({}, 403);
      if (isSecond && options.secondWrite === "late") {
        late.push(arrive);
        throw new TypeError("The answer was lost.");
      }
      return json(arrive());
    }
    if (request.method === "PUT") {
      const id = Number(url.pathname.split("/").at(-1));
      return json(save(id, { ...events.get(id), ...((await request.json()) as object) }));
    }
    if (request.method === "DELETE") {
      const id = Number(url.pathname.split("/").at(-1));
      const event = events.get(id);
      if (options.deletes !== false) events.delete(id);
      if (options.deletes === "hides") hidden.set(id, event);
      return json({});
    }
    const id = Number(url.pathname.split("/").at(-1));
    if (Number.isNaN(id)) return json([...events.values()]);
    const one = events.get(id) ?? hidden.get(id);
    if (one === undefined) return json({}, 404);
    return json(options.drifts ? { ...one, icu_training_load: requests.length } : one);
  };
  const deliverLate = () => late.forEach((arrive) => arrive());
  return { events, fetch, requests, deliverLate, mostAtOnce: () => mostAtOnce };
}

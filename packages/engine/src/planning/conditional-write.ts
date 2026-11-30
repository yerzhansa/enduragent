export type ConditionalWriteResult<Current, Written> =
  | { readonly kind: "written"; readonly written: Written }
  | { readonly kind: "unchanged"; readonly current: Current }
  | { readonly kind: "changed"; readonly current: Current }
  | { readonly kind: "read-failed"; readonly error: unknown }
  | { readonly kind: "write-failed"; readonly current: Current; readonly error: unknown };

export interface ConditionalWrite<Current, Written> {
  read(): Promise<Current>;
  stillAsSeen(current: Current): boolean;
  alreadyWritten(current: Current): boolean;
  write(current: Current): Promise<Written>;
}

export async function writeIfUnchanged<Current, Written>(
  request: ConditionalWrite<Current, Written>,
): Promise<ConditionalWriteResult<Current, Written>> {
  let current: Current;
  try {
    current = await request.read();
  } catch (error) {
    return { kind: "read-failed", error };
  }
  if (request.alreadyWritten(current)) return { kind: "unchanged", current };
  if (!request.stillAsSeen(current)) return { kind: "changed", current };
  try {
    return { kind: "written", written: await request.write(current) };
  } catch (error) {
    return { kind: "write-failed", current, error };
  }
}

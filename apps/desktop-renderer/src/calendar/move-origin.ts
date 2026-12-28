export type MoveHow = "drag" | "button";

let how: MoveHow | null = null;

export function startMoveBy(next: MoveHow, start: () => void): void {
  how = next;
  try {
    start();
  } finally {
    how = null;
  }
}

export function moveStartedBy(): MoveHow | null {
  return how;
}

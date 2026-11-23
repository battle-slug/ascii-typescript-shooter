// requestPointerLock, exitPointerLock and movementX in a comment are fine.
export function lock(stage: HTMLElement): void {
  void stage.requestPointerLock({ unadjustedMovement: true });
  document.exitPointerLock();
  if (document.pointerLockElement === stage) return;
  document.addEventListener('pointerlockchange', () => {});
  document.onpointerlockerror = null;
  document.addEventListener('mousemove', (e) => e.movementX + e.movementY);
}

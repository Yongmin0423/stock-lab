/**
 * 1회성 시드 확인을 함수 인스턴스당 한 번만 한다.
 * - 확인(`exists`)이 참이거나 시드(`seed`)가 끝나면 이후 호출은 DB를 건드리지 않는다.
 * - 동시에 여러 요청이 와도 확인은 한 번만 한다.
 * - 실패는 기억하지 않는다 (다음 호출이 다시 시도).
 */
export function createSeedOnce({ exists, seed }: { exists: () => Promise<boolean>; seed: () => Promise<void> }) {
  let done = false;
  let pending: Promise<void> | null = null;

  return async function ensure(): Promise<void> {
    if (done) return;
    pending ??= (async () => {
      if (!(await exists())) await seed();
      done = true;
    })().finally(() => {
      pending = null;
    });
    await pending;
  };
}

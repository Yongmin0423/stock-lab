/**
 * 서버 렌더링 단계별 소요 시간 기록.
 * 실행 순서는 바꾸지 않고, 감싼 작업의 시간만 잰 뒤 한 줄 로그로 남긴다 (Vercel 함수 로그에서 확인).
 * 로그에는 단계 이름·밀리초·개수만 남기고 사용자 데이터는 넣지 않는다.
 */
export interface StepTimer {
  step<T>(label: string, fn: () => Promise<T>): Promise<T>;
  note(key: string, value: string | number | boolean): void;
  summary(): string;
  log(): void;
}

export function createStepTimer(
  name: string,
  now: () => number = () => performance.now(),
  write: (line: string) => void = (line) => console.log(line),
): StepTimer {
  const started = now();
  const parts: string[] = [];

  return {
    async step(label, fn) {
      const t0 = now();
      try {
        return await fn();
      } finally {
        parts.push(`${label}=${Math.round(now() - t0)}ms`);
      }
    },
    note(key, value) {
      parts.push(`${key}=${value}`);
    },
    summary() {
      return `[timing] ${name} total=${Math.round(now() - started)}ms ${parts.join(" ")}`.trim();
    },
    log() {
      write(this.summary());
    },
  };
}

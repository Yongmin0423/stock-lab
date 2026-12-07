/**
 * 만료 시각이 있는 토큰을 함수 인스턴스 메모리에 보관한다.
 * - 유효하면 저장소(DB)를 다시 읽지 않는다. 같은 렌더링 안에서 KIS 호출마다 하던 토큰 DB 조회를 없앤다.
 * - 동시에 여러 호출이 와도 로드는 한 번만 한다.
 * - 로드 실패는 기억하지 않는다 (다음 호출이 다시 시도).
 */
export interface ExpiringToken {
  token: string;
  expiresAt: Date;
}

export function createTokenMemo(
  load: () => Promise<ExpiringToken>,
  { marginMs = 10 * 60 * 1000, now = Date.now }: { marginMs?: number; now?: () => number } = {},
) {
  let current: ExpiringToken | null = null;
  let pending: Promise<ExpiringToken> | null = null;

  return async function get(): Promise<string> {
    if (current && current.expiresAt.getTime() - now() > marginMs) return current.token;
    pending ??= load().finally(() => {
      pending = null;
    });
    current = await pending;
    return current.token;
  };
}

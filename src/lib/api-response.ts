/**
 * 클라이언트에서 내부 API 응답을 읽는다.
 * Vercel이 함수 시간 초과·강제 종료 시 돌려주는 텍스트 오류 페이지("An error occurred…")를
 * JSON으로 파싱하다 실패하면 원인이 가려지므로, 상태 코드를 담은 오류로 바꾼다.
 */
export async function readApiJson<T>(res: Response, fallbackMessage: string): Promise<T> {
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    const hint = res.status === 504 ? ", 서버 실행 시간 초과" : "";
    throw new Error(`서버 응답 오류 (HTTP ${res.status}${hint})`);
  }
  if (!res.ok) {
    const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : null;
    throw new Error(message ?? `${fallbackMessage} (HTTP ${res.status})`);
  }
  return data as T;
}

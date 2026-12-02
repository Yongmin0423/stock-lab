# AI 공급자 전환(OpenAI → Claude) 이슈와 수정 기록

2026-11 말, 운영 AI 키를 OpenAI에서 Anthropic(Claude)으로 바꾼 뒤 브리핑·발굴에서 연달아 오류가 났다. `src/lib/ai/llm.ts`는 두 공급자를 모두 지원했지만, 실제 운영은 OpenAI 경로로만 해 왔기 때문에 Anthropic 경로에 있던 빈틈이 한꺼번에 드러났다. 이 문서는 문제·원인·수정을 한곳에 모은 것이다. 항목별 상세 검증 내용은 `docs/CHANGELOG.md`에 있다.

## 요약

| # | 날짜 | 증상 | 원인 | 수정 | PR |
|---|---|---|---|---|---|
| 1 | 2026-11-30 | cron 브리핑 `ZodError` (`stock_sections`·`watch_items` Required) | 출력 한도(3000토큰)에서 응답이 잘렸는데 Anthropic 경로는 `stop_reason`을 보지 않음 | 잘린 응답 거부, 브리핑 한도 8000 | #7 |
| 2 | 2026-11-30 | 수동 브리핑 버튼 `Unexpected token 'A', "An error o"... is not valid JSON` | #1로 출력이 길어져 120초 함수 한도 초과(추정), Vercel 텍스트 오류 페이지를 `res.json()`으로 읽음 | `maxDuration` 300, `readApiJson`으로 비JSON 응답 처리 | #8 |
| 3 | 2026-12-02 | 브리핑 `404 not_found_error: model: claude-sonnet-4-5 … retired on 2026-11-30` | 기본 모델이 폐기됨 | Sonnet 5.5 + 구조화 출력으로 이전 | #9 |
| 4 | 2026-12-02 | cron 발굴 `ZodError` (`fit_score` ≤ 5 위반 5건) | #3에서 지원 안 되는 `minimum`·`maximum`을 지우기만 해서 모델이 1~5 범위를 모름 | 좁은 정수 범위는 `enum`, 나머지 제약은 `description`으로 보존 | (이번 PR) |

2번과 4번은 직전 수정이 만든 회귀다. 수정할 때 바뀌는 동작(출력 길이, 스키마에서 빠지는 정보)의 파급을 끝까지 따라가지 않은 판단 오류였다.

## 1. 응답 잘림이 검증 오류로 보임

- **증상**: 브리핑 JSON에 `market_summary`만 있고 뒤쪽 배열이 빠져 Zod 검증에서 실패.
- **원인**
  - OpenAI 경로는 `finish_reason=length`(잘림)를 거부하고, 추론 모델용으로 출력 한도를 최소 12000토큰으로 보정해 왔다.
  - Anthropic 경로에는 둘 다 없었다. 3000토큰에서 잘린 tool 입력이 그대로 Zod까지 갔다(운영 `stop_reason`은 미확인, 추정).
- **수정** (`src/lib/ai/llm.ts`, `src/lib/ai/briefing.ts`)
  - `stop_reason === "max_tokens"`면 모델·종료 사유·출력 토큰 수만 담은 오류로 거부한다(프롬프트·본문은 남기지 않음).
  - 브리핑 `maxTokens` 3000 → 8000.
- **테스트**: `tests/llm-anthropic.test.mjs`

## 2. 시간 초과가 JSON 파싱 오류로 보임

- **증상**: 수동 브리핑 버튼에 의미 없는 JSON 파싱 오류.
- **원인**
  - 1번의 한도 상향으로 생성 시간이 길어져 수동 라우트(`maxDuration=120`)가 시간을 넘긴 것으로 추정(Vercel 로그 미확인).
  - Vercel은 시간 초과 시 `An error occurred…` 텍스트 페이지를 주는데, 버튼이 이를 `res.json()`으로 읽었다.
- **수정**
  - `src/app/api/briefing/route.ts`: `maxDuration` 120 → 300 (cron과 동일).
  - `src/lib/api-response.ts`: `readApiJson`. JSON이 아니면 `서버 응답 오류 (HTTP 504, 서버 실행 시간 초과)`처럼 상태 코드를 보여 준다.
  - `src/components/briefing-generate.tsx`: 안내 문구 "최대 5분".
- **남은 것**: 분석·발굴·노트 등 다른 버튼은 아직 `res.json()`을 직접 쓴다.
- **테스트**: `tests/api-response.test.mjs`

## 3. 폐기된 모델과 강제 도구 호출 거부

- **증상**: 모든 Claude 호출이 404.
- **원인**
  - `smart`·`briefing` 기본 모델 `claude-sonnet-4-5`가 2026-11-30에 폐기됐다.
  - 후속 Sonnet 5.5는 기존 방식(강제 `tool_choice`로 JSON 받기)을 400으로 거부하고, 생각(thinking)이 항상 켜져 있다.
- **수정** (`src/lib/ai/llm.ts` 외 AI 호출 파일)
  - 기본 모델: `smart`·`briefing` = `claude-sonnet-5-5`, `fast` = Haiku 4.5 유지.
  - JSON은 구조화 출력(`output_config.format: json_schema`)으로 받는다. 스키마의 모든 object에 `additionalProperties: false`.
  - 생각 토큰도 출력 한도에 포함되므로 한도를 최소 16000으로 잡는다.
  - effort: `smart`=low(60초 라우트), `briefing`=medium(300초 라우트). Haiku 4.5는 effort를 받지 않으므로 보내지 않는다.
  - 응답이 thinking 블록으로 시작해도 text 블록만 읽는다. `refusal`로 끝난 응답도 거부한다.
  - 안전 분류기 거절 시 서버 대체 실행: `fallbacks: "default"`(beta `server-side-fallback-2026-07-01`).
  - SDK는 API 버전이 바뀌는 1.0.0 직전인 0.137.0까지만 올렸다.
  - 프롬프트의 "submit_X 도구로 제출하라" → "지정된 JSON 형식으로 제출하라".
- **테스트**: `tests/llm-anthropic.test.mjs` (요청 형태 전체)

## 4. 스키마에서 지운 범위 제약

- **증상**: 발굴 결과 5개의 `fit_score`가 모두 5 초과. 브리핑은 정상 저장, 발굴은 Zod에서 막혀 저장되지 않음.
- **원인**
  - 구조화 출력은 `minimum`·`maximum`·`maxItems`·`maxLength` 등을 지원하지 않아서 3번에서 이 키를 스키마에서 지웠다.
  - 발굴 프롬프트에는 "1~5점"이라는 말이 없었다. 범위 정보가 스키마에만 있었으므로, 지우는 순간 모델이 범위를 알 방법이 사라졌다.
  - 같은 구조: 분석 `confidence`(1~5), 뉴스 평가 `importance`(1~3). 운영 오류는 미확인.
- **수정** (`toStructuredOutputSchema`)
  - 좁은 정수 범위(폭 20 미만)는 `enum`으로 바꾼다. 예: `minimum: 1, maximum: 5` → `enum: [1,2,3,4,5]`. 범위 밖 값은 생성 단계에서 막힌다.
  - 그 밖의 제약은 지우되 `description`에 "제약: 0 이상 100 이하", "최대 3개"처럼 글로 남긴다.
  - 호출부 Zod 검증은 그대로 유지한다(최종 방어선).
- **테스트**: `tests/llm-anthropic.test.mjs` 회귀 검사
- **미확인**: 실제 API가 integer `enum`을 받는지, 운영 발굴 재실행 결과.

## 공급자·모델을 바꿀 때 점검할 것

1. **잘림·거절 처리**: 공급자별 종료 사유(`finish_reason` / `stop_reason`)를 둘 다 거부하는가.
2. **출력 한도**: 생각(추론) 토큰이 한도에 포함되는 모델인가. 한도를 올리면 라우트 `maxDuration` 안에 끝나는가.
3. **JSON 강제 방식**: 모델이 강제 도구 호출 / 구조화 출력 중 무엇을 지원하는가.
4. **스키마 제약**: 공급자가 지원하지 않아 빠지는 제약이 있는가. 빠진다면 enum·description·프롬프트 중 어디로 옮겼는가.
5. **모델 수명**: 기본 모델의 폐기 일정. 환경변수(`ANTHROPIC_MODEL*`)로 바로 바꿀 수 있는가.
6. **오류 표시**: 함수 시간 초과 같은 비JSON 응답을 화면이 상태 코드와 함께 보여 주는가.
7. **최종 검증**: Zod 검증과 후보 목록 대조는 공급자와 무관하게 유지한다. 형식이 틀린 결과는 저장하지 않는다.

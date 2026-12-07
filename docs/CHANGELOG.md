### 2026-12-07

- **브리핑 고도화 1단계 마무리: 브리핑 전 뉴스 평가 cron, 종목별 노트 원칙 우선, 뉴스 전달 범위 표시** — `src/app/api/cron/refresh-news/route.ts`, `src/lib/news-refresh.ts`, `src/lib/news-pool.ts`, `src/lib/cache.ts`, `src/lib/news-text.ts`, `src/lib/notes-for-ai.ts`, `src/lib/briefing-run.ts`, `src/lib/ai/briefing.ts`, `vercel.json`, `tests/briefing-stage1.test.mjs`, `package.json`, `docs/브리핑_고도화_계획.md`
  - 원인/이유: 운영 DB 읽기 전용 실측에서 뉴스 사전 평가가 2026-10-23 이후 0건이었다. 평가는 운영자 버튼에서만 돌아서, 최근 브리핑 11회 모두 새 뉴스를 평가 없이(=최신 순으로) 받았다. 브리핑 사이 새 뉴스는 36~355건, 종목당 최대 60건이라 13종목 중 5~11종목은 8건 한도 밖 뉴스가 버려졌고 AI는 이를 알 수 없었다. 종목별 노트는 연결 노트 중 최근 3개만 넘겨 원칙 노트가 빠질 수 있었다. 평가 저장은 모델이 돌려준 id를 넘긴 목록과 대조하지 않았다(규칙 위반).
  - 수정
    - 브리핑 20분 전 cron `/api/cron/refresh-news`(UTC 22:40·07:20 월~금)를 추가했다. 관심 종목 뉴스를 순차로 받고 평가 없는 최신 20건까지 평가한다. 240초 예산, 종목별 실패 격리, 실패·건너뜀은 Sentry 경고.
    - 평가 로직을 `evaluatePendingNews`로 분리하고, 모델 평가는 넘긴 id만 중복 없이 저장한다. 수동 "뉴스 갱신"은 기존처럼 실패를 삼킨다.
    - 종목별 노트는 `selectStockNotes`로 연결 노트 중 원칙 우선, 1,200자 예산·노트당 300자.
    - 종목마다 새 뉴스 수·전달 수·평가 수를 프롬프트에 넣었다. 전달 건수(8)와 후보 수(20)는 유지했다.
  - 검증: `tests/briefing-stage1.test.mjs` 추가(순차 처리·실패 격리·시간 예산, 평가 id 대조, 원칙 노트 우선·예산, 전달 범위 문구, cron 시각). `pnpm test:briefing`, `notes-for-ai`·`home-quotes`·`llm-anthropic`·`seed-once`, 타입 검사, 변경 파일 린트, `pnpm build` 통과. 로컬 운영 빌드로 cron을 운영 DB에 실행: 13종목 수집 16.3초, 실패 0. 로컬에 AI 키가 없어 평가 0건이었는데 응답이 `ok`만 돌려줘서, 키가 없으면 `warning`을 돌려주도록 고치고 다시 확인했다(5.4초, 무인증 401). 미확인: 실제 평가 소요 시간(AI 키 필요), 평가가 다음 브리핑 입력에 들어가는지, Haiku 비용, 브리핑 품질 변화. Vercel에 cron 2개가 추가된다.

- **Clarity 방문 분석 동의 절차 제거** — `src/lib/clarity.ts`, `src/components/clarity-analytics.tsx`, `tests/clarity.test.mjs`, `README.md`
  - 원인/이유: 하단 동의 안내에서 "허용"을 누른 방문만 Clarity를 불러와서, 대부분의 방문이 수집되지 않았다(사용자 보고).
  - 수정: 동의 안내·설정 버튼·localStorage 선택 저장을 없애고, 방문 시 바로 Clarity 스크립트를 불러온다. 방문자 대신 동의 신호(`consentv2` granted)를 보내지는 않는다. 본문 마스킹(`data-clarity-mask`)과 고정 메뉴만 표시하는 설정, 프로젝트 ID 검증, 중복 로드 방지, Sentry 설정은 유지했다. 이전에 "거절"을 저장한 브라우저도 이제 수집된다.
  - 검증: `tests/clarity.test.mjs`를 새 동작 기준으로 다시 작성했다(동의 없이 1회 로드, 동의 신호 미전송, 반복 호출 시 중복 없음, 기존 스크립트 재사용, 잘못된 ID 거부). 타입 검사, 변경 파일 린트, `pnpm build` 통과. 로컬 운영 빌드 홈에서 동의 안내 없이 Clarity 태그·SDK가 로드되고 `j.clarity.ms/collect` 요청이 나가는 것을 확인했다. 운영 배포 후 Clarity 대시보드의 수집량 증가는 미확인.

- **홈 만료 시세를 저장값으로 먼저 보여 주고 응답 뒤 갱신** — `src/lib/quote-batch.ts`, `src/lib/cache.ts`, `src/lib/db/queries/stocks.ts`, `src/app/page.tsx`, `src/components/stock-card.tsx`, `tests/home-quotes.test.mjs`, `docs/홈_로딩_개선.md`, `docs/홈_로딩_측정.md`
  - 원인/이유: `[timing] home` 실측에서 13종목이 모두 만료된 첫 진입은 total 10,683ms였다. 그중 quotes가 8,362ms(78%)였고 `quoteProvider=13`이었다. 외부 시세 API 13회 순차 호출과 DB 저장 13회(왕복 약 143ms)를 응답 안에서 기다린 것이 원인이다. DB 조회 자체는 주원인이 아니었다.
  - 수정: 홈 관심 종목에 한해, 저장값이 있는 만료 종목은 그 저장값을 바로 보여 준다(출처 `deferred`). 갱신은 `after()`로 응답 뒤에 순차 실행하고, 같은 인스턴스 안의 중복 갱신은 막는다. 저장값이 없는 종목은 기존처럼 응답 안에서 받아 온다. 카드 기준 시각이 오늘이 아니면 날짜를 표시하고, 지연된 종목이 있으면 안내 문구를 띄운다. 순차 실행, 실패 시 낡은 값 규칙, 다른 화면의 갱신 방식은 유지했다.
  - 검증:
    - 로컬 운영 빌드에서 같은 조건으로 total 10,683ms → 3,772ms(−64.7%), quotes 8,362ms → 1,258ms, 외부 호출 13 → 0.
    - `tests/dashboard-production.test.mjs` 통과(재시작 1: 3,836/1,898/1,895ms, 재시작 2: 3,891/1,856/1,826ms).
    - `tests/home-quotes.test.mjs` 지연 갱신 케이스 통과.
    - 응답 뒤 갱신 확인: 시세가 만료된 상태에서 첫 요청은 `quoteDeferred=13`, 25초 뒤 요청은 `quoteCache=13`이었고 `[quotes] 응답 뒤 갱신 실패` 로그는 없었다.
    - 미확인: Vercel 배포 환경의 효과(`after()` 실행 포함)와 함수 리전.

### 2026-12-05

- **뉴스 요약 수집과 브리핑 뉴스 근거 정리 (브리핑 고도화 1단계)** — `src/lib/news-text.ts`, `src/lib/providers/{finnhub,naver-news,types}.ts`, `src/lib/db/schema.ts`, `src/lib/db/queries/news.ts`, `src/lib/cache.ts`, `src/lib/ai/news-eval.ts`, `src/lib/ai/briefing.ts`, `src/lib/briefing-run.ts`, `tests/news-summary.test.mjs`, `package.json`, `docs/브리핑_고도화_계획.md`
  - 원인/이유: 공급자가 기사 요약(Finnhub `summary`, 네이버 `description`)을 주는데 제목만 저장하고 있었다. 브리핑과 뉴스 사전 평가가 제목만 보고 원인·영향을 판단해야 했고, 이미 저장된 사전 평가(호재/악재·중요도·원칙 관련성)도 브리핑에 넘기지 않았다. 2026-12-05 실제 응답 확인: Finnhub AAPL 20건 모두 요약(평균 271자), 네이버 "삼성전자" 20건 모두 발췌(평균 139자).
  - 수정: 요약의 태그·엔티티를 정리해 500자까지 `news.summary`에 저장한다. 제목과 같거나 제목에 포함된 요약은 저장하지 않고, 기존 행은 다시 받을 때 요약을 채운다(`coalesce`). 뉴스 사전 평가는 제목과 요약을 함께 본다. 브리핑에는 뉴스마다 `news-ID`·제목·요약(300자)·사전 평가를 넘기고, 직전 브리핑 이후 → 사전 중요도 → 최신 순으로 8건을 고른다. 프롬프트에 "제목·요약까지만 확인된 내용", "사전 평가는 참고값", "뉴스 근거는 news-ID와 함께"를 추가했다. 화면 표시·분석 기능의 뉴스 입력·노트 선택은 바꾸지 않았다. 계획서를 사실→원칙→판단→검증 설계로 개정했다.
  - DB 변경(배포 전에 실행 필요. 실행하지 않고 배포하면 `news` 전체 조회가 실패한다): `ALTER TABLE news ADD COLUMN IF NOT EXISTS summary text;`
  - 검증: `tests/news-summary.test.mjs` 추가(태그·엔티티 정리, 길이 제한, 제목과 같은 요약 제외, 브리핑 뉴스 정렬·사전 평가 분리·요약 축약, 공급자→저장→평가→브리핑 연결). `test:briefing`, 기존 단위 테스트, 변경 파일 린트, 타입 검사, `pnpm build` 통과. 운영 DB 컬럼 추가, 배포 후 요약 저장, 실제 브리핑 품질·생성 시간은 미확인.


### 2026-12-04

- **아침 브리핑 cron을 미국 장 일정(KST 화~토)에 맞춤** — `vercel.json`, `docs/연결_가이드.md`
  - 원인/이유: 아침 브리핑의 역할은 "간밤 미국 장 결과" 정리인데 일정이 KST 월~금이었다. 미국 금요일 장(KST 토 06:00 마감)을 다루는 아침 브리핑이 없었고, 월요일 아침은 주말 휴장이라 새 장 데이터 없이 생성됐다.
  - 수정: 아침 브리핑 `0 23 * * 0-4` → `0 23 * * 1-5`(UTC 월~금 23:00 = KST 화~토 08:00), 아침 스크리닝 갱신 `0 22 * * 0-4` → `0 22 * * 1-5`(브리핑 1시간 전 순서 유지). 저녁 브리핑·스크리닝(KST 월~금, 한국 장 마감 후)은 유지했다. 실행 횟수는 주 5회로 같다. 월요일 아침의 주말 뉴스 정리는 월요일 저녁 브리핑으로 넘어간다.
  - 검증: `vercel.json` JSON 파싱 확인. 배포 후 Vercel Cron 목록의 다음 실행 시각과 토요일 아침 생성은 미확인.
- **브리핑 출력 종목을 스키마로 강제 (아침 cron 생성 실패)** — `src/lib/ai/briefing-output.ts`, `src/lib/ai/briefing.ts`, `tests/briefing-output.test.mjs`, `package.json`, `docs/브리핑_고도화_계획.md`
  - 원인/이유: 2026-12-03 아침 cron 브리핑이 `브리핑 종목 목록이 입력과 일치하지 않습니다`로 실패해 저장되지 않았다(Sentry `briefing.ts:215:11`). Sonnet 5.5 구조화 출력은 필드·타입만 강제하고, `stock_sections` 배열이 입력 종목을 빠짐없이 한 번씩 담는지는 강제하지 못한다. 오류 메시지에 심볼이 없어 누락·중복·미등록 중 무엇이었는지는 미확인이다. 운영 DB 기준 아침 브리핑은 11/27 이후 저장되지 않았고, 그중 11/30~12/2는 이미 고친 원인(잘림·시간 초과·모델 폐기)으로 추정한다.
  - 수정: `stock_sections`를 입력 심볼을 키로 하는 객체(모든 키 필수)로 받아 입력 순서의 배열로 바꾼다. 주목 종목 심볼은 입력 심볼 `enum`으로 제한한다. 이전 배열 형식과 접두어 없는 심볼(`005930` → `KR:005930`, 한 종목에만 맞을 때)도 받는다. 그래도 어긋나면 입력·응답 개수와 누락·중복·미등록 심볼을 오류에 남기고 본문은 남기지 않는다. 저장 형식(배열)·화면·프롬프트의 작성 지침은 유지했고, 키 형식 안내 한 문장만 추가했다. 브리핑 고도화 계획(0~3단계)을 `docs/브리핑_고도화_계획.md`에 정리했다.
  - 검증: `tests/briefing-output.test.mjs` 추가(전송 스키마의 키·필수·enum과 구조화 출력 변환 후 유지, 정상 변환·순서, 이전 형식·접두어 없는 심볼 처리, 누락·중복·미등록·주목 종목 초과의 거부와 오류 내용, 오류에 본문 미포함). `test:briefing`, 기존 단위 테스트, 변경 파일 린트, 타입 검사, `pnpm build` 통과. 실제 API가 심볼 키 객체 스키마(종목 수만큼 필수 속성)를 받는지와 운영 cron 재실행 결과는 미확인.

### 2026-12-02

- **홈 관심 종목 시세 N+1 조회 제거와 KIS 토큰 메모리 재사용** — `src/lib/quote-batch.ts`, `src/lib/token-memo.ts`, `src/lib/cache.ts`, `src/lib/db/queries/stocks.ts`, `src/lib/providers/kis.ts`, `src/lib/market-overview.ts`, `tests/home-quotes.test.mjs`
  - 원인/이유: 코드 분석상 홈 본문은 관심 종목마다 저장 시세 조회(DB) → 만료 시 KIS 토큰 조회(DB) → 외부 시세 → 저장(DB)을 순차로 반복한다. 시세 TTL이 2분이라 대부분의 방문에서 이 경로를 탄다. DB(Sydney)와 함수 리전 사이 왕복이 종목 수만큼 곱해지는 것이 지연의 큰 부분으로 추정한다(실측 전). 환율 요청에는 제한 시간이 없어 응답이 늦으면 본문 전체가 기다릴 수 있었다(규칙 위반).
  - 수정: 관심 종목의 저장 시세를 `inArray` 한 번으로 읽는다(`getQuotesCached`). 신선도 판정·실패 시 낡은 저장값·모의 데이터 미저장 규칙은 그대로이고, 외부 호출과 저장은 종목 순서대로 순차 실행을 유지했다(KIS 초당 제한, DB 동시 쿼리 회피). KIS 토큰은 함수 인스턴스 메모리에 보관해 유효한 동안 DB를 다시 읽지 않고, 동시 요청은 한 번만 로드하며, 실패는 기억하지 않는다. 인스턴스 간 공유·재발급 제한 대응은 기존처럼 DB에 둔다. 환율 요청에 5초 제한 시간과 HTTP 상태 확인을 추가했다. 시장 바 분리·만료 시세 요청 밖 갱신·리전은 이번에 바꾸지 않았다.
  - 검증: `tests/home-quotes.test.mjs` 추가(종목 4개에 저장 시세 조회 1회, 신선 종목 외부 호출 생략, 외부 호출 동시 1개, 실패 시 낡은 값·없음 처리와 순서, 모의 미저장, 토큰 동시 요청 1회 로드·유효 기간 재사용·만료 10분 전 재로드·실패 미기억). 기존 단위 테스트, `seo-routes`, 변경 파일 린트, 타입 검사, `pnpm build` 통과. `operator-routes`는 200초 안에 끝나지 않았다. 이번 변경 전 코드에서도 120초 넘게 끝나지 않았으므로 기존 문제로 추정한다(원인 미확인). `tests/dashboard-production.test.mjs`(운영 DB 사용)와 개선 전후 실측은 아직 실행하지 않았다.

- **홈 로딩 측정 도구 추가** — `scripts/measure-home.mjs`, `src/lib/timing.ts`, `src/app/page.tsx`, `src/lib/cache.ts`, `src/lib/db/queries/stocks.ts`, `docs/홈_로딩_측정.md`, `tests/measure-home.test.mjs`
  - 원인/이유: 홈 첫 진입이 느리다는 체감은 있으나 현재 수치와 단계별 원인이 없었다. 이전 개선(2026-10)은 원인을 측정하지 않은 채 여러 변경을 묶어 적용했다가 무한 로딩 재현으로 되돌렸다.
  - 수정: 바깥에서 홈을 반복 요청해 헤더 도착·본문 완성(`Watchlist` 표식)·완료 시각의 중앙값·p90을 재고 기록 표에 한 줄을 추가하는 스크립트를 만들었다. 홈 본문 렌더링마다 단계별 소요 시간과 시세 출처(저장값/외부 API/실패 후 저장값/없음) 개수를 `[timing] home` 한 줄 로그로 남긴다. 이를 위해 `getQuoteCached`·`getWatchlistWithQuotes`에 선택적 출처 콜백을 추가했다. 조회 순서·순차 실행·캐시·Suspense 구조는 바꾸지 않았다. 측정 방법, 기록 표, 코드 분석으로 정리한 개선 후보를 `docs/홈_로딩_측정.md`에 정리했다.
  - 검증: `tests/measure-home.test.mjs`(가짜 스트리밍 서버로 청크 경계 표식·셸만 온 응답 실패 처리·시간 초과·백분위·기록 행 형식·타이밍 로그 형식), CLI를 가짜 서버에 실행해 기록 파일 추가 확인, 기존 단위 테스트, 변경 파일 린트, 타입 검사, `pnpm build` 통과. `tests/dashboard-production.test.mjs`(운영 DB 사용)와 실제 홈 측정은 아직 실행하지 않았다.

- **/stocks 요청마다 실행되던 미국 시드 확인 쿼리 제거** — `src/lib/db/queries/master.ts`, `src/lib/seed-once.ts`, `tests/seed-once.test.mjs`
  - 원인/이유: Sentry에 `Failed query: select count(*)::int from "stocks_master" where "stocks_master"."market" = $1` / `canceling statement due to statement timeout`(`StocksContent` → `listMaster` → `seedUsIfEmpty`)가 기록됐다. 1회성 시드 확인이 `"use cache"` 밖에서 /stocks 요청마다 실행되고, `market` 컬럼에 인덱스가 없어 전체 스캔 `count(*)`였다. 수천 행 수준의 스캔이 timeout까지 간 직접 원인은 DB 부하(동시 cron 등)로 추정한다(DB 지표 미확인). 같은 스택의 다른 이벤트도 같은 건으로 추정한다. 이 프로젝트 폴더에서 4일째 떠 있는 로컬 `next-server`(포트 3220)도 `.env.local`로 운영 DB·Sentry에 연결되므로, 이벤트가 Vercel과 로컬 중 어디서 났는지는 미확인.
  - 수정: 시드 확인을 함수 인스턴스당 한 번만 하고(동시 요청도 1회, 실패는 기억하지 않음), 확인 방법을 `count(*)` 대신 첫 시드 종목의 기본키 조회(`limit 1`)로 바꿨다. 확인용 종목이 없으면 기존처럼 `onConflictDoNothing`으로 시드를 넣는다. 스크리닝 갱신(`listScreeningRefreshTargets`)도 같은 함수를 쓰므로 같이 적용된다. 목록 조회·개수 조회(캐시 안)와 인덱스는 바꾸지 않았다.
  - 검증: `tests/seed-once.test.mjs` 추가(동시 요청 확인 1회, 이후 DB 미접근, 비어 있을 때 1회 시드, timeout 실패 후 재시도, 시드 확인이 기본키 조회인지). 기존 단위 테스트, 변경 파일 린트, 타입 검사, `pnpm build` 통과. 운영 /stocks 응답과 Sentry 재발 여부는 배포 후 확인 필요(미확인).
- **구조화 출력 스키마에서 범위 제약 보존 (발굴 fit_score 초과 오류)** — `src/lib/ai/llm.ts`, `tests/llm-anthropic.test.mjs`
  - 원인/이유: 크론 발굴이 `ZodError: picks[0..4].fit_score Number must be less than or equal to 5`로 실패했다(Sentry, `cron-discovery`). 아래 Sonnet 5.5 전환에서 지원하지 않는 `minimum`·`maximum`을 스키마에서 지우기만 했는데, 발굴 프롬프트에는 1~5 범위가 적혀 있지 않아 모델이 범위를 모른 채 점수를 냈다. 직전 변경의 판단 오류다. 브리핑은 정상 저장됐고, 발굴은 Zod 검증에 걸려 저장되지 않았다. 같은 구조인 분석 `confidence`(1~5)와 뉴스 평가 `importance`(1~3)도 같은 위험이 있었다(운영 오류는 미확인).
  - 수정: `toStructuredOutputSchema`가 좁은 정수 범위(폭 20 미만, `exclusive*`·`multipleOf` 없음)를 `enum`(예: `[1,2,3,4,5]`)으로 바꿔 보낸다. enum으로 바꿀 수 없는 제약(넓은 범위, 실수, 문자열 길이, 배열 개수 등)은 지우되 `description`에 "제약: 0 이상 100 이하"처럼 글로 남긴다. 호출부 Zod 검증은 그대로 둔다.
  - 검증: `tests/llm-anthropic.test.mjs`에 회귀 검사(1~5 → enum, `maxItems`·넓은 범위·`maxLength` → description)를 추가해 통과. 기존 단위 테스트, 변경 파일 린트, 타입 검사 통과. 빌드 산출물이 필요한 `operator-routes`·`seo-routes`는 이 작업 폴더에서 돌리지 못했다(변경 코드와 무관). 실제 API가 integer enum을 받는지와 운영 발굴 재실행 결과는 미확인.

- **AI 공급자 전환 이슈 기록 문서 추가** — `docs/AI_공급자_전환_이슈.md`
  - 원인/이유: OpenAI → Claude 전환 뒤 브리핑·발굴 오류 4건(응답 잘림, 시간 초과 비JSON, 모델 폐기, 범위 제약 손실)이 연달아 났고, 그중 2건은 직전 수정의 회귀였다. CHANGELOG에 흩어진 내용을 한곳에 모았다.
  - 수정: 건별 증상·원인·수정·테스트·미확인 항목, 다음 전환 때 쓸 점검 목록을 정리했다.
  - 검증: 문서만 추가. 내용은 CHANGELOG 항목과 대조했다.

- **폐기된 Claude 모델 교체: Sonnet 5.5 + 구조화 출력** — `src/lib/ai/llm.ts`, `src/lib/ai/{analyze,briefing,discover,news-eval,review}.ts`, `src/app/api/note-to-rule/route.ts`, `package.json`, `tests/llm-anthropic.test.mjs`
  - 원인/이유: 운영 브리핑이 `404 not_found_error: model: claude-sonnet-4-5 was not found. It was retired on 2026-11-30`로 실패했다. `smart`·`briefing` 기본 모델이 폐기된 모델이라 분석·발굴·노트 검토도 같은 이유로 실패했을 것으로 추정한다(브리핑 외 기능은 운영 로그 미확인). 후속 모델인 Sonnet 5.5는 기존 방식인 강제 `tool_choice`(`type: "tool"`)를 400으로 거부한다.
  - 수정: `smart`·`briefing` 기본 모델을 `claude-sonnet-5-5`로 바꾸고, JSON을 강제 도구 호출 대신 구조화 출력(`output_config.format`)으로 받는다. API로 보내는 스키마는 object마다 `additionalProperties: false`를 붙이고, 지원하지 않는 제약(`minimum`·`maximum`·`maxItems` 등)을 뺀다. 이 제약은 호출부 Zod 스키마가 그대로 검증한다. Sonnet 5.5는 생각 기능이 항상 켜져 있어서 생각 토큰까지 들어가도록 출력 한도를 최소 16000으로 잡았다. effort는 `smart`=low(60초 라우트), `briefing`=medium(300초 라우트)으로 정했다. 응답이 thinking 블록으로 시작해도 text 블록만 읽고, `max_tokens`나 `refusal`로 끝난 응답은 거부한다. 안전 분류기가 거절하면 서버가 대체 모델로 다시 실행하도록 `fallbacks: "default"`(beta `server-side-fallback-2026-07-01`)를 켰다. SDK는 API 버전이 바뀌는 1.0.0 직전인 0.137.0까지만 올렸다. 프롬프트의 "submit_X 도구로 제출하라"는 "지정된 JSON 형식으로 제출하라"로 바꿨다. `fast`(Haiku 4.5)는 모델을 유지하고, effort를 받지 않는 모델이라 effort 없이 구조화 출력만 쓴다. OpenAI 경로는 바꾸지 않았다.
  - 검증: `tests/llm-anthropic.test.mjs`를 새 요청 형태 기준으로 다시 작성했다(기본 모델, 강제 tool_choice·thinking 미전송, 스키마 변환, effort·한도·폴백, 잘림·거절·비JSON·빈 응답 거부). 기존 단위 테스트 9개, 변경 파일 린트, 타입 검사, `pnpm build` 통과. 실제 Anthropic API 호출, 브리핑·분석 품질 변화, 60초 라우트 응답 시간은 미확인.

### 2026-11-30

- **수동 브리핑 시간 한도 상향과 비JSON 오류 응답 처리** — `src/app/api/briefing/route.ts`, `src/components/briefing-generate.tsx`, `src/lib/api-response.ts`, `tests/api-response.test.mjs`
  - 원인/이유: 아래 출력 한도 상향(3000 → 8000토큰)을 배포한 뒤 수동 브리핑 버튼이 `Unexpected token 'A', "An error o"... is not valid JSON`으로 실패했다. Vercel이 함수 시간 초과·강제 종료 때 돌려주는 텍스트 오류 페이지를 버튼이 `res.json()`으로 읽은 것이다. 수동 라우트 `maxDuration=120`에서 출력이 길어져 시간을 넘긴 것으로 추정한다(Vercel 로그 미확인). 직전 변경에서 이 위험을 적어 두기만 하고 막지 않은 판단이 부족했다.
  - 수정: 수동 라우트 `maxDuration`을 cron과 같은 300으로 올렸다. 버튼은 `readApiJson`으로 응답을 읽어, JSON이 아니면 `서버 응답 오류 (HTTP 504, 서버 실행 시간 초과)`처럼 상태 코드를 보여 준다. 안내 문구를 "최대 5분"으로 고쳤다. 같은 `res.json()` 패턴을 쓰는 다른 버튼(분석·발굴·노트 등)은 이번에 바꾸지 않았다.
  - 검증: `tests/api-response.test.mjs` 추가(Vercel 텍스트 오류·JSON 오류·정상 응답·라우트 한도), `llm-anthropic`·`llm-openai`·`briefing-prompt` 테스트, 변경 파일 린트, 타입 검사, `pnpm build` 통과. 배포 후 실제 브리핑 생성 완료와 소요 시간은 미확인. 300초 안에도 끝나지 않으면 같은 오류가 HTTP 504 메시지로 보인다.

- **Anthropic 브리핑 응답 잘림 거부와 출력 한도 상향** — `src/lib/ai/llm.ts`, `src/lib/ai/briefing.ts`, `tests/llm-anthropic.test.mjs`
  - 원인/이유: 운영 cron 브리핑이 `ZodError`(`stock_sections`·`watch_items` Required)로 실패했다. `market_summary`만 있고 뒤 배열이 빠진 형태라 출력 한도(3000토큰)에서 tool 입력이 잘린 것으로 추정한다(운영 로그의 `stop_reason`은 미확인). OpenAI 경로는 `finish_reason=length`를 거부하지만 Anthropic 경로는 `stop_reason`을 보지 않아 잘린 입력이 그대로 Zod까지 갔다. AI 키를 Anthropic으로 바꾸면서 OpenAI 추론 모델용 최소 12000토큰 보정이 적용되지 않게 된 것도 원인으로 추정한다.
  - 수정: `anthropicJson`이 `stop_reason === "max_tokens"`이면 모델·종료 사유·출력 토큰 수만 담은 오류로 거부한다. 결과 없음 오류에도 같은 정보를 붙였다. 브리핑 `maxTokens`를 3000 → 8000으로 올렸다. 다른 AI 기능의 한도는 유지했다.
  - 검증: `tests/llm-anthropic.test.mjs` 추가(수정 전 코드에서 실패, 수정 후 통과). `llm-openai`·`briefing-prompt`·`briefing-comparison` 테스트, 변경 파일 린트, 타입 검사 통과. 실제 Anthropic 호출·운영 cron 재실행은 미확인. 수동 브리핑 라우트는 `maxDuration=120`이라 출력이 8000토큰에 가까워지면 시간 초과 가능성이 있다(미확인).

### 2026-11-28

- **홈 대시보드 전용 로딩 스켈레톤** — `src/components/dashboard-loading.tsx`, `src/app/page.tsx`
  - 원인/이유: 홈 Suspense fallback이 공통 `PageLoading`(h-48 박스 하나)이라 실제 대시보드와 모양이 달라, 본문이 들어올 때 레이아웃이 크게 바뀌었다.
  - 수정: 시장 바·브리핑 스트립·관심 종목 카드 3개·추천 리스트·주목 종목 모양의 `DashboardLoading`을 추가하고 홈 fallback만 교체했다. `PageLoading`은 다른 페이지 10곳이 같이 쓰므로 그대로 두었고, 루트 `loading.tsx`도 전 경로의 기본값이라 유지했다. 테스트가 본문 완료 판단에 쓰는 "Watchlist" 문구는 스켈레톤에 넣지 않았다.
  - 검증: 변경 파일 린트, 타입 검사, `pnpm build` 통과. 프로덕션 서버 홈 응답 HTML에 스켈레톤이 포함되는 것을 확인했다. `tests/dashboard-production.test.mjs`는 이 작업 디렉터리에 `.env.local`(DB)이 없어 실패하며, 변경 전 코드에서도 같은 실패가 나는 것을 확인했다. DB가 연결된 환경에서의 통과 여부와 브라우저 화면은 미확인.

### 2026-11-29

- **AI에 넘기는 투자 노트 선택 통일과 인용 검증** — `src/lib/notes-for-ai.ts`, `src/lib/ai/analyze.ts`, `src/lib/ai/discover.ts`, `src/app/api/analyze/route.ts`, `src/app/api/ask-market/route.ts`, `src/lib/briefing-run.ts`, `src/lib/discover-run.ts`, `src/lib/cache.ts`, `src/components/analyze-panel.tsx`, `src/components/note-editor.tsx`, `tests/notes-for-ai.test.mjs`
  - 원인/이유: 분석은 관련 종목·최신순 5개, 브리핑은 최근 5개(250자), 발굴은 최근 8개, 질문은 4개, 뉴스 평가는 최근 10개 제목만 사용했다. 종목에 연결하지 않은 오래된 원칙 노트는 새 노트가 쌓이면 조용히 빠졌고, 기능마다 판단 기준이 달랐다. 또 AI가 넘기지 않은 노트 번호를 인용해도 그대로 저장되고 노트 링크로 표시됐다.
  - 수정: 공통 선택 함수 `selectNotesForAI`가 `원칙` 태그 노트 → 관련 종목 노트 → 최근 노트 순으로, 개수가 아니라 글자 수 예산 안에서 노트를 고른다. 다섯 개 AI 기능이 모두 이 함수를 쓴다. 분석 결과는 `verifyNoteCitations`로 넘긴 노트 ID와 대조해 목록 밖 인용을 `cited_notes`에서 빼고, 본문 속 인용은 "확인되지 않은 인용"으로 바꿔 링크하지 않는다. 분석 화면에 반영한 노트 수, 분량 제한으로 제외된 수, 걸러낸 인용 수를 표시하고, 노트 편집기에 `원칙` 태그 안내를 추가했다. 종목 상세의 관련 노트 표시(`findRelevantNotes`)는 그대로 유지한다.
  - 검증: 선택 우선순위·예산·본문 자르기·인용 필터 단위 테스트 추가, 기존 단위 테스트 13개, 타입 검사, 변경 파일 린트, 프로덕션 빌드 통과. 서버를 띄우는 HTTP 테스트 5개는 실행하지 않았다. 실제 AI 분석 실행과 화면 표시는 미확인(현재 노트 없음).

### 2026-11-02

- **브리핑 작성 목표를 기존 자료의 종합 분석으로 조정** — `src/lib/ai/briefing.ts`
  - 시장·종목, 재무지표·룰, 뉴스·투자 원칙을 연결하고 지지/반대 근거와 시점 차이를 검토하도록 작성 지침을 보강했다. 핵심 해석을 먼저 쓰고 중요 종목에 설명을 집중하며 다음 확인 과제는 필요한 경우에만 짧게 제시한다.
  - 조사 질문 생성이나 자동 추가 검색은 추가하지 않았다. 모델·호출 횟수·토큰 예산은 유지한다. 기존 브리핑 계약 테스트와 프롬프트 검사·변경 파일 린트로 검증하며 실제 품질 향상 여부는 결과 비교가 필요하다.

- **브리핑의 이전 판단·수치 비교 추가** — `briefing-run`, AI 브리핑 입력, Worker `/briefing/compare`, 브리핑 화면
  - 직전 본문·주목 항목을 AI에 전달하고 기존 종목별 JSON에 수치 스냅샷·비교 결과를 함께 저장한다. DB 컬럼 변경은 없다.
  - 최신 실데이터끼리 가격·재무·룰 변화를 계산한다. 이전 기준 없음·모의·자료 부족·미갱신·룰 조건 변경을 구분하고 화면에서 확인할 수 있게 했다. 입력 밖 종목·중복·누락 출력은 저장 전에 거부한다.
  - Worker에 본문 해시 서명과 입력 크기/형식 검증을 추가했다. 수치 스냅샷만 전송하며 AI 작성은 기존 Next.js에서 수행한다. 기본 비교 모드는 local, 선택적으로 worker를 사용한다.
  - 검증: 비교·본문 변조 거부·기존 기록 호환·과거 판단 AI 입력·출력 검증 테스트, 기존 연결 테스트, 실제 workerd 비교, Worker 타입·린트·번들, 전체 앱 빌드 통과.
  - 배포: Worker 버전 `0c45af25-e988-448e-a5a7-ed1b77ebfef0`. 배포된 주소에 가상 수치 100→110을 보내 +10% 계산을 확인하고 로컬 비교 모드를 worker로 설정했다. 실제 브리핑 생성·운영 DB 저장·Vercel 배포는 실행하지 않았다. 상세: `docs/브리핑_변화_비교.md`.

- **Cloudflare 리서치 Worker 연결 기반** — `workers/research`, `src/lib/research`, `/api/research/health`, 설정 화면
  - 운영자 인증 후 Worker의 `/health`에 시각·요청 ID를 포함한 HMAC 서명 요청을 보내고, 응답 계약과 연결 제한 시간을 검사한다.
  - 설정 화면에 연결 등록 여부와 수동 연결 확인을 추가한다. DB가 없어도 연결 확인은 가능하다.
  - Wrangler 실행·타입 생성·배포 전 검증 스크립트, 인증 계약/실제 로컬 런타임 테스트, 환경 변수 예제와 연결 가이드를 추가한다.
  - 검증: 앱 빌드·앱/Worker 타입 검사·변경 코드 린트·인증 계약 테스트·실제 workerd HTTP 테스트·빌드된 앱 인증/설정 화면 HTTP 테스트 통과. 전체 린트는 기존 `scripts/check-setup.mjs` 경고 7개가 남아 있다.
  - 배포: `stock-lab-research.yym21345.workers.dev`에 Worker와 시크릿 배포 완료. 실제 주소에서 비인증 401·서명 인증 정상 응답을 확인했다. 로컬 연결 설정은 반영했으며 Vercel 환경 설정과 앱 배포는 별도다.
  - 기존 질문·브리핑 경로는 유지한다. DO 대화 저장과 서브 에이전트는 후속 단계다.

### 2026-10-29

- **시세·재무·뉴스 캐시 코드 정리와 룰 평가 입력 중복 제거** — `src/lib/cache.ts`, `src/lib/rules.ts`, `src/app/page.tsx`, `src/app/stock/[symbol]/page.tsx`, `src/app/api/analyze/route.ts`, `src/app/api/ask-market/route.ts`, `src/lib/briefing-run.ts`, `src/lib/discover-run.ts`
  - 원인/이유: `cache.ts`가 이미 정적으로 불러온 `drizzle-orm`·DB 스키마를 함수마다 다시 `await import`했고, 저장 시세를 `Quote`로 바꾸는 코드가 두 번 반복됐으며, 쓰이지 않는 `stocks` 재수출이 남아 있었다. 뉴스는 기사마다 INSERT를 따로 실행해 최대 20회 DB를 왕복했다. 룰 평가 입력(PER·PBR·EPS·ROE·부채비율·배당수익률)도 6곳에서 손으로 같은 객체를 만들어, 지표를 추가할 때 한 곳을 빠뜨릴 위험이 있었다.
  - 수정: 스키마·`drizzle-orm`을 파일 상단 import로 옮기고, 저장 시세 변환은 `cachedQuote`로 합쳤으며, 미사용 재수출을 제거했다. 뉴스는 url 기준으로 중복을 제거한 뒤 한 번의 INSERT로 저장한다(같은 INSERT 안에서 url이 겹치면 ON CONFLICT DO UPDATE가 실패하기 때문). `rules.ts`에 `ruleMetrics`를 추가해 6곳이 같이 사용한다. AI·DART·네이버 뉴스 모듈의 지연 로딩과 홈의 순차 조회 순서는 그대로 유지한다.

### 2026-10-28

- **검색용 홈 소개와 사이트 이름 정보 추가** — `src/app/page.tsx`, `src/app/layout.tsx`, `tests/seo-routes.test.mjs`
  - 원인/이유: 홈에는 서비스명을 담은 본문 제목·소개가 없고 주요 콘텐츠가 시세 조회 완료 뒤에만 나타났다. 검색엔진과 방문자 모두 첫 HTML에서 서비스 용도를 읽을 수 있어야 했다.
  - 수정: 데이터 조회 바깥에 주식갈피 제목, 주식 공부 소개, 공개 종목·브리핑·노트 링크를 추가했다. 홈에 WebSite 구조화 데이터로 사이트 이름과 대표 주소를 명시한다. 기존 데이터 조회·캐시·로딩 순서는 유지한다.
  - 등록: 공개 HTML 인증 태그를 운영 배포하고 사용자 Google 계정의 Search Console 소유권 확인을 완료했다. 사이트맵 처리 완료 및 공개 URL 124개 발견을 확인했다.
  - 검증: 운영 첫 HTML에 소개·인증 태그·WebSite 정보가 포함됨을 확인했다. Google 실시간 URL 검사에서 ‘URL을 Google에 등록할 수 있음’을 확인했다. 현재 저장된 색인 상태는 ‘발견됨 — 현재 색인이 생성되지 않음’이다.
  - 남은 작업: 홈의 수동 색인 요청은 첫 제출에서 reCAPTCHA 연결 오류, 새로고침 및 실시간 검사 후 재제출에서 일일 할당량 초과로 미접수됐다. Google 안내에 따라 다음 날 이후 다시 요청해야 하며, 사이트맵 제출 완료와 실제 색인 완료를 구분한다.

- **홈 로딩 개선 변경 복구** — `src/app/page.tsx`, `src/components/stock-card.tsx`, `src/lib/db/queries/stocks.ts`, `tests/dashboard-production.test.mjs`
  - 원인/이유: 로딩 개선과 순차 캐시 조회 보완 배포 이후에도 홈 본문이 끝나지 않는 현상이 다시 재현됐다. 순차 캐시 조회로 해결됐다는 이전 판단은 불충분했다.
  - 수정: 홈 조회·카드·시세 로딩을 개선 전 `48b202a`의 구현으로 복구한다. Clarity 동의 안내와 Sentry 연결은 유지한다. 개선 구현을 가정한 단위 검사를 제거하고, 프로덕션 서버 재시작 및 반복 요청에서 본문 완성까지 검사하는 HTTP 회귀 검사를 추가했다.
  - 검증: 빌드·타입·린트 검사 통과. 로컬 프로덕션 서버를 두 번 새로 시작하고 각각 3회 요청해 총 6회 모두 본문 완성을 확인했다(7.66~19.30초). 속도 개선은 되돌리고 무한 로딩 회귀 복구를 우선한다.

- **운영 빌드의 홈 캐시 조회 대기 보완** — `src/app/page.tsx`, `tests/dashboard.test.mjs`
  - 원인/이유: 첫 배포 확인에서 캐시를 사용하는 브리핑·발굴 조회를 동시에 실행하면 발굴 결과 대기가 끝나지 않는 현상을 운영 및 로컬 프로덕션 빌드에서 재현했다.
  - 수정: 두 캐시 조회는 기존처럼 순차 실행하고, 시세·재무·분석 등 일반 DB 조회의 병렬 처리와 시장 지수의 별도 로딩은 유지한다.
  - 검증: 동일한 로컬 프로덕션 빌드에서 본문 도착 4.52초(첫 요청)·0.68초(두 번째), 전체 응답 완료 6.35초·1.57초를 확인했다. 캐시 조회 순서 회귀 검사도 추가했다.

- **홈 본문 로딩에서 외부 시세 API 대기 제거** — `src/app/page.tsx`, `src/lib/db/queries/stocks.ts`, `src/components/stock-card.tsx`, `tests/dashboard.test.mjs`
  - 원인/이유: 홈 진입마다 만료된 종목 시세를 순차 갱신하고 시장 지수 API와 여러 DB 조회를 차례로 기다려 관심 종목·브리핑 본문까지 늦게 표시됐다.
  - 수정: 관심 종목과 저장 시세를 한 번에 조회하고 독립된 DB 조회를 병렬 실행한다. 시장 지수는 별도 Suspense 영역으로 분리한다. 저장된 시세가 없는 종목도 표시하고 가격 기준 날짜·시각을 안내한다. 운영자 수동 갱신은 유지한다.
  - 검증: 저장 시세 유지·미수집 종목 표시·본문 조회 병렬 실행·시장 지수 분리 회귀 검사를 통과했다. 운영 성능 수치는 배포 후 별도 측정한다.

### 2026-10-27

- **Clarity 방문 분석 동의 안내 추가** — `src/components/clarity-analytics.tsx`, `src/lib/clarity.ts`, `src/app/layout.tsx`, `tests/clarity.test.mjs`, `README.md`
  - 원인/이유: 분석 쿠키를 항상 denied로 보내 같은 브라우저의 방문도 분리 집계됐으며, 방문자에게 수집 목적을 알리고 허용·거절을 선택할 수 있게 해야 했다.
  - 수정: 화면 하단에 수집 목적·Microsoft 전송·마스킹 안내와 같은 비중의 허용/거절 버튼을 추가했다. 선택 전·거절 시에는 Clarity를 로드하지 않고, 허용 시 분석 쿠키만 켠다. 선택 저장·복원, 다른 탭의 변경 반영, 하단 설정 버튼, 철회 시 수집 중단과 재허용을 지원한다. Sentry 설정은 유지한다.

- **Clarity 방문 분석 연결** — `src/components/clarity-analytics.tsx`, `src/app/layout.tsx`, `tests/clarity.test.mjs`, `README.md`
  - 원인/이유: 오류 분석용 Sentry와 별도로 방문자의 화면 이동·클릭·스크롤을 확인할 필요가 있었다.
  - 수정: 제공받은 프로젝트 ID로 비동기 수집 코드를 공통 레이아웃에 한 번 연결하고 환경 태그를 추가했다. 본문은 기본 마스킹하고 고정 로고·메뉴만 표시한다. 광고·분석 쿠키는 denied로 시작하며, Sentry 설정은 유지한다.
  - 검증: 실제 로컬 앱에서 Clarity 태그와 SDK 로드 및 `https://o.clarity.ms/collect`의 204 응답을 확인했다. Clarity의 레코딩 목록과 재생 화면에서 고정 메뉴 표시·본문 마스킹을 확인했으며 초기화/동의 회귀 검사와 타입·린트·프로덕션 빌드도 통과했다. 로컬 CSS의 외부 접근과 운영 사이트 검증은 배포 후 확인한다.

- **Sentry Session Replay 추가** — `src/instrumentation-client.ts`, `README.md`
  - 원인/이유: 오류 발생 전후의 화면 이동과 클릭을 재생해 문제를 재현할 필요가 있었다.
  - 수정: 기존 브라우저 초기화에 Replay를 추가하고 개발 100%·운영 10%·오류 발생 시 100% 샘플링을 설정했다. 화면 텍스트·입력값·미디어를 가리고 요청/응답 본문과 콘솔 기록을 제외한다.
  - 검증: 실제 앱에서 입력·클릭·화면 이동 후 Replay `a376136919ee4ba8bb076cf18a8247d1` 수집과 테스트 오류 `JUSIK-GALPI-4` 연결을 확인했다. 재생 화면의 마스킹과 콘솔 기록 제외도 확인하고 임시 테스트 페이지를 제거했다.

- **Sentry 운영 소스맵 검증 완료 및 임시 경로 제거** — `src/app/stock/sentry-verify/`
  - 원인/이유: 운영 빌드의 브라우저 오류가 원본 파일·줄 번호로 복원되는지 실제 배포로 검증해야 했다.
  - 수정: Production 오류 JUSIK-GALPI-3에서 verify-button.tsx:4 원본 코드가 표시되는 것을 확인하고, 의도적으로 오류를 발생시키는 임시 페이지를 제거했다. 로컬 브라우저·서버 오류는 JUSIK-GALPI-2/1로 수집됐다.

- **Sentry 오류 수집 연결** — `next.config.ts`, `src/instrumentation.ts`, `src/instrumentation-client.ts`, `src/sentry.server.config.ts`, `src/sentry.edge.config.ts`, `src/lib/sentry-options.ts`, `src/app/global-error.tsx`, `src/app/stock/sentry-verify/`, `src/app/api/briefing/route.ts`, `src/app/api/cron/`, `tests/sentry.test.mjs`, `README.md`
  - 원인/이유: 브라우저·서버 오류와 Cron에서 잡아 반환한 실패를 Vercel 로그로만 확인할 수 있어 장애를 놓치기 쉬웠다.
  - 수정: youngmin/jusik-galpi 프로젝트에 SDK를 연결하고 런타임별 초기화·화면 오류 경계·처리된 브리핑/Cron 실패 보고를 추가했다. 요청 본문·인증 정보와 추적 속성은 제거하며 소스맵 업로드는 비밀 토큰 등록 전까지 비활성화한다. 로컬 브라우저·서버 오류 2건 수집을 확인했으며 운영 소스맵 검증 경로는 확인 직후 제거한다.

- **앱 아이콘을 기존 주가 그래프로 복원** — `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png`, `public/manifest.json`, `src/app/layout.tsx`
  - 원인/이유: 책갈피 로고 시안 대신 기존 앱 아이콘을 유지하기로 했다.
  - 수정: SVG·PNG 아이콘과 아이콘 참조를 기존 상태로 복원하고 서비스 이름 주식갈피는 유지했다.

- **서비스 이름을 주식갈피로 변경** — `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/login/page.tsx`, `src/lib/seo.ts`, `public/manifest.json`, `src/app/api/export-notes/route.ts`, `README.md`
  - 원인/이유: StockLab이라는 이름이 기존 서비스와 겹쳐, 주식 공부와 리서치라는 용도를 드러내는 고유한 이름이 필요했다.
  - 수정: 화면 로고·검색 제목·Open Graph·설치 앱 이름·노트 백업 이름을 주식갈피로 통일했다. 로그인 제목은 공통 템플릿을 사용해 브랜드 중복을 없앴다. 기존 운영 도메인과 세션 식별자는 유지한다.

- **종목 상세의 정상 페이지 noindex 문제 보완** — `src/app/stock/[symbol]/page.tsx`, `src/lib/db/queries/stocks.ts`
  - 원인/이유: 첫 운영 배포 후 등록된 종목에도 스트리밍 404와 noindex가 포함되는 현상을 확인했다. 메타데이터와 본문의 종목 확인이 프리렌더·공유 캐시에 영향을 받지 않도록 요청 단위로 맞출 필요가 있었다.
  - 수정: 종목 메타데이터는 요청 시점에 조회하고 조회 결과는 React 요청 단위 캐시로 공유한다. 기존 종목 경로 디코딩도 유지한다.


- **검색 노출 기본 설정 추가** — `src/lib/seo.ts`, `src/app/layout.tsx`, `src/app/**/page.tsx`, `src/app/robots.ts`, `src/app/sitemap.ts`, `src/lib/db/queries/stocks.ts`, `README.md`, `tests/seo.test.mjs`, `tests/seo-routes.test.mjs`
  - 원인/이유: 공개 페이지가 같은 제목을 공유하고 canonical·사이트맵·robots가 없었으며, 미등록 종목도 안내 화면을 정상 페이지처럼 반환했다.
  - 수정: SITE_URL 기반 대표 URL과 페이지별 제목·설명·Open Graph를 추가하고, 실제 등록 종목·노트·저장 브리핑의 사이트맵을 생성한다. 노트 설명은 공개 미리보기로 제한하고 설정·작성 화면은 noindex로 지정한다. 미등록 종목과 없는 상세 콘텐츠는 notFound 처리한다. 스트리밍이 먼저 시작되면 HTTP 200일 수 있으므로 noindex 응답을 검증한다.

### 2026-10-23

- **로그인 화면에 공개 조회 진입 링크 추가** — `src/app/login/page.tsx`
  - 원인/이유: 공개 조회로 전환한 뒤에도 기존 `/login` 주소에서는 로그인 화면이 유지돼, 방문자가 로그인 없이 볼 수 있는 경로를 알아보기 어려웠다. 실행 중인 로컬 서버의 `/`은 비로그인 `200`이며 로그인 리다이렉트가 없음을 확인했다.
  - 수정: 운영자 로그인 폼 위에 대시보드로 이동하는 “로그인 없이 둘러보기” 링크를 추가했다.

- **공개 조회와 운영자 실행 권한 분리** — `src/proxy.ts`, `src/lib/auth.ts`, `src/lib/operator.ts`, `src/lib/note-preview.ts`, `src/app/actions.ts`, `src/app/api/`, `src/app/`, `src/components/`, `tests/auth.test.mjs`, `tests/operator-routes.test.mjs`
  - 원인/이유: 기존에는 모든 화면을 공용 비밀번호로 막았지만, 결과는 공개하고 AI 비용과 데이터 변경은 운영자만 허용할 필요가 있었다. 노트는 본문 일부만 공개하고 전문은 로그인 후 열람해야 했다.
  - 수정: 기존 서명 세션을 재사용해 공개 조회와 운영자 전용 API·서버 액션·작성/설정 화면을 분리하고, 인증 설정 누락 시에도 실행 권한을 차단한다. AI 실행·갱신·추가/삭제 UI는 운영자에게만 표시하며, 노트 공개 응답은 서버에서 160자로 제한한다. 로그인/로그아웃 메뉴를 추가하고 Cron은 비밀키가 있어야만 실행한다. 세션·공개 경로·노트 미리보기와 실제 HTTP 접근 권한 회귀 검증을 추가했다.

- **Cloudflare Workers 리서치 에이전트 기획 추가** — `docs/Cloudflare_Workers_리서치_에이전트_기획서.md`
  - 원인/이유: 투자 노트의 지속적인 활용과 과거 판단을 잇는 브리핑·종목 발굴을 위해, 기존 Vercel·Supabase에 Cloudflare 실행 기능을 추가하는 범위와 연결 방식이 필요했다.
  - 수정: 노트 지식화, 근거 기반 브리핑·발굴, Worker/Workflows/DO 역할, 비동기 API·결과 캐시 갱신, 단계별 출시·비용·평가 기준을 문서화했다. 구현 코드·DB·배포는 변경하지 않았다.

- **브리핑 OpenAI 빈 응답 진단 및 추론 예산 보완** — `src/lib/ai/llm.ts`, `tests/llm-openai.test.mjs`
  - 원인/이유: 운영 Cron을 수동 실행해 `OpenAI 응답이 비어 있습니다` 오류로 저장 전에 중단됨을 확인했다. 기존 오류는 종료 사유·토큰 사용량을 누락해 빈 응답의 원인을 구분할 수 없었고, 추론 모델에도 본문과 추론을 합쳐 3,000토큰만 허용했다. 운영 응답의 종료 사유가 남아 있지 않아 토큰 소진 여부는 추정이다.
  - 수정: GPT-5·6 및 o 계열 브리핑은 low 추론과 최소 12,000토큰 예산을 사용한다. 출력 한도로 중단된 응답은 JSON 파싱 전에 거부하고, 오류에 모델·종료 사유·출력/추론 토큰 수만 포함한다. 모의 응답으로 토큰 소진·정상 완료·빈 응답·다른 tier와 모델 설정을 검증한다. 운영 배포 및 수정 후 실제 생성 검증은 별도 필요하다.

### 2026-08-28

- **아침·저녁 브리핑 분석 컨텍스트 확장** — `src/lib/briefing-run.ts`, `src/lib/ai/briefing.ts`, `src/app/briefing/page.tsx`, `tests/briefing-prompt.test.mjs`
  - 원인/이유: 브리핑 프롬프트가 시장 전체 지표 없이 룰 통과 여부, 최근 분석의 첫 근거, 출처·시각 없는 뉴스 제목만 받아 종목별 변화와 기존 판단에 미치는 영향을 구체적으로 설명하기 어려웠다.
  - 수정: 기존 시장 상태 수집기를 재사용하고 재무·룰 상세, 최근 분석 전체, 새 뉴스 여부, 종목 관련 노트를 브리핑에 전달했다. 종목별 결과를 확인된 변화·해석·기존 판단 영향·다음 확인 순서로 작성하고 줄바꿈을 보존해 표시한다.

### 2026-08-21

- **런타임 데이터에 페이지별 Suspense 경계 추가** — `src/components/page-loading.tsx`, `src/app/loading.tsx`, `src/app/page.tsx`, `src/app/login/page.tsx`, `src/app/briefing/page.tsx`, `src/app/discover/page.tsx`, `src/app/news/page.tsx`, `src/app/notes/page.tsx`, `src/app/notes/[id]/page.tsx`, `src/app/settings/page.tsx`, `src/app/stock/[symbol]/page.tsx`, `src/app/stocks/page.tsx`
  - 원인/이유: 전역 로딩 파일만으로는 페이지 함수가 직접 접근하는 `params`·`searchParams`와 비캐시 DB 작업을 감싸지 못해 개발 서버에서 blocking prerender 경고가 발생했다.
  - 수정: 각 페이지를 동기 wrapper와 내부 async 콘텐츠로 분리하고 공용 로딩 UI를 가까운 Suspense fallback으로 사용해 정적 셸 밖의 런타임 작업을 명시했다.

- **변경 빈도가 낮은 DB 조회에 선택적 캐시 적용** — `src/lib/db/queries/master.ts`, `src/lib/db/queries/briefings.ts`, `src/lib/db/queries/discoveries.ts`, `src/app/discover/page.tsx`
  - 원인/이유: Cache Components 활성화 후에도 종목 마스터·브리핑·발굴 결과를 매 요청마다 DB에서 다시 읽고 있었고, 조회 중 시드 작업이 있는 종목 마스터에는 캐시를 직접 적용할 수 없었다.
  - 수정: 종목 마스터는 시드 후 별도 조회를 일 단위로 캐시하고, 브리핑·발굴은 시간 단위 캐시와 태그를 적용했다. 새 브리핑·발굴 저장 시 해당 태그를 즉시 만료해 생성 직후 최신 결과가 표시되도록 했다.

- **Cache Components 렌더링 구조 활성화** — `next.config.ts`, `src/app/loading.tsx`, `src/app/page.tsx`, `src/app/briefing/page.tsx`, `src/app/discover/page.tsx`, `src/app/news/page.tsx`, `src/app/notes/page.tsx`, `src/app/notes/[id]/page.tsx`, `src/app/settings/page.tsx`, `src/app/stock/[symbol]/page.tsx`, `src/app/stocks/page.tsx`, `src/app/api/cron/refresh-screening/route.ts`
  - 원인/이유: 전체 페이지의 `force-dynamic` 설정이 Next.js 16 Cache Components의 명시적 정적 셸·동적 콘텐츠 모델과 호환되지 않았다.
  - 수정: `cacheComponents`를 활성화하고 9개 페이지의 `force-dynamic`을 제거했으며, 전역 로딩 경계 안에서 기존 DB·외부 데이터 조회가 요청 시점에 실행되도록 했다. GET cron도 빌드 중 실행되지 않도록 요청 경계를 명시하고 개발 서버의 에이전트 규칙 파일 자동 생성은 비활성화했으며, 데이터 캐시 정책은 후속 단계에서 별도로 적용한다.

- **Next.js 16 런타임 및 개발 도구 마이그레이션** — `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `eslint.config.mjs`, `src/proxy.ts`, `src/app/layout.tsx`, `src/app/discover/page.tsx`, `src/components/search-dialog.tsx`
  - 원인/이유: Next.js 15와 폐기 예정인 Middleware·`next lint` 구성을 사용해 Next.js 16 업그레이드가 필요했다.
  - 수정: Next.js 16.3.1과 호환 React·타입 패키지로 갱신하고 Middleware를 Proxy로 전환했으며, 공식 flat config 기반 ESLint CLI를 추가했다. 새 린트 규칙에 맞춰 내부 링크와 검색창 상태 정리를 수정했으며 Cache Components는 별도 단계에서 적용한다.

### 2026-08-17

- **대시보드 AI 질문 DB 부하와 응답 시간 개선** — `src/app/api/ask-market/route.ts`, `src/lib/market-question.ts`, `src/lib/db/queries/news.ts`, `src/lib/db/queries/analyses.ts`, `src/lib/db/schema.ts`, `tests/market-question.test.mjs`
  - 원인/이유: AI 질문마다 전체 뉴스 정렬·전체 개수 조회와 종목별 분석 N개 쿼리를 다른 DB 조회와 동시에 실행해 Supabase `statement_timeout`이 발생했고, 단순 등락 질문도 전체 컨텍스트와 LLM을 사용했다.
  - 수정: 단순 등락 질문은 시세로 즉시 계산하고, 복잡한 질문은 의도에 필요한 컨텍스트만 순차 조회한다. 뉴스와 최신 분석은 관심종목 대상 단일 `IN` 쿼리로 통합하고 종목·시간 복합 인덱스를 추가했으며 AI 답변 상한을 700토큰으로 줄였다.

### 2026-08-16

- **종목 검색 지연과 요청 경합 방지** — `src/components/search-dialog.tsx`, `src/app/api/search/route.ts`, `src/lib/providers/finnhub.ts`, `src/lib/providers/types.ts`, `tests/parse-symbol.test.mjs`
  - 원인/이유: 입력이 바뀌어도 이미 시작한 검색 요청이 남고, Finnhub 요청에 제한 시간이 없어 이전 응답 덮어쓰기와 Vercel 504가 발생할 수 있었다.
  - 수정: 새 검색 시 이전 요청을 중단하고 Finnhub 호출을 5초로 제한했다. 한글·숫자 검색은 한국 종목 DB만 조회하며, 미국 검색 실패 시 빈 결과로 오인하지 않도록 안내한다. 검색 대상 판별 검증도 추가했다.

- **종목 상세 진입 응답성과 데이터 로딩 개선** — `src/components/stock-card.tsx`, `src/app/stock/[symbol]/page.tsx`, `src/app/stock/[symbol]/loading.tsx`, `src/lib/cache.ts`, `src/app/api/refresh-news/route.ts`, `src/lib/providers/kis.ts`, `src/lib/providers/dart.ts`, `src/lib/providers/naver-news.ts`
  - 원인/이유: 카드 일부만 링크였고 상세 라우트 로딩 UI가 없었으며, 재무·뉴스·DB 조회와 뉴스 AI 평가를 초기 렌더링에서 순차로 기다렸다.
  - 수정: 카드 전체를 링크로 만들고 상세 전용 스켈레톤을 추가했다. 재무·룰과 뉴스를 Suspense로 분리하고 독립 DB 조회 및 DART 호출을 병렬화했으며, 뉴스 AI 평가는 수동 뉴스 갱신에서만 실행한다. 외부 KIS·DART·네이버 요청에도 제한 시간을 적용했다.

- **로그인 제출 상태 표시** — `src/app/login/page.tsx`, `src/app/login/submit-button.tsx`
  - 원인/이유: 로그인 확인 중에도 제출 버튼이 활성화되어 중복 제출할 수 있고 진행 여부를 알기 어려웠다.
  - 수정: 서버 액션 제출 상태 동안 버튼을 비활성화하고 `로그인 중…` 문구와 대기 커서를 표시한다.

- **대시보드 DB 조회 안정화** — `src/app/page.tsx`
  - 원인/이유: 독립 조회 7개를 동시에 실행한 뒤 Supabase에서 단순 룰 조회까지 `statement_timeout`으로 취소되어 대시보드가 500 응답을 반환했다.
  - 수정: DB 연결 압력을 낮추고 페이지 진입을 복구하기 위해 대시보드 조회를 기존 순차 실행으로 되돌렸다.

### 2026-08-11

- **시세·차트 조회 실패 메시지 표시** — `src/lib/cache.ts`, `src/lib/db/queries/stocks.ts`, `src/app/page.tsx`, `src/app/stock/[symbol]/page.tsx`, `src/app/api/refresh-quotes/route.ts`, `src/components/refresh-quotes-button.tsx`, `src/lib/providers/kis.ts`, `src/components/candle-chart.tsx`
  - 원인/이유: 외부 시세 조회 실패를 빈 값으로 처리해 API 설정 오류와 데이터 부재를 사용자가 구분할 수 없었다.
  - 수정: 대시보드·종목 상세·수동 갱신에 현재가 실패 원인과 캐시 사용 여부를 표시하고, 차트 API 오류를 차트 내부에 전달해 표시한다.

- **Finnhub 모의 시세·재무지표 제거** — `src/lib/providers/finnhub.ts`
  - 원인/이유: API 키가 없을 때 임의 가격과 재무지표가 실제 데이터처럼 표시될 수 있었다.
  - 수정: 키가 없으면 빈 상태 또는 기존 실데이터 캐시만 사용하고, 새 외부 조회에는 명확한 설정 오류를 반환하도록 가짜 데이터를 제거했다.

- **미국 주식 차트를 KIS 실제 일봉으로 교체** — `src/lib/providers/finnhub.ts`, `src/lib/providers/kis.ts`, `src/lib/providers/kis-overseas.ts`, `src/lib/providers/stooq.ts`, `tests/kis-overseas-candles.test.mjs`
  - 원인/이유: Finnhub 무료 키의 Candle API가 403을 반환하고 Stooq가 봇 검증 HTML을 반환하면, 기준가 100달러의 합성 캔들이 실제 차트처럼 표시·저장됐다.
  - 수정: Finnhub Candle 실패 시 기존 KIS 인증으로 미국 거래소 일봉을 조회하고, 실제 데이터가 없으면 빈 차트를 반환하도록 합성 데이터 폴백을 제거했다.

### 2026-07-21

- **발굴 전체 캐시 검사와 분할 갱신** — `src/lib/discover-run.ts`, `src/lib/screening-refresh.ts`, `src/lib/db/queries/screening.ts`, `src/lib/db/schema.ts`, `src/app/api/cron/refresh-screening/route.ts`, `vercel.json`
  - 원인/이유: 발굴할 때마다 고정 50종을 외부 API로 다시 조회해 범위가 좁고 실행 시간이 길었다.
  - 수정: 재무 데이터를 별도 DB에 30일간 캐시하고 브리핑 전 오래된 데이터 50종씩 갱신하며, 발굴은 매번 캐시된 전체 종목을 빠르게 룰 검사하도록 분리했다.

- **AI 판정 용어 질문 즉시 응답** — `src/app/api/ask-market/route.ts`, `src/lib/verdict-explanation.ts`, `tests/verdict-explanation.test.mjs`
  - 원인/이유: `매수검토·관망·회피` 의미 질문도 전체 시장 데이터와 AI를 호출해 불필요하게 느리고 시간 초과가 발생했다.
  - 수정: 판정 용어 설명은 DB와 AI를 거치지 않고 즉시 반환한다.

- **일반 AI 분석 모델을 Terra로 상향** — `src/lib/ai/llm.ts`
  - 원인/이유: `smart` tier가 구형 `gpt-4o`를 기본값으로 사용하고 있었다.
  - 수정: OpenAI `smart` 기본 모델을 `gpt-5.6-terra`로 변경하고 `fast`는 `gpt-4o-mini`로 유지했다.

- **브리핑 전용 상위 AI 모델 적용** — `src/lib/ai/llm.ts`, `src/lib/ai/briefing.ts`
  - 원인/이유: 브리핑이 일반 분석과 같은 `smart` 모델을 사용해 품질과 비용을 독립적으로 조정할 수 없었다.
  - 수정: 브리핑 전용 tier를 추가하고 OpenAI 기본 모델을 `gpt-5.6-terra`, Anthropic 기본 모델을 기존 Sonnet으로 설정했다.

- **대시보드 AI 질문 시간 초과 대응** — `src/app/api/ask-market/route.ts`, `src/components/market-question.tsx`
  - 원인/이유: 전체 Watchlist 리서치 컨텍스트와 AI 답변 생성이 기존 60초를 넘으면 Vercel 504 일반 텍스트 응답이 발생했다.
  - 수정: 질문용 뉴스·노트·최근 분석의 항목 수와 답변 길이를 줄이고 빠른 AI 모델을 사용한다. AI 호출은 60초에 중단하고 단계별 소요 시간을 기록하며, 함수는 프록시 제한보다 짧은 110초 안에 응답한다.

- **종목 검색의 비JSON 오류 응답 처리** — `src/components/search-dialog.tsx`
  - 원인/이유: 검색 API 장애 시 일반 텍스트 응답을 JSON으로 파싱하면 원본과 무관한 구문 오류가 표시됐다.
  - 수정: HTTP 상태와 응답 형식을 확인해 검색창 안에 명확한 오류를 표시한다.

### 2026-07-20

- **Watchlist 시세 기준 시각을 한국 시간으로 표시** — `src/components/stock-card.tsx`
  - 원인/이유: 서버 기본 시간대인 UTC로 시세 기준 시각이 표시됐다.
  - 수정: 시각 포맷에 `Asia/Seoul` 시간대를 명시했다.

- **모바일 상단 메뉴 가로 스크롤 적용** — `src/app/layout.tsx`
  - 원인/이유: 좁은 화면에서 메뉴가 줄바꿈되며 한글이 세로로 표시됐다.
  - 수정: 로고 너비를 유지하고 메뉴 영역에 가로 스크롤과 줄바꿈 방지를 적용했다.

- **브리핑 생성 시각을 한국 시간으로 표시** — `src/app/briefing/page.tsx`
  - 원인/이유: 서버의 기본 시간대가 UTC라 브리핑 생성 시각과 아카이브 날짜가 한국 시간과 다르게 표시됐다.
  - 수정: 날짜 포맷에 `Asia/Seoul` 시간대를 명시했다.

### 2026-07-16

- **발굴 상세 진입 시 접두어 없는 심볼 오류 수정** — `src/lib/discover-run.ts`, `src/lib/providers/types.ts`, `tests/parse-symbol.test.mjs`
  - AI가 `US:VZ` 대신 `VZ`를 반환해 watchlist 저장 후 상세 페이지에서 심볼 파싱 오류가 발생했음
  - 발굴 결과를 실제 후보의 정규 심볼로 치환하고, 이미 저장된 접두어 없는 미국·한국 심볼도 파서에서 호환

- **발굴 추천 종목 상세 이동 연결** — `src/components/discover-panel.tsx`
  - 추천 기업명이 클릭되지 않아 차트·재무·뉴스·AI 분석을 확인할 수 없었음
  - 기업명 클릭 시 watchlist 등록 후 기존 종목 상세 페이지로 이동하도록 연결

- **인증 쿠키 만료 1일로 단축** — `src/lib/auth.ts`
  - 개인용 금융 앱에서 30일간 유지되는 세션이 너무 길어 보안상 노출 범위를 줄일 필요가 있었음
  - 세션 토큰과 인증 쿠키의 최대 유효 시간을 24시간으로 변경
- **PWA 홈 화면 설치 보완** — `public/manifest.json`, `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png`, `src/app/layout.tsx`, `src/middleware.ts`
  - 원인/이유: standalone manifest는 있었지만 설치에 필요한 크기별 앱 아이콘과 iOS 웹앱 메타데이터가 없었다.
  - 수정: 앱 아이콘, manifest 아이콘·scope, Apple Web App 메타데이터를 추가하고 아이콘 파일을 인증 예외 처리해 홈 화면 실행 시 독립 앱처럼 열리게 했다.
- **대시보드 질문 리서치 컨텍스트 확장** — `src/app/api/ask-market/route.ts`, `src/components/market-question.tsx`
  - 원인/이유: 질문 기능이 현재가와 당일 등락률만 참고해 분석형 질문에도 답변이 지나치게 단순했다.
  - 수정: DB에 저장된 재무, 30일 가격 요약, 뉴스, 룰 평가, 투자 노트, 최근 AI 분석을 함께 제공하고 분석 질문에는 근거와 데이터 한계를 설명하도록 변경했다.
- **Vercel 의존성 빌드 허용** — `pnpm-workspace.yaml`
  - 원인/이유: pnpm이 esbuild와 sharp의 설치 스크립트를 미검토 상태로 차단해 Vercel 배포가 `ERR_PNPM_IGNORED_BUILDS`로 종료됐다.
  - 수정: 필요한 두 패키지의 빌드 스크립트만 명시적으로 허용했다.

### 2026-07-15
- **개인용 로그인 화면과 쿠키 인증** — `src/lib/auth.ts`, `src/app/login/page.tsx`, `src/middleware.ts`, `docs/연결_가이드.md`, `docs/MVP_구현계획서.md`
  - 원인/이유: Basic Auth는 별도 화면이 없고 배포 URL을 아는 사용자의 접근을 앱 UI 안에서 제어하기 어려웠다.
  - 수정: 비밀번호 로그인 화면, 만료 시각을 포함한 HMAC 서명 쿠키, 전체 경로 인증 미들웨어를 추가하고 배포 환경변수 안내를 갱신했다.

### 2026-07-13
- **Watchlist 자연어 질문 기능** — `src/app/api/ask-market/route.ts`, `src/components/market-question.tsx`, `src/app/page.tsx`
  - 원인/이유: 앱이 이미 불러온 종목 시세에서 상승·하락 종목을 자연어로 확인할 수 있는 경로가 없었다.
  - 수정: 기존 시세 캐시와 AI 공통 레이어를 재사용해 Watchlist 데이터만 근거로 답하는 API와 대시보드 질문 UI를 추가했다.

### 2026-07-10
- **관심 종목 시세 강제 새로고침** — `src/lib/cache.ts`, `src/app/api/refresh-quotes/route.ts`, `src/components/refresh-quotes-button.tsx`, `src/app/page.tsx`
  - 원인/이유: 대시보드의 일반 페이지 갱신은 2분 시세 TTL을 그대로 사용해 사용자가 즉시 최신 시세를 요청할 수 없었다.
  - 수정: 강제 조회 옵션과 watchlist 갱신 API, 대시보드 새로고침 버튼을 추가해 최신 공급자 데이터를 조회·저장한 뒤 화면을 갱신한다.

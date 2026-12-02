# Observability — 제안과 현재 한계

상태: 2026-12-01. 2번 주체별 타임라인(Swimlane)은 구현됐다. 나머지 화면은 조사·비교용 시안이며 실제 계측이 아니다.

## 사용자에게 답해야 하는 질문

어떤 요청을 처리하는 중인가? 누가 어떤 스킬/도구를 호출했는가? 왜 대기하는가? 어디서 실패하고 무엇을 다시 했는가? 어떤 버전이 리뷰되고 피드백은 어느 산출물을 가리키는가?

사용자는 2번 주체별 타임라인(Swimlane)을 기본 화면으로 선택했고, 현재 구현됐다. 기존 CLI 기록과 앱 실행이 같은 컴포넌트를 쓰며, 레인은 사용자·대기·에이전트 실행(Provider·역할)·스킬·도구·호스트다. 범위는 사용자 요청 하나 또는 실행 하나(기본은 최신, "전체" 선택 가능)이고, 검색·실패 필터는 범위 안에서 일치하지 않는 항목을 흐리게 한다. 항목은 클릭과 ←/→·Enter로 고른다. 확대는 "위치로 구분" 방식이다. 레인 위를 끌면 그 구간으로 바로 확대되고 확대 경로에 단계가 붙는다. 시간 눈금 줄을 끌거나 Shift를 누른 채 끌면 이동한다. 개요 띠의 박스는 끌어서 옮기고 양 끝으로 넓이를 바꾼다. 눈금 한 칸 단위, 막대 두 번 누르기, Ctrl/⌘+휠, W/S/A/D·0·Esc도 쓴다. 참고한 방식: Grafana(본문 끌기 확대·축 끌기 이동), Perfetto·Chrome DevTools·ECharts(개요 박스 이동·손잡이), Jaeger(보이는 구간 기준 연속 확대), Sentry(막대 두 번 누르기). 시안의 "가상 재생"은 구현하지 않는다. 호출 트리·노선도·산출물 지도는 비교안으로 보존하며 다섯 화면을 모두 MVP로 구현한다는 약속이 아니다.

## 공통 용어

- Task: 사용자가 달성하려는 목적. 여러 실행을 묶는 단위. 기존 Session과 자동으로 동일시하지 않는다.
- Run: 실제 Provider 실행 한 번. 교차 리뷰는 별도 Run이며 reviewedRunId/산출물 버전으로 연결한다.
- Span: 시작과 종료 또는 진행 상태를 가진 작업 구간. 도구·스킬·모델 호출 등 종류를 구분한다.
- Event: 승인 요청/답변 등 특정 시점의 사실. 정확한 시작/종료가 없으면 임의로 구간을 만들지 않는다.
- Link: 실제 근거가 있는 관계. 포함 관계(parent), 의존 관계(dependsOn), 재시도(retryOf), 리뷰(reviews), 피드백 대상(target)를 구분한다.
- Provenance: 해당 표시가 호스트 또는 Provider에서 관측됐는지, 관측값으로 계산됐는지, 확인 불가능한지에 대한 출처.

## 현재 구현에서 확인한 사실

`src/application/provider.ts`는 text/replaceText/tool(label)/usage만 전달한다. Claude의 tool_use는 이름으로, Codex의 item/started는 종류로 정규화된다. `src/application/desktop-service.ts`는 시간+라벨 이벤트를 최대 500개 보관하며 JSONL에는 run.started/run.ended와 일부 사용자 응답을 기록한다. 세부 도구의 시작·종료·ID·부모 관계·입출력을 공통 이벤트로 보존하지 않는다.

따라서 현재 데이터만으로 완전한 호출 트리, 병렬 실행 시간, 스킬 내부 실행 여부, 도구별 토큰을 복원할 수 없다. 선택된 skillId는 실행 요청의 증거이며 그 스킬의 모든 내부 단계가 실행됐다는 증거가 아니다. 어댑터가 정보를 버린 경우와 Provider가 제공하지 않는 경우를 구분해야 한다.

## 제안하는 최소 기록 계약

새 의존성보다 먼저 기존 어댑터의 경계에서 구조화된 사실을 보존한다.

- 공통 식별자: schemaVersion, eventId, sequence, sessionId, taskId, runId, spanId 및 있는 경우 source/native ID.
- 구간: kind, name, provider, start/end, status. unavailable은 null/unknown, 사용자 대기는 host 이벤트로 별도 기록.
- 관계: parentSpanId는 명시적 근거가 있을 때만. 시간순이라는 이유로 parent나 dependency를 추측하지 않는다.
- provenance: source + observed/derived/unknown + 누락 이유. native clock와 host 수신 시각을 구분하며 정밀한 Provider 내부 시간이 없으면 그 한계를 표시한다.
- usage: scope와 measured/unknown, native thread/turn ID, cumulative/delta/final/revised 의미를 보존. 현재 Codex 어댑터는 thread tokenUsage.total을 Run에 전달하므로 이번 실행만의 사용량이라고 단정할 수 없다. 누적값 반복 통지, 재개·compaction·reset을 구분하며 유효한 기준값이 없으면 Run 사용량은 unknown으로 둔다. Run 합계를 각 노드에 복사하거나 부모·자식 토큰을 중복 합산하지 않는다. 캐시 입력·출력도 명시한다.
- 입력·출력: 크기 제한, 비밀값 제거, 원본 참조. 전체 프롬프트·파일 내용·환경변수를 무조건 로그에 복제하지 않는다.
- 승인: requestId로 요청·사용자 응답 시도·상태 저장 완료·Provider 전달/실패를 구분한다. 현재 interaction.response.requested는 상태 저장 전 기록되므로 실제 승인 완료로 세면 안 된다.
- 피드백: feedbackId, 제출 시각, 사용자 내용, 대상 Run/산출물 버전, 수정/대체 관계를 보존한다. 승인·질문 답변과 별개이며 이후 적용은 적용 증거가 있을 때만 표시한다.
- 기록 완전성: append 정책과 중복 방지, 보관/잘림/누락 상태, Provider별 지원 범위를 표시한다. 현재 JSONL에는 도구 이벤트가 모두 기록되지 않고 500개 초과 UI 이벤트가 잘리며 산출물 수집 실패 시 run.ended도 누락될 수 있다. 기존 JSONL을 완전한 재생 로그라고 부르지 않는다.
- 중단/실패/재시작: 누락 종료를 성공으로 채우지 않는다. 끝난 실행과 재시도는 다른 ID로 연결한다.

Observability의 실행 사실은 host/Provider 이벤트에서 만들고, 모델이 A2UI 응답으로 그린 설명 그림과 구분한다. 모델의 “검증 완료” 서술이나 임의 그래프를 실제 도구 실행 증거로 승격하지 않는다. A2UI 설명은 사실의 출처를 참조하는 보조 표현이 될 수 있다.

UI는 같은 이벤트 집합의 여러 표현이어야 한다. 그래프와 타임라인이 각자 다른 사실을 만들면 안 된다. 원본 사실의 추가 기록과 조회용 요약을 분리하되 초기부터 별도 DB/서버 도입을 전제하지 않는다.

## 수직 실증 순서

1. 한 Run의 도구 시작/종료, 승인 요청/답변, 실패를 공통 ID로 기록하고 작은 타임라인에서 재생한다.
2. 실제 설치된 Claude/Codex에서 같은 사례를 실행해 전달 가능한 필드와 미지원 항목을 확인한다. 실행·모델 사용은 별도 명시된 실증 범위에서 수행한다.
3. JSONL 재생과 라이브 화면이 같은 결과를 내는지, 중복/순서 뒤바뀜/프로세스 종료/누락을 검증한다. 재개한 두 턴의 누적 사용량·기준값 부재와 승인 응답 저장 실패/재시도도 fixture로 검증한 뒤 Provider 실증으로 확인한다.
4. 실행 결과 버전→다른 Provider 리뷰→사용자 피드백을 잇고, 검토한 결과와 현재 파일이 다를 때 표시한다.
5. 스킬/서브에이전트는 관측 가능한 범위만 확장한다. 오래된 가져온 세션은 당시 없던 상세 계측을 소급 생성하지 않는다.

## 참고한 경계

- https://phrase-room-own.vercel.app/admin/?tab=graph — Aside 실제 화면 확인. 고정 구성요소 노선도 위 실행 경로, 미실행 점선, 같은 노드/시간 막대 선택과 상세 패널, 레인별 시간·턴 경계. root 참고 스크린샷은 `/tmp/brash-reference-graph.png`, `/tmp/brash-reference-swim.png`.
- https://docs.langchain.com/langsmith/observability-concepts — run/span, trace, thread를 구분하는 개념.
- https://docs.langchain.com/langsmith/studio — Agent Server API를 사용하는 Studio의 그래프/채팅 표현. CLI JSON 스트림만으로 Studio가 자동 통합되는 것은 아니다.

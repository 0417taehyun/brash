# 여러 세션 관리 — 설계 방향

상태: 인터랙티브 모의 시안. 실제 병렬 실행·대기열·창 종료 후 실행 유지 구현 아님.

사용자 방향: 마우스 친화적인 여러 에이전트 관리, 세션 묶음 탭, 접는 sidebar, 분할 창, 완료/실패/응답 요청 아이콘과 선택 가능한 소리. Electron 유지 후 성능 측정으로 기술 변경 판단.

## 화면과 실행을 분리

- 상단 탭은 Session Group(세션 참조와 배열). 여러 프로젝트를 포함할 수 있다. Workspace(실제 디렉터리)와 용어를 재사용하지 않는다.
- 기본 2분할은 구현·리뷰 비교, 4분할은 상태 개요, 집중 보기는 긴 대화·도식·승인 응답에 쓴다.
- 프로젝트·날짜·세션 이력 탐색은 별도 sidebar. 접더라도 다시 열기와 알림 접근을 남긴다.
- 초안은 세션에 귀속한다. pane/group 전환이나 제거는 Provider 변경, 원본 세션 삭제, Run 취소가 아니다.
- 묶음/배열/초안은 전역 개인 상태 제안에 속하며 프로젝트 .brash는 필요 없다.

## 같은 프로젝트 동시 실행

CLI 자체는 같은 프로젝트에서 동시 세션을 실행할 수 있다. 현재 Brash send는 같은 workspace/native binding의 pending 실행을 막고 review는 전체 pending을 제한한다. 이는 현재 앱 정책이며 TypeScript/Electron의 기술적 한계가 아니다.

사용자는 사전 경고와 조율을 거쳐 동시에 작업할 수 있는 방향을 선호했다. 겹치는 프로젝트에서 진행 중인 세션을 보여주고 기존 폴더에서 계속, 별도 worktree 사용, 기존 작업 뒤 시작을 선택하는 UI를 제안한다. 미래에 수정할 파일 전체를 알 수 없으므로 사전 경고가 충돌 방지를 보장하지 않는다. worktree는 명시적인 파일 작업이며 시안에서 선택한다고 실제 생성하지 않는다. 단순 경고 승인만으로 host 도구 승인 정책을 완화하지 않는다.

## 실행 유지와 알림

사용자는 창을 닫아도 작업이 유지되는 것을 제품 목표로 추가했다. 화면 닫기, Run 중단, 앱 전체 종료의 의미를 분리해야 한다. 현재 실제 Brash close는 진행 중 실행을 중단하므로 별도 실행 수명 설계와 검증이 필요하다. Renderer 재생성, 창만 닫기, 앱 강제 종료, 시스템 잠자기/재시작을 같은 보장으로 묶지 않는다.

확인된 terminal 결과와 유효한 interaction ID로 성공/실패/응답 대기를 판정한다. idle 또는 텍스트 출력 중단을 성공으로 해석하지 않는다. 실행 상태와 안 읽은 알림은 별도 상태다. 알림 클릭은 해당 세션 탐색이지 승인 응답이 아니다. 실제 구현에서는 dedupe·권한·방해금지·연속 이벤트 묶음·만료된 요청 처리가 필요하다. 시안은 모의 알림이며 OS 전달 보장이 아니다.

## 성능과 기술 선택

Electron을 유지한다. 여러 CLI 프로세스 실행과 파일 수정 충돌은 다른 문제다. Rust로 바꿔도 동일 파일 경쟁은 자동으로 해결되지 않는다. 추후 여러 세션의 스트림/그래프/로그 동시 갱신 조건에서 입력 지연·프레임 응답성·메모리·CPU·로그 처리량을 측정한다. 병목이 확인되면 batch/virtualization/worker/helper 등 원인에 맞는 방법을 비교하고 기술 변경을 판단한다. 이번 시안에서 성능 시험을 완료했다고 보고하지 않는다.

## 참고

- [Herdr Desktop README](https://github.com/herdrdev/herdr-app/blob/master/README.md): Space/tab/pane, cross-space agent 탐색, core가 process 소유. pane/tab 닫기가 터미널 종료인 동작은 Brash 제안과 다르다.
- [Herdr 상태 문서](https://herdr.dev/tui/docs/agents/): idle은 완료 의미가 아님.
- [Herdr 알림 문서](https://herdr.dev/tui/docs/configuration/#notifications): TUI 알림/소리 옵션이며 모든 Desktop 버전의 기능으로 확대 해석하지 않음.
- [Arc Split View와 Focus](https://start.arc.net/find-focus): 분할 구성을 다시 방문하는 탭, sidebar 숨김. Brash 2/4분할은 자체 비교안이다.

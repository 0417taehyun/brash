# 대화 안에서 직접 CLI 사용 — 구현 전 제안

가능하다. 추천은 세션 화면에 **대화 / 터미널**을 명시적으로 선택하게 하고, 터미널은 그 세션에 연결된 별도 실행 자원으로 취급하는 방식이다. `ls`를 쓰면 에이전트에게 묻는 것인지 로컬에서 실행하는 것인지 입력 내용으로 추측하지 않는다. 메인 화면에서도 먼저 대상 프로젝트/터미널을 보여준다. 모드별 초안을 분리하고 전환만으로 실행하지 않는다.

이번 작업은 기존 코드와 공식 자료 조사다. 터미널 구현, 의존성 설치, PTY 생성, 사용자 명령 실행, 모델 호출은 하지 않았다. 사용자가 언급한 ‘변환’의 구체적 의미가 확정되지 않았으므로 자연어→명령 자동 변환이나 자동 실행을 요구사항으로 만들지 않았다.

## 세 가지 선택

| 방식                                 | 제공하는 경험                                                                  | 한계/비용                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 제한된 명령 실행기                   | 정해진 프로그램+인자를 실행하고 결과 표시. 앱이 디렉터리 탐색을 제공할 수 있음 | shell alias/export/pipes/대화형 프로그램을 지원하는 일반 터미널이 아님. `cd`를 별도 앱 상태로 구현해도 셸 상태와 같지 않음 |
| **명시적 터미널 모드 + 지속 PTY 셸** | `cd`, `ls`, 셸 환경/히스토리, Ctrl-C, 대화형 도구를 익숙하게 사용              | PTY 수명·크기·입출력·권한·버퍼 및 native module 배포 검증 필요. 사용자 요구가 ‘평소 CLI 그대로’라면 가장 정직한 선택       |
| 외부 터미널 열기                     | 기존 Terminal/iTerm 환경 활용                                                  | 앱 안의 출력 선택·문맥 첨부·관측 연결이 약함. 빠른 우회책이지 동일한 UX는 아님                                             |

Node의 exec는 셸을 실행하고 execFile은 기본적으로 직접 프로그램을 실행한다. 각각 한 번 실행한 자식 프로세스는 다음 호출의 셸 환경이 되지 않는다. 따라서 매번 exec('cd …')를 호출하는 방식으로 연속 터미널처럼 보이면 안 된다. 진짜 셸의 `cd`는 그 지속 셸의 cwd를 바꾸며 Electron main의 process.chdir로 구현하면 여러 세션에 영향을 줄 수 있다. [Node child_process](https://nodejs.org/api/child_process.html)

xterm.js는 화면/터미널 시퀀스 처리 계층이며 셸 실행 자체가 아니다. node-pty는 PTY 프로세스의 읽기·쓰기·resize를 제공하고 macOS를 지원한다. Electron 배포 환경에서 native module 빌드·ABI·패키징은 따로 검증해야 한다. 기존 Provider용 pipe spawn이 그대로 완전한 터미널이 되는 것은 아니다. [xterm.js 문서](https://xtermjs.org/docs/), [node-pty 공식 README](https://github.com/microsoft/node-pty)

## 프로젝트·세션·cwd

- `AppSession → TerminalSession(terminalId, initialWorkspace, lifecycle)` 연결을 제안한다. split pane이 같은 세션을 보여준다고 셸을 복제하지 않는다. 첫 범위는 앱 세션당 터미널 하나로 충분하다.
- 터미널 cwd와 에이전트 실행 workspace는 분리한다. `cd ../other` 후 대화로 돌아와도 기존 Claude/Codex native session의 workspace·모델/스킬 catalog 범위를 몰래 바꾸지 않는다. 다른 프로젝트에서 에이전트 작업을 원하면 별도 프로젝트/세션 선택 흐름으로 연결한다.
- 현재 셸 cwd를 UI에 보여주려면 확인 가능한 shell integration/관측이 필요하다. prompt 문자열만 파싱해 확정하거나 입력한 cd가 성공했다고 추정하지 않는다. 초기 cwd/보고된 cwd/미확인을 구분한다. 원격 ssh나 tmux 내부 경로를 로컬 프로젝트로 오인하지 않는다.
- 패널 닫기, PTY 종료, 앱 종료 이후 유지가 다른 동작이다. 첫 구현의 종료 정책을 명시하고 실제 background service가 없는 상태에서 앱 재시작 뒤 셸 연속성을 약속하지 않는다.

현재 근거: `contracts/desktop.ts`의 workspacePath/nativeSession, `application/desktop-service.ts:168–186`의 workspace/native-session 잠금, `:221–231`의 workspace별 catalog/skill resolve, Provider resume에 전달되는 cwd. 터미널 도입이 이 기존 잠금을 자동 해제하지 않는다. 같은 파일을 사람이 셸에서 수정해도 에이전트와 충돌할 수 있으므로 사용자가 요청한 사전 경고·조정 정책과 연결할 수 있다.

## 입력 권한과 IPC

사용자가 터미널 모드에서 직접 보낸 명령은 사용자의 명령이다. 모델이 제안한 도구 실행과 같은 승인 큐에 넣어 매번 재확인해야 한다는 뜻은 아니다. 반대로 에이전트 출력·A2UI·산출물 HTML은 터미널 입력 권한을 얻지 않는다. 에이전트의 도구 승인 제한을 터미널 채널로 우회시키지 않는다. 자연어 제안은 검토 가능한 입력 초안으로 옮기는 별도 사용자 동작이 될 수 있다.

현재 `docs/architecture.md:36`은 generic arbitrary-command bridge를 금지한다. 터미널은 명령 실행 권한을 새로 추가하므로 문서/계약/검증을 함께 바꾸어야 한다. 단순 `execute(command,cwd,env)` IPC를 붙이는 변경이 아니다. host가 만든 terminalId에 한정한 open/input/resize/close/subscribe와 상태·크기 제한, 소유 renderer 검증이 필요하다. 입력 bytes를 받는 좁은 API도 셸 권한 자체를 좁혀 주지는 않는다. 같은 renderer의 코드가 호출 가능하므로 trusted UI와 산출물 iframe 경계를 유지한다.

현재 main은 정확한 sender/mainFrame URL을 검증하고 nodeIntegration=false, contextIsolation=true, sandbox=true를 사용한다. 이 원칙을 유지하고 PTY는 main/별도 host adapter가 소유한다. preload에서 raw ipcRenderer나 Node/shell 전체를 노출하지 않는다. [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [context isolation](https://www.electronjs.org/docs/latest/tutorial/context-isolation)

셸 프로그램 경로·초기 cwd·환경은 host가 별도 인자로 설정한다. 렌더러 문자열을 `cd "${path}"; ${command}`처럼 조립해 이중 해석시키지 않는다. 사용자가 실제 터미널에 보낸 셸 문법은 그대로 셸에서 해석되지만, 경로 첨부/앱 metadata가 몰래 명령 조각이 되어서는 안 된다.

## 출력과 관측

터미널 출력은 신뢰하지 않는 바이트 스트림이다. HTML로 넣지 않고 terminal renderer에서 처리한다. 출력이 만든 링크/제어 시퀀스가 파일 읽기·앱 IPC·임의 프로토콜 실행·자동 클립보드 접근으로 이어지지 않게 링크와 부가 기능을 제한한다. 키 입력과 비밀번호도 renderer를 지나므로 터미널 키 입력 전체를 기본 기록하거나 모델에 자동 전달하지 않는다. [xterm.js security](https://xtermjs.org/docs/guides/security/), [link handling](https://xtermjs.org/docs/guides/link-handling/)

빠른 출력은 별도 backpressure와 bounded scrollback이 필요하다. 화면에서 잘린 내용이나 로그 누락은 표시하고 성공으로 취급하지 않는다. 공식 flow-control 문서도 producer 속도가 렌더러 처리량을 넘을 수 있음을 다룬다. 여기서 제시된 수치는 이 앱의 성능 측정치가 아니다. [xterm.js flow control](https://xtermjs.org/docs/guides/flowcontrol/)

‘출력 선택 → 대화에 첨부’ 또는 ‘파일 선택 → 현재 세션 첨부’를 사용자 동작으로 제공한다. 경로, 출처 터미널/시간, 제한된 출력 구간을 보여주고 기존 파일 검증·복사/권한 경계를 통과시킨다. 경로 문자열을 보였다는 이유로 앱에 임의 경로 읽기 권한을 주지 않는다.

관측에서는 actor=user, origin=terminal을 agent tool과 구분한다. PTY 시작/종료, 입력 전송, 출력 수신은 기록 가능하지만 Enter가 눌렸다고 하나의 명령이 시작·성공했다고 단정할 수 없다. multiline/prompt/대화형 입력과 명령 경계는 다르다. 정확한 command start/end/exit/cwd를 표시하려면 shell integration을 검증하고 없으면 unavailable로 둔다. raw PTY는 stdout/stderr를 일반 pipe처럼 항상 분리하지 못한다. 수동 명령에 모델 토큰을 붙이지 않는다.

## 첫 구현 범위 제안

macOS에서 명시적 터미널 모드 하나, 세션당 지속 셸 하나, `cd → pwd/ls` 상태 유지, Ctrl-C·resize·종료, 모드별 초안, 선택한 출력만 대화에 첨부하는 흐름부터 검증한다. 한국어 IME/붙여넣기/멀티라인, 셸 실패·종료, 출력 폭주, 다른 세션으로 잘못된 입력 전달 방지, untrusted iframe의 접근 거부를 포함한다. 임의 프로그램 실행·사용자 shell startup 설정과 앱 종료 뒤 지속성은 공개 범위와 검증 결과로 설명해야 한다. UI만 추가한 상태를 ‘터미널 구현 완료’로 부르지 않는다.

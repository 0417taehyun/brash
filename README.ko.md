# Brash — Bring out of a Shell

[English](README.md) · [한국어](README.ko.md)

Brash는 이미 쓰고 있는 Claude Code와 Codex CLI를 위한 macOS 데스크톱 앱입니다. 두 CLI를 한 대화 창에서 실행하고, 무엇을 했는지 보여 줍니다. 어떤 도구를 불렀는지, 각 단계가 얼마나 걸렸는지, 무엇을 만들었는지 볼 수 있습니다.

## 필요한 것

- macOS
- Node.js 24 또는 26
- 설치하고 로그인한 Claude Code 또는 Codex CLI

## 빠른 시작

```sh
npm ci
npm run desktop:install
npm run desktop:demo
```

`desktop:demo`는 데이터를 `~/.brash-demo`에 둡니다. `npm run desktop:start`는 앱의 기본 데이터 폴더를 씁니다.

## 할 수 있는 것

- Claude Code나 Codex와 대화하고 모델·추론 수준·스킬을 고릅니다.
- 기존 CLI 대화를 프로젝트별로 찾아보고, 그 대화를 그대로 이어 갑니다.
- 대화가 가리키는 HTML·도식·이미지를 Viewer에서 엽니다.
- 실행마다 Observability 타임라인으로 따라가고, 끌어서 구간을 확대합니다.
- 메모와 용어를 Memory에 두고 다음 요청에 함께 보냅니다.
- 끝난 실행을 다른 Provider에게 리뷰받습니다.

Brash는 기존 CLI 로그인을 그대로 쓰고, API 키를 묻지 않습니다. 대화는 이 컴퓨터에 평문으로 저장됩니다.

## 더 알아보기

- [Architecture](docs/architecture.md): 레이어, 데이터와 개인정보, 한계
- [Coding standards](CODING_STANDARDS.md): 코드를 바꾸고 확인하는 방법
- [Glossary](GLOSSARY.md)

개발 버전입니다. 실제 프로젝트에 쓰기 전에 [Limitations](docs/architecture.md#limitations)를 확인하세요.

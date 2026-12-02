# Brash — Bring out of a Shell

[English](README.md) · [한국어](README.ko.md)

Brash is a macOS desktop app for the Claude Code and Codex CLIs you already use. It runs them in one chat window and shows what they did: the tools they called, how long each step took, and what they produced.

## Requirements

- macOS
- Node.js 24 or 26
- Claude Code or Codex CLI, installed and logged in

## Quick start

```sh
npm ci
npm run desktop:install
npm run desktop:demo
```

`desktop:demo` keeps its data in `~/.brash-demo`. `npm run desktop:start` uses the app's default data folder.

## What you can do

- Chat with Claude Code or Codex, and pick the model, effort and skill.
- Browse your existing CLI conversations by project and continue one in place.
- Open the HTML, diagrams and images a conversation points to in the Viewer.
- Follow each run on the Observability timeline, and drag across it to zoom in.
- Keep notes and terms in Memory and send them with the next request.
- Ask the other provider to review a finished run.

Brash uses your existing CLI login; it never asks for API keys. Conversations are stored on this machine in plain text.

## Learn more

- [Architecture](docs/architecture.md): layers, data and privacy, limitations
- [Coding standards](CODING_STANDARDS.md): how to change and check the code
- [Glossary](GLOSSARY.md)

This is a development build. See [Limitations](docs/architecture.md#limitations) before using it on real projects.

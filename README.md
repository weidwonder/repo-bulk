# repo_bulk

**A zero-dependency, purely programmatic meta-workspace CLI (`bulk`) that gives developers and AI coding agents a unified architecture map, cross-repo SemVer gates, and permission-safe sync across multi-repository systems.**

English | [简体中文](./README.zh-CN.md)

[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Platforms: macOS | Linux | Windows](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue.svg)](#installation)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-zero-brightgreen.svg)](#why-repo_bulk)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](./LICENSE)

---

## At a Glance

Instead of cloning every microservice into a giant folder or feeding raw multi-repo trees into an AI context window, `repo_bulk` extracts only **two contract files** per child repository (`engineering-context/dependencies/*.md` top-level files and `CHANGELOG.md`), validates reality against your design-first `docs/ARCHITECTURE.md`, and exposes deterministic CLI navigation plus an auto-linked AI agent skill.

```mermaid
flowchart LR
    U["Developer / AI Agent"] --> CLI["Global bulk CLI<br/>(~/.bulk/bin/bulk)"]
    CLI -->|"reads design truth"| ARCH["docs/ARCHITECTURE.md<br/>Expected Deps Table"]
    CLI -->|"zero-invasion symlink (--light)<br/>or clean clone (--real)"| REPOS["Nested Repo Groups<br/>services/core/* · libs/*"]
    REPOS -->|"extracts only top-level<br/>dependencies/*.md + CHANGELOG.md"| SUM[".bulk/summary.yaml<br/>Desensitized Shared Index"]
    CLI -->|"permission errors & local_link<br/>isolated per machine"| LOC[".bulk/.local/state.yaml<br/>gitignored"]
```

Example `bulk nav` output (Layer 1 index — concise enough for any AI context window, with explicit freshness & source):

```text
# repo_bulk 分层导航 · 全局总索引（Layer 1）
上次刷新时间：2026-12-23T08:30:00.000Z（来源：local）

## 组：libs
| 实体 ID | 一句话定位 | 当前版本 | 扇入/扇出 | 状态/漂移标记 |
|---|---|---|---|---|
| pay-sdk | Unified payment client SDK | 2.0.0 | 1/0 | 轻量 |

## 组：services/core
| 实体 ID | 一句话定位 | 当前版本 | 扇入/扇出 | 状态/漂移标记 |
|---|---|---|---|---|
| order-svc | Core order workflow service | 1.1.0 | 0/1 | 轻量 |
```

> **Note:** CLI terminal output messages and section headers are currently localized in Chinese; all commands, flags, exit codes, and YAML/Markdown schemas work identically across macOS, Linux, and Windows.

---

## Table of Contents

- [Why `repo_bulk`?](#why-repo_bulk)
- [Prerequisites](#prerequisites)
- [Quick Start (3 Minutes)](#quick-start-3-minutes)
- [Installation](#installation)
- [Core Workflows](#core-workflows)
- [Configuration & Environment Variables](#configuration--environment-variables)
- [Directory Layout](#directory-layout)
- [What `repo_bulk` Does NOT Do](#what-repo_bulk-does-not-do)
- [Troubleshooting](#troubleshooting)
- [Uninstall](#uninstall)
- [Contributing & Testing](#contributing--testing)
- [License](#license)

---

## Why `repo_bulk`?

- **Zero-invasion local symlinks by default (`--light`)** — Adding a local Git repo creates a directory symlink (NTFS junction on Windows) without writing `.bulk` or touching `.git/info/exclude` inside your original repo.
- **Design-first architecture drift detection** — Compares actual cross-repo dependencies against the expected dependency table in `docs/ARCHITECTURE.md`, with warning mode by default and `--strict` blocking for CI.
- **Deterministic cross-repo SemVer gates** — Checks breaking changes before merge (`--check-merge`), enforces SemVer bumps on release including `0.x` rules (`--check-release`), maps blast radius (`--upstream-impact`), and runs 5-step downstream upgrade verification (`--check-upgrade`).
- **Permission-aware partial sync & desensitized sharing** — Developers without access to every repository still sync what they can; inaccessible repos degrade safely to empty stubs recorded only in gitignored `.bulk/.local/state.yaml`, never overwriting shared `.bulk/summary.yaml` (which stores zero source code and zero internal file:line call sites).
- **Global workspace registry + auto-distributed AI skill** — Address any workspace from anywhere via `bulk -w <name>`. Installing `bulk` automatically symlinks the bundled `repo-bulk` skill into detected Codex, Antigravity, and ZCode user skill directories.
- **Zero dependencies, zero tracked JSON** — Pure Node.js ≥20 ESM + Git CLI. Every config and state file is YAML or Markdown.

### Comparison with Existing Tools

| Category | Examples | Primary Focus | How `repo_bulk` Differs |
|---|---|---|---|
| **Multi-repo runners** | `mani`, `gita`, `meta`, `repo`, `vcstool` | Bulk cloning and running Git/shell commands across repos | Adds design-vs-reality architecture drift checks, SemVer breaking-change gates, permission-isolated desensitized summaries, and layered AI navigation |
| **Multi-agent launchers** | AWS Labs `CAO`, `Emdash`, `Conductor`, `Gas Town` | Spawning and supervising multiple agent CLI processes via tmux/GUI | **Zero built-in AI & zero agent launcher runtime** — stays strictly deterministic and delegates agent execution to your host tool via a standard skill |
| **Cross-repo MCP indexers** | `Repowise`, code-graph MCP servers | Full-source indexing, vector search, and resident MCP servers | **Zero runtime servers & zero full-source cloning required** — works offline on plain Git + YAML/Markdown even when a developer lacks access to all repos |

---

## Prerequisites

- **Node.js ≥ 20** (ESM runtime; zero `npm install` needed)
- **Git CLI** (reuses your existing SSH keys or Git Credential Helper in non-interactive mode)
- **OS**: macOS, Linux, or Windows (tested on both macOS and Windows with Node 22 + Git for Windows)

---

## Quick Start (3 Minutes)

```bash
# 1. Clone and install globally to ~/.bulk/ (auto-links detected AI host skills)
git clone https://github.com/weidwonder/repo-bulk.git
cd repo-bulk
node ./install.mjs

# 2. Create and globally register a new multi-repo workspace anywhere
bulk create ~/work/my-platform

# 3. Register child repos (default --light: zero-invasion symlink for local repos, empty stub for remote URLs)
bulk -w my-platform add ~/code/order-svc --group services/core
bulk -w my-platform add https://github.com/org/pay-sdk.git --group libs

# 4. Inspect the layered architecture index & run deterministic validation from any directory
bulk -w my-platform nav
bulk -w my-platform validate
```

Expected confirmation after step 1:

```text
repo_bulk 全局安装完成：
- 安装根目录 (BULK_HOME)：~/.bulk
- CLI 运行时：~/.bulk/app/cli
- 可执行入口：~/.bulk/bin/bulk（Windows: ~/.bulk/bin/bulk.cmd）
- Agent 技能源：~/.bulk/skills/repo-bulk
```

---

## Installation

### macOS / Linux (`bash` / `zsh`)

```bash
# Optional: preview the install plan with zero file writes
node ./install.mjs --dry-run

# Install into ~/.bulk/ (override with --home or BULK_HOME)
node ./install.mjs
```

If a writable user bin directory already in your `PATH` (such as `~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, or `/usr/local/bin`) has no conflicting `bulk` binary, the installer links `bulk` automatically. Otherwise add it to your shell profile:

```bash
export PATH="$HOME/.bulk/bin:$PATH"
```

### Windows (`PowerShell`)

```powershell
# Optional: preview the install plan with zero file writes
node .\install.mjs --dry-run

# Install into %USERPROFILE%\.bulk\ (creates bulk.cmd and NTFS junctions for detected hosts)
node .\install.mjs

# Add to PATH (current session; add to your PowerShell profile or System Environment Variables for persistence)
$env:Path += ";$env:USERPROFILE\.bulk\bin"
```

### Verify Installation

```bash
bulk --help
```

### Automatic AI Agent Skill Linking

After installing `$BULK_HOME/skills/repo-bulk/`, the installer probes for installed hosts and creates safe directory symlinks (NTFS junctions on Windows):

| Host Tool | Detection Condition | Managed Symlink Path |
|---|---|---|
| **Codex** | `~/.codex` exists | `~/.codex/skills/repo-bulk` |
| **Antigravity** | `~/.gemini` or `~/.gemini/config` exists | `~/.gemini/config/skills/repo-bulk` |
| **ZCode** | `~/.zcode` exists | `~/.zcode/skills/repo-bulk` |

- Missing host directories are skipped cleanly (no empty directories created).
- Existing non-`repo_bulk` folders or external symlinks are **never overwritten** (warn and skip).

### Installer Options

| Flag | Description |
|---|---|
| `--home <dir>` | Custom installation root (default `$BULK_HOME` or `~/.bulk`) |
| `--no-bin-link` | Install to `$BULK_HOME/bin/` only without creating a PATH bin symlink |
| `--dry-run` | Print the install or uninstall plan without modifying any files |
| `--uninstall` | Run safe uninstallation (equivalent to `bulk uninstall`) |
| `--yes`, `-y` | Skip interactive confirmation for `--uninstall` |

---

## Core Workflows

### 1. Register Repositories & Manage Nested Groups

```bash
# Organize arbitrary nested logical groups (directories = logical groups)
bulk -w my-platform group create services/core
bulk -w my-platform group create skills/domain/billing
bulk -w my-platform group list

# Local Git repo with default --light: creates a zero-invasion symlink (Windows junction)
# Re-running on an already-registered empty stub upgrades that stub in-place to a local symlink
bulk -w my-platform add ~/code/user-svc --group services/core

# Remote URL with default --light: extracts contract files only, keeps an empty stub
bulk -w my-platform add https://github.com/org/pay-sdk.git --group libs

# Explicit --real: clones an independent working copy into the workspace
# (For local repos, clones cleanly from origin when present, without touching the original repo)
bulk -w my-platform add ~/code/user-svc --group services/core --real

# Track multiple branches of the same repo as independent entities
bulk -w my-platform add https://github.com/org/pay-sdk.git --branch release/2.0 --group v2 --id pay-sdk-v2

# Move entities across groups
# Real repos block if dirty or having active worktrees; local symlinks move directly without touching the target repo
bulk -w my-platform group move order-svc services/core

# Lifecycle management (remove deletes only the symlink for linked repos; real repos keep local source)
bulk -w my-platform remove <entity-id>
bulk -w my-platform archive <entity-id>
bulk -w my-platform unarchive <entity-id>
```

> `--light` and `--real` are mutually exclusive. Any lightweight entity (stub or local symlink) can be converted to an independent real clone later via `bulk pull --entity <id> --materialize` (atomic staging clone under `.tmp/`; on failure, the original symlink and `local_link` remain intact).

### 2. Permission-Safe Sync & Refresh

```bash
# Pull authorized non-lightweight repos; unauthorized repos stay stubs without overwriting shared summaries
bulk -w my-platform pull [--group <group>] [--entity <id>] [--materialize]

# Two-step safe push: runs local validation first and prints a preflight table
# Non-interactive terminals exit 0 without pushing unless --yes is passed; protected branches & invalid repos skip safely
bulk -w my-platform push [--group <group>] [--entity <id>] [--yes] [--force-invalid]

# Refresh stubs/.bulk links (skips local symlinks), re-extract contract files, and rebuild summary.yaml + STATUS.md
bulk -w my-platform refresh [--group <group>] [--source <local|ci>] [--quiet]
```

### 3. Deterministic Validation, SemVer Gates & Layered Navigation

```bash
# Full or scoped validation: profile cards (<=5,000 chars), dep formats, .gitignore mistakes,
# 4 build manifests (package.json / go.mod / pyproject.toml / pom.xml), cycles, and architecture drift
bulk -w my-platform validate [--group <group>] [--entity <id>] [--strict]

# Export a read-only Markdown draft of the expected dependency table for docs/ARCHITECTURE.md
bulk -w my-platform export-deps-draft [--group <group>]

# Upstream pre-merge CHANGELOG gate (compatible with merge-gate="pr" release commits)
bulk validate --check-merge <dir|entity-id> [--base <ref>]

# Upstream release SemVer bump gate (enforces 1.x+ major and 0.x minor breaking-change rules)
bulk validate --check-release <dir|entity-id>

# Downstream 5-step upgrade compatibility check (supports --target 未发布 dry-run)
bulk -w my-platform validate --check-upgrade <downstream> --upstream <upstream> [--target <version|未发布>]

# Upstream Spec blast-radius query: list all in-scope dependents, locked versions, ranges, and interfaces
bulk -w my-platform validate --upstream-impact <upstream-id>

# Layered AI agent navigation
bulk -w my-platform nav                       # Layer 1: compact global index by nested group
bulk -w my-platform nav order-svc             # Layer 2: 1-2 hop deps + breaking changes + full profile card
bulk -w my-platform nav createOrder           # Keyword search across entities, groups, and interfaces
```

### 4. Global Workspace Registry & Cross-Directory Addressing

```bash
bulk list                        # List all registered workspaces, paths, existence, and entity counts
bulk unregister my-platform      # Remove from ~/.bulk/workspaces.yaml only (never deletes disk files)
bulk -w my-platform nav          # Target any registered workspace by name or path from anywhere
```

### 5. CI Integration

Ready-to-use templates for GitHub Actions, GitLab CI, and Alibaba Cloud Codeup Flow live in [`ci-templates/`](./ci-templates/README.md), including a cross-platform Ubuntu/macOS/Windows test workflow template ([`ci-templates/github-actions-test.yml`](./ci-templates/github-actions-test.yml)).

---

## Configuration & Environment Variables

### Environment Variables

| Variable | Type | Default | Description |
|---|---|---|---|
| `BULK_HOME` | path | `~/.bulk` (`%USERPROFILE%\.bulk` on Windows) | Global install root holding `app/`, `bin/`, `skills/`, `workspaces.yaml`, and `install-manifest.yaml` |
| `GIT_SSH_COMMAND` | string | `ssh -o BatchMode=yes -o ConnectTimeout=10` | Non-interactive SSH transport override used by Git operations |

### Workspace Config (`.bulk/config.yaml`)

| Key | Type | Default | Description |
|---|---|---|---|
| `version` | number | `2` | Workspace schema version |
| `workspace_name` | string | `<dir-name>` | Display name of the meta-workspace |
| `architecture_doc` | string | `docs/ARCHITECTURE.md` | Path to the design-first architecture doc containing the expected dependency table |
| `cascade_allowlist` | string[] | `[]` | Allowed org/host/path prefixes for automatic dependency cascading; **fail-closed when empty** |
| `protected_branches` | string[] | `[]` | Global protected branch list skipped automatically by `bulk push` |
| `sync.concurrency` | number | `6` | Bounded concurrency limit for `pull` / `push` / `refresh` |
| `sync.timeout_seconds` | number | `30` | Per-repository Git operation timeout in seconds (overridable via `--timeout`) |

---

## Directory Layout

### Global Install Root (`$BULK_HOME`)

| Path | Purpose |
|---|---|
| `app/cli/` | Global `bulk` CLI runtime (`bulk.mjs`, `bin-entry.mjs`, `lib/*.mjs`) |
| `bin/bulk` & `bin/bulk.cmd` | Cross-platform executable wrappers |
| `skills/repo-bulk/` | Authoritative Agent skill bundle (symlink target for Codex / Antigravity / ZCode) |
| `workspaces.yaml` | Global unique name ↔ path workspace registry (preserved on reinstall) |
| `install-manifest.yaml` | Installed version and managed symlink inventory |

### Workspace Root (Created by `bulk create`)

| Path | Purpose |
|---|---|
| `AGENTS.md` | Minimal `repo_bulk` workspace declaration (pointing to the `repo-bulk` skill) + workspace global memory |
| `docs/ARCHITECTURE.md` | Design-first system architecture and expected inter-repo dependency table |
| `.bulk/config.yaml` | Workspace configuration (`cascade_allowlist`, `protected_branches`, `sync`) |
| `.bulk/registry.yaml` | Shared entity registry (never stores personal local symlink paths) |
| `.bulk/repos/<id>/profile.md` | Centralized entity profile card (validated: one-liner required, ≤5,000 chars) |
| `.bulk/summary.yaml` & `.bulk/STATUS.md` | Auto-generated desensitized shared summary (do not hand-edit) |
| `.bulk/.local/state.yaml` | Machine-local gitignored state (`no_access` status and `local_link` paths) |

---

## What `repo_bulk` Does NOT Do

- **No built-in AI or LLM API calls** — Every extraction, validation, and gate runs deterministically offline.
- **No external agent launcher or tmux orchestrator** — Multi-agent L1/L2/L3 collaboration principles live in [`skills/repo-bulk/references/collaboration.md`](./skills/repo-bulk/references/collaboration.md) and rely on your host tool's native capabilities.
- **No full-disk repository scanning** — Repositories are registered explicitly via `bulk add` so workspaces stay intentional and noise-free.
- **No mutation of original local repos** — Adding a local path (`--light` or `--real`) and running any subsequent command never writes `.bulk` or modifies Git state inside the original directory.
- **No platform OpenAPI calls for branch protection** — Protection is detected from `.bulk/config.yaml`, child `AGENTS.md` `merge-gate="pr"`, and remote push rejection messages.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `command not found: bulk` | `$BULK_HOME/bin` is not in `PATH` | Add `~/.bulk/bin` (`%USERPROFILE%\.bulk\bin` on Windows) to `PATH`, or invoke `~/.bulk/bin/bulk` / `%USERPROFILE%\.bulk\bin\bulk.cmd` directly |
| Remote repo has only `.bulk` stub, no source | `bulk add` defaults to `--light` (stubs for remote URLs; symlinks for local paths) | Upgrade an existing stub to a local symlink via `bulk add <local-path>` (matching `origin` and branch), or clone a real copy via `bulk pull --entity <id> --materialize` (or pass `--real` on initial `add`) |
| Cascade skipped due to allowlist | `cascade_allowlist` in `.bulk/config.yaml` is empty (fail-closed) | Add trusted org/host prefixes to `cascade_allowlist` or register upstream repos manually with `bulk add` |
| `bulk -w <name>` reports missing path | Workspace directory was moved or deleted manually | Run `bulk unregister <name>` to remove the stale registry entry |

---

## Uninstall

```bash
# Preview the uninstall plan with zero deletions
bulk uninstall --dry-run

# Execute safe uninstall (equivalent to node ./install.mjs --uninstall --yes)
bulk uninstall --yes
```

Uninstall verifies every symlink via `lstatSync` and removes **only** symlinks pointing inside `$BULK_HOME` plus `$BULK_HOME` itself. It **never** deletes any user workspace directory, child repository, or third-party skill.

---

## Contributing & Testing

[Issues](https://github.com/weidwonder/repo-bulk/issues) and pull requests are welcome. Please keep the repository's core invariants intact: **zero third-party npm dependencies**, **zero tracked `.json` files**, **zero built-in AI**, and **zero writes into symlinked local repos**.

Run the full test suite locally (30 tests across 8 suites, verified on macOS and Windows):

```bash
# macOS / Linux / Git Bash
node --test test/*.test.mjs
```

```powershell
# Windows PowerShell
node --test test\global-install-create.test.mjs test\group-add-remove.test.mjs test\nav-and-e2e.test.mjs test\semver-and-parsers.test.mjs test\sync-pull-push.test.mjs test\validate-gates.test.mjs
```

More documentation: [Docs Index](./docs/index.md) · [Architecture](./docs/ARCHITECTURE.md) · [Requirements](./docs/REQUIREMENTS.md) · [Changelog](./CHANGELOG.md)

---

## License

Licensed under the **[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`). See [LICENSE](./LICENSE) for the full text.

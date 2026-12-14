@AGENTS.md

## Claude Code execution
Follow the shared engineering guidelines, including model routing and delegation. Keep AGENTS.md as the single source for engineering rules.

Before the first implementation task in a local workspace:
1. Inspect the installed Claude Code and OpenCode versions, supported features, effective permissions and available models. Preserve existing user/global configuration.
2. Use Opus as the lead session when authorized. Configure actual Claude Code subagents with explicit model settings (Sonnet for development, Haiku for read-only assistance, Opus for security review), using the supported project-local agent mechanism. Verify effective model settings and overrides; do not simulate delegation within one model. If an alias is unavailable, select an authorized equivalent and record the limitation.
3. Verify OpenCode model entitlements and additional-cost restrictions under AGENTS.md. Delegate appropriate bounded work via its CLI, using verified exact model IDs, enforceable isolation and actual review/test evidence. Do not send secrets or private data.
4. Store model registry, task queue, execution/review records and account-specific settings under the ignored `.internal/orchestration/` directory. For required agent definitions in tool-specific directories outside .internal, use local Git excludes (or other supported untracked configuration) and verify they are not staged. Do not overwrite existing definitions or publish local coordination configuration.
5. Continue the current authorized task after preflight. Report actual configuration and invocation results, limitations and verification evidence. Do not expand scope, deploy, push or incur costs beyond explicit authorization.

Use actual subagent invocations and OpenCode when suitable and available; the lead remains responsible for quality gates and integration. Do not require the Product Owner to manually write code or transfer tasks between agents.

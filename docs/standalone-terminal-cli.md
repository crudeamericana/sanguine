# Sanguine Terminal & Paradise CLI — Product 4

Two separate controls: a human-operated native shell and a narrow Paradise command interface. Neither gives agents ambient user authority. No external terminal dependency, account, download or model required.

## Sanguine Terminal

Open **Sanguine Terminal** from the workspace. The native window starts stopped; choose a folder and explicitly start the system zsh session. The macOS system PTY/script stack runs with a clean environment, local-only network policy, bounded in-memory plain-text output, no stored transcript, and stop/interrupt controls. This is a first internal command terminal, not a full VT/Ghostty-compatible emulator or hostile-code filesystem sandbox. Human commands act with the owner's normal OS file permissions and may start detached processes; don't run untrusted commands or enter passwords. No automatic agent terminal, shell subscription or public listener. No shell process until user starts it.

## Paradise CLI (from the terminal)

```sh
paradise help
paradise status
paradise session status
paradise list
paradise preview my-widget
paradise project my-widget --digest <reviewed-sha256>
paradise templates
paradise template preview daily-planner --id my-plan --license UNLICENSED --value 'priorities=Finish my app'
# Copy exact preview digest:
paradise template install daily-planner --id my-plan --license UNLICENSED --value 'priorities=Finish my app' --digest <reviewed-sha256>
```

The CLI uses the existing trusted host; no direct AppStore mutation, arbitrary command forwarding, ambient credentials or network/agent execution. Exact interactive typed digest is required for changes, plus the host's fresh approval ticket for installation. Projecting a widget requires the reviewed current manifest digest again at commit; an intervening version change fails closed. Read-only status does not claim current GUI agent sessions; CLI is explicitly not attached. The CLI holds the existing exclusive Tools host lease while operating; close Tools first if held. It does not break stale locks. No vault/password or provider token CLI. Further commands should reuse canonical host authorization and reviewed capabilities, never implicit shell permissions.

## Verification

Actual Node 24.24 Linux: 7/7 tests passed (5 strict parser/consent/control sanitization and 2 real local filesystem/subprocess integration). Includes actual subprocess read status/list/preview, no piped consent, exclusive host lease, canonical owner directory/symlink hold, exact stale-after-review rejection, real AppStore template install and approved v1→v1.1 projection. Packaging and wrapper shell syntax passed. No hosted job, native Swift compilation or real Mac GUI/PTY acceptance performed.

Native QA gate: staged `--self-test` and fixed bounded `--pty-smoke` (real PTY marker/reap), then compile with macOS SDK, packaged CLI works installed from a clean owner root, verify terminal starts stopped, explicit synthetic PTY marker and exit/interrupt, output control sanitization, bounded buffer, folder selection, SIGTERM/Stop/window close reap owned child, no implicit provider or network, no transcript, actual interactive typed approval and canvas refresh with GUI running. Do not infer native behavior from Linux tests. Full-screen TUI support/VT emulator and additional explicit scoped agent/session commands are later refinement, not shipped capability claims. No external dependency/model bundle or user account needed.

Next: Product 5, internal QA and lean measured Mac package. Owner beta then real peer beta; no peer-adoption prerequisite.

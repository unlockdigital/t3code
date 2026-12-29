# OpenCode

Run OpenCode **1.14.19+** or **OpenCode 2.0.18+** in T3 Code. Install and authenticate OpenCode on the server machine, then enable it in **Settings → Providers** (see [provider setup](./install.md#providers)).

## OpenCode 1.x vs. 2.x

T3 Code detects your installed version automatically. OpenCode 1.x has **Limited support**.

- OpenCode 2 ships as a separate package (`@opencode/cli`, e.g. `npm install -g @opencode/cli`). T3 Code's update button upgrades your installed package without switching 1.x to 2.x.
- When you steer an active turn in OpenCode 2, T3 asks OpenCode to move blocking shell commands and eligible Code Mode scripts to the background. OpenCode can then read your message while the work continues. Queuing a message leaves the work in the foreground.
- Do not run 1.x and 2.x side by side on the same machine—OpenCode 2 converts the shared database on first run. Existing 1.x threads continue on 2.x.

## Local or external server

- **Managed local server** (default): Leave **Server URL** empty. Uses your configured password, `OPENCODE_SERVER_PASSWORD`, or a generated password.
- **External server**: Set **Server URL** and password in provider settings (does not forward local `OPENCODE_SERVER_PASSWORD`).
- **Updating a local service**: When **Server URL** points to a local OpenCode background service (using its exact host/port—`127.0.0.1` for `0.0.0.0`, `[::1]` for `[::]`, not `localhost`), T3 Code upgrades the CLI and restarts the service (interrupting active turns; configure service env vars with `opencode service set env <name> <value>`). Other external servers must be restarted manually.

## Compaction, approvals, and catalog refresh

- **Compaction**: Send `/compact` manually, or configure `compaction` (`auto`, `buffer`, `keep.tokens`) in `opencode.json` on OpenCode 2.
- **Approvals**: Follows [permission modes](./permission-modes.md); OpenCode 2 allows routine edits to existing files and a limited set of read commands in **Auto**. OpenCode 1.x uses **Supervised** rules in **Auto**. Reading `.env` / `.env.local` asks for approval in restricted modes (`.env.example` is allowed). **Allow for workspace** applies across all OpenCode sessions sharing that workspace—use **Allow once** on shared servers.
- **Refreshing config**: Click **Refresh provider status** (web/desktop) or **Refresh models** (mobile) after auth/config changes. Local helper caches clear after 30 seconds of inactivity; external servers may need a restart. Project-specific models in `opencode.json` load when opening that project's model picker.

## Private model workflows

Selecting Tinfoil changes the inference connection. Explicit private workflows add a
routing lock for the conversation, child tasks, and background model requests. Auto
continues to control action permissions independently.

After the environment owner approves a verified Tinfoil connection, select a project
in **Settings → General**, enable **Private workflow**, and start a fresh conversation.
Existing conversations keep their earlier disclosure history. A private conversation
keeps its routing lock when project defaults change; start a fresh Standard conversation
to use another route. An unavailable or changed private connection pauses model work.
Imports of private conversation context require a locked private destination. Scheduled
work created through a private coordinator stays bound to its locked conversation.

Private conversations default to **Private + helpers**. Ask the private coordinator to
prepare a self-contained coding task using synthetic fixtures and interfaces, then open
**Private controls** in the composer and refresh the packet list. Inspect the exact
outbound packet before approving it once. Initial helper support uses local OpenCode 2
connections, including OpenCode Go. The external provider's data terms apply to everything
in that packet. Review identities, business details, and proprietary logic yourself.

Helpers receive the approved prompt through a stateless text call. Returned code stays
an artifact for the private coordinator to inspect with its helper-status tool. Ask it
to review the result before applying or executing anything. Reviews expire after
15 minutes or a server restart. Choose **Private only** for tasks that should keep all
model context inside the private connection, including sensitive financial or legal work.

This feature enforces T3's model routes and helper handoffs. Workspace tools retain their
selected execution and network permissions, and saved conversations use T3's existing
local storage. Configure device encryption, backups, and local access for those records.

- **Background compaction**: Turn on **Settings → Labs → Background compaction** to prepare a summary before the context fills up. Preparing a summary uses tokens even if you never need it.

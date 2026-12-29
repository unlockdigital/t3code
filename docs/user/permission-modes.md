# Permission modes

Permission modes control when an agent must ask for your approval before running commands or editing files. Set the mode per thread from the composer (`mod+shift+a` or the model picker's **Permissions** menu).

Configure the default for new threads in **Settings → Threads → New threads → Permissions** (default: **Full access**; projects can override). Administrators can cap available modes with a [managed policy](./managed-policy.md#permission-modes).

| Mode                  | Behavior                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **Supervised**        | Requests approval for commands and file changes.                                          |
| **Auto-accept edits** | Approves file edits automatically; commands and other actions may still ask.              |
| **Auto**              | Uses the provider's automatic review to approve routine actions and ask about risky ones. |
| **Full access**       | Runs commands and edits without approval prompts.                                         |

Permission modes never stop an agent from asking clarifying questions. Subagent approval requests appear in the parent conversation with the subagent's name so you can approve without switching threads.

## Remembering T3 Code tool approvals

When Codex asks to run a built-in T3 Code tool, such as starting a delegate, choose **Always allow in this project** to remember your approval for that tool and Codex instance. New threads in the same project use the saved approval.

Open **Settings → Tools → T3 Code tools** to revoke an approval. On mobile, open **Settings → Threads → T3 Code tools**. **Reset all** clears the approvals shown by your current filters.

## Git push hooks below Full access

When an agent below **Full access** opens a PR using T3 Code's built-in pull request tool and the push would execute local Git hooks (`pre-push`, `reference-transaction`, or `hook.<name>.command`), T3 Code prompts you every time—naming the branch and hook files/commands—before pushing.

- Declining cancels the push. There is no "always allow" option, and Plan mode prompts too.
- Providers that can't show this prompt push without running hooks and inform the agent.
- Direct shell commands (`git push`, `gh pr create`) follow the provider's normal command approval rules instead.

## Provider differences

Providers enforce permissions differently, and some read-only actions proceed even in **Supervised**:

- **Auto mode**: Supported by Codex, Claude, Grok Build, Antigravity (account-dependent; falls back to Supervised if unavailable), Muse Code, and fx. Providers without an equivalent (including OpenCode) fall back to asking.
- **Claude**: In **Auto**, asks about actions its review leaves open (unavailable if disabled in Claude settings or by the model). In **Full access**, Claude's own settings can still require approval or block dangerous removals. While an approval is pending, typing a reply declines it with feedback directly to that agent or subagent.
- **Codex**: In **Full access**, skips dangerous-command prompts, though managed network restrictions can still prompt unless commands were allowed for the session.
  Codex offers only the modes your organization's `requirements.toml` or device management allows. If it rules out `danger-full-access`, **Full access** is unavailable and a thread already set to it runs in **Supervised**; if it also rules out `read-only`, pick a mode Codex offers. This covers sandbox requirements only, not approval-policy requirements, and when Codex can't report its requirements every mode stays offered.
- **Grok Build**: Restricted modes enable the SDK sandbox where supported. See the [Windows permission limits](./providers-grok.md#capabilities-and-limits).
- **fx**: No **Auto-accept edits**; **Full access** requires fx 0.0.14+ (otherwise falls back to Supervised).
- **Muse Code**: No **Auto-accept edits** (falls back to Supervised).
- **Kiro**: Only **Supervised** and **Full access** (other modes fall back to Supervised). In Supervised, Kiro also asks you to review turn file changes; see [Kiro](./providers-kiro.md#permission-modes).
- **Antigravity**: May still send native approval prompts in **Full access**.
- **ACP Registry agents**: T3 Code answers their approval requests according to the selected mode; see [ACP Registry permissions](./providers-acp.md#permissions-and-terminals).

See the [provider guides](./install.md#providers) for provider-specific setup and limits.

## A personal agent that reviews routine work

Use the pencil beside your personal agent below Home to choose its conversation and name. Clicking the agent opens that conversation; its status shows work, pending approvals, and unread results. The shortcut is saved per device.

Choose **Use Auto for agent and sub-agents** in the same dialog to set the agent and its current direct app-owned sub-agents to Auto. Future sub-agents inherit that mode. This uses each provider’s automatic review; providers without Auto support can still ask. Existing pending approval cards may require a final response. Individual thread modes remain available in the composer.

Enable **Review routine approvals** in that dialog to authorize the agent to review requests in threads and runs it starts. The agent evaluates routine reads, searches, tests, and reversible edits against your assigned task and can approve one action at a time. Publishing, deletion, spending, credential access, permission changes, sharing private data, and uncertain scope stay with you. This delegates judgment to the agent; existing provider restrictions and explicit human-review requirements continue to apply.

T3 checks the coordinator's grant, who started the thread and run, and whether the request remains live and unchanged. Command approvals require the provider's actual command and working directory. Older requests with incomplete details remain for human review. Approval notifications wake the coordinator, and its tool history records the rationale and decision. Turn the switch off to revoke authority; changing or resetting the shortcut also revokes the previous agent's authority.

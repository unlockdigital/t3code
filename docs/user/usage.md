# Usage and limits

Track token usage, cache hit rates, estimated API-equivalent costs, and pooled subscription quotas across all connected environments.

- **Open Usage**: Click **Usage** in the sidebar, press `mod+u` (web/desktop outside terminals), or pick **Usage** on mobile.
- **Quick shortcuts** (web/desktop on Usage): `C` (Cost), `T` (Tokens), `L` (Limits), `mod+Shift+1/2/3/4` (24h / 7d / 30d / 90d), `Esc` (back).

## Understand your usage

Usage aggregates history across Codex, Claude Code, Grok Build, OpenCode, Antigravity, Pi, and Muse Code from your selected environments. Estimates reflect API-equivalent rates (not your subscription bill); **Premium** shows Fast/Ultrafast surcharge, and **Other** shows unsplit provider-reported costs.

- **Usage access**: T3 Code reads an agent's local history only for agents you have turned on and allowed. The first time you open Usage, it asks which agents to include; change your answer per agent in **Settings → Providers → Usage access** (web/desktop). Grok Build, OpenCode Go, and Antigravity limits, Claude reset credits, and matching Claude limits to your account read the agent's sign-in, so they also wait for this permission.
- **Retention**: Servers keep scanned usage history for **92 days** by default (preserving Claude history after Claude's 30-day cleanup). Change `usageHistoryRetentionDays` in `<t3-home>/userdata/settings.json` (e.g. `365` or `"unlimited"`; views show up to 90 days).
- **Legacy Grok Build ACP**: Usage history stays visible for instances previously granted usage access.
- **Custom data directories**: Honors `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GROK_HOME`, `PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR`, `OPENCODE_DATA_DIR`, `ANTIGRAVITY_DATA_DIR`, and `XDG_DATA_HOME` (Muse). Use absolute or `~/` paths. Set `T3CODE_HOST_ID` to pin a container's host identity.
- **Exclusions**: Codex and Claude Code 2.0.63+ text-generation runs (titles, commits, PR text, review guides) are not included.

## Custom model prices and filtering

- **Custom prices & model mapping**: Open the environment dropdown on **Usage → Model prices** (or click **Set price** on an unpriced model) to set USD per million input/output/cache tokens, or set **Map to** to merge a preview/alias model ID into a target model's totals.
- **Filter models**: Add `usageModelFilter` to `<t3-home>/userdata/settings.json` (applied before **Map to**):

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

On the limits view, use **Order** to sort accounts or arrange them into your own order. Your
custom order stays available when you switch sorting presets and is saved in this browser.

**Usage → Limits** shows a named row for every enabled provider connection on the selected
environments, including API-key accounts and accounts awaiting setup or usage data. New connections
appear automatically. API rows show estimated cost when the profile belongs to one connection;
recorded tokens appear in the account details. On web and desktop, the selected history period applies to this
ticker, which refreshes once a minute while Limits is visible. **Cost** and **Tokens** include
recorded sessions. Local history shared by several connections remains combined in those totals.
Provider billing links give account-wide charges and prepaid balances; standard Anthropic workspace
keys provide inference access, while organization billing APIs require administrative access.

Codex cards show provider-reported usage credits separately from quota-reset credits when available. A provider can report that credits exist
without disclosing their balance; the card shows **Available** with that explanation. Google cards show each Gemini model's reported allowance and
reset independently of the shared Claude/GPT allowance. Expand additional quotas to see every model.

GitHub Copilot connections report account-wide AI credit or premium-request allowances through
the signed-in Copilot CLI, including remaining credits and reported reset times. Unlimited chat and completion entitlements are excluded from premium credit percentages. Refresh Limits after
signing in or switching accounts to fetch the current account's allowance. These account quotas
are separate from the recorded token and estimated-cost history under **Cost** and **Tokens**.

Tinfoil connections configured with Tinfoil-only model IDs show recorded API spend and token counts
from their OpenCode profile. Account-wide Tinfoil billing reports require a separate admin key.
The billing link opens the Tinfoil dashboard; local estimates cover activity recorded in this profile.
Connected Tinfoil accounts show their dollar balance and last update time. Expand **Details** for
account-wide spending against the monthly API budget, which defaults to $25. The meter covers the
UTC calendar month and tracks spending independently of top-ups. It provides tracking only;
provider-side spending limits remain separate. An unavailable monthly reading stays unknown.

Account rows keep balances, key allowances, and exhausted-quota counts visible. Expand **Details**
to see all reported allowances, reset times, billing links, and available quota resets. Selecting
**Credits remaining** also expands those details. Web and desktop use smaller type and spacing in
**Compact** mode. Choose **Comfortable** for more space; the choice is saved for that browser.

Tinfoil accounts read their prepaid balance through the billing API. In the OpenCode account’s
provider settings, add a **Tinfoil billing admin key** for the same personal account or organization.
Billing requires an unscoped admin key; inference keys cannot read balances. T3 stores the key
separately on the host and uses read-only billing requests. The percentage compares remaining
balance with settled purchases and granted credits. Pending top-ups are excluded. If the credit
history is unavailable, T3 shows the live dollar balance while leaving the percentage unavailable.
Recorded spend remains in Details and the Cost view.

For supported subscription tiers, pooled percentages and reset estimates account for plan capacity.
Claude uses this weighting for session allowances. A window with an unknown plan uses equal account weights.

Expand **Pooled quota details** to compare quotas per provider across connected environments and hubs (deduplicating the same account signed in on multiple machines).

- **In chat**: Run `/usage-limits` in the composer to view the current model's snapshot without running the agent, or enable **Settings → Appearance → Thread details → Usage limits** (web/desktop). Drag the grip at an item's left edge to move it on the thread details card.
- **Reset credits**: Click an account segment/row to inspect plan details and redeem banked Codex/Claude reset credits via **Use reset** (Claude resets unavailable on macOS Keychain logins).
- **Provider notes**:
  - **OpenCode**: OpenCode 2 servers with usage reporting show Go allowances and Console budgets for the connected workspace. Local servers can also report Go usage from a Go API key (`OPENCODE_API_KEY`).
  - **Grok Build**: Reports monthly Auto + API quotas via `CURSOR_AUTH_TOKEN` or default-endpoint sign-in/`CURSOR_API_KEY`.
  - **Antigravity**: Google sign-ins report the Gemini and Claude/GPT 5-hour and weekly limits through `agy usage`, which needs Antigravity 1.5.22 or newer. The same Google account is not matched across environments, so it can appear once per environment.
  - **Muse Code**: Reports session/weekly limits after running in a thread (not persisted across restarts).
  - Pure API-key accounts generally do not report subscription limits.
- **Mobile widget**: Add the **Subscription usage** widget on iOS or Android to monitor Codex and Claude quotas from your home screen.

## Connect a CLIProxyAPI hub

Open **Settings → Providers → Usage providers → Add hub**, choose the environment, and enter the hub URL and management key. Pools Codex, Claude, and Grok accounts under **Usage → Limits** (including Codex **Use reset**). Configure the provider's endpoint to the same URL if you want threads to display that hub's limits.

## Connect an HTTP quota source

Open **Settings → Providers → Usage providers → Add HTTP source** with a GET endpoint (and optional bearer token) returning:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Setting `providerInstanceId` binds the quota windows to that instance's thread details card.

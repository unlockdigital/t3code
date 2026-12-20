# Upstream maintenance and release identity

## Canonical branch

Use `unlock-digital/main` as the authoritative public source and release-integration branch. Release tags preserve the exact source of published installers. Keep contribution branches while their pull requests are open: deleting a head branch closes its open pull request. Retire a contribution branch after its pull request is merged or closed and any needed changes are preserved. GitHub can automatically delete branches merged within the fork; upstream submissions may need cleanup by the fork owner after merging.

## Fork and upstream release identity

The upstream base is [pingdotgg/t3code v0.1.16](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16), commit `64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff`. [upstream.json](upstream.json) records this base for update preparation. Identify a fork artifact by `unlockdigital/t3code`, its complete tag, source SHA, and package version. The Unlock Digital preview uses a tag shaped `vX.Y.Z-unlock.N-preview.YYYYMMDD.N`.

## Upstreamed contributions

[PR #32959](https://github.com/pingdotgg/t3code/pull/32959), which fixes prompt links for encoded thread IDs, merged into upstream `main` on November 11, 2026 as `6a5d6085ba3db7565993e72d642f4122edc86675`. Upstream v0.1.16 includes this fix.

## Preparing updates

Open **Settings → Upstream Updates** to inspect official release notes and published security advisories. Select **Check upstream** to compare the official stable release with the base bundled into a packaged app. The server keeps these results until it restarts. Install fork updates manually from **Unlock Digital releases**.

When the server runs from a verified fork checkout, the panel can prepare a separate Git worktree combining a release with the custom commits. Review conflicts and test that candidate before integration. Preparation preserves the running application.

Public advisory checks cover the sources queried. Dependabot alerts require authorized repository access. Assess findings against the deployed Node, Electron, provider, and browser runtimes as well as source dependencies.

Commit or privately preserve local changes before preparation. Keep a private backup of application data, credentials and browser profiles, plus the prior compatible application. Test migrations against a disposable copy. Activate deliberately; retain newer data separately if rolling back an application and its matching backup.

The preview uses manual installation and automatic replacement is disabled. An upstream binary would replace fork customizations. A future fork feed requires its own signed artifact and migration qualification.

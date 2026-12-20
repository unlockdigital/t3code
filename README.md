# T3 Code · Unlock Digital Edition

Unlock Digital's maintained fork of [T3 Code](https://github.com/pingdotgg/t3code). Control coding agents on your machines through desktop, web, and mobile clients using your provider accounts.

**[Published previews](https://github.com/unlockdigital/t3code/releases)** · **[Installation guide](docs/unlock-digital/PORTABLE_TRIAL.md)** · **[Documentation](docs/README.md)**

## Install a published preview

Choose the Apple-silicon macOS preview from the [fork releases](https://github.com/unlockdigital/t3code/releases). Check `RELEASE.json` for the exact source commit and upstream version. Verify the DMG against `SHA256SUMS` before opening it. These previews are unsigned and use manual updates.

Use the installation guide to verify downloads, keep separate application and server profiles, and configure provider accounts on the destination machine.

## What this fork adds

- Home activity overview for agents and background work.
- Provider usage, billing, and multi-account clarity.
- Upstream release monitoring and isolated update preparation.
- Dedicated local profiles for the preview.

See [supported customizations](docs/unlock-digital/CUSTOMIZATIONS.md) for details.

## Find your way

| Task                | Guide                                                            |
| ------------------- | ---------------------------------------------------------------- |
| Configure providers | [Provider setup](docs/unlock-digital/PROVIDERS.md)               |
| Use T3 Code         | [User documentation](docs/README.md#using-t3-code)               |
| Build from source   | [Development runbook](docs/operations/00_development.md)         |
| Maintain the fork   | [Upstream synchronization](docs/unlock-digital/UPSTREAM_SYNC.md) |

## Source and contributions

The authoritative public branch is [`unlock-digital/main`](https://github.com/unlockdigital/t3code/tree/unlock-digital/main). Published releases pin their own source commits. Contribution branches stay available while their pull requests are open; the [maintenance guide](docs/unlock-digital/UPSTREAM_SYNC.md#canonical-branch) describes their lifecycle.

<details>
<summary>Developer navigation</summary>

| Directory                | Contents                                           |
| ------------------------ | -------------------------------------------------- |
| [apps/](apps/)           | Server, desktop, web, and mobile applications      |
| [packages/](packages/)   | Shared contracts, client runtime, and integrations |
| [docs/](docs/README.md)  | User guides, development, and maintenance          |
| [scripts/](scripts/)     | Development and build tools                        |
| [packaging/](packaging/) | Installer and release support                      |

Start with [fork setup](docs/unlock-digital/SETUP.md) and the [architecture overview](docs/internals/01_architecture.md). Read the [contribution guidance](CONTRIBUTING.md) and current [upstream contribution policy](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md) before proposing an upstream bug fix.

</details>

[Security policy](.github/SECURITY.md) · [MIT license](LICENSE)

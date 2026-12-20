import { useGT, T } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, UpstreamRequest, UpstreamStatus } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useEffect, useEffectEvent, useState } from "react";
import { Linking, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "./components/SettingsSection";

export function UpstreamUpdatesSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const allowed = useAtomValue(serverEnvironment.upstream.permissionAtom(environmentId));
  const execute = useAtomCommand(serverEnvironment.upstream);
  const [status, setStatus] = useState<UpstreamStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function run(input: UpstreamRequest) {
    if (!allowed) return;
    setBusy(true);
    setFailure(null);
    const result = await execute({ environmentId, input });
    setBusy(false);
    const error = result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
    setFailure(
      error === null
        ? null
        : error instanceof Error
          ? error.message
          : "Verify this environment's source checkout and Git remotes.",
    );
    if (result._tag === "Success") setStatus(result.value);
  }
  const restore = useEffectEvent(() => {
    void run({ action: "read" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read persisted status from this environment when the panel opens.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Restore this environment's persisted source status on opening.
    if (allowed) restore();
  }, [allowed]);
  return (
    <SettingsSection title={gt("Upstream Updates")}>
      <SettingsActionRow
        icon="arrow.clockwise"
        label={gt("Check upstream")}
        description={gt("Check the latest official stable release and public security advisories.")}
        disabled={!allowed || busy}
        loading={busy}
        onPress={() => void run({ action: "refresh" })}
      />
      {failure && <Text className="px-4 py-2 text-sm text-danger-foreground">{failure}</Text>}
      {status && (
        <>
          <View className="gap-2 p-4">
            <Text selectable className="text-sm text-foreground">
              <T>Base</T> {status.baseTag} ({status.baseCommit.slice(0, 12)})
              {!status.readOnly && (
                <>
                  {" "}
                  · {status.customCommits} <T>commits ahead</T>
                </>
              )}
            </Text>
            <Text className="text-sm text-foreground-muted">
              <T>Checked:</T> {status.checkedAt ?? gt("Never")} ·{" "}
              {status.releaseError
                ? gt("Check failed")
                : status.latest
                  ? status.updateAvailable
                    ? gt("New upstream release: {tag}", { tag: status.latest.tag })
                    : gt("Upstream base is current")
                  : gt("Check upstream to see releases")}
            </Text>
            {status.releaseError && (
              <Text className="text-sm text-danger-foreground">{status.releaseError}</Text>
            )}
            {status.dirty && (
              <Text className="text-sm text-foreground-muted">
                <T>Commit or preserve local changes before preparing from HEAD.</T>
              </Text>
            )}
            <Text className="text-sm text-foreground-muted">
              {status.readOnly
                ? gt(
                    "Fork updates are installed manually. Prepare candidates from a fork source checkout.",
                  )
                : gt(
                    "Candidates await verification and manual integration. The current app keeps running.",
                  )}
            </Text>
            <Text className="text-sm text-foreground-muted">
              <T>Public advisory check:</T> {status.security.checkedAt ?? gt("Never")}.{" "}
              {status.security.error ??
                (status.security.checkedAt && status.security.advisories.length === 0
                  ? gt("Successfully checked: no published upstream advisories returned.")
                  : gt("Review published advisories below."))}
            </Text>
            <Text className="text-sm text-foreground-muted">
              <T>
                Dependabot alerts require GitHub sign-in. Assess deployed-runtime applicability
                separately.
              </T>
            </Text>
            {status.latest?.securityNotes.map((note) => (
              <Text key={note} selectable className="text-sm text-foreground">
                <T>Release-note security mention:</T> {note}
              </Text>
            ))}
          </View>
          {status.latest && (
            <SettingsActionRow
              icon="link"
              label={gt("{tag} release notes", { tag: status.latest.tag })}
              onPress={() => void Linking.openURL(status.latest!.url).catch(() => undefined)}
            />
          )}
          {status.readOnly ? (
            <SettingsActionRow
              icon="link"
              label={gt("Unlock Digital releases")}
              onPress={() =>
                void Linking.openURL(`https://github.com/${status.fork}/releases`).catch(
                  () => undefined,
                )
              }
            />
          ) : (
            <SettingsActionRow
              icon="arrow.up.circle"
              label={gt("Prepare update candidate")}
              disabled={
                !allowed || busy || status.dirty || !status.updateAvailable || !!status.releaseError
              }
              onPress={() =>
                void run({
                  action: "prepare",
                  ...(status.latest ? { selectedTag: status.latest.tag } : {}),
                })
              }
            />
          )}
          {status.security.advisories.map((advisory) => (
            <SettingsActionRow
              key={advisory.url}
              icon="link"
              label={advisory.title}
              description={advisory.fixes.join("; ")}
              onPress={() => void Linking.openURL(advisory.url).catch(() => undefined)}
            />
          ))}
          <SettingsActionRow
            icon="link"
            label={gt("Fork Dependabot alerts")}
            onPress={() =>
              void Linking.openURL(`https://github.com/${status.fork}/security/dependabot`).catch(
                () => undefined,
              )
            }
          />
          <SettingsActionRow
            icon="link"
            label={gt("Official security advisories")}
            onPress={() =>
              void Linking.openURL(
                `https://github.com/${status.repository}/security/advisories`,
              ).catch(() => undefined)
            }
          />
          {!status.readOnly && (
            <SettingsActionRow
              icon="arrow.clockwise"
              label={gt("Reload saved candidates")}
              disabled={!allowed || busy}
              onPress={() => void run({ action: "read" })}
            />
          )}
          {!status.readOnly &&
            status.candidates.map((candidate) => (
              <View key={candidate.id}>
                <View className="gap-1 p-4">
                  <Text className="text-sm text-foreground">
                    {candidate.tag} · {candidate.status} <T>· Awaiting verification</T>
                  </Text>
                  <Text selectable className="text-xs text-foreground-muted">
                    {candidate.path}
                    {"\n"}
                    {candidate.branch}
                  </Text>
                  <Text className="text-sm text-foreground-muted">
                    <T>
                      Cleanup keeps the branch for recovery and preserves worktrees with edits,
                      ignored files or later commits. Conflicts remain available for review.
                    </T>
                  </Text>
                </View>
                <SettingsActionRow
                  icon="trash"
                  label={gt("Clean up unused candidate")}
                  disabled={!allowed || busy || candidate.status !== "clean"}
                  onPress={() => void run({ action: "cleanup", candidateId: candidate.id })}
                />
              </View>
            ))}
        </>
      )}
    </SettingsSection>
  );
}

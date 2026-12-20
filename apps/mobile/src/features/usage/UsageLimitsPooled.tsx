import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectUsageAccounts,
  collectLimitPools,
  usageWindowDetails,
  displayLimitWindows,
  paceRemainingPercent,
  remainingPercent,
  prepaidCreditPercent,
  monthlySpendProgress,
  usageLimitDisplayPercent,
  type LimitAccount,
  type LimitPoolWindow,
  type UsageAccount,
  usageAccountWindows,
  usageAccountHistory,
  type UsageAccountHistoryEnvironment,
} from "@t3tools/shared/usageLimits";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatResetsIn,
} from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react-native";
import { type ReactNode, use, useId, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { refillLabel, ResetCredits, resetLabels } from "./UsageLimitsSection";
import { usageProviderKind, useProviderColors } from "./usageProviders";

const DRIVER_LABEL: Partial<Record<string, string>> = {
  codex: "Codex",
  claudeAgent: "Claude",
  grok: "Grok",
  antigravity: "Google / Antigravity",
};
const PACE_LABEL = {
  ahead: msg`Ahead of pace`,
  on: msg`On pace`,
  under: msg`Under pace`,
} as const;
const NO_HISTORY: readonly UsageAccountHistoryEnvironment[] = [];

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg({ context: "fallback account name" })`Account`)
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {emailInitials(email)}
      </Text>
    </View>
  );
}

// Same gap-and-tick as the Limits rows: two clipped copies of the segment leave a see-through gap.
function PaceGap({
  timeLeft,
  children,
}: {
  readonly timeLeft: number | null;
  readonly children: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const tickX =
    timeLeft === null || width < 6
      ? null
      : Math.min(Math.max((width * timeLeft) / 100, 3), width - 3);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: end - start }}
            >
              <View className="absolute top-0 bottom-0" style={{ left: -start, width }}>
                {children}
              </View>
            </View>
          ))}
      {tickX !== null ? (
        <View
          className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  color,
  refillPercent,
  solid = false,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly refillPercent: number;
  readonly solid?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <Pattern id={patternId} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke={color} strokeWidth={1} opacity={0.22} />
            </Pattern>
          </Defs>
          <Rect
            width={`${usageLimitDisplayPercent(remaining, showUsed)}%`}
            height="100%"
            fill={color}
            opacity={solid ? 0.85 : 0.35}
          />
          {refillPercent > 0 ? (
            <Rect
              x={`${showUsed ? Math.max(0, 100 - remaining - refillPercent) : 100 - Math.min(100 - remaining, refillPercent)}%`}
              width={`${Math.min(100 - remaining, refillPercent)}%`}
              height="100%"
              fill={`url(#${patternId})`}
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}

function PoolWindowRow({
  pool,
  color,
  now,
  environmentIds,
  label,
  heading,
  accountLabel,
  description,
  wide,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly heading?: ReactNode;
  readonly accountLabel: string;
  readonly description?: string;
  readonly wide: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [barWidth, setBarWidth] = useState(0);
  // Each segment needs room for its account, percent and reset to label itself.
  const segmentWidth = barWidth / Math.max(pool.columns.length, 1);
  const inlineLabels = wide && segmentWidth >= 96;
  const inlineReset = wide && segmentWidth >= 150;
  const inlineName = wide && segmentWidth >= 220;
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: pool.id,
      windowKind: pool.kind,
      environmentIds,
    });
  const single = pool.columns.length === 1 ? pool.members[0] : undefined;
  const refill = nextRefill
    ? refillLabel(nextRefill.member.window, now, nextRefill.restoresPercent, m)
    : null;
  const reset = refill ?? (single && resetLabels(single.window, now, m)?.full);
  const timeLeft = single ? paceRemainingPercent(single.window, now) : null;
  const quotaLabel = showUsed
    ? gt`${{ used: usageLimitDisplayPercent(pool.remainingPercent, true) }}% used`
    : gt`${{ remaining: pool.remainingPercent }}% left`;
  const summary = (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-2">
        {heading ??
          (label !== null ? (
            <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
              {label ?? pool.label}
            </Text>
          ) : null)}
        <Text className="text-base font-t3-medium tabular-nums text-foreground">{quotaLabel}</Text>
        {single ? (
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-tertiary"
          />
        ) : null}
      </View>
      {description ? <Text className="text-sm text-foreground-muted">{description}</Text> : null}
      {single ? (
        <View className="h-2.5">
          <PaceGap
            timeLeft={timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)}
          >
            <View className="absolute inset-0 overflow-hidden rounded-full bg-subtle">
              <AccountSegment
                remaining={pool.remainingPercent}
                color={normalizeProviderAccentColor(single.account.accentColor) ?? color}
                refillPercent={single.window.resetsAt ? single.refillPercent : 0}
                solid
              />
            </View>
          </PaceGap>
        </View>
      ) : null}
      {reset || pool.pace ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
          {reset ? (
            <Text className="text-sm tabular-nums text-foreground-muted">{reset}</Text>
          ) : null}
          {pool.pace ? (
            <Text className="text-sm text-foreground-muted">{m(PACE_LABEL[pool.pace])}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
  if (single) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          accountLabel,
          label === null ? null : (label ?? pool.label),
          description,
          quotaLabel,
          timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
          reset,
          pool.pace && m(PACE_LABEL[pool.pace]),
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt`Show account details`}
        onPress={() => openAccount(single.account)}
        className="min-h-[44px] justify-center active:opacity-60"
      >
        {summary}
      </Pressable>
    );
  }
  const bar = (
    <View
      className="flex-row gap-1"
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
    >
      {pool.columns.map((member, index) => {
        if (!member.window)
          return (
            <View
              key={member.account.key}
              className={wide ? "h-9 min-w-0 flex-1" : "h-7 min-w-0 flex-1"}
            />
          );
        const { account, window } = member;
        const remaining = remainingPercent(window);
        const used = usageLimitDisplayPercent(remaining, true);
        const timeLeft = paceRemainingPercent(window, now);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const resetsIn = resetLabels(window, now, m)?.compact;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              showUsed
                ? timeLeft === null
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used`
                  : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ timeLeft }}% of the window left`
                : timeLeft === null
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left`
                  : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ timeLeft }}% of the window left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className={wide ? "h-9 min-w-0 flex-1 rounded-md" : "h-7 min-w-0 flex-1 rounded-md"}
          >
            <PaceGap
              timeLeft={timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)}
            >
              <View className="absolute inset-0 rounded-md bg-subtle" />
              <View className="absolute inset-0 overflow-hidden rounded-md">
                <AccountSegment
                  remaining={remainingPercent(window)}
                  color={normalizeProviderAccentColor(account.accentColor) ?? color}
                  refillPercent={window.resetsAt ? member.refillPercent : 0}
                />
              </View>
            </PaceGap>
            {inlineLabels ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 flex-row items-center justify-between gap-2 overflow-hidden rounded-md px-2"
              >
                <View className="min-w-0 shrink flex-row items-center gap-1.5">
                  {account.email ? <AccountChip email={account.email} /> : null}
                  {account.email && !(account.displayName && inlineName) ? null : (
                    <Text
                      numberOfLines={1}
                      className="min-w-0 shrink text-xs font-t3-medium text-foreground"
                    >
                      {accountName(account, m)}
                    </Text>
                  )}
                  <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                    {usageLimitDisplayPercent(remainingPercent(window), showUsed)}%
                  </Text>
                </View>
                {inlineReset && (resetsIn || credits) ? (
                  <View className="shrink-0 flex-row items-center gap-1 rounded bg-grouped-card/85 px-1.5 py-0.5">
                    {resetsIn ? (
                      <>
                        <SymbolView
                          name="arrow.clockwise"
                          size={11}
                          tintColorClassName="accent-foreground-muted"
                        />
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {resetsIn}
                        </Text>
                      </>
                    ) : null}
                    {credits ? (
                      <>
                        <SymbolView name="ticket" size={12} tintColorClassName="accent-icon" />
                        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                          {credits}
                        </Text>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center overflow-hidden rounded-md"
              >
                <Text
                  numberOfLines={1}
                  className="max-w-full shrink text-xs font-t3-medium tabular-nums text-foreground"
                >
                  {index + 1}
                </Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
  const legend = (
    <View>
      {pool.columns.map(({ account, window }, index) => {
        if (!window) return null;
        const segmentColor = normalizeProviderAccentColor(account.accentColor) ?? color;
        const remaining = remainingPercent(window);
        const used = usageLimitDisplayPercent(remaining, true);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const reset = resetLabels(window, now, m);
        const resetsIn = reset?.full;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              showUsed
                ? resetsIn && credits
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ resetsIn }}, ${plural(
                      { credits },
                      {
                        one: part`${{ credits }} reset credit banked`,
                        other: part`${{ credits }} reset credits banked`,
                      },
                    )}`
                  : resetsIn
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${{ resetsIn }}`
                    : credits
                      ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used, ${plural(
                          { credits },
                          {
                            one: part`${{ credits }} reset credit banked`,
                            other: part`${{ credits }} reset credits banked`,
                          },
                        )}`
                      : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ used }}% used`
                : resetsIn && credits
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ resetsIn }}, ${plural(
                      { credits },
                      {
                        one: part`${{ credits }} reset credit banked`,
                        other: part`${{ credits }} reset credits banked`,
                      },
                    )}`
                  : resetsIn
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${{ resetsIn }}`
                    : credits
                      ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left, ${plural(
                          { credits },
                          {
                            one: part`${{ credits }} reset credit banked`,
                            other: part`${{ credits }} reset credits banked`,
                          },
                        )}`
                      : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining }}% left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className="min-h-[44px] flex-row items-center gap-2 active:opacity-60"
          >
            <View className="relative size-5 items-center justify-center overflow-hidden rounded-md bg-subtle-strong">
              <View
                pointerEvents="none"
                className="absolute inset-0"
                style={{ backgroundColor: segmentColor, opacity: 0.35 }}
              />
              <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                {index + 1}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
            >
              {accountName(account, m)}
            </Text>
            <Text className="text-sm font-t3-medium tabular-nums text-foreground">
              {usageLimitDisplayPercent(remainingPercent(window), showUsed)}%
            </Text>
            <View className="flex-row items-center gap-1">
              {resetsIn ? (
                <>
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {reset?.compact}
                  </Text>
                </>
              ) : null}
              {credits ? (
                <>
                  {resetsIn ? <Text className="text-xs text-foreground-tertiary">·</Text> : null}
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                    {credits}
                  </Text>
                </>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  if (wide) {
    return (
      <View className="flex-row items-center gap-6">
        <View className="w-44 gap-1">{summary}</View>
        <View className="min-w-0 flex-1 gap-1">
          {bar}
          {inlineLabels ? null : legend}
        </View>
      </View>
    );
  }
  return (
    <View className="gap-2">
      {summary}
      {bar}
      {legend}
    </View>
  );
}

function UsageAccountRow({
  account,
  now,
  historyEnvironments,
  showEnvironment,
}: {
  readonly account: UsageAccount;
  readonly now: number;
  readonly historyEnvironments: readonly UsageAccountHistoryEnvironment[];
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const [details, setDetails] = useState(false);
  const history = usageAccountHistory(account, historyEnvironments);
  const limits = account.limits;
  const windows = usageAccountWindows(account, now);
  const summaryLimit = limits?.creditBalance || account.category === "API key" ? 2 : 3;
  const summaryWindows =
    windows.length <= summaryLimit
      ? windows
      : [...windows]
          .sort(
            (left, right) =>
              Number(right.kind === "monthly") - Number(left.kind === "monthly") ||
              remainingPercent(left) - remainingPercent(right),
          )
          .slice(0, summaryLimit);
  const exhaustedCount = windows.filter((window) => remainingPercent(window) === 0).length;
  const external = limits?.externalUsage;
  const prepaidBalance = limits?.prepaidBalance;
  const balanceCheckedAt = prepaidBalance?.checkedAt ?? limits?.checkedAt;
  const creditPercent = prepaidCreditPercent(prepaidBalance);
  const monthlySpend = monthlySpendProgress(limits, now);
  return (
    <View className="gap-2 rounded-lg border border-border bg-grouped-card p-3">
      <View className="flex-row items-start gap-2">
        {usageProviderKind(account.driver) ? (
          <ProviderIcon provider={account.driver} instanceId={account.instanceId} size={16} />
        ) : (
          <SymbolView name="server.rack" size={16} tintColorClassName="accent-foreground-muted" />
        )}
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
          <Text className="text-xs text-foreground-muted">
            {DRIVER_LABEL[account.driver] ?? account.driver}
            {` · ${account.category === "API key" ? "API" : account.category}`}
            {account.status !== "Connected" ? ` · ${account.status}` : ""}
            {exhaustedCount > 0 ? gt` · ${exhaustedCount} exhausted` : ""}
            {showEnvironment ? ` · ${account.environmentLabel}` : ""}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Details for ${account.label}`}
          accessibilityState={{ expanded: details }}
          className="min-h-11 min-w-11 items-center justify-center"
          onPress={() => setDetails((value) => !value)}
        >
          <SymbolView
            name={details ? "chevron.up" : "chevron.down"}
            size={16}
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      </View>
      {windows.length > 0 ? (
        summaryWindows.map((window) => (
          <View key={`${window.kind}:${window.id}`} className="gap-1">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="shrink text-xs text-foreground-muted">
                {usageWindowDetails(account.driver, window.id)?.label ??
                  window.label.replace(/\s*·\s*Reported quota$/, "")}
              </Text>
              <Text className="text-base font-t3-semibold text-foreground tabular-nums">
                {remainingPercent(window)}
                <T>% left</T>
              </Text>
            </View>
          </View>
        ))
      ) : account.category !== "API key" ? (
        <Text className="text-sm text-foreground-muted">
          {account.status !== "Connected"
            ? account.status
            : limits?.unavailable?.reason === "probeFailed"
              ? gt`Refresh to retry usage`
              : (limits?.unavailable?.message ?? gt`Usage unavailable`)}
        </Text>
      ) : null}
      {limits?.creditBalance ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Credit details for ${account.label}`}
          accessibilityState={{ expanded: details }}
          onPress={() => setDetails((value) => !value)}
          className="min-h-11 gap-1"
        >
          <View className="flex-row items-center gap-1">
            <Text className="shrink text-xs text-foreground-muted">
              <T>Credits remaining</T>
            </Text>
            <SymbolView
              name={details ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-foreground-muted"
            />
          </View>
          <Text className="text-lg font-t3-semibold text-foreground tabular-nums">
            {limits.creditBalance.unlimited
              ? gt`Unlimited`
              : limits.creditBalance.balance !== undefined
                ? Number(limits.creditBalance.balance).toLocaleString(undefined, {
                    maximumFractionDigits: 2,
                  })
                : limits.creditBalance.hasCredits
                  ? gt`Unknown`
                  : "0"}
          </Text>
        </Pressable>
      ) : null}
      {account.category === "API key" ? (
        <View className="gap-1">
          <Text className="text-xs text-foreground-muted">
            <T>Dollars remaining</T>
            {prepaidBalance && limits?.unavailable?.reason === "probeFailed" ? gt` · stale` : ""}
          </Text>
          <View className="flex-row flex-wrap items-baseline gap-2">
            <Text className="text-lg font-t3-semibold text-foreground tabular-nums">
              {prepaidBalance ? formatUsd(prepaidBalance.remainingUsd) : gt`Unknown`}
            </Text>
            {creditPercent !== null ? (
              <Text className="text-xs text-foreground-muted">
                {creditPercent.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                <T>% left</T>
              </Text>
            ) : null}
          </View>
          {prepaidBalance && balanceCheckedAt ? (
            <Text className="text-xs text-foreground-muted">
              <T>Updated</T> {new Date(balanceCheckedAt).toLocaleString()}
            </Text>
          ) : null}
          {creditPercent !== null ? (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt`Credits remaining for ${account.label}`}
              accessibilityValue={{
                min: 0,
                max: 100,
                now: creditPercent,
                text: `${formatUsd(prepaidBalance!.remainingUsd)} remaining`,
              }}
              className="h-1 overflow-hidden rounded-full bg-subtle"
            >
              <View
                className={
                  creditPercent <= 10
                    ? "h-full rounded-full bg-red-500"
                    : "h-full rounded-full bg-foreground"
                }
                style={{ width: `${creditPercent}%` }}
              />
            </View>
          ) : null}
          {!prepaidBalance ? (
            <Text className="text-xs text-foreground-muted">
              <T>Balance unavailable</T>
            </Text>
          ) : null}
        </View>
      ) : null}
      {details ? (
        <View className="gap-3 border-t border-border pt-3">
          {prepaidBalance ? (
            <Text className="text-xs text-foreground-muted">
              <T>Balance covers all account usage.</T>
            </Text>
          ) : null}
          {monthlySpend ? (
            <View className="gap-1.5">
              <View className="flex-row flex-wrap items-baseline justify-between gap-2">
                <Text className="text-xs text-foreground-muted">
                  <T>Monthly API spending</T>
                  {monthlySpend.stale ? gt` · stale` : ""}
                </Text>
                <Text className="text-xs font-t3-medium text-foreground tabular-nums">
                  {monthlySpend.spentUsd === null ? gt`Unknown` : formatUsd(monthlySpend.spentUsd)}{" "}
                  / {formatUsd(monthlySpend.budgetUsd)}
                </Text>
              </View>
              {monthlySpend.percentUsed !== null ? (
                <View
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel={gt`Monthly spending for ${account.label}`}
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: monthlySpend.percentUsed,
                    text: gt`${formatUsd(monthlySpend.spentUsd!)} spent of ${formatUsd(monthlySpend.budgetUsd)} monthly budget`,
                  }}
                  className="h-1 overflow-hidden rounded-full bg-subtle"
                >
                  <View
                    className={
                      monthlySpend.percentUsed >= 90
                        ? "h-full rounded-full bg-red-500"
                        : "h-full rounded-full bg-foreground"
                    }
                    style={{ width: `${monthlySpend.percentUsed}%` }}
                  />
                </View>
              ) : null}
              <Text className="text-xs text-foreground-muted">
                {monthlySpend.spentUsd === null
                  ? gt`Monthly usage unavailable. Refresh to check.`
                  : monthlySpend.overBudgetUsd! > 0
                    ? gt`${formatUsd(monthlySpend.overBudgetUsd!)} over budget.`
                    : gt`${formatUsd(monthlySpend.remainingUsd!)} left in budget.`}{" "}
                <T>Account-wide · Calendar month (UTC) · Tracking only.</T>
              </Text>
              {monthlySpend.spentUsd !== null ? (
                <Text className="text-xs text-foreground-muted">
                  <T>Updated</T> {new Date(monthlySpend.checkedAt).toLocaleString()}
                </Text>
              ) : null}
            </View>
          ) : null}
          {account.category === "API key" && history.state !== "ready" ? (
            <Text className="text-xs text-foreground-muted">
              {history.state === "shared"
                ? gt`Shared history · see Cost & Tokens`
                : history.state === "loading"
                  ? gt`Loading usage…`
                  : gt`No linked usage yet`}
            </Text>
          ) : null}
          {windows.map((window) => (
            <View key={`${window.kind}:${window.id}`} className="gap-1">
              <View className="flex-row flex-wrap items-baseline justify-between gap-2">
                <Text className="shrink text-xs text-foreground-muted">
                  {usageWindowDetails(account.driver, window.id)?.label ??
                    window.label.replace(/\s*·\s*Reported quota$/, "")}
                </Text>
                <Text className="text-base font-t3-semibold text-foreground tabular-nums">
                  {remainingPercent(window)}
                  <T>% left</T>
                </Text>
              </View>
              {formatResetsIn(window, now) ? (
                <Text className="text-xs text-foreground-muted tabular-nums">
                  {formatResetsIn(window, now)}
                </Text>
              ) : null}
            </View>
          ))}
          {showEnvironment ? (
            <Text className="text-xs text-foreground-muted">{account.environmentLabel}</Text>
          ) : null}
          {account.plan ? (
            <Text className="text-xs text-foreground-muted">{account.plan}</Text>
          ) : null}
          {limits?.unavailable?.message ? (
            <Text className="text-xs text-foreground-muted">{limits.unavailable.message}</Text>
          ) : null}
          {account.category === "API key" ? (
            <Text className="text-xs text-foreground-muted">
              <T>Spend estimates cover this connection’s recorded runs.</T>
            </Text>
          ) : null}
          {history.state === "ready" && account.category === "API key" ? (
            <>
              <Text className="text-xs text-foreground-muted">
                <T>Estimated spend:</T>{" "}
                {history.records === 0
                  ? gt`Unknown`
                  : history.unpriced && history.costUsd === 0
                    ? gt`Unpriced`
                    : `${formatUsd(history.costUsd)}${history.unpriced ? "+" : ""}`}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {history.records
                  ? `${formatTokens(history.tokens)} tokens${history.partial ? " · Partial history" : ""}`
                  : gt`No recorded activity`}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {history.sinceDay} – {history.untilDay}
              </Text>
            </>
          ) : null}
          {limits?.creditBalance?.hasCredits && limits.creditBalance.balance === undefined ? (
            <Text className="text-xs text-foreground-muted">
              <T>
                The provider confirms credits are available and omits the balance and monthly
                allotment.
              </T>
            </Text>
          ) : null}
          {external ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={gt`Open ${external.label} for ${account.label}`}
              className="min-h-11 justify-center"
              onPress={() => void Linking.openURL(external.url).catch(() => undefined)}
            >
              <Text className="text-sm font-t3-medium text-primary">
                <T>Billing</T>
              </Text>
            </Pressable>
          ) : null}
          {limits?.resetCredits && account.resetCreditInput ? (
            <ResetCredits
              environmentId={account.environmentId}
              input={account.resetCreditInput}
              credits={limits.resetCredits}
              now={now}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  cursorPrompt,
  historyEnvironments = NO_HISTORY,
  wide = false,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly cursorPrompt?: ReactNode;
  readonly historyEnvironments?: readonly UsageAccountHistoryEnvironment[];
  readonly wide?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const pools = collectLimitPools(collectLimitAccounts(selected), now);
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const accounts = collectUsageAccounts(selected);
  const showEnvironment = new Set(accounts.map((account) => account.environmentId)).size > 1;
  const [showPools, setShowPools] = useState(false);
  const colors = useProviderColors();
  const gt = useGT();
  return (
    <View className="gap-3">
      <Text className="text-sm font-t3-medium text-foreground">
        <T>Accounts (</T>
        {accounts.length})
      </Text>
      {accounts.map((account) => (
        <UsageAccountRow
          key={account.key}
          account={account}
          now={now}
          historyEnvironments={historyEnvironments}
          showEnvironment={showEnvironment}
        />
      ))}
      {accounts.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      !cursorPrompt &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt`Select an environment to see limits.`
            : gt`Add a provider account in Settings to see its usage here.`}
        </Text>
      ) : null}
      {quotaSources.map((source) => (
        <View key={source.key} className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <Text className="text-base font-t3-medium text-foreground">{source.label}</Text>
          {source.quotaAccounts?.map((account) => (
            <View key={account.id} className="gap-1">
              <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const reset = resetLabels(window, now, m);
                return (
                  <View key={window.id} className="flex-row justify-between gap-3">
                    <Text className="shrink text-sm text-foreground-muted">{window.label}</Text>
                    <Text className="text-sm text-foreground-muted">
                      {showUsed
                        ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                        : gt`${{ remaining }}% left`}
                      {reset ? ` · ${reset.compact}` : ""}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
      {cursorPrompt}
      {pools.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showPools }}
          className="min-h-11 justify-center rounded-lg border border-border-subtle px-3"
          onPress={() => setShowPools((value) => !value)}
        >
          <Text className="text-sm font-t3-medium text-foreground">
            {showPools ? gt`Hide` : gt`Show`} <T>pooled quota details</T>
          </Text>
        </Pressable>
      ) : null}
      {showPools &&
        pools.map((pool) => {
          const windows = displayLimitWindows(pool);
          const single = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
          const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
          const account = single && accountName(single, m);
          const count = single?.limits.resetCredits?.availableCount ?? 0;
          const credits =
            count > 0
              ? gt`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`
              : undefined;
          const accountLabel = [provider, account === provider ? null : account, credits]
            .filter(Boolean)
            .join(", ");
          const heading = (
            <View className="min-w-0 grow shrink flex-row items-center gap-2">
              <ProviderIcon provider={pool.driver} size={20} />
              <View className="min-w-0 flex-1">
                <Text className="text-base font-t3-medium text-foreground">{provider}</Text>
                {account && account !== provider ? (
                  <Text numberOfLines={1} className="text-sm text-foreground-muted">
                    {account}
                  </Text>
                ) : null}
              </View>
              {count > 0 ? (
                <View
                  className="flex-row items-center gap-1"
                  accessible
                  accessibilityLabel={credits}
                >
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-sm font-t3-medium tabular-nums text-foreground">
                    {count}
                  </Text>
                </View>
              ) : null}
            </View>
          );
          const rows = windows.map((window) => ({
            window,
            details:
              pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined,
          }));
          const inlineHeading = rows.length === 1 && rows[0]?.details?.label === null;
          return (
            <View
              key={pool.driver}
              className="gap-4 rounded-[24px] border-continuous bg-grouped-card p-4"
            >
              {inlineHeading ? null : heading}
              {rows.map(({ window, details }) => (
                <PoolWindowRow
                  key={`${window.kind}:${window.id}`}
                  pool={window}
                  color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                  now={now}
                  environmentIds={
                    selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                  }
                  heading={inlineHeading ? heading : null}
                  accountLabel={accountLabel}
                  label={details?.label}
                  description={details?.description}
                  wide={wide}
                />
              ))}
            </View>
          );
        })}
      {externalLinks.map((link) => (
        <View
          key={`${link.driver}:${link.url}`}
          className="gap-3 rounded-xl border border-border-subtle p-4"
        >
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const pool = collectLimitPools(accounts, now)
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find((candidate) => candidate.id === windowId && candidate.kind === windowKind);
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                {showUsed ? (
                  <T>
                    <Var>{usageLimitDisplayPercent(remainingPercent(window), true)}</Var>% used
                  </T>
                ) : (
                  <T>
                    <Var>{remainingPercent(window)}</Var>% left
                  </T>
                )}
              </Text>
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {showUsed ? (
                    <T>
                      Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used by now
                    </T>
                  ) : (
                    <T>
                      Even pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  )}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

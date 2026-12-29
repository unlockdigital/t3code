import * as NodeSqlite from "node:sqlite";

import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Hex from "effect/encoding/Hex";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { readTinfoilUsageLimits } from "./tinfoilUsageLimits.ts";

const AuthFile = Schema.Struct({ "opencode-go": Schema.optionalKey(Schema.Unknown) });
const ApiAuth = Schema.Struct({ type: Schema.Literal("api"), key: Schema.String });
const decodeAuthFile = Schema.decodeEffect(Schema.fromJsonString(AuthFile));
const decodeApiAuth = Schema.decodeUnknownOption(ApiAuth);
// OpenCode 2's database tags a stored key "key"; auth.json tags it "api".
const StoredMetadata = Schema.Struct({
  server: Schema.optionalKey(Schema.Unknown),
  accountID: Schema.optionalKey(Schema.Unknown),
});
const StoredKey = Schema.Struct({
  type: Schema.Literal("key"),
  key: Schema.String,
  metadata: Schema.optionalKey(Schema.NullOr(StoredMetadata)),
});
// A Console sign-in stores a device OAuth grant. Its access token reads the
// same Go usage endpoint as an API key; OpenCode itself rotates it on a 401.
const StoredOAuth = Schema.Struct({
  type: Schema.Literal("oauth"),
  access: Schema.String,
  metadata: Schema.optionalKey(Schema.NullOr(StoredMetadata)),
});
const decodeStoredCredential = Schema.decodeOption(
  Schema.fromJsonString(Schema.Union([StoredKey, StoredOAuth])),
);
const UsageWindow = Schema.Struct({
  percent: Schema.Finite,
  resetsAt: Schema.DateTimeUtcFromString,
});
const UsageResponse = Schema.Struct({
  usage: Schema.Struct({ rolling: UsageWindow, weekly: UsageWindow, monthly: UsageWindow }),
});

class OpenCodeCredentialReadError extends Schema.TaggedError<OpenCodeCredentialReadError>()(
  "OpenCodeCredentialReadError",
  { databasePath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not read OpenCode credentials from ${this.databasePath}.`;
  }
}

// Selecting before decoding preserves the selected account for unsupported
// credential types and self-hosted connections. NULL-active rows predate the selection flag.
const readConsoleCredential = (databasePath: string, integrationId: "opencode" | "opencode-go") =>
  Effect.try({
    try: () => {
      const database = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout = 100");
        const row = database
          .prepare(
            `SELECT value FROM credential
           WHERE integration_id = ? AND active IS NOT 0
           ORDER BY active DESC, time_created DESC, id DESC LIMIT 1`,
          )
          .get(integrationId);
        const stored =
          typeof row?.value === "string"
            ? Option.getOrUndefined(decodeStoredCredential(row.value))
            : undefined;
        const server = stored?.metadata?.server;
        if (typeof server === "string") {
          const url = new URL(server);
          if (`${url.origin}${url.pathname.replace(/\/+$/, "")}` !== "https://opencode.ai/console")
            return undefined;
        }
        if (stored?.type === "oauth") {
          const key = stored.access.trim();
          if (!key) return undefined;
          const accountId = stored.metadata?.accountID;
          return {
            key,
            ...(typeof accountId === "string" && accountId.trim() ? { accountId } : {}),
          };
        }
        const key = stored?.key.trim();
        return key ? { key } : undefined;
      } finally {
        database.close();
      }
    },
    catch: (cause) => new OpenCodeCredentialReadError({ databasePath, cause }),
  }).pipe(Effect.orElseSucceed(() => undefined));

/** External OpenCode servers own their credentials; never read the host's account for them. */
export const readOpenCodeUsageLimits = Effect.fn("readOpenCodeUsageLimits")(function* (input: {
  readonly enabled: boolean;
  readonly serverUrl: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly usageProvider?: "tinfoil" | "opencode-go";
  readonly tinfoilAdminKey?: string;
  readonly tinfoilMonthlyBudgetUsd?: number | undefined;
}) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const unsupported = makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" });
  if (input.enabled && input.usageProvider === "tinfoil") {
    return yield* readTinfoilUsageLimits({
      checkedAt,
      adminKey: input.tinfoilAdminKey ?? "",
      ...(input.tinfoilMonthlyBudgetUsd === undefined
        ? {}
        : { monthlyBudgetUsd: input.tinfoilMonthlyBudgetUsd }),
    });
  }
  const failed = (message: string) =>
    makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed", message });
  if (!input.enabled || input.serverUrl.trim()) return unsupported;

  return yield* Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const env = input.environment;
    const dataHome =
      env.XDG_DATA_HOME ||
      path.join(
        env.HOME || env.USERPROFILE || (yield* HostProcess.HomeDirectory),
        ".local",
        "share",
      );
    const authPath = path.join(dataHome, "opencode", "auth.json");
    const contents =
      env.OPENCODE_AUTH_CONTENT ||
      (yield* fs.readFileString(authPath).pipe(
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound" ? Effect.succeed("{}") : Effect.fail(error),
        }),
      ));
    const auth = yield* decodeAuthFile(contents);
    const apiAuth = decodeApiAuth(auth["opencode-go"]);
    // OpenCode overlays stored API credentials after environment credentials.
    const goKey = (Option.isSome(apiAuth) ? apiAuth.value.key : env.OPENCODE_API_KEY)?.trim();
    // Console supplies Go credentials in OpenCode 2. Inline auth explicitly
    // overrides local credentials, including the Console connection.
    const databaseFile = env.OPENCODE_DB ?? "opencode.db";
    const databasePath = path.resolve(dataHome, "opencode", databaseFile);
    const storedCredentials =
      env.OPENCODE_AUTH_CONTENT || databaseFile === ":memory:"
        ? []
        : [
            yield* readConsoleCredential(databasePath, "opencode"),
            yield* readConsoleCredential(databasePath, "opencode-go"),
          ];
    const credentials = storedCredentials.filter(
      (credential): credential is NonNullable<typeof credential> => credential !== undefined,
    );
    if (goKey && !credentials.some((credential) => credential.key === goKey))
      credentials.push({ key: goKey });
    let apiKey = credentials[0]?.key;
    let accountId = credentials[0]?.accountId;
    if (!apiKey) return unsupported;

    const client = yield* HttpClient.HttpClient;
    const readUsage = (key: string) =>
      client.execute(
        HttpClientRequest.get("https://opencode.ai/zen/go/v1/usage").pipe(
          HttpClientRequest.bearerToken(key),
        ),
      );
    let response = yield* readUsage(apiKey);
    for (const credential of credentials.slice(1)) {
      if (response.status !== 401 && response.status !== 403) break;
      apiKey = credential.key;
      accountId = credential.accountId;
      response = yield* readUsage(apiKey);
    }
    // A valid Zen key can exist without a Go subscription.
    if (response.status === 403) return unsupported;
    if (response.status < 200 || response.status >= 300)
      return failed(
        `OpenCode Go usage request failed (HTTP ${response.status}).${
          response.status === 401 ? " Check the OpenCode Go API key." : ""
        }`,
      );
    const decoded = yield* HttpClientResponse.schemaBodyJson(UsageResponse)(response).pipe(
      Effect.option,
    );
    if (Option.isNone(decoded))
      return failed("T3 Code could not read the OpenCode Go usage response.");
    const body = decoded.value;
    const windows: ServerProviderUsageWindow[] = [
      {
        id: "go_rolling",
        kind: "session",
        label: "Go session",
        windowDurationMins: 5 * 60,
        usedPercent: clampPercent(body.usage.rolling.percent),
        resetsAt: DateTime.formatIso(body.usage.rolling.resetsAt),
      },
      {
        id: "go_weekly",
        kind: "weekly",
        label: "Go weekly",
        windowDurationMins: 7 * 24 * 60,
        usedPercent: clampPercent(body.usage.weekly.percent),
        resetsAt: DateTime.formatIso(body.usage.weekly.resetsAt),
      },
      {
        id: "go_monthly",
        kind: "monthly",
        label: "Go monthly",
        usedPercent: clampPercent(body.usage.monthly.percent),
        resetsAt: DateTime.formatIso(body.usage.monthly.resetsAt),
      },
    ];
    const digest = yield* Digest.Digest;
    // An unkeyed hash matches across environments without a shared secret. It
    // permits offline guesses, but Go keys are randomly generated. OAuth
    // credentials hash the stable account id so token rotation cannot split
    // one account into several panel rows.
    const credentialFingerprint = yield* digest
      .digest(
        Digest.sha256,
        new TextEncoder().encode(
          accountId ? `opencode-go\0oauth:${accountId}` : `opencode-go\0${apiKey}`,
        ),
      )
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    return {
      ...makeUsageLimits({ checkedAt, windows }),
      credentialFingerprint,
    };
  }).pipe(
    Effect.timeout("5 seconds"),
    Effect.catch((error) =>
      Effect.succeed(
        failed(
          Cause.isTimeoutError(error)
            ? "The OpenCode Go usage check timed out after 5 seconds."
            : error._tag === "HttpClientError"
              ? "Could not reach OpenCode Go to read usage."
              : `Could not read OpenCode credentials (${
                  input.environment.OPENCODE_AUTH_CONTENT ? "OPENCODE_AUTH_CONTENT" : "auth.json"
                }).`,
        ),
      ),
    ),
  );
});

import * as NodeAssert from "node:assert/strict";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as Deferred from "effect/Deferred";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { beforeEach } from "vite-plus/test";
import { settingsSecretLiteral } from "@t3tools/contracts";

import { OpenCodeSettings, resolveOpenCodeUsageProvider } from "../settings.ts";
import type { ProviderCompatibilityLookup } from "@t3tools/provider-core/server/compatibility";
import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import * as OpenCodeServerOwner from "./OpenCodeServerOwner.ts";
import {
  checkOpenCodeProviderStatus,
  makeOpenCode2CatalogWatch,
  makeOpenCode2ModelLoader,
  type OpenCode2Model,
} from "./status.ts";
import { readOpenCodeUsageLimits } from "./usageLimits.ts";
import { readTinfoilUsageLimits } from "./tinfoilUsageLimits.ts";
import { probeOpenCodeRuntime } from "./versionProbe.ts";
import {
  OPENCODE_1_RESPONSES,
  OPENCODE_2_RESPONSES,
  replayOpenCodeServer,
} from "./probeResponses.fixture.ts";
import { DEFAULT_VARIANT_CHOICE_ID } from "@t3tools/shared/model";
const decodeOpenCodeSettings = Schema.decodeSync(OpenCodeSettings);

const DEFAULT_VERSION_STDOUT = "opencode 1.14.19\n";

it.effect("retains a verified balance when the auxiliary spending request times out", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const pending = yield* readTinfoilUsageLimits({
      checkedAt: "2032-02-20T12:00:00.000Z",
      adminKey: "admin_synthetic_billing_key",
    }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          if (new URL(request.url).pathname === "/api/billing/usage")
            return Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json(
                request.url.endsWith("/credits")
                  ? { balance_dollars: 67.2 }
                  : { context_type: "personal", user_id: "synthetic-owner", organization: null },
              ),
            ),
          );
        }),
      ),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Effect.forkChild,
    );
    yield* Deferred.await(started);
    yield* TestClock.adjust("5 seconds");
    const limits = yield* Fiber.join(pending);
    NodeAssert.deepEqual(limits.prepaidBalance, {
      remainingUsd: 67.2,
      checkedAt: limits.checkedAt,
    });
    NodeAssert.equal(limits.monthlySpend?.spentUsd, null);
    NodeAssert.equal(limits.unavailable, undefined);
  }),
);

it.effect("keeps monthly spending independent of top-ups and requests the exact UTC month", () =>
  Effect.gen(function* () {
    for (const balance of [67.2, 103.2]) {
      const limits = yield* readTinfoilUsageLimits({
        checkedAt: "2032-02-29T23:50:00.000Z",
        adminKey: "admin_synthetic_billing_key",
        monthlyBudgetUsd: 25,
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            const url = new URL(request.url);
            NodeAssert.equal(request.method, "GET");
            NodeAssert.equal(url.origin, "https://api.tinfoil.sh");
            if (url.pathname === "/api/billing/usage") {
              NodeAssert.equal(url.searchParams.get("start"), "2032-02-01T00:00:00.000Z");
              NodeAssert.equal(url.searchParams.get("end"), "2032-02-29T23:50:00.000Z");
            }
            NodeAssert.notEqual(url.pathname, "/api/billing/credits/history");
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  url.pathname === "/api/billing/credits"
                    ? { balance_dollars: balance }
                    : url.pathname === "/api/billing/usage"
                      ? { cost: 9.6 }
                      : {
                          context_type: "personal",
                          user_id: "synthetic-owner",
                          organization: null,
                        },
                ),
              ),
            );
          }),
        ),
        Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      NodeAssert.deepEqual(limits.prepaidBalance, {
        remainingUsd: balance,
        checkedAt: limits.checkedAt,
      });
      NodeAssert.deepEqual(limits.monthlySpend, {
        budgetUsd: 25,
        spentUsd: 9.6,
        periodStart: "2032-02-01T00:00:00.000Z",
        periodEnd: "2032-03-01T00:00:00.000Z",
        checkedAt: "2032-02-29T23:50:00.000Z",
      });
    }
  }),
);

it.effect(
  "keeps balance readable when monthly spending is unavailable and preserves overspending",
  () =>
    Effect.gen(function* () {
      for (const body of [{ cost: 31.2 }, { cost: -1 }, {}, null]) {
        const limits = yield* readTinfoilUsageLimits({
          checkedAt: "2031-12-31T23:50:00.000Z",
          adminKey: "admin_synthetic_billing_key",
          monthlyBudgetUsd: 25,
        }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              const path = new URL(request.url).pathname;
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    path === "/api/billing/credits"
                      ? { balance_dollars: -2.4 }
                      : path === "/api/billing/usage"
                        ? body
                        : {
                            context_type: "personal",
                            user_id: "synthetic-owner",
                            organization: null,
                          },
                  ),
                ),
              );
            }),
          ),
          Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        );
        NodeAssert.deepEqual(limits.prepaidBalance, {
          remainingUsd: -2.4,
          checkedAt: limits.checkedAt,
        });
        NodeAssert.equal(
          limits.monthlySpend?.spentUsd,
          body !== null && "cost" in body && body.cost === 31.2 ? 31.2 : null,
        );
        NodeAssert.equal(limits.monthlySpend?.periodEnd, "2032-01-01T00:00:00.000Z");
      }
    }),
);

it.effect("reports a Tinfoil-only connection as API usage without reading Go credentials", () =>
  Effect.gen(function* () {
    const settings = decodeOpenCodeSettings({
      customModels: [{ slug: "tinfoil/kimi-k3", name: "Private coding" }],
    });
    NodeAssert.equal(resolveOpenCodeUsageProvider(settings), "tinfoil");
    NodeAssert.equal(
      resolveOpenCodeUsageProvider({ customModels: ["tinfoil/kimi-k3"] }),
      "tinfoil",
    );
    NodeAssert.equal(resolveOpenCodeUsageProvider({ customModels: [] }), "opencode-go");
    NodeAssert.equal(
      resolveOpenCodeUsageProvider({
        customModels: [...settings.customModels, { slug: "opencode/other-model", name: "Other" }],
      }),
      "opencode-go",
    );
    const limits = yield* readOpenCodeUsageLimits({
      enabled: true,
      serverUrl: "",
      environment: { OPENCODE_API_KEY: "unrelated-go-key" },
      usageProvider: resolveOpenCodeUsageProvider(settings),
    }).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({
          readFileString: () => Effect.die("Tinfoil must not read Go credentials"),
        }),
      ),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die("Tinfoil local usage must not send a credential to Go")),
      ),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    NodeAssert.deepEqual(limits.windows, []);
    NodeAssert.equal(limits.unavailable?.reason, "unsupported");
    NodeAssert.match(limits.unavailable?.message ?? "", /admin key/);
    NodeAssert.deepEqual(limits.externalUsage, {
      label: "Tinfoil billing",
      url: "https://dash.tinfoil.sh/?tab=billing",
    });
  }),
);

it.effect("reads live Tinfoil balances and monthly spend without using inference credentials", () =>
  Effect.gen(function* () {
    const requests: string[] = [];
    const limits = yield* readOpenCodeUsageLimits({
      enabled: true,
      serverUrl: "",
      environment: {},
      usageProvider: "tinfoil",
      tinfoilAdminKey: "admin_synthetic_billing_key",
      tinfoilMonthlyBudgetUsd: 40,
    }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          requests.push(request.url);
          NodeAssert.equal(request.method, "GET");
          NodeAssert.equal(request.headers.authorization, "Bearer admin_synthetic_billing_key");
          const body =
            new URL(request.url).pathname === "/api/billing/usage"
              ? { cost: 12.8 }
              : request.url.endsWith("/credits")
                ? { balance_dollars: 67.2 }
                : { context_type: "personal", user_id: "synthetic-owner", organization: null };
          return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(body)));
        }),
      ),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    NodeAssert.deepEqual(limits.prepaidBalance, {
      remainingUsd: 67.2,
      checkedAt: limits.checkedAt,
    });
    NodeAssert.equal(limits.monthlySpend?.spentUsd, 12.8);
    NodeAssert.equal(limits.monthlySpend?.budgetUsd, 40);
    NodeAssert.equal(limits.unavailable, undefined);
    NodeAssert.equal(requests.length, 3);
    NodeAssert.ok(requests.every((url) => url.startsWith("https://api.tinfoil.sh/api/")));
    NodeAssert.ok(limits.credentialFingerprint);
    NodeAssert.ok(!JSON.stringify(limits).includes("admin_synthetic_billing_key"));
    NodeAssert.ok(!JSON.stringify(limits).includes("synthetic-owner"));
  }),
);

it.effect("keeps failed Tinfoil billing reads distinct from an exhausted balance", () =>
  Effect.gen(function* () {
    for (const status of [401, 403, 429, 500, 302]) {
      const limits = yield* readOpenCodeUsageLimits({
        enabled: true,
        serverUrl: "",
        environment: {},
        usageProvider: "tinfoil",
        tinfoilAdminKey: "admin_synthetic_billing_key",
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json(
                  { error: "private provider message" },
                  { status, headers: { Location: "https://untrusted.invalid/" } },
                ),
              ),
            ),
          ),
        ),
        Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      );
      NodeAssert.equal(limits.prepaidBalance, undefined);
      NodeAssert.equal(limits.unavailable?.reason, "probeFailed");
      NodeAssert.ok(!JSON.stringify(limits).includes("private provider message"));
    }
  }),
);

it.effect("reads Go limits with the instance's XDG credentials and preserves reset times", () =>
  Effect.gen(function* () {
    const resetsAt = "2026-09-17T12:00:00.000Z";
    const limits = yield* readOpenCodeUsageLimits({
      enabled: true,
      serverUrl: "",
      environment: { XDG_DATA_HOME: "/instance/data", OPENCODE_API_KEY: "env-key" },
    }).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({
          readFileString: (path) => {
            NodeAssert.equal(path, "/instance/data/opencode/auth.json");
            return Effect.succeed(
              JSON.stringify({ "opencode-go": { type: "api", key: "instance-key" } }),
            );
          },
        }),
      ),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          NodeAssert.equal(request.url, "https://opencode.ai/zen/go/v1/usage");
          NodeAssert.equal(request.headers.authorization, "Bearer instance-key");
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                usage: {
                  rolling: { percent: 0, resetsAt },
                  weekly: { percent: 10, resetsAt },
                  monthly: { percent: 125, resetsAt },
                },
              }),
            ),
          );
        }),
      ),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
    NodeAssert.equal(limits.unavailable, undefined);
    NodeAssert.equal(
      limits.credentialFingerprint,
      "aba48e85c981a8edc1c9fb4575121accc7235fa55d0f8689f66f153de5566a37",
    );
    NodeAssert.deepEqual(
      limits.windows.map(({ kind, usedPercent, resetsAt: reset }) => ({
        kind,
        usedPercent,
        reset,
      })),
      [
        { kind: "session", usedPercent: 0, reset: resetsAt },
        { kind: "weekly", usedPercent: 10, reset: resetsAt },
        { kind: "monthly", usedPercent: 100, reset: resetsAt },
      ],
    );
  }),
);

it.effect(
  "uses the selected public Console credential for Go limits, falling back only on auth rejection",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dataHome = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${dataHome}/opencode`);
      yield* fs.writeFileString(
        `${dataHome}/opencode/auth.json`,
        JSON.stringify({ "opencode-go": { type: "api", key: "go-key" } }),
      );
      const database = yield* Effect.acquireRelease(
        Effect.sync(() => new NodeSqlite.DatabaseSync(`${dataHome}/opencode/opencode.db`)),
        (database) => Effect.sync(() => database.close()),
      );
      database.exec(
        "CREATE TABLE credential (id text PRIMARY KEY, integration_id text, value text, active integer, time_created integer, time_updated integer)",
      );
      const insert = database.prepare("INSERT INTO credential VALUES (?, ?, ?, ?, ?, ?)");
      const window = { percent: 1, resetsAt: "2026-09-17T12:00:00.000Z" };
      const consoleKey = { type: "key", key: "console-key" };
      // OpenCode 2's Console browser sign-in stores a device OAuth grant.
      const consoleOAuth = {
        type: "oauth",
        methodID: "device",
        access: "oauth-token",
        refresh: "refresh",
        expires: 0,
        metadata: { server: "https://opencode.ai/console", accountID: "user_test" },
      };
      const fingerprints = new Map([
        ["console-key", "3e45cfde9158185930d4cc7020a4e390895574fd54bd8f9631d23a336bbf94f0"],
        ["go-key", "d0e590e93fc9bd9353f2b993c0c287391cae505da2a78cb698b75418d2f5367e"],
        ["inline-key", "85649de18e63305548b6407e185f708483727ee6189cc4bc9512ddb17e23e776"],
        // The OAuth fingerprint tracks the stable account id across token rotation.
        ["oauth-token", "6fa4371cfb9db0464a57023cf5e4dd1707f3df0de78b4a7a7e2d300dd3324700"],
        ["oauth-rotated", "6fa4371cfb9db0464a57023cf5e4dd1707f3df0de78b4a7a7e2d300dd3324700"],
        ["oauth-anonymous", "9becfaa9d19124391ab39d490800d7b66ce645f3b29dba17064f79f26c35bbb2"],
      ]);
      for (const {
        consoleRow = consoleKey,
        active = 1,
        consoleStatus = 200,
        inline = false,
        databaseFile,
        requested,
      } of [
        {
          consoleRow: { ...consoleKey, metadata: { server: "https://opencode.ai/console" } },
          requested: ["console-key"],
        },
        { consoleStatus: 401, requested: ["console-key", "go-key"] },
        { consoleStatus: 403, requested: ["console-key", "go-key"] },
        { consoleStatus: 500, requested: ["console-key"] },
        { active: 0, requested: ["go-key"] },
        { consoleRow: consoleOAuth, requested: ["oauth-token"] },
        {
          consoleRow: { ...consoleOAuth, access: "oauth-rotated" },
          requested: ["oauth-rotated"],
        },
        {
          consoleRow: { ...consoleOAuth, access: "oauth-anonymous", metadata: null },
          requested: ["oauth-anonymous"],
        },
        { consoleRow: consoleOAuth, consoleStatus: 401, requested: ["oauth-token", "go-key"] },
        {
          consoleRow: { ...consoleOAuth, metadata: { server: "https://console.example" } },
          requested: ["go-key"],
        },
        {
          consoleRow: { ...consoleKey, metadata: { server: "https://console.example" } },
          requested: ["go-key"],
        },
        { inline: true, requested: ["inline-key"] },
        { databaseFile: "selected.db", requested: ["console-key"] },
        { databaseFile: ":memory:", requested: ["go-key"] },
        { active: null, requested: ["console-key"] },
      ]) {
        database.exec("DELETE FROM credential");
        insert.run("cred_selected", "opencode", JSON.stringify(consoleRow), active, 2, 2);
        // Legacy selections follow creation order, even when an older key was updated later.
        insert.run(
          "cred_older",
          "opencode",
          JSON.stringify({ type: "key", key: "old-key" }),
          active === null ? null : 0,
          1,
          9,
        );
        insert.run("cred_other", "other", JSON.stringify(consoleKey), 1, 10, 10);
        if (databaseFile === "selected.db") {
          yield* fs.writeFile(
            `${dataHome}/opencode/selected.db`,
            yield* fs.readFile(`${dataHome}/opencode/opencode.db`),
          );
          database
            .prepare("UPDATE credential SET value = ? WHERE id = 'cred_selected'")
            .run(JSON.stringify({ type: "key", key: "old-key" }));
        }
        const before = yield* fs.readFile(`${dataHome}/opencode/opencode.db`);
        const authorizations: string[] = [];
        const limits = yield* readOpenCodeUsageLimits({
          enabled: true,
          serverUrl: "",
          environment: {
            XDG_DATA_HOME: dataHome,
            ...(databaseFile !== undefined ? { OPENCODE_DB: databaseFile } : {}),
            ...(inline
              ? { OPENCODE_AUTH_CONTENT: '{"opencode-go":{"type":"api","key":"inline-key"}}' }
              : {}),
          },
        }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              NodeAssert.equal(request.url, "https://opencode.ai/zen/go/v1/usage");
              const key = (request.headers.authorization ?? "").replace("Bearer ", "");
              authorizations.push(key);
              // The legacy key is expired in the regression; it only works in fallback scenarios.
              const status =
                key === "console-key" || key === "oauth-token"
                  ? consoleStatus
                  : requested.includes(key)
                    ? 200
                    : 401;
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json(
                    { usage: { rolling: window, weekly: window, monthly: window } },
                    { status },
                  ),
                ),
              );
            }),
          ),
        );
        NodeAssert.deepEqual(authorizations, requested);
        NodeAssert.deepEqual(yield* fs.readFile(`${dataHome}/opencode/opencode.db`), before);
        NodeAssert.deepEqual(
          limits.unavailable,
          consoleStatus === 500
            ? { reason: "probeFailed", message: "OpenCode Go usage request failed (HTTP 500)." }
            : undefined,
        );
        NodeAssert.equal(limits.windows.length, consoleStatus === 500 ? 0 : 3);
        NodeAssert.equal(
          limits.credentialFingerprint,
          consoleStatus === 500 ? undefined : fingerprints.get(requested.at(-1)!),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

const runtimeMock = {
  state: {
    runVersionError: null as Error | null,
    runVersionPending: false,
    versionStdout: DEFAULT_VERSION_STDOUT,
    inventoryError: null as Error | null,
    connectionError: null as Error | null,
    inventoryCwd: null as string | null,
    startCalls: 0,
    closeCalls: 0,
    sdkClientInputs: [] as Array<{
      baseUrl: string;
      directory: string;
      serverPassword?: string;
    }>,
    inventory: {
      providerList: { connected: [] as string[], all: [] as unknown[], default: {} },
      agents: [] as unknown[],
      skills: [] as unknown[],
    } as unknown,
  },
  reset() {
    this.state.runVersionError = null;
    this.state.runVersionPending = false;
    this.state.versionStdout = DEFAULT_VERSION_STDOUT;
    this.state.inventoryError = null;
    this.state.connectionError = null;
    this.state.inventoryCwd = null;
    this.state.startCalls = 0;
    this.state.closeCalls = 0;
    this.state.sdkClientInputs.length = 0;
    this.state.inventory = {
      providerList: { connected: [], all: [] as unknown[], default: {} },
      agents: [] as unknown[],
      skills: [] as unknown[],
    };
  },
};

const OpenCodeRuntimeTestDouble: OpenCodeRuntime.OpenCodeRuntime["Service"] = {
  startOpenCodeServerProcess: ({ serverPassword, environment }) =>
    Effect.gen(function* () {
      runtimeMock.state.startCalls += 1;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          runtimeMock.state.closeCalls += 1;
        }),
      );
      const effectiveServerPassword = OpenCodeRuntime.resolveOpenCodeServerPassword({
        external: false,
        ...(serverPassword !== undefined ? { serverPassword } : {}),
        ...(environment !== undefined ? { environment } : {}),
      });
      return {
        url: "http://127.0.0.1:4301",
        ...(effectiveServerPassword !== undefined
          ? { serverPassword: effectiveServerPassword }
          : {}),
        version: "1.14.19",
        isRunning: Effect.succeed(true),
        exitCode: Effect.never,
      };
    }),
  connectToOpenCodeServer: ({ serverUrl, serverPassword }) =>
    Effect.gen(function* () {
      if (runtimeMock.state.connectionError) {
        return yield* new OpenCodeRuntime.OpenCodeRuntimeError({
          operation: "global.health",
          detail: runtimeMock.state.connectionError.message,
          cause: runtimeMock.state.connectionError,
        });
      }
      if (!serverUrl) {
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            runtimeMock.state.closeCalls += 1;
          }),
        );
      }
      return {
        url: serverUrl ?? "http://127.0.0.1:4301",
        ...(serverPassword ? { serverPassword } : {}),
        version: "1.14.19",
        exitCode: null,
        external: Boolean(serverUrl),
      };
    }),
  runOpenCodeCommand: () =>
    runtimeMock.state.runVersionPending
      ? Effect.never
      : runtimeMock.state.runVersionError
        ? Effect.fail(
            new OpenCodeRuntime.OpenCodeRuntimeError({
              operation: "runOpenCodeCommand",
              detail: runtimeMock.state.runVersionError.message,
              cause: runtimeMock.state.runVersionError,
            }),
          )
        : Effect.succeed({ stdout: runtimeMock.state.versionStdout, stderr: "", code: 0 }),
  createOpenCodeSdkClient: (input) => {
    runtimeMock.state.sdkClientInputs.push(input);
    return Effect.succeed(
      {} as unknown as Effect.Success<
        ReturnType<OpenCodeRuntime.OpenCodeRuntime["Service"]["createOpenCodeSdkClient"]>
      >,
    );
  },
  loadOpenCodeInventory: () =>
    runtimeMock.state.inventoryError
      ? Effect.fail(
          new OpenCodeRuntime.OpenCodeRuntimeError({
            operation: "loadOpenCodeInventory",
            detail: runtimeMock.state.inventoryError.message,
            cause: runtimeMock.state.inventoryError,
          }),
        )
      : Effect.succeed(runtimeMock.state.inventory as OpenCodeRuntime.OpenCodeInventory),
  loadOpenCodeSkills: () => Effect.succeed([]),
};

beforeEach(() => {
  runtimeMock.reset();
});

const layerTest = Layer.succeed(OpenCodeRuntime.OpenCodeRuntime, OpenCodeRuntimeTestDouble).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

// As the instance registry hands them to the driver: a referenced password is already read.
const makeOpenCodeSettings = (overrides?: Partial<OpenCodeSettings>) => {
  const settings = decodeOpenCodeSettings({
    enabled: true,
    binaryPath: "opencode",
    serverUrl: "",
    serverPassword: "",
    customModels: [],
    ...overrides,
  });
  return { ...settings, serverPassword: settingsSecretLiteral(settings.serverPassword) };
};

const checkProvider = Effect.fn("checkProvider")(function* (
  settings: ReturnType<typeof makeOpenCodeSettings>,
  cwd = process.cwd(),
  environment?: NodeJS.ProcessEnv,
  server = replayOpenCodeServer(OPENCODE_1_RESPONSES, settings.serverPassword),
  openCode2Models: Effect.Effect<
    ReadonlyArray<OpenCode2Model>,
    OpenCodeRuntime.OpenCodeRuntimeError
  > = Effect.succeed([]),
  compatibility?: ProviderCompatibilityLookup,
) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const serverOwner = yield* OpenCodeServerOwner.make({
        binaryPath: settings.binaryPath,
        directory: cwd,
        ...(settings.serverPassword ? { serverPassword: settings.serverPassword } : {}),
        ...(environment ? { environment } : {}),
      });
      const probe = probeOpenCodeRuntime(settings, environment).pipe(
        Effect.provideService(HttpClient.HttpClient, server),
        Effect.provideService(OpenCodeRuntime.OpenCodeRuntime, OpenCodeRuntimeTestDouble),
      );
      return yield* checkOpenCodeProviderStatus(
        settings,
        cwd,
        probe,
        openCode2Models,
        environment,
        compatibility,
      ).pipe(Effect.provideService(OpenCodeServerOwner.OpenCodeServerOwner, serverOwner));
    }),
  );
});

it.layer(layerTest)("checkOpenCodeProviderStatus", (it) => {
  it.effect("keeps an empty legacy catalog retryable until connected providers list models", () =>
    Effect.gen(function* () {
      const upstream = { id: "openai", name: "OpenAI", models: {} };
      runtimeMock.state.inventory = {
        providerList: { connected: ["openai"], all: [upstream], default: {} },
        agents: [],
        skills: [],
      };
      const settings = makeOpenCodeSettings();
      const empty = yield* checkProvider(settings);
      NodeAssert.equal(empty.status, "warning");
      NodeAssert.equal(empty.auth.status, "unknown");
      NodeAssert.deepEqual(empty.models, []);

      upstream.models = {
        "gpt-5.4": { id: "gpt-5.4", name: "GPT-5.4", variants: {} },
      };
      const ready = yield* checkProvider(settings);
      NodeAssert.equal(ready.status, "ready");
      NodeAssert.equal(ready.auth.status, "authenticated");
      NodeAssert.deepEqual(
        ready.models.map((model) => model.slug),
        ["openai/gpt-5.4"],
      );
    }),
  );

  it.effect("emits OpenCode variant defaults so trait picker can resolve a visible selection", () =>
    Effect.gen(function* () {
      runtimeMock.state.inventory = {
        providerList: {
          connected: ["openai"],
          all: [
            {
              id: "openai",
              name: "OpenAI",
              models: {
                "gpt-5.4": {
                  id: "gpt-5.4",
                  name: "GPT-5.4",
                  variants: {
                    none: {},
                    low: {},
                    medium: {},
                    high: {},
                    xhigh: {},
                  },
                },
              },
            },
          ],
          default: {},
        },
        agents: [
          { name: "build", hidden: false, mode: "primary" },
          { name: "plan", hidden: false, mode: "primary" },
        ],
      };

      const snapshot = yield* checkProvider(makeOpenCodeSettings());
      const model = snapshot.models.find((entry) => entry.slug === "openai/gpt-5.4");

      NodeAssert.ok(model);
      const variantDescriptor = model.capabilities?.optionDescriptors?.find(
        (descriptor) => descriptor.id === "variant" && descriptor.type === "select",
      );
      NodeAssert.ok(variantDescriptor && variantDescriptor.type === "select");
      NodeAssert.equal(
        variantDescriptor.options.find((option) => option.isDefault === true)?.id,
        "medium",
      );
      NodeAssert.equal(
        variantDescriptor.options.find((option) => option.id === "xhigh")?.label,
        "Extra High",
      );
      const agentDescriptor = model.capabilities?.optionDescriptors?.find(
        (descriptor) => descriptor.id === "agent" && descriptor.type === "select",
      );
      NodeAssert.ok(agentDescriptor && agentDescriptor.type === "select");
      NodeAssert.equal(
        agentDescriptor.options.find((option) => option.isDefault === true)?.id,
        "build",
      );
    }),
  );

  it.effect("includes OpenCode skills in the provider snapshot", () =>
    Effect.gen(function* () {
      runtimeMock.state.inventory = {
        providerList: {
          connected: ["openai"],
          all: [
            {
              id: "openai",
              name: "OpenAI",
              models: {
                "gpt-5.4": {
                  id: "gpt-5.4",
                  name: "GPT-5.4",
                  variants: {},
                },
              },
            },
          ],
          default: {},
        },
        agents: [],
        skills: [
          {
            name: "openclaw-review",
            description: "Review OpenClaw workflow changes.",
            location: "/Users/test/.agents/skills/openclaw-review/SKILL.md",
          },
          {
            name: "openclaw-triage",
            description: "Triage OpenClaw routing issues.",
            location: "/Users/test/.agents/skills/openclaw-triage/SKILL.md",
          },
          {
            name: "missing-location",
            description: "This incomplete SDK row should be skipped.",
            location: "",
          },
        ],
      };

      const snapshot = yield* checkProvider(makeOpenCodeSettings());

      NodeAssert.deepEqual(
        snapshot.skills.map((skill) => ({
          name: skill.name,
          path: skill.path,
          enabled: skill.enabled,
          shortDescription: skill.shortDescription,
        })),
        [
          {
            name: "openclaw-review",
            path: "/Users/test/.agents/skills/openclaw-review/SKILL.md",
            enabled: true,
            shortDescription: "Review OpenClaw workflow changes.",
          },
          {
            name: "openclaw-triage",
            path: "/Users/test/.agents/skills/openclaw-triage/SKILL.md",
            enabled: true,
            shortDescription: "Triage OpenClaw routing issues.",
          },
        ],
      );
    }),
  );

  it.effect("lists a local OpenCode 2 binary's models in Full access only, never via 1.x", () =>
    Effect.gen(function* () {
      runtimeMock.state.versionStdout = "opencode v2.0.18\n";
      const snapshot = yield* checkProvider(
        makeOpenCodeSettings(),
        process.cwd(),
        undefined,
        undefined,
        Effect.succeed([
          { providerID: "opencode", id: "big-pickle", name: "Big Pickle", variants: [] },
          {
            providerID: "opencode",
            id: "space-bunny-free",
            name: "Space Bunny Free",
            variants: [{ id: "low" }, { id: "medium" }, { id: "high" }, { id: "xhigh" }],
          },
          {
            providerID: "opencode-go",
            id: "deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash",
            variants: [{ id: "low" }, { id: "high" }, { id: "max" }],
          },
        ]),
      );

      NodeAssert.equal(snapshot.status, "ready");
      NodeAssert.equal(snapshot.version, "2.0.18");
      NodeAssert.equal("installedVersion" in snapshot, false);
      NodeAssert.deepEqual(snapshot.supportedRuntimeModes, [
        "approval-required",
        "auto-accept-edits",
        "auto",
        "full-access",
      ]);
      NodeAssert.equal(snapshot.showInteractionModeToggle, true);
      NodeAssert.deepEqual(
        snapshot.slashCommands.map((command) => command.name),
        ["compact"],
      );
      NodeAssert.deepEqual(
        snapshot.models.map((model) => model.slug),
        ["opencode/big-pickle", "opencode-go/deepseek-v4.1-flash", "opencode/space-bunny-free"],
      );
      const variant = snapshot.models.find((model) => model.slug === "opencode/space-bunny-free")
        ?.capabilities?.optionDescriptors?.[0];
      NodeAssert.deepEqual(
        variant?.type === "select" ? variant.options.map((option) => option.id) : [],
        [DEFAULT_VARIANT_CHOICE_ID, "low", "medium", "high", "xhigh"],
      );
      NodeAssert.equal(
        variant?.type === "select"
          ? variant.options.find((option) => option.id === "xhigh")?.label
          : undefined,
        "Extra High",
      );
      const goVariant = snapshot.models.find(
        (model) => model.slug === "opencode-go/deepseek-v4.1-flash",
      )?.capabilities?.optionDescriptors?.[0];
      const goVariantIds =
        goVariant?.type === "select" ? goVariant.options.map((option) => option.id) : [];
      NodeAssert.deepEqual(goVariantIds, [DEFAULT_VARIANT_CHOICE_ID, "low", "high", "max"]);
      NodeAssert.equal(
        goVariant?.type === "select"
          ? goVariant.options.find((option) => option.isDefault)?.id
          : undefined,
        "high",
        "an OpenCode Go model badges the default reasoning variant T3 infers",
      );
      NodeAssert.equal(runtimeMock.state.sdkClientInputs.length, 0);
    }),
  );

  it.effect("marks older releases of a family and deprecated models as legacy", () =>
    Effect.gen(function* () {
      const releases = [
        ["opencode", "opus-4-5", "claude-opus", "2025-11-24", "active"],
        ["opencode", "opus-5-5", "claude-opus", "2026-09-22", "active"],
        ["opencode", "opus-preview", "claude-opus", "2026-10-01", "deprecated"],
        ["opencode", "flash", "flash", "2026-09-10", "active"],
        ["opencode", "flash-free", "flash", "2026-09-10", "active"],
        ["opencode", "big-pickle", undefined, "2025-10-17", "active"],
        ["openrouter", "opus-4-5", "claude-opus", "2025-11-24", "active"],
        ["opencode", "gemini-4-argon", "gemini", "2026-10-13", "active", [2, 10]],
        ["opencode", "gemini-4-carbon", "gemini", "2026-11-10", "active", [2, 10]],
        ["opencode", "gemini-4-hydrogen", "gemini", "2026-11-12", "active", [1.5, 7.5]],
        ["opencode", "muse-wonder-1.0", "muse", "2026-10-12", "active", [4, 20]],
        ["opencode", "muse-ember-1.0", "muse", "2026-11-09", "active", [0.1, 0.5]],
        ["opencode", "llama-3.1-8b", "llama", "2026-07-23", "active", [0.05, 0.08]],
        ["opencode", "llama-3.3-70b", "llama", "2026-12-06", "active", [0.6, 0.8]],
      ] as const;
      const legacySlugs = (
        models: ReadonlyArray<{ readonly slug: string; readonly isLegacy?: boolean | undefined }>,
      ) =>
        models
          .filter((model) => model.isLegacy)
          .map((model) => model.slug)
          .toSorted();
      // One OpenCode `family` can hold several model sizes: Carbon replaces Argon at its price,
      // while Hydrogen, Wonder, Ember and the 8b and 70b Llamas are other sizes.
      const expected = ["opencode/gemini-4-argon", "opencode/opus-4-5", "opencode/opus-preview"];

      runtimeMock.state.inventory = {
        providerList: {
          connected: ["opencode", "openrouter"],
          all: ["opencode", "openrouter"].map((providerID) => ({
            id: providerID,
            name: providerID,
            models: Object.fromEntries(
              releases
                .filter(([provider]) => provider === providerID)
                .map(([, id, family, releaseDate, status, cost]) => [
                  id,
                  {
                    id,
                    name: id,
                    family,
                    release_date: releaseDate,
                    status,
                    variants: {},
                    ...(cost ? { cost: { input: cost[0], output: cost[1] } } : {}),
                  },
                ]),
            ),
          })),
          default: {},
        },
        agents: [],
      };
      NodeAssert.deepEqual(
        legacySlugs((yield* checkProvider(makeOpenCodeSettings())).models),
        expected,
      );

      runtimeMock.state.versionStdout = "opencode v2.0.18\n";
      const openCode2 = yield* checkProvider(
        makeOpenCodeSettings(),
        process.cwd(),
        undefined,
        undefined,
        Effect.succeed(
          releases.map(([providerID, id, family, releaseDate, status, cost]) => ({
            providerID,
            id,
            name: id,
            variants: [],
            family,
            released: Date.parse(releaseDate),
            deprecated: status === "deprecated",
            ...(cost ? { price: `${cost[0]}/${cost[1]}` } : {}),
          })),
        ),
      );
      NodeAssert.deepEqual(legacySlugs(openCode2.models), expected);
    }),
  );
});

it.layer(layerTest)("checkOpenCodeProviderStatus with configured server URL", (it) => {
  it.effect.each(["401 Unauthorized", "status=403 body={}"])(
    "keeps explicit authentication rejection actionable: %s",
    (detail) =>
      Effect.gen(function* () {
        runtimeMock.state.connectionError = new Error(detail);
        const snapshot = yield* checkProvider(
          makeOpenCodeSettings({ serverUrl: "http://127.0.0.1:9999" }),
        );

        NodeAssert.equal(snapshot.status, "error");
        NodeAssert.equal(snapshot.auth.status, "unauthenticated");
        NodeAssert.equal(
          snapshot.message,
          "OpenCode server rejected authentication. Check the server URL and password.",
        );
      }),
  );

  it.effect("routes a configured OpenCode 2 server to the 2.x check, never via 1.x", () =>
    Effect.gen(function* () {
      const settings = makeOpenCodeSettings({
        serverUrl: "http://127.0.0.1:9999",
        serverPassword: "secret-password",
      });
      const snapshot = yield* checkProvider(
        settings,
        process.cwd(),
        undefined,
        replayOpenCodeServer(OPENCODE_2_RESPONSES, "secret-password"),
      );

      NodeAssert.equal(snapshot.status, "warning");
      NodeAssert.equal(snapshot.version, "2.0.18");
      NodeAssert.equal("installedVersion" in snapshot, false);
      NodeAssert.deepEqual(snapshot.supportedRuntimeModes, [
        "approval-required",
        "auto-accept-edits",
        "auto",
        "full-access",
      ]);
      NodeAssert.equal(runtimeMock.state.sdkClientInputs.length, 0);
    }),
  );

  it.effect("reports a version the policy rates broken before loading inventory", () =>
    Effect.gen(function* () {
      const snapshot = yield* checkProvider(
        makeOpenCodeSettings(),
        undefined,
        undefined,
        undefined,
        undefined,
        () =>
          Effect.succeed({
            status: "broken",
            message: null,
            recommendedVersion: null,
            recommendedRange: ">=2.0.18",
          }),
      );

      NodeAssert.equal(snapshot.status, "error");
      NodeAssert.match(snapshot.message ?? "", /OpenCode 1\.14\.19 does not work/);
      NodeAssert.equal(runtimeMock.state.sdkClientInputs.length, 0);
    }),
  );
});

const model = (id: string): OpenCode2Model => ({
  providerID: "github-copilot",
  id,
  name: id,
  variants: [],
});

it.effect("publishes the catalog OpenCode lists after its startup snapshot had settled", () =>
  Effect.gen(function* () {
    const startup = [model("startup-only")];
    const live = [model("live-only")];
    let listed = startup;
    const read = Effect.sync(() => listed);
    const events = yield* Queue.unbounded<{ readonly type: string }>();
    const watch = yield* makeOpenCode2CatalogWatch();
    const seen: Array<ReadonlyArray<OpenCode2Model> | undefined> = [];
    yield* Stream.runForEach(watch.changes, (catalog) =>
      Effect.sync(() => seen.push(catalog)),
    ).pipe(Effect.forkScoped);
    const load = yield* makeOpenCode2ModelLoader(
      watch
        .follow("server", Effect.succeed(Stream.fromQueue(events)), read)
        .pipe(Effect.andThen(read)),
    );
    const check = yield* Effect.forkChild(load);
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(yield* Fiber.join(check), startup);

    // Discovery ends long after two reads agreed, and only the event says so.
    yield* TestClock.adjust("6 seconds");
    listed = live;
    yield* Queue.offer(events, { type: "session.updated" });
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), startup);
    yield* Queue.offer(events, { type: "model.updated" });
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), live);
  }),
);

it.effect("keeps the last listed catalog once its server has stopped", () =>
  Effect.gen(function* () {
    const live = [model("live-only")];
    let running = true;
    const read = Effect.suspend(() =>
      running
        ? Effect.succeed(live)
        : Effect.fail(
            new OpenCodeRuntime.OpenCodeRuntimeError({
              operation: "model.list",
              detail: "stopped",
            }),
          ),
    );
    const events = yield* Queue.unbounded<{ readonly type: string }, "closed">();
    const watch = yield* makeOpenCode2CatalogWatch();
    const seen: Array<ReadonlyArray<OpenCode2Model> | undefined> = [];
    yield* Stream.runForEach(watch.changes, (catalog) =>
      Effect.sync(() => seen.push(catalog)),
    ).pipe(Effect.forkScoped);
    const follow = watch.follow("server", Effect.succeed(Stream.fromQueue(events)), read);
    yield* follow;
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), live);

    running = false;
    yield* Queue.offer(events, { type: "model.updated" });
    yield* Queue.fail(events, "closed");
    yield* TestClock.adjust("10 seconds");
    NodeAssert.deepEqual(seen.at(-1), live);

    // The next check's read follows the restarted server instead of the ended stream.
    running = true;
    const restarted = yield* Queue.unbounded<{ readonly type: string }>();
    const next = [model("after-restart")];
    yield* watch.follow(
      "server",
      Effect.succeed(Stream.fromQueue(restarted)),
      Effect.succeed(next),
    );
    yield* TestClock.adjust("1 second");
    NodeAssert.deepEqual(seen.at(-1), next);
  }),
);

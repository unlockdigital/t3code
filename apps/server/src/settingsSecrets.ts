import {
  AntigravitySettings,
  ClaudeSettings,
  CloudSpeechCredentials,
  CodexSettings,
  EasDeviceHostConfig,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerSettings,
  ServerSettingsError,
  type SettingsSecretValue,
  SimlockDeviceHostConfig,
  TextGeneratorConfig,
  UsageLimitSourceConfig,
  type UsageLimitSourceId,
  isSecretReference,
  isSecretSetting,
} from "@t3tools/contracts";
import * as Predicate from "effect/Predicate";
import { acpRegistryClient } from "@t3tools/provider-acp-registry/client";
import { cursorClient } from "@t3tools/provider-cursor/client";
import { kiroClient } from "@t3tools/provider-kiro/client";
import { museClient } from "@t3tools/provider-muse/client";
import { openCodeClient } from "@t3tools/provider-opencode/client";
import { piClient } from "@t3tools/provider-pi/client";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import {
  sourceControlHostSettingsSchemas,
  sourceControlHostSecretName,
} from "./sourceControl/sourceControlHostSecrets.ts";

export const SECRET_REDACTED = "\u2022\u2022\u2022\u2022\u2022\u2022";

function describeSecretFields(schema: { readonly fields: Readonly<Record<string, Schema.Top>> }) {
  return Object.entries(schema.fields)
    .filter(([, field]) => isSecretSetting(field))
    .map(([name, field]) => ({
      name,
      keyed: SchemaAST.isObjects(field.ast) && field.ast.indexSignatures.length > 0,
      // The registered settings schemas decode without services.
      decode: Schema.decodeUnknownExit(field as Schema.Decoder<unknown>),
    }));
}

type SecretField = ReturnType<typeof describeSecretFields>[number];

const sourceControlSecretFields = new Map(
  [...sourceControlHostSettingsSchemas].map(([kind, schema]) => [
    kind,
    describeSecretFields(schema),
  ]),
);

const providerSecretFields = new Map([
  ["codex", describeSecretFields(CodexSettings)],
  ["claudeAgent", describeSecretFields(ClaudeSettings)],
  ["antigravity", describeSecretFields(AntigravitySettings)],
  ...[cursorClient, kiroClient, museClient, openCodeClient, piClient, acpRegistryClient].map(
    (definition) =>
      [definition.driverKind, describeSecretFields(definition.settingsSchema)] as const,
  ),
]);
const usageLimitSecretFields = describeSecretFields(UsageLimitSourceConfig);
const textGeneratorSecretFields = describeSecretFields(TextGeneratorConfig);
const voiceSecretFields = describeSecretFields(CloudSpeechCredentials);
const easDeviceHostSecretFields = describeSecretFields(EasDeviceHostConfig);
const simlockDeviceHostSecretFields = describeSecretFields(SimlockDeviceHostConfig);
const encode = (value: string) => Buffer.from(value, "utf8").toString("base64url");

export interface SettingsSecret {
  readonly secretName: string;
  readonly kind: "field" | "environment";
  readonly value: string;
  readonly redacted: boolean;
  readonly sensitive: boolean;
  readonly providerInstanceId?: string;
  readonly environmentVariable?: string;
}

type SecretValue = Pick<SettingsSecret, "value" | "redacted">;
type SecretSlotName = (field: string, serverHost: string | null) => string;
type SecretFieldsMapper = (
  fields: Readonly<Record<string, unknown>>,
  secretFields: ReadonlyArray<SecretField>,
  name: SecretSlotName,
) => Record<string, unknown>;
type ProviderEnvironment = NonNullable<ProviderInstanceConfig["environment"]>;

export function mapSettingsSecrets(
  settings: ServerSettings,
  map: (secret: SettingsSecret) => SecretValue,
): ServerSettings {
  const mapFields = mapSecretFieldValues((value, secretName) => {
    if (typeof value !== "string") return value;
    const result = map({
      secretName,
      kind: "field",
      value,
      redacted: value === SECRET_REDACTED,
      sensitive: true,
    });
    return result.redacted ? SECRET_REDACTED : result.value;
  });

  return mapSecretFieldGroups(settings, mapFields, (instanceId, environment) =>
    environment.map((variable) => {
      const { valueRedacted: _omit, ...rest } = variable;
      // A secret reference is not itself secret; storage sees the value cleared.
      const reference = typeof variable.value === "string" ? undefined : variable.value;
      const result = map({
        secretName: `provider-env-${encode(instanceId)}-${encode(variable.name)}`,
        kind: "environment",
        value: typeof variable.value === "string" ? variable.value : "",
        redacted: reference === undefined && variable.valueRedacted === true,
        sensitive: variable.sensitive,
        providerInstanceId: instanceId,
        environmentVariable: variable.name,
      });
      if (reference !== undefined) return { ...rest, value: reference };
      return {
        ...rest,
        value: result.value,
        ...(result.redacted ? { valueRedacted: true } : {}),
      };
    }),
  );
}

/**
 * Maps each value a secret field holds, literal or reference, with the secret name of its slot.
 * Provider environment variables are left as they are.
 */
export function mapSettingsSecretValues(
  settings: ServerSettings,
  map: (value: SettingsSecretValue, secretName: string) => SettingsSecretValue,
): ServerSettings {
  return mapSecretFieldGroups(settings, mapSecretFieldValues(map));
}

function mapSecretFieldValues(
  map: (value: SettingsSecretValue, secretName: string) => SettingsSecretValue,
): SecretFieldsMapper {
  const mapValue = (value: unknown, secretName: string) =>
    typeof value === "string" || isSecretReference(value) ? map(value, secretName) : value;
  return (fields, secretFields, name) => {
    const next = { ...fields };
    for (const { name: field, keyed } of secretFields) {
      if (!Object.hasOwn(fields, field)) continue;
      const value = fields[field];
      if (keyed && value !== null && typeof value === "object" && !Array.isArray(value)) {
        next[field] = Object.fromEntries(
          Object.entries(value).map(([host, entry]) => [
            host,
            mapValue(entry, name(field, host.trim().toLowerCase())),
          ]),
        );
      } else if (!keyed) {
        next[field] = mapValue(value, name(field, null));
      }
    }
    return next;
  };
}

class InvalidSettingsSecretField extends Schema.TaggedError<InvalidSettingsSecretField>()(
  "InvalidSettingsSecretField",
  {
    field: Schema.String,
    expected: Schema.Literals(["credential value", "credential map with unique keys"]),
  },
) {
  override get message(): string {
    return `Expected a ${this.expected} for ${this.field}.`;
  }
}

const ownKeyCount = (value: unknown) =>
  value !== null && typeof value === "object" ? Object.keys(value).length : 0;

function decodeSecretFields<A>(
  traverse: (mapFields: SecretFieldsMapper) => A,
  settingsPath: string,
): Effect.Effect<A, ServerSettingsError> {
  let error: ServerSettingsError | undefined;
  const decoded = traverse((fields, secretFields) => {
    const next = { ...fields };
    for (const { name, keyed, decode } of secretFields) {
      if (error !== undefined || !Object.hasOwn(fields, name)) continue;
      const result = decode(fields[name]);
      if (
        Exit.isFailure(result) ||
        (keyed && ownKeyCount(fields[name]) !== ownKeyCount(result.value))
      ) {
        error = new ServerSettingsError({
          settingsPath,
          operation: "unsupported-secret-reference",
          // Schema failures can contain the rejected credential.
          cause: new InvalidSettingsSecretField({
            field: name,
            expected: keyed ? "credential map with unique keys" : "credential value",
          }),
        });
      } else {
        next[name] = result.value;
      }
    }
    return next;
  });
  return error === undefined ? Effect.succeed(decoded) : Effect.fail(error);
}

export function normalizeSettingsSecretFields(settings: ServerSettings, settingsPath: string) {
  return decodeSecretFields((mapFields) => mapSecretFieldGroups(settings, mapFields), settingsPath);
}

export function normalizeSourceControlHostSecretFields(
  hosts: ServerSettings["sourceControlHosts"],
  settingsPath: string,
) {
  return decodeSecretFields((mapFields) => mapSourceControlFields(hosts, mapFields), settingsPath);
}

function mapSourceControlFields(
  hosts: ServerSettings["sourceControlHosts"],
  mapFields: SecretFieldsMapper,
): ServerSettings["sourceControlHosts"] {
  return Object.fromEntries(
    Object.entries(hosts).map(([kind, fields]) => [
      kind,
      mapFields(fields, sourceControlSecretFields.get(kind) ?? [], (field, serverHost) =>
        sourceControlHostSecretName({ kind, field, serverHost }),
      ),
    ]),
  );
}

function mapSecretFieldGroups(
  settings: ServerSettings,
  mapFields: SecretFieldsMapper,
  mapEnvironment: (instanceId: string, environment: ProviderEnvironment) => ProviderEnvironment = (
    _instanceId,
    environment,
  ) => environment,
): ServerSettings {
  const providerInstances = Object.fromEntries(
    Object.entries(settings.providerInstances).map(([instanceId, instance]) => {
      const config = instance.config;
      return [
        instanceId,
        {
          ...instance,
          ...(config !== null && typeof config === "object" && !Array.isArray(config)
            ? {
                config: mapFields(
                  config as Record<string, unknown>,
                  providerSecretFields.get(instance.driver) ?? [],
                  (field, serverHost) =>
                    `provider-config-${encode(instanceId)}-${encode(instance.driver)}-${encode(field)}` +
                    (serverHost === null ? "" : `-${encode(serverHost)}`),
                ),
              }
            : {}),
          ...(instance.environment
            ? { environment: mapEnvironment(instanceId, instance.environment) }
            : {}),
        },
      ];
    }),
  );

  const sourceControlHosts = mapSourceControlFields(settings.sourceControlHosts, mapFields);

  const usageLimitSources = Object.fromEntries(
    Object.entries(settings.usageLimitSources).map(([id, source]) => [
      id,
      mapFields(
        source,
        usageLimitSecretFields,
        (field, serverHost) =>
          `usage-limit-source-${encode(id)}` +
          (field === "managementKey" && serverHost === null
            ? ""
            : `-${encode(field)}${serverHost === null ? "" : `-${encode(serverHost)}`}`),
      ),
    ]),
  ) as ServerSettings["usageLimitSources"];

  const textGenerators = Object.fromEntries(
    Object.entries(settings.textGenerators).map(([id, generator]) => [
      id,
      mapFields(
        generator,
        textGeneratorSecretFields,
        (field, serverHost) =>
          `text-generator-${encode(id)}-${encode(field)}` +
          (serverHost === null ? "" : `-${encode(serverHost)}`),
      ),
    ]),
  ) as ServerSettings["textGenerators"];

  const easDeviceHosts = settings.easDeviceHosts.map(
    (host) =>
      mapFields(
        host,
        easDeviceHostSecretFields,
        (field, serverHost) =>
          `device-host-${encode(host.id)}-${encode(field)}` +
          (serverHost === null ? "" : `-${encode(serverHost)}`),
      ) as EasDeviceHostConfig,
  );

  // Its own prefix: an Expo and a Simlock host may share an id.
  const simlockDeviceHosts = settings.simlockDeviceHosts.map(
    (host) =>
      mapFields(
        host,
        simlockDeviceHostSecretFields,
        (field, serverHost) =>
          `simlock-device-host-${encode(host.id)}-${encode(field)}` +
          (serverHost === null ? "" : `-${encode(serverHost)}`),
      ) as SimlockDeviceHostConfig,
  );

  return {
    ...settings,
    cloudSpeechCredentials: mapFields(
      settings.cloudSpeechCredentials,
      voiceSecretFields,
      (provider) => `voice-cloud-${provider}`,
    ) as ServerSettings["cloudSpeechCredentials"],
    providerInstances,
    sourceControlHosts,
    usageLimitSources,
    textGenerators,
    easDeviceHosts,
    simlockDeviceHosts,
  };
}

/**
 * `next` with every secret reference to a secret provider that `current` has and `next` dropped
 * unset: a credential field becomes empty, and a provider variable holding one is removed.
 */
export function withoutRemovedSecretProviderReferences(
  current: ServerSettings,
  next: ServerSettings,
): ServerSettings {
  const removed = new Set(
    Object.keys(current.secretProviders).filter((id) => !Object.hasOwn(next.secretProviders, id)),
  );
  if (removed.size === 0) return next;
  const isRemoved = (value: unknown) => isSecretReference(value) && removed.has(value.provider);
  const fields = mapSettingsSecretValues(next, (value) => (isRemoved(value) ? "" : value));
  return {
    ...fields,
    providerInstances: Object.fromEntries(
      Object.entries(fields.providerInstances).map(([instanceId, instance]) => [
        instanceId,
        instance.environment?.some((variable) => isRemoved(variable.value))
          ? {
              ...instance,
              environment: instance.environment.filter((variable) => !isRemoved(variable.value)),
            }
          : instance,
      ]),
    ),
  };
}

/** A URL in the form two spellings of one address share: `URL` normalization, no trailing slash on the path. */
export const normalizeSecretDestination = (url: unknown) => {
  if (typeof url !== "string" || !URL.canParse(url)) return url;
  const parsed = new URL(url);
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.href;
};

/** Per provider driver, the config field holding a secret and the one naming where it is sent. */
const providerSecretDestinations = new Map<string, readonly [secret: string, url: string]>([
  [openCodeClient.driverKind, ["serverPassword", "serverUrl"]],
]);

/**
 * `next` with a kept secret cleared when the address it is sent to changed: a saved secret goes
 * only to the address it was saved for. A newly entered secret stays.
 */
export function withoutRedirectedSecrets(
  current: ServerSettings,
  next: ServerSettings,
): ServerSettings {
  const kept = (secret: unknown, saved: unknown) =>
    secret === SECRET_REDACTED ||
    (isSecretReference(secret) &&
      isSecretReference(saved) &&
      secret.provider === saved.provider &&
      secret.reference === saved.reference);
  const rebound = <T extends object>(
    entry: T,
    previous: object | null | undefined,
    secret: string,
    url: string,
  ): T => {
    if (previous === null || previous === undefined) return entry;
    const fields = entry as Readonly<Record<string, unknown>>;
    const saved = previous as Readonly<Record<string, unknown>>;
    return normalizeSecretDestination(saved[url]) !== normalizeSecretDestination(fields[url]) &&
      kept(fields[secret], saved[secret])
      ? { ...entry, [secret]: "" }
      : entry;
  };
  const simlockHosts = new Map(current.simlockDeviceHosts.map((host) => [host.id, host]));
  return {
    ...next,
    providerInstances: Object.fromEntries(
      Object.entries(next.providerInstances).map(([instanceId, instance]) => {
        const fields = providerSecretDestinations.get(instance.driver);
        const previous = current.providerInstances[instanceId as ProviderInstanceId];
        return [
          instanceId,
          fields !== undefined &&
          previous?.driver === instance.driver &&
          Predicate.isObject(instance.config) &&
          Predicate.isObject(previous.config)
            ? { ...instance, config: rebound(instance.config, previous.config, ...fields) }
            : instance,
        ];
      }),
    ) as ServerSettings["providerInstances"],
    usageLimitSources: Object.fromEntries(
      Object.entries(next.usageLimitSources).map(([id, source]) => [
        id,
        rebound(
          source,
          current.usageLimitSources[id as UsageLimitSourceId],
          "managementKey",
          "url",
        ),
      ]),
    ) as ServerSettings["usageLimitSources"],
    textGenerators: Object.fromEntries(
      Object.entries(next.textGenerators).map(([id, generator]) => [
        id,
        rebound(generator, current.textGenerators[id as ProviderInstanceId], "apiKey", "baseUrl"),
      ]),
    ) as ServerSettings["textGenerators"],
    simlockDeviceHosts: next.simlockDeviceHosts.map((host) =>
      rebound(host, simlockHosts.get(host.id), "agentToken", "gatewayUrl"),
    ),
  };
}

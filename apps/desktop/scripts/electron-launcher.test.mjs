import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeOS from "node:os";

import { assert, it } from "vite-plus/test";

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { buildMacNativeLauncher } from "./electron-launcher.mjs";
import { devAppPattern } from "./dev-app-cleanup.ts";

it
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Native pgrep is unavailable on Windows.
  .skipIf(NodeOS.platform() === "win32")
  .each([
    "/tmp/t3-feature.one/apps/desktop",
    "/tmp/t3-feature.one [two](three)+?^${four}|back\\slash*/apps/desktop",
  ])("dev cleanup matches only the literal root argument: %s", async (desktopDir) => {
  const pattern = devAppPattern(desktopDir);
  const flag = `--t3code-dev-root=${desktopDir}`;
  const argvCases = [
    [flag],
    [flag, "main.cjs"],
    [flag.replace(".one", "Xone")],
    [`${flag}-two`],
    [`prefix${flag}`],
    [`--t3code-dev-root=/other${desktopDir}`],
  ];
  const children = [];
  try {
    for (const args of argvCases) {
      const child = NodeChildProcess.spawn(
        process.execPath,
        ["-e", "process.send('ready'); setInterval(() => {}, 1000)", "--", ...args],
        { stdio: ["ignore", "ignore", "inherit", "ipc"] },
      );
      children.push(child);
      await Promise.race([
        NodeEvents.once(child, "message"),
        NodeEvents.once(child, "exit").then(() => {
          throw new Error("Fixture exited before readiness");
        }),
      ]);
    }
    // Use the native ERE engine, but never execute the launcher's signal-producing command.
    const result = NodeChildProcess.spawnSync(
      "pgrep",
      ["-P", String(process.pid), "-f", "--", pattern],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const matches = result.stdout.trim().split(/\s+/).map(Number);
    assert.sameMembers(
      matches,
      children.slice(0, 2).map((child) => child.pid),
    );
  } finally {
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = NodeEvents.once(child, "exit");
        child.kill("SIGTERM");
        await exited;
      }),
    );
  }
});

// oxlint-disable-next-line t3code/no-global-process-runtime -- The native launcher uses macOS executable APIs.
it.skipIf(NodeOS.platform() !== "darwin")(
  "forwards arguments and exit status through the native app entry point",
  () => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-native-launcher-"));
    try {
      const executableDirectory = NodePath.join(directory, "T3 Code's App.app/Contents/MacOS");
      const resourcesDirectory = NodePath.join(executableDirectory, "../Resources");
      NodeFS.mkdirSync(executableDirectory, { recursive: true });
      NodeFS.mkdirSync(resourcesDirectory);
      const executable = NodePath.join(executableDirectory, "Launcher");
      const script = NodePath.join(resourcesDirectory, "dev-launcher.sh");
      buildMacNativeLauncher(executable);
      NodeFS.writeFileSync(script, '#!/bin/sh\nprintf "%s\\n" "$@"\nexit 37\n');
      const arguments_ = ["t3code-dev://thread/example?label=two words", "a'b", "日本語"];
      const result = NodeChildProcess.spawnSync(executable, arguments_, { encoding: "utf8" });
      assert.equal(result.status, 37, result.stderr);
      assert.equal(result.stdout, `${arguments_.join("\n")}\n`);
    } finally {
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  },
);

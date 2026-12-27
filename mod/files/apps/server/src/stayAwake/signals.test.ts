// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalDate:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

import {
  hasAgentCaffeinate,
  hasMicrophoneInUse,
  hasRecentAgentActivity,
  hasRemoteSession,
  isKeepressoRunning,
  parseBattery,
  parseExternalDisplay,
  parseProcesses,
  parseThermalLevel,
} from "./signals.ts";

const assertions = (body: string) => `Listed by owning process:\n${body}\nNo kernel assertions.\n`;

describe("Stay Awake readings", () => {
  it("reads power, heat and displays from what macOS prints", () => {
    expect(
      parseBattery(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=27852899)\t4%; discharging; present: true\n",
      ),
    ).toEqual({ onPower: false, batteryPercent: 4 });
    // A desktop Mac has no battery line, and a failed command reads as plugged in.
    expect(parseBattery("Now drawing from 'AC Power'\n")).toEqual({
      onPower: true,
      batteryPercent: null,
    });
    expect(parseThermalLevel("com.apple.system.thermalpressurelevel 2\n")).toBe(2);
    expect(parseThermalLevel("")).toBe(0);

    const displays = (...types: Array<string | undefined>) =>
      JSON.stringify({
        SPDisplaysDataType: [
          { spdisplays_ndrvs: types.map((type) => ({ spdisplays_connection_type: type })) },
        ],
      });
    expect(parseExternalDisplay(displays("spdisplays_internal"))).toBe(false);
    expect(parseExternalDisplay(displays("spdisplays_internal", undefined))).toBe(true);
    expect(parseExternalDisplay("")).toBe(false);
  });

  it("tells a signed-in SSH session from a listening daemon, and spots Keepresso", () => {
    const processes = (...commands: Array<string>) =>
      parseProcesses(commands.map((command, index) => `  ${index + 1} ${command}`).join("\n"));
    expect(hasRemoteSession(processes("sshd: /usr/sbin/sshd -D [listener] 0 of 10-100"))).toBe(
      false,
    );
    expect(hasRemoteSession(processes("sshd-session: sam [priv]"))).toBe(true);
    expect(hasRemoteSession(processes("sshd: sam@ttys001"))).toBe(true);
    expect(
      isKeepressoRunning(processes("/Applications/Keepresso.app/Contents/MacOS/Keepresso")),
    ).toBe(true);
    expect(isKeepressoRunning(processes("vim Keepresso.md"))).toBe(false);
  });

  it("counts caffeinate only when an agent started it", () => {
    const held = assertions(
      '   pid 72881(caffeinate): [0x1] 00:01:04 PreventUserIdleSystemSleep named: "caffeinate command-line tool"\n\tDetails: caffeinate asserting on behalf of Process ID 25347',
    );
    expect(hasAgentCaffeinate(held, [{ pid: 25347, command: "/opt/bin/claude --resume" }])).toBe(
      true,
    );
    expect(hasAgentCaffeinate(held, [{ pid: 25347, command: "node server.js" }])).toBe(false);
  });

  it("finds a microphone in use, and not mere playback", () => {
    const audio = (name: string, resources: string) =>
      assertions(
        `   pid 648(coreaudiod): [0x2] 00:00:36 PreventUserIdleSystemSleep named: "com.apple.audio.${name}.context.preventuseridlesleep"\n\tCreated for PID: 900.\n\tResources: ${resources}`,
      );
    expect(
      hasMicrophoneInUse(audio("BuiltInMicrophoneDevice", "audio-in BuiltInMicrophoneDevice")),
    ).toBe(true);
    expect(hasMicrophoneInUse(audio("AirPods", "audio-in AirPods"))).toBe(true);
    expect(
      hasMicrophoneInUse(audio("BuiltInSpeakerDevice", "audio-out BuiltInSpeakerDevice")),
    ).toBe(false);
  });

  it("sees an agent working from a fresh session file in any of their folders", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stay-awake-"));
    const homes = {
      claude: NodePath.join(root, "claude"),
      codex: NodePath.join(root, "codex"),
      gemini: NodePath.join(root, "gemini"),
    };
    const now = Date.UTC(2026, 0, 15, 12);
    const write = async (path: string, ageMs: number) => {
      await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
      await NodeFSP.writeFile(path, "");
      await NodeFSP.utimes(path, new Date(now - ageMs), new Date(now - ageMs));
    };
    try {
      await write(NodePath.join(homes.claude, "projects", "app", "old.jsonl"), 600_000);
      expect(await hasRecentAgentActivity(homes, now)).toBe(false);

      const subagent = NodePath.join(homes.claude, "projects", "app", "s1", "subagents", "a.jsonl");
      await write(subagent, 1_000);
      expect(await hasRecentAgentActivity(homes, now)).toBe(true);
      await NodeFSP.rm(subagent);

      const day = new Date(now);
      const today = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) =>
        String(part).padStart(2, "0"),
      );
      await write(NodePath.join(homes.codex, "sessions", ...today, "rollout.jsonl"), 1_000);
      expect(await hasRecentAgentActivity(homes, now)).toBe(true);
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});

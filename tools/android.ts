// Builds the APK and puts it on the tablet.
//   bun tools/android.ts apk       pack + web build + gradle assembleDebug
//   bun tools/android.ts deploy    the above, then adb install and launch
//   bun tools/android.ts forward   map tablet port 8080 to port 18080 on this Mac (USB), for checks

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const ANDROID = join(ROOT, "android");
const APK = join(ANDROID, "app/build/outputs/apk/debug/app-debug.apk");
const APP = "ch.inyourfacecomedy.timer";

function out(cmd: string[]): string {
  const r = Bun.spawnSync(cmd);
  return r.exitCode === 0 ? r.stdout.toString().trim() : "";
}

const brew = out(["brew", "--prefix"]);
const env = { ...process.env };
env.ANDROID_HOME ??= join(brew, "share/android-commandlinetools");
env.JAVA_HOME ??= join(out(["brew", "--prefix", "openjdk@17"]), "libexec/openjdk.jdk/Contents/Home");

function run(cmd: string[], cwd = ROOT) {
  console.log(`$ ${cmd.join(" ")}`);
  const r = Bun.spawnSync(cmd, { cwd, env, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) process.exit(r.exitCode ?? 1);
}

const task = process.argv[2] ?? "apk";

if (task === "apk" || task === "deploy") {
  if (!existsSync(env.ANDROID_HOME!)) {
    console.error(`No Android SDK at ${env.ANDROID_HOME}. brew install --cask android-commandlinetools`);
    process.exit(1);
  }
  writeFileSync(join(ANDROID, "local.properties"), `sdk.dir=${env.ANDROID_HOME}\n`);
  run(["bun", "tools/pack.ts"]);
  run(["bun", "tools/build.ts"]);
  run(["./gradlew", "--quiet", "assembleDebug"], ANDROID);
  console.log(`APK: ${APK.replace(ROOT + "/", "")}`);
}

if (task === "deploy") {
  const devices = out(["adb", "devices"]).split("\n").slice(1).filter((l) => l.trim());
  const ready = devices.filter((l) => /\tdevice$/.test(l));
  if (ready.length !== 1) {
    console.error(
      devices.length === 0
        ? "No tablet on adb. Plug it in and turn on USB debugging (Settings, Developer options)."
        : `adb sees: ${devices.join("; ")}. Need exactly one device in state "device" (accept the prompt on the tablet).`,
    );
    process.exit(1);
  }
  run(["adb", "install", "-r", APK]);
  // Lets the app open itself when the tablet starts (see BootReceiver.kt). Survives updates; set again here in case it was switched off.
  run(["adb", "shell", "appops", "set", APP, "SYSTEM_ALERT_WINDOW", "allow"]);
  run(["adb", "shell", "am", "start", "-n", `${APP}/.MainActivity`]);
}

if (task === "forward") {
  // Port 8080 is often taken on the Mac, so the tablet's 8080 shows up as 18080 here.
  run(["adb", "forward", "tcp:18080", "tcp:8080"]);
  console.log("Tablet is at http://127.0.0.1:18080 while the cable is in.");
}

import test from "node:test";
import assert from "node:assert/strict";
import { createAndroidBuildEngine, inspectAndroidProject } from "../src/android-build-engine.mjs";

const flutterFiles = {
  "pubspec.yaml": "name: sample\ndependencies:\n  flutter:\n    sdk: flutter\n",
  "lib/main.dart": "void main() {}",
  "android/gradlew": "#!/bin/sh",
  "android/app/build.gradle": "plugins {}"
};
const nativeFiles = {
  "settings.gradle": "rootProject.name='Sample'",
  "build.gradle": "plugins {}",
  "app/build.gradle": "plugins {}",
  "gradlew": "#!/bin/sh",
  "app/src/main/AndroidManifest.xml": "<manifest/>"
};

test("detects Flutter Android projects and chooses a fixed debug profile", () => {
  const plan = inspectAndroidProject(flutterFiles);
  assert.equal(plan.framework, "flutter");
  assert.equal(plan.commandId, "android.flutter.debug");
  assert.equal(plan.outputPath, "build/app/outputs/flutter-apk/app-debug.apk");
});
test("accepts bounded binary assets in Android projects", () => {
  const withAsset = { ...nativeFiles, "app/src/main/res/drawable/logo.png": new Uint8Array([137,80,78,71]) };
  assert.equal(inspectAndroidProject(withAsset).framework, "native-gradle");
});
test("detects native Gradle projects", () => {
  assert.equal(inspectAndroidProject(nativeFiles).framework, "native-gradle");
});
test("identifies web projects that need an Android wrapper", () => {
  const result = inspectAndroidProject({ "package.json": JSON.stringify({ dependencies: { react: "18" } }), "src/main.tsx": "export {}" });
  assert.equal(result.needsAndroidWrapper, true);
  assert.equal(result.commandId, null);
});
test("rejects path traversal, secrets, and oversized sources", () => {
  assert.throws(() => inspectAndroidProject({ "../evil": "x", "pubspec.yaml": flutterFiles["pubspec.yaml"] }), /ANDROID_SOURCE_PATH_REJECTED/);
  assert.throws(() => inspectAndroidProject({ ".env": "secret", "pubspec.yaml": flutterFiles["pubspec.yaml"] }), /ANDROID_SOURCE_PATH_REJECTED/);
  assert.throws(() => inspectAndroidProject({ "large.txt": "x".repeat(48 * 1024 * 1024 + 1) }), /ANDROID_SOURCE_TOO_LARGE/);
});
test("fails closed when no isolated runtime or artifact store is configured", async () => {
  const engine = createAndroidBuildEngine();
  await assert.rejects(engine.build({ workspaceId: "w", projectId: "p", userId: "u", files: flutterFiles }), /ANDROID_BUILD_RUNTIME_UNAVAILABLE/);
});
test("does not store failed builds", async () => {
  let stored = false;
  const engine = createAndroidBuildEngine({
    runtimeProvider: { build: async () => ({ status: "failed", exitCode: 1, diagnostics: "gradle failed" }) },
    artifactStore: { put: async () => { stored = true; return { artifactId: "a", downloadUrl: "https://example.invalid/a" }; } }
  });
  const result = await engine.build({ workspaceId: "w", projectId: "p", userId: "u", files: flutterFiles });
  assert.equal(result.status, "failed");
  assert.equal(stored, false);
});
test("persists only APK-shaped artifacts and returns scoped download metadata", async () => {
  const apk = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 3]);
  let storedInput;
  const engine = createAndroidBuildEngine({
    runtimeProvider: { build: async ({ commandId, networkPolicy }) => {
      assert.equal(commandId, "android.flutter.debug");
      assert.equal(networkPolicy, "android-build-dependencies-only");
      return { status: "succeeded", exitCode: 0, apk };
    } },
    artifactStore: { put: async input => { storedInput = input; return { artifactId: "artifact-1", downloadUrl: "https://download.example.invalid/signed" }; } }
  });
  const result = await engine.build({ workspaceId: "w", projectId: "p", userId: "u", files: flutterFiles });
  assert.equal(result.status, "succeeded");
  assert.equal(result.playStoreReady, false);
  assert.equal(storedInput.contentType, "application/vnd.android.package-archive");
});
test("rejects non-APK output even when runtime claims success", async () => {
  const engine = createAndroidBuildEngine({
    runtimeProvider: { build: async () => ({ status: "succeeded", exitCode: 0, apk: Buffer.from("not apk") }) },
    artifactStore: { put: async () => ({ artifactId: "a", downloadUrl: "https://example.invalid/a" }) }
  });
  await assert.rejects(engine.build({ workspaceId: "w", projectId: "p", userId: "u", files: flutterFiles }), /ANDROID_APK_ARTIFACT_INVALID/);
});

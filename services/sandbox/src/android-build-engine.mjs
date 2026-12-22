const MAX_SOURCE_FILES = 1200;
const MAX_SOURCE_BYTES = 48 * 1024 * 1024;
const MAX_APK_BYTES = 180 * 1024 * 1024;
const APK_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function readJson(files, path) {
  try { return typeof files[path] === "string" ? JSON.parse(files[path]) : null; } catch { return null; }
}
function has(files, path) { return Object.hasOwn(files, path); }

function safeProjectFiles(files) {
  if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("ANDROID_SOURCE_INVALID");
  const entries = Object.entries(files);
  if (!entries.length || entries.length > MAX_SOURCE_FILES) throw new Error("ANDROID_SOURCE_FILE_COUNT_INVALID");
  let total = 0;
  const normalized = {};
  for (const [path, content] of entries) {
    if (typeof path !== "string" || !path || path.length > 240 || path.startsWith("/") ||
        path.includes("\\") || path.split("/").some(part => !part || part === "." || part === "..") ||
        /(^|\/)(\.env|\.git|\.gradle|build|node_modules|\.idea|\.ssh)(\/|$)/i.test(path) ||
        /(^|\/)(keystore|signing|secrets?)(\/|$)|\.(jks|keystore|p12|pfx|pem|key)$/i.test(path)) {
      throw new Error("ANDROID_SOURCE_PATH_REJECTED");
    }
    if (typeof content !== "string" && !(content instanceof Uint8Array)) throw new Error("ANDROID_SOURCE_INVALID_FILE_DATA");
    const bytes = typeof content === "string" ? Buffer.byteLength(content, "utf8") : content.byteLength;
    total += bytes;
    if (total > MAX_SOURCE_BYTES) throw new Error("ANDROID_SOURCE_TOO_LARGE");
    normalized[path] = content;
  }
  return normalized;
}

export function inspectAndroidProject(inputFiles) {
  const files = safeProjectFiles(inputFiles);
  const pkg = readJson(files, "package.json");
  const pubspec = typeof files["pubspec.yaml"] === "string" ? files["pubspec.yaml"] : "";
  const reactNative = Boolean(pkg?.dependencies?.["react-native"] || pkg?.devDependencies?.["react-native"]);
  const capacitor = Boolean(pkg?.dependencies?.["@capacitor/android"] || pkg?.devDependencies?.["@capacitor/android"] || has(files, "capacitor.config.ts") || has(files, "capacitor.config.json"));
  const flutter = /^name:\s*\S+/m.test(pubspec) && /(^|\n)\s*flutter:\s*(\n|$)/.test(pubspec);
  const gradle = (has(files, "settings.gradle") || has(files, "settings.gradle.kts")) &&
    (has(files, "app/build.gradle") || has(files, "app/build.gradle.kts"));
  if (flutter && (has(files, "android/gradlew") || has(files, "android/app/build.gradle") || has(files, "android/settings.gradle"))) {
    return Object.freeze({ platform: "android", framework: "flutter", buildType: "debug", commandId: "android.flutter.debug", outputPath: "build/app/outputs/flutter-apk/app-debug.apk", sourceFileCount: Object.keys(files).length });
  }
  if (reactNative && has(files, "android/gradlew") && (has(files, "android/app/build.gradle") || has(files, "android/app/build.gradle.kts"))) {
    return Object.freeze({ platform: "android", framework: "react-native", buildType: "debug", commandId: "android.react-native.debug", outputPath: "android/app/build/outputs/apk/debug/app-debug.apk", sourceFileCount: Object.keys(files).length });
  }
  if (capacitor && has(files, "android/gradlew") && (has(files, "android/app/build.gradle") || has(files, "android/app/build.gradle.kts"))) {
    return Object.freeze({ platform: "android", framework: "capacitor", buildType: "debug", commandId: "android.capacitor.debug", outputPath: "android/app/build/outputs/apk/debug/app-debug.apk", sourceFileCount: Object.keys(files).length });
  }
  if (gradle) {
    return Object.freeze({ platform: "android", framework: "native-gradle", buildType: "debug", commandId: "android.gradle.debug", outputPath: "app/build/outputs/apk/debug/app-debug.apk", sourceFileCount: Object.keys(files).length });
  }
  if (pkg && !has(files, "android/gradlew")) {
    return Object.freeze({ platform: "android", framework: "web-or-js", buildType: null, commandId: null, outputPath: null, sourceFileCount: Object.keys(files).length, needsAndroidWrapper: true });
  }
  throw new Error("ANDROID_PROJECT_NOT_RECOGNIZED");
}

function validateArtifact(artifact) {
  const bytes = Buffer.isBuffer(artifact) ? artifact : artifact instanceof Uint8Array ? Buffer.from(artifact) : null;
  if (!bytes || bytes.length < 4 || bytes.length > MAX_APK_BYTES || !bytes.subarray(0, 4).equals(APK_MAGIC)) {
    throw new Error("ANDROID_APK_ARTIFACT_INVALID");
  }
  return bytes;
}

export function createAndroidBuildEngine({ runtimeProvider = null, artifactStore = null, clock = () => new Date() } = {}) {
  return Object.freeze({
    async inspect({ files }) { return inspectAndroidProject(files); },
    async build({ workspaceId, projectId, userId, files }) {
      if (!workspaceId || !projectId || !userId) throw new Error("ANDROID_BUILD_SCOPE_REQUIRED");
      if (!runtimeProvider || typeof runtimeProvider.build !== "function") throw new Error("ANDROID_BUILD_RUNTIME_UNAVAILABLE");
      if (!artifactStore || typeof artifactStore.put !== "function") throw new Error("ANDROID_ARTIFACT_STORE_UNAVAILABLE");
      const source = safeProjectFiles(files);
      const plan = inspectAndroidProject(source);
      if (!plan.commandId) throw new Error("ANDROID_WRAPPER_REQUIRED");
      const startedAt = clock();
      const result = await runtimeProvider.build({
        workspaceId, projectId, userId, plan, files: source,
        networkPolicy: "android-build-dependencies-only",
        executionMode: "isolated",
        commandId: plan.commandId
      });
      if (result?.status !== "succeeded" || result?.exitCode !== 0) {
        return Object.freeze({ status: "failed", framework: plan.framework, buildType: plan.buildType, exitCode: result?.exitCode ?? null, diagnostics: String(result?.diagnostics || "").slice(0, 12000) });
      }
      const apk = validateArtifact(result.apk);
      const stored = await artifactStore.put({
        workspaceId, projectId, userId, filename: "app-debug.apk",
        contentType: "application/vnd.android.package-archive", bytes: apk
      });
      if (!stored?.downloadUrl || !stored?.artifactId) throw new Error("ANDROID_ARTIFACT_STORE_RESPONSE_INVALID");
      return Object.freeze({
        status: "succeeded", framework: plan.framework, buildType: "debug",
        artifactId: stored.artifactId, filename: "app-debug.apk",
        sizeBytes: apk.length, downloadUrl: stored.downloadUrl,
        startedAt: startedAt.toISOString(), completedAt: clock().toISOString(),
        signing: "debug-key", playStoreReady: false
      });
    }
  });
}

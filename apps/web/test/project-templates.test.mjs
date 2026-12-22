import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("SUMAF includes structured starter types for larger apps, 2D/3D games, Godot and Flutter", () => {
  const source = readFileSync(new URL("../src/lib/project-templates.ts", import.meta.url), "utf8");
  for (const kind of ["web_app","large_web_app","game_2d","game_3d","godot_2d","flutter_app"]) assert.match(source, new RegExp(kind));
  assert.match(source, /src\/features\/dashboard/);
  assert.match(source, /src\/game\/Game\.ts/);
  assert.match(source, /three:/);
  assert.match(source, /project\.godot/);
  assert.match(source, /pubspec\.yaml/);
  assert.match(source, /StarterFile/);
  assert.ok(source.includes("test/widget_test.dart"));
  assert.ok(source.includes("flutter create . --platforms android"));
  assert.match(source, /path:"tsconfig.json"/);
  assert.match(source, /path:"vite.config.ts"/);
  assert.match(source, /tests\/smoke.test.ts/);
});

test("project generator rejects secrets and unsafe file content", () => {
  const source = readFileSync(new URL("../src/lib/project-generator.ts", import.meta.url), "utf8");
  assert.match(source, /PROJECT_GENERATION_SECRET_DETECTED/);
  assert.match(source, /PROJECT_GENERATION_UNSAFE_PATH/);
  assert.match(source, /PROJECT_GENERATION_BUNDLE_TOO_LARGE/);
  assert.doesNotMatch(source, /"sh"/);
});

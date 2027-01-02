import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../src/style.css", import.meta.url), "utf8");

test("mobile chat actions require a deliberate long press or context menu", () => {
  assert.match(app, /onPointerDown=\{e=>\{if\(e\.pointerType===\"touch\"\|\|e\.pointerType===\"pen\"\)startMessageLongPress\(i\);\}\}/);
  assert.match(app, /setTimeout\(\(\)=>\{messageLongPressTriggeredRef\.current=true;setActiveMessageActions\(index\);/);
  assert.match(app, /onContextMenu=\{e=>\{e\.preventDefault\(\);cancelMessageLongPress\(\);messageLongPressTriggeredRef\.current=true;setActiveMessageActions\(i\);\}\}/);
  assert.match(css, /@media\(hover:none\)\{\s*\.message-actions\{opacity:0;max-height:0;pointer-events:none;\}/);
  assert.match(css, /\.chat-message\.message-selected \.message-actions\{opacity:1;max-height:38px;pointer-events:auto;\}/);
});

test("one failed MCP provider discovery does not hide other providers", () => {
  assert.match(app, /await Promise\.all\(servers\.map\(async server=>\{/);
  assert.match(app, /error:e\.message\|\|\"MCP_DISCOVERY_FAILED\"/);
  assert.match(app, /refreshMcpServerTools\(serverId:string\)/);
  assert.match(app, /إعادة المحاولة/);
});

test("connector modal uses a single-column full-screen mobile layout", () => {
  assert.match(app, /sumaf-modal-backdrop integration-modal-backdrop/);
  assert.match(css, /\.integration-modal-backdrop \.integration-modal\{width:100%;height:100dvh;max-height:100dvh/);
  assert.match(css, /\.integration-modal \.integration-catalog\{grid-template-columns:1fr;max-height:none;overflow:visible;/);
});
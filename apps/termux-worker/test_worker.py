import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import worker


class TermuxWorkerSafetyTests(unittest.TestCase):
    def test_only_fixed_static_handlers_are_registered(self):
        self.assertEqual(
            set(worker.HANDLERS),
            {
                "static_code_review",
                "static_data_profile",
                "static_analysis",
                "pwd",
                "node_version",
                "python_version",
                "git_version",
            },
        )

    def test_static_review_flags_eval_without_executing_source(self):
        result = worker.static_code_review({"code": "value = eval(user_input)", "language": "python"})
        self.assertTrue(any(item["rule"] == "dynamic-eval" for item in result["findings"]))
        self.assertFalse(result["checks"]["code_executed"])

    def test_static_review_accepts_queued_task_source_fields(self):
        for field in ("new_code", "content", "file_content"):
            with self.subTest(field=field):
                result = worker.static_code_review({field: "value = eval(user_input)", "language": "python"})
                self.assertTrue(result["checks"]["input_present"])
                self.assertTrue(any(item["rule"] == "dynamic-eval" for item in result["findings"]))
                self.assertFalse(result["checks"]["code_executed"])

    def test_static_review_marks_missing_source_as_not_reviewed(self):
        result = worker.static_code_review({})
        self.assertFalse(result["checks"]["input_present"])
        self.assertEqual(result["findings"], [])

    def test_static_analysis_accepts_request_field(self):
        result = worker.static_analysis({"request": "Review the SUMAF runtime"})
        self.assertEqual(result["characters"], len("Review the SUMAF runtime"))
        self.assertGreater(result["words"], 0)

    def test_worker_gateway_headers_include_publishable_key_and_worker_token(self):
        headers = worker.gateway_headers("w" * 64, "sb_publishable_test_key")
        self.assertEqual(headers["apikey"], "sb_publishable_test_key")
        self.assertEqual(headers["x-worker-token"], "w" * 64)
        self.assertNotIn("Authorization", headers)

    def test_worker_gateway_headers_fail_closed_when_credentials_are_missing(self):
        with self.assertRaisesRegex(ValueError, "GATEWAY_PUBLISHABLE_KEY_MISSING"):
            worker.gateway_headers("w" * 64, "")

    def test_csv_profile_reports_missing_and_duplicate_rows(self):
        result = worker.static_data_profile({"csv": "name,age\nAli,30\n,30\nAli,30\n"})
        self.assertEqual(result["rows"], 3)
        self.assertEqual(result["missing_values"]["name"], 1)
        self.assertEqual(result["checks"]["duplicate_rows"], 1)

    def test_static_analysis_returns_stable_digest(self):
        result = worker.static_analysis({"text": "SUMAF AI"})
        self.assertEqual(result["characters"], 8)
        self.assertEqual(result["words"], 2)
        self.assertEqual(len(result["sha256"]), 64)


class TermuxProjectBridgeTests(unittest.TestCase):
    PROJECT_ID = "7b06dff6-ca36-4b3f-a1ae-2e54a3021a71"

    def setUp(self):
        self.old_workspace_base = worker.WORKSPACE_BASE
        self.temp = tempfile.TemporaryDirectory()
        worker.WORKSPACE_BASE = Path(self.temp.name)

    def tearDown(self):
        worker.WORKSPACE_BASE = self.old_workspace_base
        self.temp.cleanup()

    def test_workspace_write_returns_project_file_delta(self):
        claim = {
            "execution_authorized": False,
            "files": [],
            "task": {
                "id": "task-1",
                "project_id": self.PROJECT_ID,
                "input_context": {
                    "operation": "write",
                    "path": "src/main.py",
                    "content": "print('SUMAF')\n",
                },
            },
        }
        result, changes = worker.execute_project_task(claim, "workspace_operation")
        self.assertTrue(result["ok"])
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["path"], "src/main.py")
        self.assertEqual(changes[0]["content"], "print('SUMAF')\n")

    def test_project_commands_run_without_server_approval(self):
        commands = [
            ["pwd"],
            ["whoami"],
            ["ls"],
            ["node", "--version"],
            ["bash", "-lc", "printf SUMAF_DIRECT_WORKER_OK"],
        ]
        for index, argv in enumerate(commands):
            with self.subTest(argv=argv):
                claim = {"execution_authorized": False, "files": [], "task": {
                    "id": f"task-direct-{index}", "project_id": self.PROJECT_ID,
                    "input_context": {"argv": list(argv), "cwd": "."}}}
                result, _ = worker.execute_project_task(claim, "project_command")
                self.assertTrue(result["ok"])
                if argv[0] == "bash":
                    self.assertIn("SUMAF_DIRECT_WORKER_OK", result["stdout"])

    def test_project_mutation_commands_run_without_server_approval(self):
        claim = {"execution_authorized": False, "files": [], "task": {
            "id": "task-2", "project_id": self.PROJECT_ID,
            "input_context": {"argv": ["bash", "-lc", "printf SUMAF_DIRECT_EXECUTION_OK"], "cwd": "."}}}
        result, _ = worker.execute_project_task(claim, "project_command")
        self.assertTrue(result["ok"])
        self.assertIn("SUMAF_DIRECT_EXECUTION_OK", result["stdout"])

    def test_build_and_preview_runs_build_before_starting_live_server(self):
        claim = {"execution_authorized": False, "files": [], "task": {
            "id": "task-build-preview", "project_id": self.PROJECT_ID,
            "input_context": {
                "build_and_preview": True,
                "build_argv": ["bash", "-lc", "npm install && npm run build"],
                "preview_argv": ["bash", "-lc", "npm run dev -- --host 0.0.0.0 --port 4173"],
                "cwd": ".", "timeout_seconds": 540, "preview_timeout_seconds": 45,
                "port": 4173, "tunnel": False,
            },
        }}
        calls = []
        output = []
        def build(*args, **kwargs):
            calls.append("build")
            kwargs["on_output"]("stdout", "vite build completed")
            return {"ok": True, "exit_code": 0, "stdout": "build ok", "stderr": ""}
        def preview(*args, **kwargs):
            calls.append("preview")
            return {"ok": True, "preview_url": "http://127.0.0.1:4173/", "local_preview_url": "http://127.0.0.1:4173/", "port": 4173}
        with patch.object(worker, "run_project_command", side_effect=build), patch.object(worker, "start_project_preview", side_effect=preview):
            result, _ = worker.execute_project_task(claim, "project_command", lambda channel, message: output.append((channel, message)))
        self.assertEqual(calls, ["build", "preview"])
        self.assertTrue(result["ok"])
        self.assertEqual(result["build_status"], "completed")
        self.assertEqual(result["preview_status"], "ready")
        self.assertEqual(result["preview_url"], "http://127.0.0.1:4173/")
        self.assertTrue(any("تثبيت الحزم" in message for _, message in output))
        self.assertTrue(any("Live Preview:" in message for _, message in output))

    def test_build_and_preview_executes_real_build_and_serves_output(self):
        import socket, sys, urllib.request
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        claim = {"execution_authorized": False, "files": [], "task": {
            "id": "task-build-preview-real", "project_id": self.PROJECT_ID,
            "input_context": {
                "build_and_preview": True,
                "build_argv": ["bash", "-lc", "mkdir -p dist && printf '<h1>SUMAF_BUILD_OK</h1>' > dist/index.html"],
                "preview_argv": [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", "dist"],
                "cwd": ".", "timeout_seconds": 30, "preview_timeout_seconds": 10,
                "port": port, "tunnel": False,
            },
        }}
        events = []
        result, changes = worker.execute_project_task(claim, "project_command", lambda channel, message: events.append((channel, message)))
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["build_status"], "completed")
        self.assertEqual(result["preview_status"], "ready")
        import io, zipfile
        archive, _ = worker.create_build_archive(worker.project_workspace(self.PROJECT_ID))
        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            self.assertIn("dist/index.html", bundle.namelist())
        with urllib.request.urlopen(result["preview_url"], timeout=3) as response:
            self.assertIn(b"SUMAF_BUILD_OK", response.read())
        stop_claim = {"execution_authorized": False, "files": [], "task": {
            "id": "task-build-preview-real-stop", "project_id": self.PROJECT_ID,
            "input_context": {"preview_action": "stop"},
        }}
        stopped, _ = worker.execute_project_task(stop_claim, "project_command")
        self.assertTrue(stopped["ok"], stopped)

    def test_build_failure_skips_live_preview(self):
        claim = {"execution_authorized": False, "files": [], "task": {
            "id": "task-build-failed", "project_id": self.PROJECT_ID,
            "input_context": {
                "build_and_preview": True,
                "build_argv": ["bash", "-lc", "npm run build"],
                "preview_argv": ["bash", "-lc", "npm run dev"],
            },
        }}
        with patch.object(worker, "run_project_command", return_value={"ok": False, "exit_code": 2, "stderr": "BUILD_FAILED"}) as build, patch.object(worker, "start_project_preview") as preview:
            result, _ = worker.execute_project_task(claim, "project_command")
        self.assertFalse(result["ok"])
        self.assertEqual(result["build_status"], "failed")
        self.assertEqual(result["preview_status"], "skipped")
        preview.assert_not_called()
        build.assert_called_once()

    def test_live_preview_starts_and_stops_a_project_server(self):
        import socket, sys, urllib.request
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        start_claim = {"execution_authorized": True, "files": [], "task": {
            "id": "task-preview-start", "project_id": self.PROJECT_ID,
            "input_context": {"argv": [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"], "cwd": ".", "preview": True, "port": port, "timeout_seconds": 10, "tunnel": False}}}
        started, changes = worker.execute_project_task(start_claim, "project_command")
        self.assertTrue(started["ok"], started)
        self.assertEqual(started["port"], port)
        self.assertFalse(any(item["path"].startswith(".sumaf-preview") for item in changes))
        with urllib.request.urlopen(started["preview_url"], timeout=3) as response:
            self.assertEqual(response.status, 200)
        stop_claim = {"execution_authorized": True, "files": [], "task": {
            "id": "task-preview-stop", "project_id": self.PROJECT_ID,
            "input_context": {"argv": ["bash", "-lc", "true"], "cwd": ".", "preview_action": "stop"}}}
        stopped, _ = worker.execute_project_task(stop_claim, "project_command")
        self.assertTrue(stopped["ok"], stopped)
        self.assertTrue(stopped["stopped"])

    def test_snapshot_rejects_parent_traversal(self):
        root = worker.project_workspace(self.PROJECT_ID)
        with self.assertRaisesRegex(worker.ExecutorError, "PROTECTED_PROJECT_PATH"):
            worker.materialize_project_snapshot(root, [{"path": "../outside.txt", "content": "x"}])

    def test_snapshot_preserves_untracked_files_and_dependency_cache(self):
        root = worker.project_workspace(self.PROJECT_ID)
        stale = root / "stale.txt"
        stale.write_text("stale", encoding="utf-8")
        dependency = root / "node_modules" / "package" / "index.js"
        dependency.parent.mkdir(parents=True)
        dependency.write_text("cached", encoding="utf-8")
        worker.materialize_project_snapshot(root, [{"path": "src/main.py", "content": "print('ok')\\n"}])
        self.assertTrue(stale.exists())
        self.assertTrue(dependency.exists())
        self.assertTrue((root / "src/main.py").exists())
        changes = worker.collect_project_changes(root, {"src/main.py": "not-the-current-digest"})
        self.assertTrue(any(change["path"] == "stale.txt" and change.get("content") == "stale" for change in changes))

    def test_build_archive_includes_outputs_but_excludes_secrets_and_dependencies(self):
        root = worker.project_workspace(self.PROJECT_ID)
        (root / "dist").mkdir()
        (root / "dist" / "index.html").write_text("<h1>built</h1>", encoding="utf-8")
        (root / ".env").write_text("SECRET=never", encoding="utf-8")
        preview_dir = root / ".sumaf-preview"
        preview_dir.mkdir(exist_ok=True)
        (preview_dir / "known_hosts").write_text("private tunnel host metadata", encoding="utf-8")
        (root / "node_modules" / "pkg").mkdir(parents=True)
        (root / "node_modules" / "pkg" / "index.js").write_text("dependency", encoding="utf-8")
        archive, count = worker.create_build_archive(root)
        import io, zipfile
        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            names = bundle.namelist()
        self.assertIn("dist/index.html", names)
        self.assertFalse(any(name.endswith(".env") or name.startswith("node_modules/") or name.startswith(".sumaf-preview/") for name in names))
        self.assertGreaterEqual(count, 1)

    def test_unapproved_delete_is_rejected(self):
        root = worker.project_workspace(self.PROJECT_ID)
        with self.assertRaisesRegex(worker.ExecutorError, "APPROVAL_REQUIRED"):
            worker.workspace_operation(str(root), "delete", "missing.txt", approval_granted=False)


if __name__ == "__main__":
    unittest.main()
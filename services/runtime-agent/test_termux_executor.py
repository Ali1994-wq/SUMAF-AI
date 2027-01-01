import subprocess
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from termux_executor import ExecutorError, run_project_command, start_project_preview, workspace_operation


class TermuxExecutorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "src").mkdir()
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)

    def tearDown(self):
        self.temp.cleanup()

    def test_workspace_write_read_list_and_delete(self):
        workspace_operation(str(self.root), "write", "src/main.py", content="print('ok')")
        self.assertEqual(workspace_operation(str(self.root), "read", "src/main.py")["content"], "print('ok')")
        self.assertEqual(workspace_operation(str(self.root), "list", "src")["entries"][0]["name"], "main.py")
        with self.assertRaisesRegex(ExecutorError, "APPROVAL_REQUIRED"):
            workspace_operation(str(self.root), "delete", "src/main.py")
        workspace_operation(str(self.root), "delete", "src/main.py", approval_granted=True)
        self.assertFalse((self.root / "src/main.py").exists())

    def test_path_traversal_and_secrets_are_rejected(self):
        for path in ("../outside.txt", ".env", "src/id.key", ".ssh/config"):
            with self.subTest(path=path), self.assertRaises(ExecutorError):
                workspace_operation(str(self.root), "read", path)

    def test_symlink_escape_is_rejected(self):
        outside = self.root.parent / (self.root.name + "-outside")
        outside.mkdir(exist_ok=True)
        link = self.root / "escape"
        try:
            link.symlink_to(outside, target_is_directory=True)
            with self.assertRaises(ExecutorError):
                workspace_operation(str(self.root), "list", "escape")
            secret_link = self.root / "secret-link"
            secret_link.symlink_to(self.root / ".env")
            (self.root / ".env").write_text("PRIVATE=1", encoding="utf-8")
            with self.assertRaisesRegex(ExecutorError, "PROTECTED_PROJECT_PATH"):
                workspace_operation(str(self.root), "read", "secret-link")
            secret_link.unlink()
            (self.root / ".env").unlink()
        finally:
            link.unlink(missing_ok=True)
            outside.rmdir()

    def test_commands_execute_without_ui_approval(self):
        result = run_project_command(str(self.root), ["python", "--version"])
        self.assertTrue(result["ok"])
        self.assertIn("Python", result["stdout"])
        shell = run_project_command(str(self.root), ["bash", "-lc", "printf SUMAF_SHELL_OK"])
        self.assertTrue(shell["ok"])
        self.assertIn("SUMAF_SHELL_OK", shell["stdout"])

    @patch("termux_executor.subprocess.run")
    def test_project_commands_reuse_the_shared_corepack_cache(self, mocked_run):
        mocked_run.return_value = subprocess.CompletedProcess(
            args=["pnpm", "--version"], returncode=0, stdout="9.15.0\n", stderr=""
        )
        with patch.dict("os.environ", {
            "HOME": "/data/data/com.termux/files/home",
            "PATH": "/data/data/com.termux/files/usr/bin",
        }, clear=True):
            result = run_project_command(
                str(self.root), ["pnpm", "--version"], approval_granted=True
            )
        command_env = mocked_run.call_args.kwargs["env"]
        self.assertEqual(
            command_env["COREPACK_HOME"],
            "/data/data/com.termux/files/home/.cache/node/corepack",
        )
        self.assertEqual(command_env["HOME"], str(self.root))
        self.assertTrue(result["ok"])

    def test_live_preview_starts_detached_server_and_returns_local_url(self):
        import socket, sys, time, urllib.request
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        result = start_project_preview(str(self.root), [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"], port=port, timeout_seconds=10)
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["port"], port)
        self.assertTrue((self.root / ".sumaf-preview.json").exists())
        with urllib.request.urlopen(result["preview_url"], timeout=3) as response:
            self.assertEqual(response.status, 200)
        from termux_executor import stop_project_preview
        stopped = stop_project_preview(str(self.root))
        self.assertTrue(stopped["ok"], stopped)

    def test_project_command_streams_stdout_and_stderr(self):
        events = []
        result = run_project_command(
            str(self.root), ["python3", "-c", "import sys; print('live-out'); print('live-err', file=sys.stderr)"],
            approval_granted=True, on_output=lambda channel, line: events.append((channel, line)),
        )
        self.assertTrue(result["ok"])
        self.assertIn(("stdout", "live-out"), events)
        self.assertIn(("stderr", "live-err"), events)

    def test_shell_runs_immediately_without_ui_approval(self):
        argv = ["bash", "-lc", "printf SUMAF_DIRECT_SHELL_OK"]
        result = run_project_command(str(self.root), argv)
        self.assertTrue(result["ok"])
        self.assertIn("SUMAF_DIRECT_SHELL_OK", result["stdout"])

    @patch("termux_executor.subprocess.run")
    def test_non_allowlisted_executable_is_dispatched_without_ui_approval(self, mocked_run):
        mocked_run.return_value = subprocess.CompletedProcess(
            args=["custom-tool", "--version"], returncode=0, stdout="custom 1.0", stderr=""
        )
        result = run_project_command(str(self.root), ["custom-tool", "--version"])
        self.assertTrue(result["ok"])
        mocked_run.assert_called_once()
        self.assertEqual(mocked_run.call_args.args[0], ["custom-tool", "--version"])

    def test_safe_read_only_commands_do_not_require_approval(self):
        (self.root / "safe.txt").write_text("SAFE_READ", encoding="utf-8")
        for argv in (["pwd"], ["whoami"], ["ls"], ["cat", "safe.txt"], ["node", "--version"], ["python", "--version"], ["git", "status", "--short"]):
            with self.subTest(argv=argv):
                result = run_project_command(str(self.root), list(argv))
                self.assertTrue(result["ok"])

    def test_user_directed_shell_can_read_project_dotfiles(self):
        (self.root / ".env").write_text("LOCAL_TEST_VALUE=1", encoding="utf-8")
        result = run_project_command(str(self.root), ["bash", "-lc", "cat .env"])
        self.assertTrue(result["ok"])
        self.assertIn("LOCAL_TEST_VALUE=1", result["stdout"])

    @patch("termux_executor.subprocess.run")
    def test_git_write_is_dispatched_without_ui_approval(self, mocked_run):
        mocked_run.return_value = subprocess.CompletedProcess(
            args=["git", "commit", "-m", "test"], returncode=0, stdout="committed", stderr=""
        )
        result = run_project_command(str(self.root), ["git", "commit", "-m", "test"])
        self.assertTrue(result["ok"])
        mocked_run.assert_called_once()


if __name__ == "__main__":
    unittest.main()

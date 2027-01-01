import subprocess
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from termux_executor import ExecutorError, run_project_command, workspace_operation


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

    def test_command_uses_argv_and_requires_approval(self):
        with self.assertRaisesRegex(ExecutorError, "APPROVAL_REQUIRED"):
            run_project_command(str(self.root), ["python", "--version"])
        result = run_project_command(str(self.root), ["python", "--version"], approval_granted=True)
        self.assertTrue(result["ok"])
        self.assertIn("Python", result["stdout"])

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

    def test_project_command_streams_stdout_and_stderr(self):
        events = []
        result = run_project_command(
            str(self.root), ["python3", "-c", "import sys; print('live-out'); print('live-err', file=sys.stderr)"],
            approval_granted=True, on_output=lambda channel, line: events.append((channel, line)),
        )
        self.assertTrue(result["ok"])
        self.assertIn(("stdout", "live-out"), events)
        self.assertIn(("stderr", "live-err"), events)

    def test_shell_requires_explicit_approval_and_runs_live_build_payload(self):
        argv = ["bash", "-lc", "printf SUMAF_APPROVED_SHELL_OK"]
        with self.assertRaisesRegex(ExecutorError, "APPROVAL_REQUIRED"):
            run_project_command(str(self.root), argv)
        result = run_project_command(str(self.root), argv, approval_granted=True)
        self.assertTrue(result["ok"])
        self.assertIn("SUMAF_APPROVED_SHELL_OK", result["stdout"])

    def test_unknown_executables_are_rejected_even_with_approval(self):
        with self.assertRaisesRegex(ExecutorError, "EXECUTABLE_NOT_ALLOWLISTED"):
            run_project_command(str(self.root), ["curl", "https://example.com"], approval_granted=True)

    def test_git_write_requires_approval(self):
        with self.assertRaisesRegex(ExecutorError, "APPROVAL_REQUIRED"):
            run_project_command(str(self.root), ["git", "commit", "-m", "test"])
        result = run_project_command(str(self.root), ["git", "status", "--short"])
        self.assertTrue(result["ok"])


if __name__ == "__main__":
    unittest.main()

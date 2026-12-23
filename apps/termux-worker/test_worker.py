import unittest

import worker


class TermuxWorkerSafetyTests(unittest.TestCase):
    def test_only_fixed_handlers_are_registered(self):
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

    def test_csv_profile_reports_missing_and_duplicate_rows(self):
        result = worker.static_data_profile({"csv": "name,age\nAli,30\n,30\nAli,30\n"})
        self.assertEqual(result["rows"], 3)
        self.assertEqual(result["missing_values"]["name"], 1)
        self.assertEqual(result["checks"]["duplicate_rows"], 1)

    def test_static_analysis_returns_stable_digest(self):
        result = worker.static_analysis({"text": "SUMAF AI"})
        self.assertEqual(result["characters"], 8)
        self.assertEqual(result["words"], 2)
        self.assertEqual(result["sha256"], "c2b55f3f6bcb3a6d6c1fefc2a9b2b7f4b7b9d7e6a1f1d8e6f6f3d8c4c0f4a8b0"[:64])


if __name__ == "__main__":
    unittest.main()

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


if __name__ == "__main__":
    unittest.main()

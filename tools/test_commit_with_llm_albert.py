"""Offline regression tests; all Git mutations use disposable repositories."""

import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    import commit_with_llm_albert as commit
except ModuleNotFoundError as exc:
    if exc.name != "commit_with_llm_albert":
        raise
    raise unittest.SkipTest("Le script Albert local est absent (ignore par Git).") from exc


class CommitQuotaTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.repo = Path(self.directory.name).resolve()
        self.git("init", "-q")
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                 "commit", "--allow-empty", "-qm", "Initial test fixture")
        self.client = commit.AlbertClient(api_key="test-only")
        self.output = contextlib.redirect_stdout(io.StringIO())
        self.output.__enter__()
        self.addCleanup(self.output.__exit__, None, None, None)

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo)

    def write(self, name, data):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data if isinstance(data, bytes) else data.encode())

    def stage(self):
        self.git("add", "-A")
        return commit.staged_changed_files(self.repo)

    def generate(self, files, observations):
        return commit.generate_commit_message_from_changes(
            self.client, commit.DEFAULT_MODEL, git_log="", outline="",
            observations=observations, changed_files=files,
        )

    def test_82_files_make_one_http_request_and_no_binary_diff_reads(self):
        for index in range(80):
            self.write(f"images/private-name-{index}.jpg", b"\x00binary-content")
        self.write("code.py", "print('visible change')\n")
        self.write("data.json", '{"version": 2}\n')
        files = self.stage()
        with patch.object(commit, "staged_diff_for_file",
                          wraps=commit.staged_diff_for_file) as read_diff:
            observations = commit.collect_staged_observations(self.repo, files, 2000)
        self.assertEqual(read_diff.call_count, 2)
        self.assertIn("80 fichier(s) .jpg: ajout", observations)
        self.assertIn("visible change", observations)
        self.assertNotIn("private-name", observations)
        self.assertNotIn("binary-content", observations)
        response = io.BytesIO(json.dumps({"choices": [{
            "finish_reason": "stop", "message": {
                "content": "Actualisation des ressources visuelles\nMise à jour des données et du code."
            }}]}).encode())
        with patch.object(commit.urllib.request, "urlopen", return_value=response) as http:
            message = self.generate(files, observations)
        http.assert_called_once()
        payload = json.loads(http.call_args.args[0].data)
        self.assertEqual(payload["max_tokens"], 512)
        self.assertIn("ressources visuelles", message)

    def test_binary_detection_uses_git_for_unknown_extensions(self):
        self.write("unknown.asset", b"data\x00binary")
        files = self.stage()
        with patch.object(commit, "staged_diff_for_file") as read_diff:
            observations = commit.collect_staged_observations(self.repo, files, 500)
        read_diff.assert_not_called()
        self.assertIn("1 fichier(s) .asset: ajout", observations)

    def test_deletion_and_rename_keep_status_without_binary_content(self):
        self.write("old.jpg", b"\x00old picture")
        self.write("old.txt", "preserved content\n" * 10)
        self.stage()
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                 "commit", "-qm", "Fixture files")
        (self.repo / "old.jpg").unlink()
        (self.repo / "old.txt").rename(self.repo / "new.txt")
        observations = commit.collect_staged_observations(self.repo, self.stage(), 2000)
        self.assertIn(".jpg: suppression", observations)
        self.assertIn("renommage", observations)
        self.assertIn("rename from old.txt", observations)
        self.assertIn("rename to new.txt", observations)

    def test_only_staged_content_and_literal_paths_are_read(self):
        self.write("[ab].txt", "staged-value\n")
        self.write("a.txt", "unrelated-value\n")
        self.stage()
        self.write("[ab].txt", "unstaged-value\n")
        diff = commit.staged_diff_for_file(self.repo, commit.ChangedFile("A", "[ab].txt"))
        self.assertIn("staged-value", diff)
        self.assertNotIn("unstaged-value", diff)
        self.assertNotIn("unrelated-value", diff)

    def test_budget_is_global_and_truncation_is_explicit(self):
        files = [commit.ChangedFile("M", f"file-{i}.txt") for i in range(100)]
        with patch.object(commit, "is_binary_change", return_value=False), \
             patch.object(commit, "staged_diff_for_file", return_value="x" * 10000):
            observations = commit.collect_staged_observations(self.repo, files, 1000)
        diffs = observations.split("Diffs texte (budget partage):\n", 1)[1]
        self.assertLessEqual(len(diffs), 1000)
        self.assertIn("Diffs tronques ou omis: 100", observations)
        for budget in (0, 1, 25, 26, 100):
            limited, truncated = commit.truncate_text("x" * 1000, budget)
            self.assertLessEqual(len(limited), budget)
            self.assertTrue(truncated)

    def test_context_and_inventory_stay_bounded(self):
        files = [commit.ChangedFile("M", f"{'x' * 200}-{i}.txt") for i in range(100)]
        with patch.object(commit, "is_binary_change", return_value=False), \
             patch.object(commit, "staged_diff_for_file", return_value="diff" * 1000):
            observations = commit.collect_staged_observations(self.repo, files, 100)
        self.assertIn("Inventaire tronque: oui", observations)
        messages = commit.summary_prompt(
            git_log="g" * 100000, outline="o" * 100000, observations=observations,
        )
        # Allow fixed instructions/headings, in addition to the three budgets.
        self.assertLess(sum(len(m["content"]) for m in messages),
                        commit.MAX_CONTEXT_CHARS + commit.MAX_INVENTORY_CHARS + 100 + 5000)

    def test_short_or_empty_response_never_retries(self):
        files = [commit.ChangedFile("M", "private-name.txt")]
        for response in ("Aj", "", "Résumé global du commit :"):
            with self.subTest(response=response), \
                 patch.object(commit, "albert_chat", return_value=response) as chat:
                message = self.generate(files, "local observations")
                chat.assert_called_once()
                self.assertIsNone(commit.commit_message_quality_issue(message))
                self.assertNotIn("private-name", message)

    def test_http_429_is_not_retried_and_preserves_retry_after(self):
        error = urllib.error.HTTPError(commit.ALBERT_CHAT_URL, 429, "quota",
                                       {"Retry-After": "60"}, io.BytesIO(b""))
        with patch.object(commit.urllib.request, "urlopen", side_effect=error) as http:
            with self.assertRaisesRegex(RuntimeError, r"HTTP 429.*Retry-After.*60"):
                self.generate([commit.ChangedFile("M", "file")], "observations")
        http.assert_called_once()

    def test_main_dry_run_restores_index_on_success_and_429(self):
        self.write("staged.txt", "original staging\n")
        self.stage()
        self.write("unstaged.txt", "new content\n")
        before = self.git("write-tree")
        for outcome in ("Actualisation des données\nAjout de contenu textuel.",
                        RuntimeError("HTTP 429")):
            options = {"side_effect": outcome} if isinstance(outcome, Exception) else {"return_value": outcome}
            with patch.object(sys, "argv", ["commit", "--dry-run"]), \
                 patch.object(commit.Path, "cwd", return_value=self.repo), \
                 patch.object(commit, "load_albert_client", return_value=self.client), \
                 patch.object(commit, "albert_chat", **options) as chat, \
                 patch.object(commit, "commit_with_message") as create_commit, \
                 patch.object(commit, "push") as push:
                if isinstance(outcome, Exception):
                    with self.assertRaisesRegex(RuntimeError, "429"):
                        commit.main()
                else:
                    self.assertEqual(commit.main(), 0)
                chat.assert_called_once()
                create_commit.assert_not_called()
                push.assert_not_called()
            self.assertEqual(before, self.git("write-tree"))

    def test_excluded_files_stay_out_of_observations(self):
        files = [commit.ChangedFile("M", "obsidian/these/.obsidian/settings.json"),
                 commit.ChangedFile("M", "code.py")]
        eligible, excluded = commit.split_llm_eligible_files(files)
        self.assertEqual([item.path for item in eligible], ["code.py"])
        self.assertEqual(len(excluded), 1)

    def test_main_429_prevents_commit_and_push_outside_dry_run(self):
        self.write("code.py", "content\n")
        with patch.object(sys, "argv", ["commit"]), \
             patch.object(commit.Path, "cwd", return_value=self.repo), \
             patch.object(commit, "load_albert_client", return_value=self.client), \
             patch.object(commit, "albert_chat", side_effect=RuntimeError("HTTP 429")) as chat, \
             patch.object(commit, "commit_with_message") as create_commit, \
             patch.object(commit, "push") as push:
            with self.assertRaisesRegex(RuntimeError, "429"):
                commit.main()
            chat.assert_called_once()
            create_commit.assert_not_called()
            push.assert_not_called()

    def test_nonpositive_budget_rejected_before_staging_or_network(self):
        for budget in ("0", "-1"):
            with patch.object(sys, "argv", ["commit", "--max-diff-chars", budget]), \
                 patch.object(commit, "run_git") as git, \
                 patch.object(commit, "albert_chat") as chat, \
                 contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as exc:
                    commit.main()
                self.assertEqual(exc.exception.code, 2)
                git.assert_not_called()
                chat.assert_not_called()


if __name__ == "__main__":
    unittest.main()

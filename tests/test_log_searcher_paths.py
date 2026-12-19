"""Rejection, error and export paths of LogSearcher."""

from unittest import mock

import pytest

from octoprint_logmonitor import log_searcher
from octoprint_logmonitor.log_searcher import LogSearcher
from octoprint_logmonitor.security import PatternTimeoutError, UnsafePatternError

LINES = [
    "2024-01-01 10:00:01,000 - plugin.test - INFO - Info msg\n",
    "2024-01-01 10:00:02,000 - plugin.test - WARNING - Warn msg\n",
    "2024-01-01 10:00:03,000 - plugin.test - ERROR - Error msg\n",
    "2024-01-01 10:00:04,000 - plugin.test - INFO - Second info\n",
    "2024-01-01 10:00:05,000 - plugin.test - DEBUG - Debug msg\n",
]


@pytest.fixture
def log_file(tmp_path):
    path = tmp_path / "octoprint.log"
    path.write_text("".join(LINES))
    return str(path)


@pytest.fixture
def logger():
    return mock.Mock()


def test_missing_file_is_reported(tmp_path, logger):
    result = LogSearcher(logger).search(str(tmp_path / "missing.log"), offset=2, limit=7)

    assert result == {
        "results": [],
        "total": 0,
        "offset": 2,
        "limit": 7,
        "error": "Log file not found",
    }
    assert "Log file not found" in logger.error.call_args[0][0]


def test_overlong_query_is_rejected(log_file, logger):
    query = "x" * (log_searcher.MAX_QUERY_LENGTH + 1)

    result = LogSearcher(logger).search(log_file, query=query)

    assert result["results"] == []
    assert "maximum length" in result["error"]
    logger.error.assert_called_once()


def test_unsafe_pattern_is_rejected(log_file, logger):
    with mock.patch.object(
        log_searcher,
        "compile_search_pattern",
        side_effect=UnsafePatternError("nested quantifier"),
    ):
        result = LogSearcher(logger).search(log_file, query="(a+)+", use_regex=True)

    assert result["error"] == "nested quantifier"
    logger.warning.assert_called_once_with("Unsafe regex rejected: nested quantifier")


def test_invalid_regex_is_rejected(log_file, logger):
    result = LogSearcher(logger).search(log_file, query="(unclosed", use_regex=True)

    assert result["results"] == []
    assert result["error"].startswith("Invalid search pattern:")
    assert "Invalid regex pattern" in logger.error.call_args[0][0]


def test_scan_stops_at_the_line_limit(log_file, logger):
    with mock.patch.object(log_searcher, "MAX_SCAN_LINES", 3):
        result = LogSearcher(logger).search(log_file)

    assert result["truncated"] is True
    assert result["scan_limit"] == 3
    assert result["total"] == 3
    assert "Search stopped after 3 lines" in logger.warning.call_args[0][0]


def test_slow_pattern_aborts_the_search(log_file, logger):
    with mock.patch.object(
        log_searcher, "search_with_timeout", side_effect=PatternTimeoutError()
    ):
        result = LogSearcher(logger).search(log_file, query="msg")

    assert result["results"] == []
    assert "took too long" in result["error"]
    assert "pattern too slow" in logger.warning.call_args[0][0]


def test_read_error_is_reported(log_file, logger):
    with mock.patch("builtins.open", side_effect=OSError("denied")):
        result = LogSearcher(logger).search(log_file)

    assert result["error"] == "An error occurred while searching the log file"
    logger.error.assert_called_once_with("Error searching log file: denied")


def test_level_filter_ignores_unknown_level_names(log_file):
    result = LogSearcher().search(log_file, levels=["error", "bogus"])

    assert [r["level"] for r in result["results"]] == ["ERROR"]


def test_file_stats_for_missing_file(tmp_path):
    assert LogSearcher().get_file_stats(str(tmp_path / "missing.log")) == {
        "exists": False,
        "error": "File not found",
    }


def test_file_stats_count_levels(log_file):
    stats = LogSearcher().get_file_stats(log_file)

    assert stats["exists"] is True
    assert stats["total_lines"] == len(LINES)
    assert stats["level_counts"]["INFO"] == 2
    assert stats["level_counts"]["ERROR"] == 1


def test_file_stats_read_error_is_reported(log_file, logger):
    with mock.patch("builtins.open", side_effect=OSError("denied")):
        stats = LogSearcher(logger).get_file_stats(log_file)

    assert stats == {"exists": True, "error": "denied"}
    logger.error.assert_called_once_with("Error getting file stats: denied")


def test_export_to_csv_writes_header_and_rows():
    results = [
        {"timestamp": "t1", "logger": "a", "level": "INFO", "message": "hello, world"},
        {"level": "ERROR"},
    ]

    csv_text = LogSearcher().export_to_csv(results)

    assert csv_text.splitlines() == [
        "timestamp,logger,level,message",
        't1,a,INFO,"hello, world"',
        ",,ERROR,",
    ]


def test_export_to_txt_joins_one_line_per_result():
    results = [
        {"timestamp": "t1", "logger": "a", "level": "INFO", "message": "hello"},
        {"message": "only text"},
    ]

    assert LogSearcher().export_to_txt(results) == (
        "t1 - a - INFO - hello\n -  -  - only text"
    )

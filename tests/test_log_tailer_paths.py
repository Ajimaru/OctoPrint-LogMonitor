"""Error and logging paths of LogTailer that the happy-path tests leave out."""

# pylint: disable=protected-access

import time
from unittest import mock

from octoprint_logmonitor.log_tailer import LogTailer


def make_tailer(path, callback=None, logger=None):
    return LogTailer(
        str(path), callback or (lambda line: None), poll_interval=0.01, logger=logger
    )


def test_start_twice_warns_and_refuses(tmp_path):
    log = tmp_path / "octoprint.log"
    log.write_text("")
    logger = mock.Mock()
    tailer = make_tailer(log, logger=logger)
    try:
        assert tailer.start() is True
        assert tailer.start() is False
        logger.warning.assert_called_once_with("LogTailer already running")
        logger.info.assert_any_call(f"LogTailer started for {log}")
    finally:
        assert tailer.stop() is True
    logger.info.assert_any_call("LogTailer stopped")


def test_start_logs_missing_file(tmp_path):
    logger = mock.Mock()
    tailer = make_tailer(tmp_path / "missing.log", logger=logger)

    assert tailer.start() is False
    logger.error.assert_called_once()
    assert "Log file not found" in logger.error.call_args[0][0]


def test_start_failure_closes_the_file_and_logs(tmp_path):
    log = tmp_path / "octoprint.log"
    log.write_text("")
    logger = mock.Mock()
    tailer = make_tailer(log, logger=logger)

    with mock.patch("threading.Thread.start", side_effect=RuntimeError("no threads")):
        assert tailer.start() is False

    assert tailer._file is None
    assert tailer.is_running() is False
    assert "Failed to start LogTailer: no threads" in logger.error.call_args[0][0]


def test_stop_when_not_running_is_a_no_op(tmp_path):
    assert make_tailer(tmp_path / "x.log").stop() is True


def test_stop_reports_a_thread_that_does_not_finish(tmp_path):
    logger = mock.Mock()
    tailer = make_tailer(tmp_path / "x.log", logger=logger)
    tailer._running = True
    tailer._thread = mock.Mock(is_alive=mock.Mock(return_value=True))

    assert tailer.stop(timeout=0.01) is False
    tailer._thread.join.assert_called_once_with(timeout=0.01)
    logger.warning.assert_called_once_with("LogTailer thread did not stop gracefully")


def test_stop_logs_close_errors_and_drops_the_handle(tmp_path):
    logger = mock.Mock()
    tailer = make_tailer(tmp_path / "x.log", logger=logger)
    tailer._running = True
    tailer._file = mock.Mock(close=mock.Mock(side_effect=OSError("disk gone")))

    assert tailer.stop() is True
    assert tailer._file is None
    logger.error.assert_called_once_with("Error closing log file: disk gone")


def test_run_survives_a_failing_callback(tmp_path):
    log = tmp_path / "octoprint.log"
    log.write_text("first line\n")
    logger = mock.Mock()
    tailer = make_tailer(log, logger=logger)

    def callback(_line):
        tailer._stop_flag.set()
        raise ValueError("bad consumer")

    tailer._callback = callback
    tailer._file = open(log, encoding="utf-8")  # noqa: SIM115
    tailer._file_inode = log.stat().st_ino
    try:
        tailer._run()
    finally:
        tailer._file.close()

    logger.error.assert_called_once_with("Error in callback: bad consumer")
    logger.debug.assert_called_with("LogTailer thread exiting")


def test_run_reopens_after_rotation(tmp_path):
    log = tmp_path / "octoprint.log"
    log.write_text("old\n")
    logger = mock.Mock()
    received = []
    tailer = make_tailer(log, logger=logger)

    def callback(line):
        received.append(line)
        tailer._stop_flag.set()

    tailer._callback = callback
    tailer._file = None
    tailer._file_inode = -1  # forces a rotation on the first check
    tailer._run()

    assert received
    logger.info.assert_any_call("Log file rotated, reopening")
    tailer._file.close()


def test_run_waits_while_no_file_is_open(tmp_path):
    tailer = make_tailer(tmp_path / "x.log")
    tailer._file = None
    tailer._file_inode = None

    with (
        mock.patch.object(tailer, "_check_rotation", return_value=False),
        mock.patch.object(
            tailer._stop_flag,
            "wait",
            side_effect=lambda _s: tailer._stop_flag.set(),
        ) as wait,
    ):
        tailer._run()

    wait.assert_called_once_with(0.01)


def test_stop_does_not_wait_for_the_next_poll(tmp_path):
    """Saving any setting stops the tailers, the browser waits for that."""
    log = tmp_path / "octoprint.log"
    log.write_text("")
    tailer = LogTailer(str(log), callback=mock.Mock(), poll_interval=30)
    assert tailer.start()
    time.sleep(0.1)

    started = time.monotonic()
    assert tailer.stop(timeout=2)

    assert time.monotonic() - started < 1


def test_run_logs_unexpected_errors_and_exits(tmp_path):
    logger = mock.Mock()
    tailer = make_tailer(tmp_path / "x.log", logger=logger)

    with mock.patch.object(tailer, "_check_rotation", side_effect=RuntimeError("boom")):
        tailer._run()

    logger.error.assert_called_once_with("Error in LogTailer thread: boom")
    logger.debug.assert_called_once_with("LogTailer thread exiting")


def test_check_rotation_ignores_a_vanished_file(tmp_path):
    tailer = make_tailer(tmp_path / "gone.log")

    assert tailer._check_rotation() is False


def test_reopen_failure_is_logged(tmp_path):
    logger = mock.Mock()
    tailer = make_tailer(tmp_path / "gone.log", logger=logger)

    tailer._reopen_file()

    assert "Failed to reopen log file" in logger.error.call_args[0][0]


def test_last_lines_for_zero_or_negative_count(tmp_path):
    log = tmp_path / "octoprint.log"
    log.write_text("a\nb\n")
    tailer = make_tailer(log)

    assert tailer.get_last_n_lines(0) == []
    assert tailer.get_last_n_lines(-3) == []


def test_last_lines_read_error_is_logged(tmp_path):
    log = tmp_path / "octoprint.log"
    log.write_text("a\nb\n")
    logger = mock.Mock()
    tailer = make_tailer(log, logger=logger)

    with mock.patch("builtins.open", side_effect=OSError("denied")):
        assert tailer.get_last_n_lines(5) == []

    logger.error.assert_called_once_with("Error reading last lines: denied")

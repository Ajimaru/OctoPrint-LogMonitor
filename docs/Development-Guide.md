# Development Guide

How Log Monitor is built, how to work on it, and the API the frontend uses. Function-level
documentation generated from the docstrings and JSDoc comments is on the
[Code Reference][code-reference] page.

## Setup

```bash
git clone https://github.com/Ajimaru/OctoPrint-LogMonitor.git
cd OctoPrint-LogMonitor
python -m venv .venv && source .venv/bin/activate
python -m pip install -e ".[develop]" pre-commit
python -m pip install OctoPrint     # optional: only to run the plugin locally (octoprint serve); the tests don't need it
pre-commit install

python -m pytest                 # test suite
pre-commit run --all-files       # the same hooks CI runs
```

`pre-commit run --all-files` reports `don't commit to branch` as **Failed** while `main`,
`master`, `dev` or `testing` is checked out: the `no-commit-to-branch` hook blocks direct
commits to those branches on purpose. Work on a feature branch, or skip that hook for a
one-off check: `SKIP=no-commit-to-branch pre-commit run --all-files`.

Python lines are limited to 90 characters, comments, docstrings and strings included
(`ruff.toml`, `.flake8` and `.editorconfig` agree). The `ruff-check` hook and CI reject
longer lines, and `ruff format` does not wrap comments or strings, so break those by hand:
long strings by implicit concatenation, long dict values in parentheses. `# noqa: E501` is
only for what cannot be broken, such as URLs, long regexes or hex test data.

Every module, public class, function and method needs a docstring, and every named
JavaScript function, class and method a JSDoc block: they are what the
[Code Reference][code-reference] shows. The `check-code-docs` hook and CI reject code
without them; anonymous callbacks passed as object properties (`success:`, `read:`, ...)
are exempt. Check the whole plugin with `python .github/scripts/check_code_docs.py`.

Supported: Python 3.9–3.15, OctoPrint 1.10 and newer (1.x and 2.x). CI tests every Python
version against the OctoPrint line it supports.

## Project layout

| Path                                     | Responsibility                                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `octoprint_logmonitor/__init__.py`       | Plugin core: settings, templates, REST routes, stream buffer, alert monitor, alert history.       |
| `octoprint_logmonitor/log_parser.py`     | Single source of truth for parsing OctoPrint, serial and compact log-line formats.                 |
| `octoprint_logmonitor/log_tailer.py`     | `tail -f`-style background thread per file; detects rotation and truncation.                       |
| `octoprint_logmonitor/log_searcher.py`   | Streams through files line by line for search, stats and exports; memory is bounded by page size. |
| `octoprint_logmonitor/security.py`       | Filename and path validation, file-size guard, rate limiting, sensitive-data masking.             |
| `octoprint_logmonitor/static/js/`        | Knockout view model for the tab, navbar badge and sidebar widget.                                 |
| `octoprint_logmonitor/templates/`        | Jinja templates for tab, navbar, sidebar and settings.                                             |
| `tests/`                                 | pytest suite; OctoPrint is mocked where needed. `tests/js`: tab, `node --test tests/js/*.test.js`. |
| `translations/`                          | Babel catalogs (see `translations/README.txt`).                                                    |

## Architecture

```mermaid
flowchart TB
    subgraph Plugin core
        routes["REST routes<br/>/plugin/logmonitor"]
        buffer["Stream buffer<br/>(flushed every poll interval)"]
        monitor["Alert monitor"]
        history[("Alert history")]
    end
    parser["log_parser"]
    tailer["log_tailer<br/>(one thread per file)"]
    searcher["log_searcher"]
    security["security"]
    vm["Browser view model"]

    vm -- "HTTP" --> routes
    routes --> security
    routes -- "start/stop" --> tailer
    routes --> searcher
    tailer --> parser
    searcher --> parser
    tailer -- "stream lines" --> buffer
    tailer -- "watched files" --> monitor
    monitor --> history
    buffer -- "log_lines push" --> vm
    monitor -- "severity_alert push" --> vm
```

- **Live stream:** one tailer per streamed file pushes parsed lines into a shared buffer,
  which is sent to the browser as one batched socket message per poll interval.
- **Alert monitor:** separate tailers watch the configured files and raise
  `severity_alert` messages for lines at the trigger levels, independent of the live view.
  Saving the settings restarts the monitor.
- **Search and export** read the file on demand; nothing is indexed.

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as Plugin API
    participant T as Tailer thread
    UI->>API: POST /stream/start {file}
    API->>T: start at end of file
    API-->>UI: initial_lines (up to 100)
    loop every poll interval
        T->>API: new parsed lines
        API-->>UI: push log_lines (batch)
    end
    UI->>API: POST /stream/stop
    API->>T: stop
```

## REST API

All endpoints live below `<octoprint-base>/plugin/logmonitor` and use OctoPrint's session
authentication and CSRF protection. Every endpoint validates filenames: only plain `.log`
names inside OctoPrint's log folder are accepted (no path components, no hidden files).

### Log files

| Method | Path                    | Description                                                                 |
| ------ | ----------------------- | --------------------------------------------------------------------------- |
| GET    | `/files`                | List log files: `{"files": [{"name", "size", "modified"}]}`.                |
| GET    | `/download/<filename>`  | Download a log file. Errors: `400` invalid name, `403` outside folder, `404`. |

### Search

`GET /search` searches a file with paging:

| Parameter        | Default            | Description                                              |
| ---------------- | ------------------ | -------------------------------------------------------- |
| `file`           | `default_log_file` | Log filename.                                            |
| `query`          | `""`               | Free text or regular expression.                         |
| `levels`         | all                | Repeatable filter (`levels=ERROR&levels=WARNING`).       |
| `offset`         | `0`                | Matches to skip.                                         |
| `limit`          | `search_page_size` | Maximum results (hard cap 1000).                         |
| `case_sensitive` | `false`            | Exact-case matching.                                     |
| `use_regex`      | `false`            | Treat `query` as a regular expression.                   |

The response is `{"results": [], "total": 0, "offset": 0, "limit": 50}`. The backend stops
scanning once the page plus one look-ahead match is complete, so `total` means "at least".
Errors: `400` bad parameters, `403` denied, `404` unknown file, `413` file over 1 GiB,
`429` rate limit (10 requests per minute per client).

`POST /export` turns results the client sends back into a file:
`{"results": [{"timestamp", "logger", "level", "message"}], "format": "csv" | "txt"}`.
Errors: `400` invalid format or more than 1000 entries.

### Live streaming

| Method | Path                   | Body                                        | Response                                                     |
| ------ | ---------------------- | ------------------------------------------- | ------------------------------------------------------------ |
| POST   | `/stream/start`        | `{"file": "octoprint.log"}`                 | `{"status": "started", "file", "initial_lines": []}`         |
| POST   | `/stream/stop`         | —                                           | `{"status": "stopped"}` or `{"status": "not_running"}`        |
| POST   | `/stream/multi/start`  | `{"files": [...]}` (max 20)                 | `{"status": "multi_started", "started", "failed", "total_active"}` |
| POST   | `/stream/multi/stop`   | `{"files": [...]}` or `{"stop_all": true}`  | `{"status": "multi_stopped", "stopped", "total_remaining"}` or `{"status": "all_stopped", "total_stopped"}` |
| GET    | `/multi-stream`        | —                                           | Active multi-stream files.                                   |

Lines from multi-streams carry a `_source_file` field.

### Alerts

| Method | Path                       | Description                                                        |
| ------ | -------------------------- | ------------------------------------------------------------------ |
| POST   | `/alerts/reset`            | Reset the per-severity counters.                                   |
| GET    | `/alert-history?limit=100` | Recent alert entries, newest last (`limit` caps at 500).           |
| POST   | `/alert-history/clear`     | Clear the history.                                                 |
| GET    | `/alerts/monitor/status`   | Monitor configuration and the files it actively watches.           |

The `timestamp` of an alert entry is the time of its log line, in the format of the log.
A line without a time gets the time it was read.

### Debug (requires `debug_mode`)

| Method | Path                   | Description                                                       |
| ------ | ---------------------- | ----------------------------------------------------------------- |
| POST   | `/debug/frontend`      | Write a frontend event to the server log: `{"message", "payload"}`. |
| POST   | `/debug/test-entries`  | Write one test entry per severity, including `UNKNOWN`.           |

### Push messages

Sent through OctoPrint's socket to `onDataUpdaterPluginMessage` (plugin id `logmonitor`):

| `type`           | Payload                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| `log_lines`      | `data`: parsed lines (`timestamp`, `logger`, `level`, `message`, `raw`, optional `_source_file`).       |
| `severity_alert` | `level`, `count`, `message`, `notification_enabled`, `source_file`.                                     |

## Security

The plugin serves its routes only through OctoPrint's authenticated web interface and adds:
path traversal protection, a 1 GiB file-size limit, rate limiting on search, input
validation for filenames and paging, and optional masking of sensitive log content.
Rejected requests are logged with a `[SECURITY]` prefix. Report vulnerabilities as described
in [SECURITY.md](https://github.com/Ajimaru/OctoPrint-LogMonitor/blob/main/SECURITY.md).

## Translations

English and German are included; the interface follows OctoPrint's language setting.

- Templates mark text with `{{ _("…") }}`, the JavaScript with `gettext()`. Sentences with
  values use placeholders, `_.sprintf(gettext("… %(name)s …"), {name: …})`, never concatenated
  pieces. In templates a literal `%` is written `%%`.
- `gettext` only exists once OctoPrint has started: call it inside functions or getters, never
  while a script loads.
- `babel.cfg` sets an empty `jsx =` so Babel does not misread the `/>/` regex in the view model;
  `tests/test_i18n_extraction.py` guards it.
- Strings OctoPrint itself translates (Save, Cancel, …) take OctoPrint's German wording. All
  catalogs are merged at runtime, so a different translation would also change OctoPrint's own
  interface.
- The catalogs are `translations/messages.pot` and
  `translations/<locale>/LC_MESSAGES/messages.po` with its compiled `.mo`. Both files are copied
  to `octoprint_logmonitor/translations/`: templates read the `.mo`, the JavaScript strings come
  from the `.po`. `translations/README.txt` has the pybabel commands.
- The Translations job of the CI workflow fails when `messages.pot` or a catalog no longer
  matches the sources.

## Releases

The version lives only in `pyproject.toml`. Pushing a tag `vX.Y.Z` that matches it runs
`release.yaml`, which builds wheel, sdist and the plugin zip and creates a draft release;
publish it by hand. Tags with `a`, `b`, `rc` or `dev` become pre-releases.

## Documentation and wiki sync

`docs/` is the source of this wiki: every `docs/*.md` file is a wiki page and the filename is
the page name. The `wiki-sync` workflow copies them to the wiki on every push to the release
or the development branch that touches the docs, the screenshots or the code, and regenerates
the [Code Reference][code-reference] from the docstrings and JSDoc comments,
leaving out the `test/` and `tests/` folders. Edits made directly in the wiki are
overwritten by the next sync; change the file under `docs/` instead, and link another page as
`Page.md`: the sync turns that into a wiki link. `Home`, `_Sidebar` and `_Footer` live only
in the wiki. Preview the generated pages locally with:

```bash
python .github/scripts/build_wiki.py /tmp/wiki-preview
```

[code-reference]: https://github.com/Ajimaru/OctoPrint-LogMonitor/wiki/Code-Reference

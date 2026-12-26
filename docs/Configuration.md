<!-- markdownlint-disable MD033 -->

# Configuration

All settings live under **OctoPrint Settings → Plugins → Log Monitor** and take effect as
soon as you save. Values outside the allowed range are clamped automatically.

The options are on the **Settings** tab, the **Info** tab links to this wiki.

<img src="../assets/img/settings.png" width="640" alt="Log Monitor settings dialog">

## Display Settings

| Setting                  | Key            | Default | Description                                         |
| ------------------------ | -------------- | ------- | --------------------------------------------------- |
| Show indicator in Navbar | `show_navbar`  | on      | Show the alert badge in the OctoPrint navbar.       |
| Show widget in Sidebar   | `show_sidebar` | on      | Show the status widget in the OctoPrint sidebar.    |

## Streaming Settings

| Setting                           | Key                      | Default         | Range     | Description                                                                   |
| --------------------------------- | ------------------------ | --------------- | --------- | ----------------------------------------------------------------------------- |
| Default log file                  | `default_log_file`       | `octoprint.log` | —         | Preselected in the tab and used for auto-start.                               |
| Auto-start streaming on page load | `auto_start_streaming`   | off             | —         | Start streaming the default log file when the OctoPrint page loads.           |
| Poll interval (s)                 | `stream_poll_interval_s` | `5`             | 1–60 s    | How often new lines are read and sent to the browser in one batch.            |
| Max stream lines                  | `max_stream_lines`       | `500`           | 100–10000 | Lines kept in the live view; older lines drop out.                            |
| Auto-scroll enabled by default    | `auto_scroll`            | on              | —         | Initial auto-scroll state; you can still toggle it in the live view.          |

## Search Settings

| Setting                        | Key                    | Default | Range  | Description                                        |
| ------------------------------ | ---------------------- | ------- | ------ | -------------------------------------------------- |
| Enable regex search by default | `regex_search_enabled` | off     | —      | Turns the **Regex** switch of the search form on by default. |
| Results per page               | `search_page_size`     | `50`    | 10–500 | Search results per page.                           |

## Alerts & Notifications

| Setting                          | Key                     | Default                    | Range  | Description                                                                 |
| -------------------------------- | ----------------------- | -------------------------- | ------ | --------------------------------------------------------------------------- |
| Enable alerts globally           | `alerts_enabled`        | on                         | —      | Master switch for severity alerting; turning it off greys out the rest.     |
| Trigger alerts for               | `severity_triggers`     | WARNING, ERROR, CRITICAL   | —      | Levels that raise an alert. DEBUG and INFO are marked as spam risk.         |
| Alert source logs                | `alerts_monitor_mode`   | Only selected logs         | —      | `selected` watches the logs below; `all` watches every `.log` file.         |
| Logs for alert monitoring        | `alerts_monitored_logs` | `octoprint.log`            | —      | Files the background monitor watches in mode `selected`.                    |
| Enable in-app toast notifications | `enable_notifications` | off                        | —      | Show a toast in the web UI for each alert.                                  |
| Keep alert history               | `alert_history_enabled` | on                         | —      | Store triggered alerts in the history list.                                 |
| Max alert history entries        | `max_alert_history`     | `100`                      | 10–500 | Oldest entries are dropped beyond this limit.                               |

**Alert monitor status** shows whether the background monitor is active and which files it
watches; **Refresh status** reloads it. The monitor runs independently of the live view, so
alerts are raised even while the Log Monitor tab is closed.

## Privacy

| Setting                        | Key                | Default | Description                                                                         |
| ------------------------------ | ------------------ | ------- | ----------------------------------------------------------------------------------- |
| Mask sensitive data in stream  | `mask_log_content` | off     | Mask API keys, passwords, tokens and e-mail addresses before lines reach the browser. |

## Debug

| Setting                            | Key          | Default | Description                                                                                  |
| ---------------------------------- | ------------ | ------- | -------------------------------------------------------------------------------------------- |
| Enable debug mode in OctoPrint log | `debug_mode` | off     | Write frontend debug events to the server log and enable the debug endpoints.               |

With debug mode on and saved, **Write Debug Test Entries** (greyed out otherwise) writes one test line per severity (DEBUG,
INFO, WARNING, ERROR, CRITICAL, UNKNOWN) to `octoprint.log`, which exercises streaming,
search and alerting end to end. With toast notifications on, each line also shows a toast.

## Built-in limits

The backend enforces these limits regardless of the settings:

- Log files larger than **1 GiB** are rejected for search and streaming.
- Search requests are rate limited to **10 per minute per client**.
- At most **20 files** per multi-stream request.
- The search `limit` parameter caps at **1000**, the alert history `limit` at **500**.

Next: the [User Guide](User-Guide.md) explains the tab, the sidebar widget and the navbar badge.

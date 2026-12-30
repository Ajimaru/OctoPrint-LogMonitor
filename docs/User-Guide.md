<!-- markdownlint-disable MD033 -->

# User Guide

Log Monitor adds a **Log Monitor** tab, a sidebar widget and a navbar badge to OctoPrint.
The tab streams and searches OctoPrint's log files; a background monitor raises alerts for
WARNING, ERROR and CRITICAL entries even while the tab is closed. Settings are described on
the [Configuration](Configuration.md) page.

The interface follows OctoPrint's language setting; English and German are included.

## How it works

```mermaid
flowchart LR
    logs[("OctoPrint log files")]
    subgraph Backend
        tailer["Stream tailer<br/>(selected file)"]
        monitor["Alert monitor<br/>(watched files)"]
        searcher["Searcher"]
        history[("Alert history")]
    end
    subgraph Browser
        live["Live Log Stream"]
        search["Search Logs"]
        alerts["Navbar badge · Sidebar widget · Toasts"]
        list["History List"]
    end
    logs --> tailer -- "batched lines every poll interval" --> live
    logs --> monitor -- "matching severity" --> alerts
    monitor --> history --> list
    logs --> searcher -- "paged results" --> search
```

Lines are parsed into timestamp, logger, level and message. Rotated or truncated files are
picked up automatically.

## Live Log Stream

<img src="../assets/img/live-stream.png" width="588" alt="Live log stream with colour-coded severity levels">

1. Open the **Log Monitor** tab and pick a log file.
2. Click **Start Streaming**. The view shows up to 100 recent lines, then new lines as they
   are written, in batches once per poll interval.
3. Narrow the view with the **Show DEBUG … UNKNOWN** checkboxes and the **Filter logs** box;
   both filter in the browser and do not change the stream.

**Auto-scroll** keeps the newest line in view, **Clear** empties the view, **Download Log**
downloads the whole file. Switching the file while streaming restarts the stream on the new
file.

## Search Logs

<img src="../assets/img/search.png" width="588" alt="Search results with highlighted matches and paging">

1. Open **Search Logs**, pick a file and enter a query.
2. Select the severity levels to include and click **Search**.
3. Page through the results with **Previous** and **Next**; matches are highlighted.

**Regex** treats the query as a regular expression, **Match case** matches upper and lower
case exactly; the setting *Enable regex search by default* decides how **Regex** starts. An
invalid expression shows its error instead of results. A match that runs too long is
stopped by the `regex` package the plugin installs; without that package, patterns with
nested quantifiers such as `(a+)+` are refused.

**Export CSV** and **Export TXT** download the current results for offline analysis.

## Alerts and history

<img src="../assets/img/sidebar.png" width="300" alt="Sidebar widget with alert counters">

When a watched log gets a line at one of the trigger levels (default WARNING, ERROR,
CRITICAL):

- the navbar badge shows the number of alerts, coloured by the most severe level;
- the sidebar widget lists the counters per level;
- a toast appears, if in-app notifications are enabled;
- the entry is added to the **History List** tab, with the time of the log line.

<img src="../assets/img/alert-history.png" width="588" alt="Alert history list">

Clicking the navbar badge or **Open History List** opens the history and resets the
counters; **Clear Alerts** resets them without opening the tab. **Clear History** removes
all stored entries.

## Troubleshooting

### The file list is empty

Only regular `.log` files in OctoPrint's log folder are listed (usually
`~/.octoprint/logs`). Check that the OctoPrint user can read that folder.

### Streaming shows no new lines

The stream starts at the end of the file: only up to 100 earlier lines appear, then lines
written after the start. New lines arrive once per poll interval (default 5 s). If a stream
ever looks stuck, stop and start it again.

### Search returns an error

| Status | Meaning                            | Fix                                          |
| ------ | ---------------------------------- | -------------------------------------------- |
| `400`  | Invalid filename, level or paging  | Check the query parameters.                  |
| `403`  | File outside the log folder        | Only plain filenames in the log folder work. |
| `404`  | File does not exist                | Refresh the file list.                       |
| `413`  | File larger than 1 GiB             | Rotate or trim the log file.                 |
| `429`  | More than 10 searches per minute   | Wait a moment; the limit is per client.      |

### Alerts do not appear

- Check **Enable alerts globally** and that the level is ticked under **Trigger alerts for**.
- In mode **Only selected logs**, only the files under **Logs for alert monitoring** are
  watched; **Alert monitor status** in the settings shows the active files.
- Toasts also need **Enable in-app toast notifications**.

### Getting more information

1. Enable **debug mode** in the plugin settings.
2. Click **Write Debug Test Entries** to send one entry per severity through the pipeline.
3. Check `octoprint.log` for entries from `octoprint.plugins.logmonitor`, including
   `[SECURITY]` entries for rejected filenames or rate limits.

Still stuck? Open an [issue](https://github.com/Ajimaru/OctoPrint-LogMonitor/issues) with
your OctoPrint version, plugin version and the relevant log lines.

/**
 * Log Monitor view model: live log stream, log search, alert history,
 * navbar badge and sidebar widget.
 */

$(() => {
    /**
     * View model behind the Log Monitor tab, navbar badge and sidebar widget.
     *
     * @param {Array} parameters - Injected settingsViewModel and loginStateViewModel.
     */
    function LogmonitorViewModel(parameters) {
        var self = this;
        // BlueprintPlugin routes are served under <BASEURL>/plugin/<id>/.
        // BASEURL includes any configured reverse-proxy path prefix.
        var octoBaseUrl =
            typeof BASEURL === "string" && BASEURL.length > 0 ? BASEURL : "/";
        if (octoBaseUrl.charAt(octoBaseUrl.length - 1) !== "/") {
            octoBaseUrl += "/";
        }
        var pluginBaseUrl = octoBaseUrl + "plugin/logmonitor";

        /** Send a request to the plugin API; thin wrapper around `$.ajax`. */
        function pluginAjax(opts) {
            return $.ajax(opts);
        }

        self.settings = parameters[0];
        self.loginState = parameters[1];
        self.activeSubtab = ko.observable("live");

        /**
         * Switch between the live, search and history sub-tabs.
         *
         * @param {string} tabName - `live`, `search` or `history`; history reloads on open.
         * @returns {boolean} Always false, so the link does not navigate.
         */
        self.switchSubtab = (tabName) => {
            if (tabName !== "live" && tabName !== "search" && tabName !== "history") {
                return false;
            }

            self.activeSubtab(tabName);
            if (tabName === "history") {
                self.loadAlertHistory();
            }

            return false;
        };

        /** Return the plugin's settings observables, or null before settings load. */
        function getPluginSettings() {
            var root = self.settings && self.settings.settings;
            return root && root.plugins ? root.plugins.logmonitor : null;
        }

        /**
         * Read one plugin setting and unwrap its observable.
         *
         * @param {string} settingName - Key below `plugins.logmonitor`.
         * @param {*} fallbackValue - Returned when the setting is missing.
         * @returns {*} The setting value.
         */
        function getPluginSetting(settingName, fallbackValue) {
            var ps = getPluginSettings();
            var setting = ps && ps[settingName];
            if (typeof setting === "function") return setting();
            return setting === undefined || setting === null ? fallbackValue : setting;
        }

        self.isDebugMode = ko.pureComputed(() => {
            return !!getPluginSetting("debug_mode", false);
        });

        /**
         * Forward a frontend event to the server log; only active in debug mode.
         *
         * @param {string} message - Log message.
         * @param {Object} [payload] - Extra data logged with the message.
         */
        self.debugLog = (message, payload) => {
            if (!self.isDebugMode()) return;

            var body = {message: String(message || "")};
            if (typeof payload !== "undefined") {
                body.payload = payload;
            }

            pluginAjax({
                url: pluginBaseUrl + "/debug/frontend",
                method: "POST",
                data: JSON.stringify(body),
                contentType: "application/json",
                dataType: "json"
            }).fail(() => {
                // Intentionally silent: never spam browser console for debug logging.
            });
        };

        /** Ask the backend to write one test entry per severity (debug mode only). */
        self.writeDebugTestEntries = () => {
            if (!self.isDebugMode()) {
                new PNotify({
                    title: "Log Monitor",
                    text: "Enable debug mode first.",
                    type: "notice"
                });
                return;
            }

            pluginAjax({
                url: pluginBaseUrl + "/debug/test-entries",
                method: "POST",
                contentType: "application/json",
                dataType: "json"
            })
                .done((response) => {
                    var count =
                        response && typeof response.entries === "number"
                            ? response.entries
                            : 0;
                    new PNotify({
                        title: "Log Monitor",
                        text: "Wrote " + count + " debug test entries to OctoPrint log.",
                        type: "success"
                    });
                })
                .fail(() => {
                    new PNotify({
                        title: "Log Monitor",
                        text: "Failed to write debug test entries.",
                        type: "error"
                    });
                });
        };

        // Line buffer for batching DOM updates
        var lineBuffer = [];
        var flushIntervalId = null;

        /** Move buffered stream lines into the view, keeping at most `max_stream_lines`. */
        function flushLineBuffer() {
            if (lineBuffer.length === 0) return;
            var batch = lineBuffer.splice(0, lineBuffer.length);
            var maxLines = getPluginSetting("max_stream_lines", 500);
            var combined = self.allLines().concat(batch);
            if (combined.length > maxLines) {
                combined = combined.slice(combined.length - maxLines);
            }
            self.allLines(combined);
            if (self.autoScroll()) {
                self.scrollToBottom();
            }
        }

        // Observable: Stream state
        self.isStreaming = ko.observable(false);
        self.isSwitchingStream = ko.observable(false);
        self.selectedLogFile = ko.observable("");
        //: True while a log download request is in flight; disables the
        //: download button so a slow file cannot be requested repeatedly.
        self.downloadInProgress = ko.observable(false);
        self.activeStreamFile = ko.observable("");
        self.availableLogFiles = ko.observableArray([]);
        self.allLines = ko.observableArray([]);
        var suppressStreamSwitch = false;

        /**
         * Select a log file without switching the running stream.
         *
         * @param {string} value - Log file name.
         */
        function setSelectedLogFile(value) {
            suppressStreamSwitch = true;
            self.selectedLogFile(value);
            suppressStreamSwitch = false;
        }

        self.lineCount = ko.computed(() => {
            return self.allLines().length;
        });

        // Observable: Filters
        self.autoScroll = ko.observable(true);
        self.filterText = ko.observable("");
        self.showDebug = ko.observable(false);
        self.showInfo = ko.observable(false);
        self.showWarning = ko.observable(true);
        self.showError = ko.observable(true);
        self.showCritical = ko.observable(true);
        self.showUnknown = ko.observable(false);

        // Observable: Alerts
        self.alertCounts = ko.observable({
            DEBUG: 0,
            INFO: 0,
            WARNING: 0,
            ERROR: 0,
            CRITICAL: 0,
            UNKNOWN: 0
        });

        /**
         * Sum of all alert counters.
         *
         * @returns {number} Number of alerts.
         */
        function totalAlerts() {
            var counts = self.alertCounts();
            return (
                (counts.DEBUG || 0) +
                (counts.INFO || 0) +
                (counts.WARNING || 0) +
                (counts.ERROR || 0) +
                (counts.CRITICAL || 0) +
                (counts.UNKNOWN || 0)
            );
        }

        /**
         * Most severe level with a non-zero counter.
         *
         * @returns {string} Level name, or an empty string without alerts.
         */
        function highestAlertLevel() {
            var counts = self.alertCounts();
            if ((counts.CRITICAL || 0) > 0) return "CRITICAL";
            if ((counts.ERROR || 0) > 0) return "ERROR";
            if ((counts.WARNING || 0) > 0) return "WARNING";
            if ((counts.UNKNOWN || 0) > 0) return "UNKNOWN";
            if ((counts.INFO || 0) > 0) return "INFO";
            if ((counts.DEBUG || 0) > 0) return "DEBUG";
            return "";
        }

        self.alertCount = ko.pureComputed(() => {
            return totalAlerts();
        });

        self.alertLevel = ko.pureComputed(() => {
            return highestAlertLevel();
        });

        self.hasAlerts = ko.computed(() => {
            return self.alertCount() > 0;
        });

        self.alertDetails = ko.pureComputed(() => {
            var counts = self.alertCounts();
            var parts = [];
            ["CRITICAL", "ERROR", "WARNING", "UNKNOWN", "INFO", "DEBUG"].forEach(
                (level) => {
                    var count = counts[level] || 0;
                    if (count > 0) {
                        parts.push(level + ": " + count);
                    }
                }
            );
            return parts.join(" | ");
        });

        self.navbarTooltip = ko.pureComputed(() => {
            if (!self.hasAlerts()) {
                return "Log Monitor";
            }

            var counts = self.alertCounts();
            var lines = [];
            ["CRITICAL", "ERROR", "WARNING", "UNKNOWN", "INFO", "DEBUG"].forEach(
                (level) => {
                    var count = counts[level] || 0;
                    if (count > 0) {
                        lines.push(level + ": " + count);
                    }
                }
            );

            return "Alerts\n" + lines.join("\n");
        });

        self.alertText = ko.computed(() => {
            return String(self.alertCount());
        });
        self.alertClass = ko.computed(() => {
            var level = self.alertLevel().toLowerCase();
            if (level === "critical" || level === "error") {
                return "badge-important";
            } else if (level === "warning") {
                return "badge-warning";
            }
            return "badge-info";
        });

        // Observable: Search
        self.searchQuery = ko.observable("");
        self.searchDebug = ko.observable(false);
        self.searchInfo = ko.observable(false);
        self.searchWarning = ko.observable(true);
        self.searchError = ko.observable(true);
        self.searchCritical = ko.observable(true);
        self.searchUnknown = ko.observable(false);
        self.searchResults = ko.observableArray([]);
        self.hasSearched = ko.observable(false);
        self.currentPage = ko.observable(0);
        self.totalResults = ko.observable(0);
        self.isSearching = ko.observable(false);
        self.lastSearchAt = 0;
        self.pendingSearchRequest = null;

        // Advanced search and export features
        self.useRegex = ko.observable(false);
        self.caseSensitive = ko.observable(false);
        self.alertHistory = ko.observableArray([]);
        self.historySummary = ko.pureComputed(() => {
            var count = self.alertHistory().length;
            return ngettext(
                "%(count)s history entry",
                "%(count)s history entries",
                count
            ).replace("%(count)s", count);
        });

        // Computed: Displayed lines (filtered)
        self.displayedLines = ko.computed(() => {
            var lines = self.allLines();
            var filter = self.filterText().toLowerCase();

            return lines.filter((line) => {
                // Apply severity filter
                if (line.level === "DEBUG" && !self.showDebug()) return false;
                if (line.level === "INFO" && !self.showInfo()) return false;
                if (line.level === "WARNING" && !self.showWarning()) return false;
                if (line.level === "ERROR" && !self.showError()) return false;
                if (line.level === "CRITICAL" && !self.showCritical()) return false;
                if (line.level === "UNKNOWN" && !self.showUnknown()) return false;

                // Apply text filter
                if (filter && line.message.toLowerCase().indexOf(filter) === -1) {
                    return false;
                }

                return true;
            });
        });

        // Computed: Status text
        self.statusText = ko.computed(() => {
            if (self.isStreaming()) {
                var activeFile = self.activeStreamFile() || self.selectedLogFile();
                var text = gettext("Streaming: ") + activeFile;
                if (self.isSwitchingStream()) {
                    text += gettext(" (switching...)");
                }
                return text;
            }
            return gettext("Not streaming");
        });

        // Computed: Stream button text
        self.streamButtonText = ko.computed(() => {
            return self.isStreaming() ? "Stop Streaming" : "Start Streaming";
        });

        self.streamControlsDisabled = ko.pureComputed(() => {
            return self.isSwitchingStream();
        });

        // Computed: Sidebar status
        self.statusIcon = ko.computed(() => {
            if (self.hasAlerts()) {
                return "fa-exclamation-triangle text-error";
            }
            return "fa-check text-success";
        });

        self.statusSummary = ko.computed(() => {
            if (self.hasAlerts()) {
                var count = self.alertCount();
                return ngettext("%(count)s alert", "%(count)s alerts", count).replace(
                    "%(count)s",
                    count
                );
            }
            return gettext("No alerts");
        });

        self.showNavbar = ko.observable(!!getPluginSetting("show_navbar", true));
        self.showSidebar = ko.observable(!!getPluginSetting("show_sidebar", true));

        /**
         * Keep an observable in sync with a boolean plugin setting.
         *
         * @param {string} settingKey - Plugin setting to follow.
         * @param {Function} target - Observable that receives the value.
         */
        function bindVisibilityToSetting(settingKey, target) {
            var ps = getPluginSettings();
            var obs = ps && ps[settingKey];
            if (typeof obs !== "function") return;
            target(!!obs());
            obs.subscribe((v) => {
                target(!!v);
            });
        }

        // Computed: Pagination
        self.canGoPrevious = ko.computed(() => {
            return self.currentPage() > 0;
        });

        self.canGoNext = ko.pureComputed(() => {
            var pageSize = getPluginSetting("search_page_size", 50);
            return (self.currentPage() + 1) * pageSize < self.totalResults();
        });

        self.paginationInfo = ko.pureComputed(() => {
            var pageSize = getPluginSetting("search_page_size", 50);
            var start = self.currentPage() * pageSize + 1;
            var end = Math.min((self.currentPage() + 1) * pageSize, self.totalResults());
            return "Showing " + start + "-" + end + " of " + self.totalResults();
        });

        /**
         * Fill the default log file select in the settings dialog.
         *
         * @param {string[]} fileNames - Available log files.
         */
        self.updateSettingsDefaultLogFileDropdown = (fileNames) => {
            var select = $("#settings_plugin_logmonitor_default_log_file");
            if (!select.length) return;

            var current = getPluginSetting("default_log_file", "");

            select.empty();
            select.append(
                $('<option value="">' + gettext("Select log file...") + "</option>")
            );

            fileNames.forEach((name) => {
                select.append($("<option></option>").val(name).text(name));
            });

            if (current && fileNames.indexOf(current) !== -1) {
                select.val(current);
            }
        };

        /**
         * Fill the monitored logs select in the settings dialog, keeping the saved choice.
         *
         * @param {string[]} fileNames - Available log files.
         */
        self.updateSettingsAlertMonitoredLogsDropdown = (fileNames) => {
            var select = $("#settings_plugin_logmonitor_alerts_monitored_logs");
            if (!select.length) return;

            var current = getPluginSetting("alerts_monitored_logs", []);
            var selected = Array.isArray(current)
                ? current
                : typeof current === "string" && current
                  ? [current]
                  : [];

            select.empty();

            fileNames.forEach((name) => {
                var option = $("<option></option>").val(name).text(name);
                if (selected.indexOf(name) !== -1) {
                    option.prop("selected", true);
                }
                select.append(option);
            });
        };

        /**
         * Render the alert monitor status block in the settings dialog.
         *
         * @param {Object} data - Response of `GET /alerts/monitor/status`.
         * @param {string} [errorText] - Shown instead of the status when loading failed.
         */
        self.renderAlertMonitorStatus = (data, errorText) => {
            var target = $("#settings_plugin_logmonitor_alert_monitor_status");
            var badge = $("#settings_plugin_logmonitor_alert_monitor_status_badge");
            if (!target.length) return;

            /**
             * Build an escaped HTML list of log file names.
             *
             * @param {string[]} logs - Log file names.
             * @returns {string} HTML markup.
             */
            function renderLogList(logs) {
                if (!logs || logs.length === 0) {
                    return '<span class="muted">none</span>';
                }

                var items = logs.map((name) => {
                    return "<li>" + escapeHtml(name) + "</li>";
                });

                return (
                    '<ul class="logmonitor-monitor-status-list">' +
                    items.join("") +
                    "</ul>"
                );
            }

            if (errorText) {
                target.text("Failed to load status: " + errorText);
                if (badge.length) {
                    badge
                        .text("Error")
                        .removeClass("badge-success badge-warning badge-info")
                        .addClass("badge-important");
                }
                return;
            }

            var mode = (data && data.mode) || "unknown";
            var activeLogs = Array.isArray(data && data.active_logs)
                ? data.active_logs
                : [];

            if (badge.length) {
                if (activeLogs.length > 0) {
                    badge
                        .text("Active")
                        .removeClass("badge-warning badge-info badge-important")
                        .addClass("badge-success");
                } else {
                    badge
                        .text("Idle")
                        .removeClass("badge-success badge-info badge-important")
                        .addClass("badge-warning");
                }
            }

            target.html(
                '<div class="logmonitor-monitor-status-grid">' +
                    "<div><strong>Mode:</strong> " +
                    escapeHtml(mode) +
                    "</div>" +
                    "<div><strong>Active Logs (" +
                    activeLogs.length +
                    "):</strong>" +
                    renderLogList(activeLogs) +
                    "</div>" +
                    "</div>"
            );
        };

        /** Fetch the background alert monitor status and render it. */
        self.loadAlertMonitorStatus = function () {
            var target = $("#settings_plugin_logmonitor_alert_monitor_status");
            var badge = $("#settings_plugin_logmonitor_alert_monitor_status_badge");
            if (target.length) {
                target.text("Loading alert monitor status...");
            }
            if (badge.length) {
                badge
                    .text("Loading")
                    .removeClass("badge-success badge-warning badge-important")
                    .addClass("badge-info");
            }

            pluginAjax({
                url: pluginBaseUrl + "/alerts/monitor/status",
                method: "GET",
                dataType: "json"
            })
                .done((response) => {
                    self.renderAlertMonitorStatus(response);
                })
                .fail((xhr) => {
                    self.renderAlertMonitorStatus(
                        null,
                        (xhr && xhr.statusText) || "request failed"
                    );
                });
        };

        /**
         * Select the default log file, else keep the current choice, else OctoPrint's own
         * log, else the first file.
         *
         * @param {string[]} fileNames - Available log files.
         */
        function selectPreferredLogFile(fileNames) {
            if (!Array.isArray(fileNames) || fileNames.length === 0) return;

            var defaultFile = getPluginSetting("default_log_file", "");
            var currentSelection = self.selectedLogFile();

            if (defaultFile && fileNames.indexOf(defaultFile) !== -1) {
                setSelectedLogFile(defaultFile);
                return;
            }

            if (currentSelection && fileNames.indexOf(currentSelection) !== -1) {
                return;
            }

            setSelectedLogFile(
                fileNames.indexOf("octoprint.log") !== -1 ? "octoprint.log" : fileNames[0]
            );
        }

        /** OctoPrint callback: apply saved settings and load the log file list. */
        self.onBeforeBinding = function () {
            self.autoScroll(!!getPluginSetting("auto_scroll", true));
            // The Regex switch starts from the setting and follows it when it changes.
            self.useRegex(!!getPluginSetting("regex_search_enabled", false));
            var pluginSettings = getPluginSettings();
            if (pluginSettings && ko.isObservable(pluginSettings.regex_search_enabled)) {
                pluginSettings.regex_search_enabled.subscribe(function (value) {
                    self.useRegex(!!value);
                });
            }
            var defaultFile = getPluginSetting("default_log_file", "");
            if (defaultFile) {
                setSelectedLogFile(defaultFile);
            }
            self.loadAvailableFiles();
        };

        /** Fetch the log file list and update the tab and settings selects. */
        self.loadAvailableFiles = function () {
            pluginAjax({
                url: pluginBaseUrl + "/files",
                method: "GET",
                dataType: "json"
            })
                .done((response) => {
                    var rawFiles = Array.isArray(response && response.files)
                        ? response.files
                        : [];

                    var fileNames = rawFiles
                        .map((file) => {
                            return typeof file === "string" ? file : file && file.name;
                        })
                        .filter((name) => {
                            return typeof name === "string" && name.length > 0;
                        });

                    self.availableLogFiles(fileNames);
                    self.updateSettingsDefaultLogFileDropdown(fileNames);
                    self.updateSettingsAlertMonitoredLogsDropdown(fileNames);
                    selectPreferredLogFile(fileNames);
                })
                .fail((xhr) => {
                    self.debugLog("Failed to load log file list", {
                        status: xhr && xhr.status,
                        responseText: xhr && xhr.responseText,
                        url: pluginBaseUrl + "/files"
                    });
                    new PNotify({
                        title: "Log Monitor",
                        text: "Could not load available log files.",
                        type: "error"
                    });
                });
        };

        /**
         * OctoPrint callback: refresh the settings selects, wire the buttons and load
         * the alert monitor status.
         */
        self.onSettingsShown = function () {
            var files = self.availableLogFiles();
            if (files.length > 0) {
                self.updateSettingsDefaultLogFileDropdown(files);
                self.updateSettingsAlertMonitoredLogsDropdown(files);
            } else {
                self.loadAvailableFiles();
            }

            $("#settings_plugin_logmonitor_alert_monitor_refresh")
                .off("click.logmonitor")
                .on("click.logmonitor", function () {
                    self.loadAlertMonitorStatus();
                });

            $("#settings_plugin_logmonitor_debug_test_button")
                .off("click.logmonitor")
                .on("click.logmonitor", function () {
                    self.writeDebugTestEntries();
                });

            self.loadAlertMonitorStatus();
        };

        /** OctoPrint event: reload the alert monitor status after settings were saved. */
        self.onEventSettingsUpdated = function () {
            // Backend alert monitor gets restarted after settings save; refresh shown status.
            self.loadAlertMonitorStatus();
        };

        // Stream control
        /** Start or stop the live stream. */
        self.toggleStream = function () {
            if (self.isSwitchingStream()) return;

            if (self.isStreaming()) {
                self.stopStream();
            } else {
                self.startStream();
            }
        };

        /**
         * Start streaming a log file; the backend sends its last lines first.
         *
         * @param {string} [targetFile] - Log file; defaults to the selected file.
         * @param {Object} [options] - Stream options.
         * @param {boolean} [options.isAutoSwitch] - Clear the view first; set when the
         *     selection changes while streaming.
         */
        self.startStream = function (targetFile, options) {
            var opts = options || {};
            var streamFile = targetFile || self.selectedLogFile();
            if (!streamFile) {
                new PNotify({
                    title: "Log Monitor",
                    text: "Please select a log file first",
                    type: "error"
                });
                return;
            }

            if (self.isSwitchingStream()) return;
            self.isSwitchingStream(true);

            pluginAjax({
                url: pluginBaseUrl + "/stream/start",
                method: "POST",
                data: JSON.stringify({file: streamFile}),
                contentType: "application/json",
                dataType: "json"
            })
                .done((response) => {
                    if (opts.isAutoSwitch) {
                        lineBuffer.length = 0;
                        self.allLines([]);
                    }

                    self.isStreaming(true);
                    self.activeStreamFile((response && response.file) || streamFile);

                    if (!flushIntervalId) {
                        flushIntervalId = setInterval(flushLineBuffer, 1000);
                    }

                    // Show initial lines if available
                    if (response.initial_lines) {
                        response.initial_lines.forEach((line) => {
                            lineBuffer.push(line);
                        });
                    }
                })
                .fail(() => {
                    if (opts.isAutoSwitch) {
                        setSelectedLogFile(self.activeStreamFile() || "");
                    }
                    new PNotify({
                        title: "Stream Error",
                        text: "Failed to start streaming",
                        type: "error"
                    });
                })
                .always(() => {
                    self.isSwitchingStream(false);
                });
        };

        /** Stop the live stream and show the remaining buffered lines. */
        self.stopStream = function () {
            pluginAjax({
                url: pluginBaseUrl + "/stream/stop",
                method: "POST",
                contentType: "application/json",
                dataType: "json"
            })
                .done(() => {
                    clearInterval(flushIntervalId);
                    flushIntervalId = null;
                    flushLineBuffer();
                    self.isStreaming(false);
                    self.activeStreamFile("");
                })
                .fail(() => {
                    new PNotify({
                        title: "Stream Error",
                        text: "Failed to stop streaming",
                        type: "error"
                    });
                })
                .always(() => {
                    self.isSwitchingStream(false);
                });
        };

        /** Remove all lines from the live view. */
        self.clearDisplay = function () {
            lineBuffer.length = 0;
            self.allLines([]);
        };

        // Search functions
        self.searchButtonText = ko.pureComputed(() => {
            return self.isSearching() ? gettext("Searching...") : gettext("Search");
        });

        /**
         * Escape a value for use in HTML.
         *
         * @param {*} value - Value to escape; null and undefined become empty.
         * @returns {string} Escaped text.
         */
        function escapeHtml(value) {
            return String(value == null ? "" : value)
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#39;");
        }

        /**
         * Return text as HTML with the search matches wrapped in `mark` elements.
         *
         * @param {string} text - Log message.
         * @returns {string} Escaped HTML.
         */
        self.highlightSearchText = function (text) {
            var rawText = String(text == null ? "" : text);
            var query = String(self.searchQuery() || "");

            if (!query) {
                return escapeHtml(rawText);
            }

            try {
                if (query.length > 500) {
                    return escapeHtml(rawText);
                }
                var flags = self.caseSensitive() ? "g" : "gi";
                var safeQuery = self.useRegex()
                    ? query
                    : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                // The user's own search in their own browser: plain text is escaped
                // above and the length is capped, regex mode is meant to take a pattern.
                // eslint-disable-next-line security/detect-non-literal-regexp, security-node/non-literal-reg-expr
                var pattern = new RegExp(safeQuery, flags);

                var lastIndex = 0;
                var pieces = [];
                var match;

                while ((match = pattern.exec(rawText)) !== null) {
                    var matchedText = match[0];
                    if (!matchedText) {
                        pattern.lastIndex += 1;
                        continue;
                    }

                    pieces.push(escapeHtml(rawText.slice(lastIndex, match.index)));
                    pieces.push(
                        '<mark class="logmonitor-search-highlight">' +
                            escapeHtml(matchedText) +
                            "</mark>"
                    );
                    lastIndex = match.index + matchedText.length;
                }

                pieces.push(escapeHtml(rawText.slice(lastIndex)));
                return pieces.join("");
            } catch (_error) {
                return escapeHtml(rawText);
            }
        };

        /**
         * Search the selected log file with the current query, levels and page.
         *
         * @param {Object} [options] - Search options.
         * @param {boolean} [options.keepPage] - Stay on the current page instead of page 1.
         */
        self.performSearch = function (options) {
            var opts = options || {};
            var keepPage = !!opts.keepPage;

            if (!keepPage && self.currentPage() !== 0) {
                self.currentPage(0);
            }

            var levels = [];
            if (self.searchDebug()) levels.push("DEBUG");
            if (self.searchInfo()) levels.push("INFO");
            if (self.searchWarning()) levels.push("WARNING");
            if (self.searchError()) levels.push("ERROR");
            if (self.searchCritical()) levels.push("CRITICAL");
            if (self.searchUnknown()) levels.push("UNKNOWN");

            var now = Date.now();
            if (self.isSearching() || now - self.lastSearchAt < 300) {
                return;
            }
            self.lastSearchAt = now;

            var pageSize = self.settings.settings.plugins.logmonitor.search_page_size();
            var offset = self.currentPage() * pageSize;

            if (
                self.pendingSearchRequest &&
                typeof self.pendingSearchRequest.abort === "function"
            ) {
                self.pendingSearchRequest.abort();
            }

            self.isSearching(true);
            self.pendingSearchRequest = pluginAjax({
                url: pluginBaseUrl + "/search",
                method: "GET",
                dataType: "json",
                traditional: true,
                data: {
                    file: self.selectedLogFile(),
                    query: self.searchQuery(),
                    levels: levels,
                    offset: offset,
                    limit: pageSize,
                    case_sensitive: self.caseSensitive(),
                    use_regex: self.useRegex()
                }
            })
                .done((response) => {
                    self.searchResults(response.results);
                    self.totalResults(response.total);
                    self.hasSearched(true);
                    // An invalid or refused pattern comes back as an empty result with a reason.
                    if (response.error) {
                        new PNotify({
                            title: "Search Failed",
                            text: response.error,
                            type: "error"
                        });
                    }
                })
                .fail((error) => {
                    if (error && error.statusText === "abort") {
                        return;
                    }

                    var message = "Error performing search";
                    if (error && error.status === 429) {
                        message = "Too many search requests. Please wait a moment.";
                    } else if (error && error.responseJSON && error.responseJSON.error) {
                        message = error.responseJSON.error;
                    }

                    self.debugLog("Search failed", {
                        status: error && error.status,
                        responseText: error && error.responseText
                    });
                    new PNotify({
                        title: "Search Failed",
                        text: message,
                        type: "error"
                    });
                })
                .always(() => {
                    self.isSearching(false);
                    self.pendingSearchRequest = null;
                });
        };

        /** Show the previous page of search results. */
        self.previousPage = function () {
            if (self.canGoPrevious()) {
                self.currentPage(self.currentPage() - 1);
                self.performSearch({keepPage: true});
            }
        };

        /** Show the next page of search results. */
        self.nextPage = function () {
            if (self.canGoNext()) {
                self.currentPage(self.currentPage() + 1);
                self.performSearch({keepPage: true});
            }
        };

        // Alert functions
        /** Reset the alert counters on the server and in the badge. */
        self.resetAlerts = function () {
            pluginAjax({
                url: pluginBaseUrl + "/alerts/reset",
                method: "POST",
                contentType: "application/json",
                dataType: "json"
            }).done(() => {
                self.alertCounts({
                    DEBUG: 0,
                    INFO: 0,
                    WARNING: 0,
                    ERROR: 0,
                    CRITICAL: 0,
                    UNKNOWN: 0
                });
            });
        };

        // Export functions
        /**
         * Download the current search results as a file.
         *
         * @param {string} format - `csv` or `txt`.
         */
        self.exportResults = function (format) {
            if (self.searchResults().length === 0) {
                alert("No results to export");
                return;
            }

            var safeFormat = format === "txt" ? "txt" : "csv";

            pluginAjax({
                url: pluginBaseUrl + "/export",
                method: "POST",
                data: JSON.stringify({
                    results: self.searchResults(),
                    format: safeFormat
                }),
                contentType: "application/json",
                dataType: "text",
                success: (data) => {
                    var blob = new Blob([data], {type: "text/plain"});
                    var url = window.URL.createObjectURL(blob);
                    var link = document.createElement("a");
                    link.href = url;
                    link.download = "logmonitor_export." + safeFormat;
                    link.rel = "noopener";
                    link.click();
                    window.URL.revokeObjectURL(url);
                },
                error: () => {
                    alert("Failed to export results");
                }
            });
        };

        // Download log file
        //
        // Fetched as a blob rather than navigated to. window.location.assign()
        // used to be used here, but a non-file response (a JSON error body, or
        // a 500 raised while the file is being streamed) would then be treated
        // as a navigation: the browser left the page and OctoPrint reloaded
        // onto its first tab, losing the user's place with no error shown.
        /**
         * Download a log file; shows the server's error message on failure.
         *
         * @param {string} filename - Log file name.
         */
        self.downloadLogFile = function (filename) {
            if (!filename) {
                return;
            }

            var url = pluginBaseUrl + "/download/" + encodeURIComponent(filename);

            self.downloadInProgress(true);

            pluginAjax({
                url: url,
                method: "GET",
                xhrFields: {responseType: "blob"}
            })
                .done((blob) => {
                    var objectUrl = window.URL.createObjectURL(blob);
                    var link = document.createElement("a");
                    link.href = objectUrl;
                    link.download = filename;
                    link.rel = "noopener";
                    link.click();
                    window.URL.revokeObjectURL(objectUrl);
                })
                .fail((xhr) => {
                    // The endpoint reports failures as JSON, but with
                    // responseType "blob" the body arrives as a Blob and
                    // reading xhr.responseText throws. Parse the Blob
                    // instead, and notify once the text is available.
                    /**
                     * Show a sticky error notification for a failed log download.
                     *
                     * @param {string} [detail] - Error detail reported by the server, if
                     *     any.
                     * @returns {void}
                     */
                    var notify = function (detail) {
                        var base = gettext("Failed to download log file");
                        new PNotify({
                            title: "Log Monitor",
                            text: detail ? base + ": " + detail : base,
                            type: "error",
                            hide: false
                        });
                    };

                    var body = xhr && xhr.response;
                    if (body instanceof Blob) {
                        body.text()
                            .then((text) => {
                                var detail = "";
                                try {
                                    detail = JSON.parse(text).error || "";
                                } catch (e) {
                                    detail = "";
                                }
                                notify(detail);
                            })
                            .catch(() => notify(""));
                    } else {
                        notify("");
                    }
                })
                .always(() => {
                    self.downloadInProgress(false);
                });
        };

        /** Load the alert history, newest first. */
        self.loadAlertHistory = function () {
            pluginAjax({
                url: pluginBaseUrl + "/alert-history",
                method: "GET",
                dataType: "json"
            }).done((response) => {
                var history = Array.isArray(response && response.history)
                    ? response.history.slice().reverse()
                    : [];
                self.alertHistory(history);
            });
        };

        /** Clear the alert history after confirmation. */
        self.clearAlertHistory = function () {
            if (!confirm("Clear all alert history?")) return;

            pluginAjax({
                url: pluginBaseUrl + "/alert-history/clear",
                method: "POST",
                contentType: "application/json",
                dataType: "json"
            }).done(() => {
                self.alertHistory([]);
            });
        };

        /** OctoPrint callback: load the alert history. */
        self.onStartup = function () {
            // Load alert history
            self.loadAlertHistory();
        };

        /**
         * OctoPrint callback: bind navbar and sidebar visibility, follow selection
         * changes and start the stream when auto-start is enabled.
         */
        self.onAfterBinding = function () {
            bindVisibilityToSetting("show_navbar", self.showNavbar);
            bindVisibilityToSetting("show_sidebar", self.showSidebar);

            var pluginSettings = getPluginSettings();
            var defaultLogFileObs = pluginSettings && pluginSettings.default_log_file;
            if (typeof defaultLogFileObs === "function") {
                defaultLogFileObs.subscribe((newValue) => {
                    var files = self.availableLogFiles();
                    if (
                        !self.isStreaming() &&
                        typeof newValue === "string" &&
                        files.indexOf(newValue) !== -1
                    ) {
                        setSelectedLogFile(newValue);
                    }
                });
            }

            self.selectedLogFile.subscribe((newValue) => {
                if (suppressStreamSwitch) return;
                if (!self.isStreaming() || self.isSwitchingStream()) return;
                if (typeof newValue !== "string" || newValue.length === 0) return;
                if (newValue === self.activeStreamFile()) return;

                self.startStream(newValue, {isAutoSwitch: true});
            });

            if (self.settings.settings.plugins.logmonitor.auto_start_streaming()) {
                setSelectedLogFile(
                    getPluginSetting("default_log_file", "") || "octoprint.log"
                );
                setTimeout(() => {
                    self.startStream();
                }, 500);
            }
        };

        /**
         * Open the tab on the live stream and reset the alerts.
         *
         * @returns {boolean} Always false, so the link does not navigate.
         */
        self.openTab = function () {
            $('a[href="#tab_plugin_logmonitor"]').tab("show");
            self.activeSubtab("live");
            self.resetAlerts();
            return false;
        };

        /**
         * Open the tab on the alert history and reset the alerts.
         *
         * @returns {boolean} Always false, so the link does not navigate.
         */
        self.openHistoryTab = function () {
            $('a[href="#tab_plugin_logmonitor"]').tab("show");
            self.switchSubtab("history");
            self.resetAlerts();
            return false;
        };

        /**
         * OctoPrint callback: buffer pushed log lines and handle severity alerts.
         *
         * @param {string} plugin - Sending plugin's identifier.
         * @param {Object} data - Push message `log_line`, `log_lines` or `severity_alert`.
         */
        self.onDataUpdaterPluginMessage = function (plugin, data) {
            if (plugin !== "logmonitor") return;

            if (data.type === "log_line") {
                lineBuffer.push(data.data);
            } else if (data.type === "log_lines") {
                if (Array.isArray(data.data)) {
                    data.data.forEach((line) => {
                        lineBuffer.push(line);
                    });
                }
            } else if (data.type === "severity_alert") {
                self.handleAlert(data);
            }
        };

        /**
         * Update the counter of one severity and show a toast when enabled.
         *
         * @param {Object} alert - `severity_alert` push message.
         */
        self.handleAlert = function (alert) {
            var level = String((alert && alert.level) || "").toUpperCase();
            if (!level) {
                return;
            }

            var count = parseInt(alert && alert.count, 10);
            if (isNaN(count) || count < 0) {
                count = 0;
            }

            var next = Object.assign({}, self.alertCounts());
            if (!(level in next)) {
                next[level] = 0;
            }
            next[level] = count;
            self.alertCounts(next);

            // In-app OctoPrint-style toast notification (PNotify)
            if (alert.notification_enabled) {
                var notificationMessage = alert.message || "Severity: " + alert.level;
                var pnotifyType = "info";

                if (alert.level === "CRITICAL" || alert.level === "ERROR") {
                    pnotifyType = "error";
                } else if (alert.level === "WARNING") {
                    pnotifyType = "notice";
                }

                new PNotify({
                    title: "Log Monitor - " + alert.level,
                    text: notificationMessage,
                    type: pnotifyType
                });
            }
        };

        /** Scroll the live view to the newest line. */
        self.scrollToBottom = function () {
            var container = $(".logmonitor-output");
            if (container.length) {
                container.scrollTop(container[0].scrollHeight);
            }
        };
    }

    // Register ViewModel
    OCTOPRINT_VIEWMODELS.push({
        construct: LogmonitorViewModel,
        dependencies: ["settingsViewModel", "loginStateViewModel"],
        elements: [
            "#tab_plugin_logmonitor",
            "#navbar_plugin_logmonitor",
            "#sidebar_plugin_logmonitor_wrapper"
        ]
    });
});

// Tests for the preselected log file; run with `node --test tests/js/*.test.js`.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FILE = path.join(__dirname, "../../octoprint_logmonitor/static/js/logmonitor.js");

/** The few parts of Knockout the view model needs; computeds run on every read. */
const observable = (value) => {
    const access = (...args) => {
        if (args.length) value = args[0];
        return value;
    };
    access.subscribe = () => {};
    return access;
};
const computed = (read) => () => read();
const ko = {
    observable,
    observableArray: (items) => observable(items || []),
    computed,
    pureComputed: computed,
    isObservable: (value) => typeof value === "function"
};

/** Build the view model as OctoPrint does, `files` is the answer to every request. */
const build = (settings, files) => {
    const requests = [];
    const jQuery = (target) => (typeof target === "function" ? target() : {length: 0});
    jQuery.ajax = (request) => {
        requests.push(request);
        const reply = {
            done: (callback) => (callback({files}), reply),
            fail: () => reply,
            always: (callback) => (callback(), reply)
        };
        return reply;
    };
    const context = vm.createContext({
        $: jQuery,
        ko,
        OCTOPRINT_VIEWMODELS: [],
        gettext: (text) => text,
        setTimeout: (callback) => callback(),
        setInterval() {}
    });
    vm.runInContext(fs.readFileSync(FILE, "utf8"), context, {filename: FILE});
    const {construct: ViewModel} = context.OCTOPRINT_VIEWMODELS[0];
    const logmonitor = {auto_start_streaming: observable(false)};
    for (const key in settings) logmonitor[key] = observable(settings[key]);
    const model = new ViewModel([{settings: {plugins: {logmonitor}}}, {}]);
    model.onBeforeBinding();
    model.onAfterBinding();
    return {model, requests};
};
const selectedFile = (default_log_file, files) =>
    build({default_log_file}, files).model.selectedLogFile();

const FILES = ["auth.log", "octoprint.log", "serial.log"];

test("the default log file is preselected", () => {
    assert.equal(selectedFile("serial.log", FILES), "serial.log");
});

test("without a default log file OctoPrint's own log is preselected", () => {
    assert.equal(selectedFile("", FILES), "octoprint.log");
});

test("without OctoPrint's own log the first file is preselected", () => {
    assert.equal(selectedFile("", ["auth.log", "serial.log"]), "auth.log");
});

test("auto start streams OctoPrint's own log if there is no default", () => {
    const settings = {default_log_file: "", auto_start_streaming: true};
    const {requests} = build(settings, FILES);

    const started = requests.filter(({url}) => url.endsWith("/stream/start"));
    assert.deepEqual(
        started.map(({data}) => JSON.parse(data)),
        [{file: "octoprint.log"}]
    );
});

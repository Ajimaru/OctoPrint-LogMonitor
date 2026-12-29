"""The selects for a log file, one in the settings and two in the tab."""

import re
from pathlib import Path

import octoprint_logmonitor as plugin_module

TEMPLATES = Path(plugin_module.__file__).parent / "templates"


def test_the_choice_survives_until_the_log_files_are_known():
    """The options arrive later. Knockout would empty the choice or take the first."""
    html = "".join(path.read_text(encoding="utf-8") for path in TEMPLATES.iterdir())
    bindings = [
        binding
        for binding in re.findall(r'<select\b[^>]*data-bind="([^"]*)"', html)
        if re.match(r"value: (selectedLogFile|\S+\.default_log_file)\b", binding)
    ]

    assert len(bindings) == 3
    assert all("valueAllowUnset: true" in binding for binding in bindings)

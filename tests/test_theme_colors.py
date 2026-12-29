"""Log entries have to be readable on the light and the dark theme."""

import re
import unittest
from pathlib import Path

PACKAGE = Path(__file__).parent.parent / "octoprint_logmonitor"
STYLES = PACKAGE / "static/css/logmonitor.css"

LIGHT, DARK, TERMINAL = "#ffffff", "#222222", "#1e1e1e"


def luminance(color):
    """Relative luminance as defined by WCAG."""
    channels = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    red, green, blue = (
        c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels
    )
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast(first, second):
    """Contrast ratio as defined by WCAG."""
    low, high = sorted((luminance(first), luminance(second)))
    return (high + 0.05) / (low + 0.05)


def text_colors():
    """Yield selector and text colour of everything that belongs to a log entry."""
    styles = re.sub(r"/\*.*?\*/", "", STYLES.read_text(encoding="utf-8"), flags=re.S)
    parts = r"\.logmonitor-(timestamp|level|logger|message|search-col-logger)$"
    for selectors, declarations in re.findall(r"([^{}]+)\{([^{}]*)\}", styles):
        color = re.search(r"(?<![-\w])color:\s*([^;]+);", declarations)
        for selector in (s.strip() for s in selectors.split(",")):
            if color and re.search(parts, selector):
                yield selector, color[1]


class ThemeColorsTest(unittest.TestCase):
    """The live stream has its own dark background, all other lists have not."""

    def test_entries_are_readable_on_every_background(self):
        colors = list(text_colors())
        self.assertGreater(len(colors), 10)
        for selector, color in colors:
            if color == "inherit":
                continue
            terminal = selector.startswith(".logmonitor-output ")
            for background in (TERMINAL,) if terminal else (LIGHT, DARK):
                with self.subTest(selector=selector, background=background):
                    self.assertGreaterEqual(contrast(color, background), 3.9)


if __name__ == "__main__":
    unittest.main()

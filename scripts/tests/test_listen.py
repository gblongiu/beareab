"""Keep the hand-picked home page songs in sync with the published catalog."""

import json
import unittest
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


class Sampler(HTMLParser):
    def __init__(self):
        super().__init__()
        self.cuts = []
        self.covers = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "a" and "data-song" in values:
            self.cuts.append(values)
        if tag == "picture" and "data-cover" in values:
            self.covers.append(values["data-cover"])


class ListeningTests(unittest.TestCase):
    def test_sampler_links_quotes_and_covers(self):
        catalog = json.loads((ROOT / "music-catalog.json").read_text())
        lyrics = json.loads((ROOT / "music-lyrics.json").read_text())
        home = Sampler()
        home.feed((ROOT / "index.html").read_text())
        self.assertTrue(home.cuts)
        self.assertEqual([cut["data-song"] for cut in home.cuts], home.covers)
        self.assertEqual(len(home.covers), len(set(home.covers)))
        for cut in home.cuts:
            release = cut["data-release"]
            number = int(cut["data-number"])
            track = next(t for t in catalog[release]["tracks"] if t["number"] == number)
            self.assertEqual(cut["data-song"], track["title"].lower())
            self.assertEqual(cut["href"], f"/music/{release}/lyrics/{cut['data-song']}/")
            self.assertIn(cut["data-quote"], " ".join(lyrics[f"{release}:{number}"].split()))
            self.assertTrue(track["source"].startswith("https://"))

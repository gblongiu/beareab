"""Keep the home page and radio selections in sync with the published catalog."""

import hashlib
import json
import struct
import unittest
import wave
import zipfile
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


class Sampler(HTMLParser):
    def __init__(self):
        super().__init__()
        self.cuts = []
        self.picks = []
        self.radio = []
        self.files = {}

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "a" and "data-song" in values:
            self.cuts.append(values)
        if tag == "a" and "data-pick" in values:
            self.picks.append(values["data-pick"])
        if "data-radio" in values:
            self.radio.append(values["data-radio"])
        if tag == "a" and "data-press-asset" in values and "download" in values:
            self.files[values["data-press-asset"]] = ROOT / values["href"].lstrip("/")


class ListeningTests(unittest.TestCase):
    def test_release_tab_icons(self):
        releases = json.loads((ROOT / "music-release-metadata.json").read_text())
        for release, info in releases.items():
            with self.subTest(release=release):
                self.assertEqual(info["tabIcon"], f"/assets/tab-icons/{Path(info['artwork']).stem}.png")
                header = (ROOT / info["tabIcon"].lstrip("/")).read_bytes()[:24]
                self.assertEqual(header[:8], b"\x89PNG\r\n\x1a\n")
                self.assertEqual(struct.unpack(">II", header[16:24]), (64, 64))

    def test_streams_are_first_party_mp3s(self):
        catalog = json.loads((ROOT / "music-catalog.json").read_text())
        for album in catalog.values():
            for track in album["tracks"]:
                source = track["source"]
                self.assertRegex(source, r"^https://beareab\.com/assets/audio/[a-z0-9-]+\.mp3$")
                path = ROOT / source.removeprefix("https://beareab.com/")
                with path.open("rb") as stream:
                    header = stream.read(3)
                self.assertTrue(header == b"ID3" or header.startswith(b"\xff"), path)
                self.assertGreater(path.stat().st_size, 1024, path)

    def test_press_page_downloads(self):
        catalog = json.loads((ROOT / "music-catalog.json").read_text())
        press = Sampler()
        press.feed((ROOT / "press.html").read_text())
        self.assertEqual(len(press.radio), 3)
        self.assertEqual(len(set(press.radio)), len(press.radio))
        with zipfile.ZipFile(press.files["kit"]) as kit:
            self.assertIsNone(kit.testzip())
            for name in ("beareab.txt", "Lyrics.txt", "Images/Gabriel Long.jpg"):
                self.assertIn(name, kit.namelist())
            for key in press.radio:
                release, number = key.split(":")
                track = next(t for t in catalog[release]["tracks"] if t["number"] == int(number))
                title = track["title"]
                self.assertIn(f"MP3/beareab - {title}.mp3", kit.namelist())
                with wave.open(str(press.files[title.lower()])) as audio:
                    self.assertEqual(audio.getparams()[:3], (2, 2, 44100))
                    self.assertAlmostEqual(audio.getnframes() / audio.getframerate(),
                                           track["duration"], delta=1)

    def test_sampler_links_quotes_and_picks(self):
        catalog = json.loads((ROOT / "music-catalog.json").read_text())
        lyrics = json.loads((ROOT / "music-lyrics.json").read_text())
        home = Sampler()
        home.feed((ROOT / "index.html").read_text())
        self.assertTrue(home.cuts)
        self.assertEqual([cut["data-song"] for cut in home.cuts], home.picks)
        self.assertEqual(len(home.picks), len(set(home.picks)))
        for cut in home.cuts:
            release = cut["data-release"]
            number = int(cut["data-number"])
            track = next(t for t in catalog[release]["tracks"] if t["number"] == number)
            self.assertEqual(cut["data-song"], track["title"].lower())
            key = f"{release}:{number}"
            if key in lyrics:
                self.assertEqual(cut["href"], f"/music/{release}/lyrics/{cut['data-song']}/")
                self.assertIn(cut["data-quote"], " ".join(lyrics[key].split()))
            else:
                self.assertNotIn("data-quote", cut)
                self.assertEqual(cut["href"], f"/music/{release}/{cut['data-song']}/")
            self.assertTrue(track["source"].startswith("https://"))

    def test_waveforms_match_the_catalog(self):
        catalog = json.loads((ROOT / "music-catalog.json").read_text())
        waves = json.loads((ROOT / "waveforms.json").read_text())
        self.assertEqual(set(waves), {
            f"{release}:{track['number']}"
            for release, album in catalog.items()
            for track in album["tracks"]
        })
        for key, values in waves.items():
            self.assertEqual(len(values), 384, key)
            self.assertTrue(all(isinstance(n, int) and 0 <= n <= 100 for n in values), key)

    def test_downloads_and_bandcamp_on_every_release(self):
        metadata = json.loads((ROOT / "music-release-metadata.json").read_text())
        for release, info in metadata.items():
            html = (ROOT / "music" / release / "index.html").read_text()
            self.assertIn(f'href="{info["bandcamp"]}"', html)
            self.assertRegex(info["bandcamp"], r"^https://(beareab|ucygrx)\.bandcamp\.com/album/")
            for item in info["downloads"]:
                self.assertIn(f'href="{item["url"]}"', html)

    def test_local_downloads_match_release_checksums(self):
        origin = "https://beareab.com/"
        metadata = json.loads((ROOT / "music-release-metadata.json").read_text())
        for release, info in metadata.items():
            files = [ROOT / item["url"].removeprefix(origin) for item in info["downloads"]
                     if item["url"].startswith(origin)]
            if not files:
                continue
            with self.subTest(release=release):
                url = info["checksums"]
                self.assertTrue(url.startswith(origin))
                html = (ROOT / "music" / release / "index.html").read_text()
                self.assertIn(f'href="{url}"', html)
                checksums = (ROOT / url.removeprefix(origin)).read_text().splitlines()
                for path in files:
                    digest = hashlib.sha256(path.read_bytes()).hexdigest()
                    self.assertIn(f"{digest}  {path.name}", checksums)
                    with zipfile.ZipFile(path) as archive:
                        self.assertIsNone(archive.testzip())
                        self.assertTrue(any(name.endswith("/cover.jpg") for name in archive.namelist()))

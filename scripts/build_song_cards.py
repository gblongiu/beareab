#!/usr/bin/env python3
"""Render the song link previews offline with Python Playwright and Chromium.

Run python3 scripts/build_song_cards.py after changing track metadata, artwork
or waveforms. Commit the resulting JPEGs with the generated music pages.
"""

import json
import re
import shutil
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets/song-cards"
TEMPLATE = Path(__file__).with_name("song-card.html.in")
ORIGIN = "https://preview.test"


def serve_local(route):
    """Only the layout, cover images and site fonts are needed."""
    url = route.request.url
    if url == ORIGIN + "/":
        route.fulfill(content_type="text/html; charset=utf-8", body=TEMPLATE.read_text())
    elif url.startswith((ORIGIN + "/assets/fonts/", ORIGIN + "/assets/downloads/")):
        route.fulfill(path=ROOT / url.removeprefix(ORIGIN + "/"))
    else:
        route.abort()


def card_data(album, track, artwork, peaks):
    guide = track.get("guide", {})
    genres = (guide.get("primary", []) + guide.get("secondary", []))[:3]
    minutes, seconds = divmod(int(track["duration"] + 0.5), 60)
    duration = f"{minutes}:{seconds:02}"
    if minutes >= 60:
        duration = f"{minutes // 60}:{minutes % 60:02}:{seconds:02}"

    release = album["title"] if len(album["tracks"]) > 1 else ""
    prefix = album["artist"] + " / "
    if release.startswith(prefix):
        release = release.removeprefix(prefix) + " split"

    return {
        "title": track["title"],
        "artist": album["artist"],
        "release": release,
        "artwork": artwork,
        "duration": duration,
        "genres": genres,
        # Keep the peaks legible when a chat app scales down the preview.
        "bars": [max(peaks[i:i + 6]) for i in range(0, len(peaks), 6)],
    }


def main():
    albums = json.loads((ROOT / "music-catalog.json").read_text())
    metadata = json.loads((ROOT / "music-release-metadata.json").read_text())
    waves = json.loads((ROOT / "waveforms.json").read_text())
    OUTPUT.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page(viewport={"width": 1200, "height": 630}, offline=True)
        page.route("**/*", serve_local)
        page.goto(ORIGIN)
        for rid, album in albums.items():
            cover = metadata[rid]["artwork"]
            for track in album["tracks"]:
                slug = re.sub(r"[^a-z0-9]+", "-", track["title"].lower()).strip("-")
                path = OUTPUT / f"{rid}-{slug}.jpg"
                peaks = waves[f"{rid}:{track['number']}"]
                page.evaluate("renderCard", card_data(album, track, cover, peaks))
                page.screenshot(path=path, type="jpeg", quality=90)
        browser.close()


if __name__ == "__main__":
    main()

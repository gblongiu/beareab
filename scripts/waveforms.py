"""Build 384 display samples per track from local MP3s with FFmpeg.

Input files can use either the catalog source basename or the lowercased
song title with an .mp3 extension. No audio is written into the website.
"""
import argparse
import array
import concurrent.futures
import json
import math
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
BINS = 384


def envelope(path, seconds):
    pcm = array.array("h")
    pcm.frombytes(subprocess.check_output([
        "ffmpeg", "-loglevel", "error", "-i", str(path), "-map", "0:a:0",
        "-ac", "1", "-ar", "4000", "-f", "s16le", "-"
    ]))
    if sys.byteorder != "little":
        pcm.byteswap()
    if abs(len(pcm) / 4000 - seconds) > 1:
        raise ValueError(f"Unexpected audio length for {path.name}")
    width = max(1, len(pcm) // BINS)
    power = []
    for i in range(BINS):
        samples = pcm[i * width:(i + 1) * width]
        power.append(math.sqrt(sum(x * x for x in samples) / len(samples)))
    ceiling = max(power) or 1
    return [round(100 * (x / ceiling) ** 1.45) for x in power]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    catalog = json.loads((ROOT / "music-catalog.json").read_text())
    items = []
    for release, album in catalog.items():
        for track in album["tracks"]:
            path = args.directory / Path(urlparse(track["source"]).path).name
            if not path.exists():
                path = args.directory / (track["title"].lower() + ".mp3")
            if not path.is_file():
                raise FileNotFoundError(path)
            items.append((f"{release}:{track['number']}", path, track["duration"]))
    with concurrent.futures.ProcessPoolExecutor(max_workers=3) as workers:
        jobs = {key: workers.submit(envelope, path, seconds) for key, path, seconds in items}
        output = {key: job.result() for key, job in jobs.items()}
    (ROOT / "waveforms.json").write_text(json.dumps(output, separators=(",", ":")) + "\n")
    print(f"Rendered waveforms for {len(output)} tracks")


if __name__ == "__main__":
    main()

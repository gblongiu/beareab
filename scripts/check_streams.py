"""Optional live check for the player after deploying the static site."""

import concurrent.futures
import json
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://beareab.com"


def check(url):
    path = urlsplit(url).path
    if not url.startswith(f"{ORIGIN}/assets/audio/") or ".." in path.split("/"):
        raise ValueError("expected a first-party audio file")
    file = ROOT / path.lstrip("/")
    size = file.stat().st_size
    # Probe a two-byte request and a seek halfway through, without fetching
    # the entire track. Compare the data with the approved local recording.
    with file.open("rb") as audio:
        for start, length in ((0, 2), (size // 2, 128)):
            end = start + length - 1
            req = Request(url, headers={"Range": f"bytes={start}-{end}"})
            with urlopen(req, timeout=20) as response:
                headers = response.headers
                if response.geturl() != url:
                    raise ValueError("redirected to another URL")
                if headers.get_content_type() not in {"audio/mpeg", "audio/mp3"}:
                    raise ValueError(f"unexpected type {headers.get_content_type()}")
                if headers.get_content_disposition() == "attachment":
                    raise ValueError("served as a file attachment")
                expected = f"bytes {start}-{end}/{size}"
                if response.status != 206 or headers.get("Content-Range") != expected:
                    raise ValueError(f"expected HTTP 206 with range {expected}")
                audio.seek(start)
                if response.read(length + 1) != audio.read(length):
                    raise ValueError(f"audio differs at offset {start}")


def main():
    catalog = json.loads((ROOT / "music-catalog.json").read_text())
    urls = [t["source"] for album in catalog.values() for t in album["tracks"]]
    failed = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {pool.submit(check, url): url for url in urls}
        for job in concurrent.futures.as_completed(jobs):
            if error := job.exception():
                failed += 1
                print(f"{jobs[job]}  {error}")
    print(f"{len(urls) - failed} of {len(urls)} live tracks passed both range checks")
    return int(bool(failed))


if __name__ == "__main__":
    raise SystemExit(main())

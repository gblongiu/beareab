"""Offline GA4 player tests. Run with Python Playwright and Chromium installed."""

import json
import shutil
import unittest
from pathlib import Path
from urllib.parse import urlsplit

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None


ROOT = Path(__file__).resolve().parents[2]
KEY = "beareab-analytics-consent-v1"
# HTMLMediaElement.played is a normalized set of disjoint intervals. Loading
# a fresh resource clears it. Pausing, resuming and seeking do not.
MEDIA = """
const proto = HTMLMediaElement.prototype
let paused = true, ended = false, error = null, ranges = [], time = 0
const emit = name => document.querySelector('audio').dispatchEvent(new Event(name))
function resetMedia() {
  paused = true; ended = false; error = null; ranges = []; time = 0
}
Object.defineProperties(proto, {
  src: {set: resetMedia},
  paused: {get: () => paused},
  ended: {get: () => ended},
  error: {get: () => error},
  duration: {get: () => 100},
  readyState: {get: () => 4},
  currentTime: {get: () => time, set: value => {time = value; ended = false}},
  played: {get: () => ({
    length: ranges.length, start: i => ranges[i][0], end: i => ranges[i][1]
  })}
})
proto.load = resetMedia
proto.play = async function() {
  if (window.blockPlay) throw new DOMException("blocked", "NotAllowedError")
  paused = false; ended = false; emit("play"); emit("playing")
}
proto.pause = function() { paused = true; emit("pause") }
window.hear = (...parts) => {ranges = parts; time = parts.at(-1)[1]; emit("timeupdate")}
window.end = () => {paused = true; ended = true; time = 100; emit("ended")}
window.fail = () => {paused = true; error = {code:2}; emit("error")}
window.exitPage = persisted => dispatchEvent(new PageTransitionEvent("pagehide", {persisted}))
window.tap = selector => document.querySelector(selector).click()
window.commands = type => (window.dataLayer || []).filter(c => c[0] === type).map(c => [c[1], c[2]])
document.addEventListener("click", e => {
  if (e.target.closest("a[download], a.format-option")) e.preventDefault()
}, true)
"""


@unittest.skipUnless(sync_playwright, "optional Playwright browser tests")
class AnalyticsBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        engine = sync_playwright().start()
        cls.addClassCleanup(engine.stop)
        binary = shutil.which("chromium") or engine.chromium.executable_path
        if not Path(binary).is_file():
            raise unittest.SkipTest("Chromium is unavailable")
        cls.browser = engine.chromium.launch(executable_path=binary)
        cls.addClassCleanup(cls.browser.close)

    def open(self, path="/press.html", consent="granted", signal=None):
        page = self.browser.new_page(viewport={"width": 360, "height": 780})
        self.addCleanup(page.close)
        page.set_default_timeout(4000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.addCleanup(self.assertEqual, errors, [])

        def serve(route):
            url = urlsplit(route.request.url)
            source = ROOT / url.path.lstrip("/")
            if source.is_dir():
                source /= "index.html"
            if url.hostname == "beareab.test" and source.suffix in {".js", ".html", ".css", ".json", ".woff2", ".jpg", ".png", ".ico"}:
                route.fulfill(path=source)
            else:
                # Never load Google tags, send live events or fetch any audio.
                route.abort()

        page.route("**/*", serve)
        init = MEDIA
        if consent:
            init += f'localStorage.setItem("{KEY}", "{consent}");'
        if signal:
            value = "true" if signal == "globalPrivacyControl" else '"1"'
            init += f'Object.defineProperty(navigator, "{signal}", {{value:{value}}});'
        page.add_init_script(init)
        page.goto("https://beareab.test" + path)
        page.wait_for_selector(".now-bar", state="attached")
        return page

    def test_brb_favicon_stays_on_playback_skips_and_navigation(self):
        p = self.open("/")
        icons = p.locator('head link[rel~="icon"]')

        def sources():
            return icons.evaluate_all("links => links.map(link => link.getAttribute('href'))")

        defaults = sources()
        self.assertEqual([urlsplit(url).path for url in defaults],
                         ["/favicon.ico", "/favicon-32x32.png", "/favicon-16x16.png"])
        play = p.locator("[data-home-player] [data-toggle='considerate:1']")
        play.click()
        self.assertEqual(sources(), defaults)
        if p.evaluate("'mediaSession' in navigator && !!window.MediaMetadata"):
            self.assertEqual(urlsplit(p.evaluate("navigator.mediaSession.metadata.artwork[0].src")).path,
                             "/assets/downloads/beareab-considerate.jpg")
        play.click()
        self.assertEqual(sources(), defaults)
        play.click()
        skips = p.locator("[data-home-player] .skip")
        skips.last.click()
        self.assertEqual(p.title(), "Love — beareab")
        self.assertEqual(sources(), defaults)
        skips.first.click()
        self.assertEqual(p.title(), "Considerate — beareab")
        self.assertEqual(sources(), defaults)
        p.evaluate("tap('.nav-list a[href=\"/about.html\"]')")
        p.wait_for_selector("main .about-layout, main.about-layout")
        self.assertEqual(sources(), defaults)
        p.evaluate("end()")
        self.assertEqual(p.locator(".now-bar .bar-info strong").inner_text(), "Love")
        self.assertEqual(sources(), defaults)
        p.locator(".close-bar").click()
        self.assertEqual(sources(), defaults)
        self.assertEqual(p.locator('link[rel=apple-touch-icon]').get_attribute("href"), "/apple-touch-icon.png")

    def test_brb_favicon_stays_on_single_end_or_error(self):
        p = self.open("/music/considerate/considerate/")
        icon = p.locator("head link[rel=icon]")
        default = icon.get_attribute("href")
        self.assertEqual(urlsplit(default).path, "/favicon.ico")
        title = p.title()
        for event in ("end()", "fail()"):
            p.locator("main .transport [data-toggle='considerate:1']").click()
            self.assertEqual(icon.get_attribute("href"), default)
            self.assertEqual(p.title(), "Considerate — beareab")
            p.evaluate(event)
            self.assertEqual(icon.get_attribute("href"), default)
            self.assertEqual(p.title(), title)

    def test_home_cover_and_wave_have_room_with_both_skips(self):
        p = self.open("/")
        home = p.locator("[data-home-player]")
        p.evaluate("document.fonts.ready")
        for width, min_cover, min_wave in [(320, 72, 130), (390, 76, 190), (1366, 110, 440)]:
            with self.subTest(width=width):
                p.set_viewport_size({"width": width, "height": 768})
                self.assertEqual(home.locator(".skip:visible").count(), 2)
                cover = home.locator(".mini-cover img").bounding_box()
                self.assertAlmostEqual(cover["width"], cover["height"], delta=1)
                self.assertGreaterEqual(cover["width"], min_cover)
                self.assertGreaterEqual(home.locator(".wave").bounding_box()["width"], min_wave)
                self.assertLessEqual(p.evaluate("document.documentElement.scrollWidth"), width)

    def test_mobile_lyrics_preserve_written_lines_and_stanzas(self):
        lyrics = json.loads((ROOT / "music-lyrics.json").read_text())
        p = self.open("/music.html")
        for key, words in lyrics.items():
            release, number = key.split(":")
            p.evaluate("hash => { location.hash = hash }", f"{release}-track-{number}")
            p.wait_for_selector(f'.console [data-toggle="{key}"]')
            p.locator(".record-info .record-links button", has_text="Lyrics").click()
            for mode in ("popup", "page"):
                if mode == "page":
                    p.locator("dialog .song-lyrics .more").click()
                    p.wait_for_selector("article.song-lyrics")
                p.wait_for_function("document.querySelector('.song-lyrics')?.style.getPropertyValue('--lyric-fit')")
                for width in (320, 390):
                    with self.subTest(song=key, view=mode, width=width):
                        p.set_viewport_size({"width": width, "height": 844})
                        verses = p.locator(".song-lyrics p:not(.eyebrow,.lyrics-credit)")
                        self.assertEqual(verses.all_inner_texts(), words.split("\n\n"))
                        sizes = verses.evaluate_all("""nodes => nodes.map(p => [
                          Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)),
                          p.scrollWidth - p.clientWidth
                        ])""")
                        self.assertEqual(sizes, [[len(v.splitlines()), 0] for v in words.split("\n\n")])
            p.go_back()
            p.wait_for_selector(".console .round-play")

    def test_single_card_keeps_skip_controls_on_music_and_home(self):
        p = self.open("/music.html")
        p.set_viewport_size({"width": 1280, "height": 900})
        p.locator("#considerate-download .card-play").click()
        skips = p.locator(".console .skip")
        self.assertEqual(skips.count(), 2)
        self.assertEqual(p.locator(".now-bar .skip").count(), 2)
        skips.last.click()
        self.assertEqual(self.playback_starts(p)[-1], ["Spectacle", "manual"])
        skips.first.click()
        self.assertEqual(self.playback_starts(p)[-1], ["Considerate", "manual"])

        p.locator("#considerate-download .card-play").click()  # pause
        p.locator("#considerate-download .card-play").click()  # solo again
        p.locator(".next-release").click()
        p.locator(".previous-release").click()
        self.assertEqual(skips.count(), 2)
        p.locator(".site-header .brand").click()
        p.wait_for_selector("[data-home-player] .transport")
        home_skips = p.locator("[data-home-player] .skip")
        self.assertEqual(home_skips.count(), 2)
        p.evaluate("end()")
        self.assertTrue(p.evaluate("document.querySelector('audio').paused"))
        self.assertEqual(home_skips.count(), 2)
        home_skips.last.click()
        self.assertEqual(self.playback_starts(p)[-1], ["Love", "manual"])

    def test_single_page_skips_continue_from_the_current_song(self):
        p = self.open("/music/considerate/")
        p.locator(".console .round-play").click()
        skips = p.locator(".console .skip")
        skips.last.click()
        skips.last.click()
        skips.first.click()
        self.assertEqual([name for name, _ in self.playback_starts(p)],
                         ["Considerate", "Spectacle", "Projection", "Spectacle"])

    def test_previous_on_release_after_repeated_autoplay(self):
        p = self.open("/music.html")
        p.locator(".console .round-play").click()
        p.evaluate("hear([0,100]); end()")
        # Open the single while its successor plays. The first Previous
        # rebuilds the release controls with the full catalog queue.
        p.locator("#considerate-download a.cover").click()
        previous = p.locator("[data-release-hero] .skip").first
        for cycle in range(3):
            if cycle:
                p.evaluate("hear([0,100]); end()")
            self.assertEqual(p.title(), "Spectacle — beareab")
            previous.click()
            self.assertEqual(p.title(), "Considerate — beareab")
            self.assertEqual(p.evaluate("document.querySelector('audio').currentTime"), 0)
        self.assertEqual(self.playback_starts(p), [["Considerate", "manual"]] +
                         [["Spectacle", "autoplay"], ["Considerate", "manual"]] * 3)

    def test_single_release_stops_and_manual_skips_return_to_it(self):
        for width in (390, 1366):
            with self.subTest(width=width):
                p = self.open("/music/considerate/")
                p.set_viewport_size({"width": width, "height": 844})
                hero = p.locator("[data-release-hero] .console")
                hero.locator(".round-play").click()
                for _ in range(3):
                    p.evaluate("hear([0,100]); end()")
                    self.assertTrue(p.evaluate("document.querySelector('audio').ended"))
                    hero.locator(".skip").last.click()
                    self.assertEqual(p.title(), "Spectacle — beareab")
                    hero.locator(".skip").first.click()
                    self.assertEqual(p.title(), "Considerate — beareab")
                    self.assertEqual(p.evaluate("document.querySelector('audio').currentTime"), 0)
                self.assertEqual(self.playback_starts(p), [["Considerate", "manual"]] +
                                 [["Spectacle", "manual"], ["Considerate", "manual"]] * 3)

    def test_release_previous_follows_spectacle_even_after_the_queue_changes(self):
        for width in (390, 1366):
            with self.subTest(width=width):
                p = self.open("/music.html")
                p.set_viewport_size({"width": width, "height": 844})
                p.locator(".console .round-play").click()
                p.locator("[data-catalog-player] .art-slot").click()
                previous = p.locator("[data-release-hero] .console .skip").first
                previous.wait_for()
                p.evaluate("hear([0,100]); end()")
                # Resuming from Spectacle's own player gives it a one-song queue.
                p.locator(".now-bar .bar-info").click()
                play = p.locator("[data-track-player] .round-play")
                play.click()
                play.click()
                p.go_back()
                previous.wait_for()
                self.assertEqual(p.title(), "Spectacle — beareab")
                previous.click()
                self.assertEqual(p.title(), "Considerate — beareab")
                p.locator("[data-release-hero] .console .skip").last.click()
                self.assertEqual(p.title(), "Spectacle — beareab")
                previous.click()
                self.assertEqual(p.title(), "Considerate — beareab")

    def test_previous_at_start_replays_without_wrapping_to_last_track(self):
        p = self.open("/music/considerate/considerate/")
        p.locator("main .transport .round-play").click()
        previous = p.locator("main .transport .skip").first
        for event in ("hear([0,12])", "end()", "end()"):
            p.evaluate(event)
            previous.click()
            self.assertEqual(p.title(), "Considerate — beareab")
            self.assertEqual(p.evaluate("document.querySelector('audio').currentTime"), 0)
            self.assertFalse(p.evaluate("document.querySelector('audio').paused"))
        self.assertEqual(self.playback_starts(p), [["Considerate", "manual"]] * 3)

    def test_previous_on_song_and_lyrics_preserves_home_queue(self):
        p = self.open("/")
        p.locator("[data-home-player] .round-play").click()
        p.locator(".home-title").click()
        for player in ("[data-track-player]", "[data-lyric-player]"):
            if player == "[data-lyric-player]":
                p.locator("main .words-link").click()
            previous = p.locator(player + " .skip").first
            previous.wait_for()
            for _ in range(2):
                p.evaluate("hear([0,100]); end()")
                self.assertEqual(p.title(), "Love — beareab")
                previous.click()
                self.assertEqual(p.title(), "Considerate — beareab")

    def test_tab_title_tracks_playback_and_restores_current_page(self):
        p = self.open("/")
        p.locator("[data-home-player] [data-toggle='considerate:1']").click()
        self.assertEqual(p.title(), "Considerate — beareab")
        p.locator(".home-title").click()
        p.wait_for_selector("[data-track-player] .skip")
        p.locator("[data-track-player] .skip").last.click()
        self.assertEqual(p.title(), "Love — beareab")
        p.evaluate("tap('.nav-list a[href=\"/about.html\"]')")
        p.wait_for_selector("main .about-layout, main.about-layout")
        self.assertEqual(p.title(), "Love — beareab")
        p.locator(".now-bar .skip").first.click()
        self.assertEqual(p.title(), "Considerate — beareab")
        p.locator(".close-bar").click()
        self.assertEqual(p.title(), self.open("/about.html").title())

    def test_coverage_boundaries_stop_seek_replay_and_exit(self):
        p = self.open()
        p.evaluate("""() => {
          const play = () => tap('main [data-toggle="psion:1"]')
          play(); hear([0,5],[95,100]); end()
          play(); tap('.close-bar')
          play(); hear([0,30]); play(); play(); hear([0,30])
          exitPage(true)
        }""")
        self.assertEqual(p.evaluate("commands('event').map(e=>e[0])"), [
            "audio_start", "audio_complete", "audio_partial",
            "audio_start", "audio_skip", "audio_start", "audio_engaged"
        ])
        p.evaluate("""() => {
          hear([0,40],[50,100]); exitPage(false); exitPage(false)
        }""")
        events = p.evaluate("commands('event')")
        self.assertEqual([name for name, _ in events[6:]], ["audio_engaged", "audio_full"])
        for name, fields in events:
            self.assertEqual(fields["track_id"], "psion:1")
            self.assertEqual(fields["release_id"], "psion")
            self.assertEqual(fields["playback_origin"], "manual")
            self.assertNotIn("user_id", fields)

    def test_switch_autoplay_resume_and_manual_replay(self):
        p = self.open("/music/eyesplice-split/")
        p.evaluate("""() => {
          tap('main [data-toggle="eyesplice-split:1"]')
          hear([0,89.99]); end()
          const next = () => tap('main [data-toggle="eyesplice-split:3"]')
          next(); next(); hear([0,9.99])
          tap('main [data-toggle="eyesplice-split:1"]')
          hear([0,100]); end(); hear([0,100]); end(); end()
          next(); hear([0,3]); tap('.close-bar')
        }""")
        outcomes = p.evaluate("""commands('event')
          .filter(([n])=>['audio_full','audio_partial','audio_skip'].includes(n))
          .map(([n,p])=>[n,p.track_number,p.playback_origin])""")
        self.assertEqual(outcomes, [
            ["audio_partial", 1, "manual"], ["audio_skip", 3, "autoplay"],
            ["audio_full", 1, "manual"], ["audio_full", 3, "autoplay"],
            ["audio_skip", 3, "manual"]
        ])

    def test_same_song_cues_share_one_listen(self):
        p = self.open("/music/genres/electronic/")
        p.locator("#temptation .round-play").click()
        cue = p.locator("#temptation button.cue")
        cue.click()
        self.assertGreater(p.evaluate("document.querySelector('audio').currentTime"), 0)
        cue.click()
        self.assertEqual(p.evaluate("commands('event').map(e=>e[0])"), ["audio_start"])
        self.assertEqual(self.playback_starts(p), [["Temptation", "manual"]])
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))

    def assert_no_guide_filters(self, page):
        self.assertEqual(page.locator(
            "main .guide-filters, main .guide-options, main #tag-search, "
            "main input[type=checkbox], main .guide-reset, main .guide-like, "
            "main a[href*='/music/genres/?']"
        ).count(), 0)

    def playback_starts(self, page):
        return page.evaluate("""commands('event').filter(([name]) => name === 'audio_start')
            .map(([,p]) => [p.track_title, p.playback_origin])""")

    def test_psion_release_genres_and_disc_survive_track_change(self):
        p = self.open("/music/psion/")
        p.emulate_media(reduced_motion="reduce")
        hero = p.locator("[data-release-hero]")
        genres = ["Post-hardcore", "Screamo", "Emo", "Noise rock", "Math rock", "Black metal"]
        for title in ("Projection", "Channel"):
            if title == "Channel":
                p.locator("article.guide-song button[data-toggle='psion:3']").click()
            self.assertEqual(hero.locator(".playing-title strong").inner_text(), title)
            self.assertEqual(hero.locator(".disc").is_visible(), title == "Channel")
            links = hero.locator(".player-genres a")
            self.assertEqual(links.all_text_contents(), genres)
            self.assertEqual(links.evaluate_all("links => links.map(a => a.pathname)"), [
                f"/music/genres/{genre.lower().replace(' ', '-')}/" for genre in genres
            ])
        p.evaluate("tap('main [data-toggle=\"psion:3\"]')")
        self.assertTrue(hero.locator(".disc").is_visible())
        p.evaluate("tap('main [data-toggle=\"psion:3\"]'); end()")
        self.assertFalse(hero.locator(".disc").is_visible())

    def test_home_instrumental_buttons_and_five_song_queue(self):
        p = self.open("/")
        section = p.locator("section#instrumentals")
        p.evaluate("document.fonts.ready")
        for width in (1440, 1101, 761, 390, 320):
            with self.subTest(width=width):
                p.set_viewport_size({"width": width, "height": 800})
                self.assertTrue(section.evaluate("""section => {
                    const title = section.querySelector("h3 a")
                    const bounds = title.getBoundingClientRect()
                    const list = section.querySelector("ol").getBoundingClientRect()
                    const end = bounds.bottom < list.top ? list.right : list.left
                    return title.getClientRects().length === 1 && bounds.right <= end
                }"""))
        buttons = section.locator("button[data-toggle]")
        self.assertEqual(buttons.evaluate_all("items => items.map(b => b.dataset.toggle)"),
                         [f"solace:{i}" for i in range(6, 11)])
        titles = ["Figment", "Obstruct", "Prudent", "Mistake", "Hubris"]
        for button in buttons.all():
            button.click()
        manual = [[title, "manual"] for title in titles]
        self.assertEqual(self.playback_starts(p), manual)
        section.locator("button[data-play-instrumentals]").click()
        # End the final track too, so an accidental advance to Desolate fails.
        p.evaluate("for (let i = 0; i < 5; i++) { hear([0,100]); end() }")
        self.assertEqual(self.playback_starts(p), manual + [
            [title, "manual" if i == 0 else "autoplay"] for i, title in enumerate(titles)
        ])

    def test_home_picks_link_to_genres_without_song_notes(self):
        p = self.open("/")
        picks = p.locator("[data-home-record] .record-caption")
        self.assertGreater(picks.count(), 0)
        self.assertEqual(picks.locator("p").count(), 0)
        self.assertEqual(picks.get_by_text("Song notes", exact=True).count(), 0)
        for pick in picks.all():
            self.assertTrue(pick.locator(".pick-guide a[href^='/music/genres/']").first.is_visible())

    def assert_song_details(self, page):
        cards = page.locator("article.guide-song")
        self.assertGreater(cards.count(), 0)
        self.assertEqual(cards.locator(".timecode, .guide-reading").count(), 0)
        for card in cards.all():
            toggle = card.locator(".song-toggle")
            if toggle.is_visible() and toggle.get_attribute("aria-expanded") == "false":
                self.assertFalse(card.locator(".guide-terms").is_visible())
                self.assertFalse(card.locator("button.cue").is_visible())
                toggle.click()
                self.assertEqual(toggle.get_attribute("aria-expanded"), "true")
            terms = card.locator(".guide-terms")
            for role in ("primary", "secondary", "additional", "descriptors"):
                kind = "moods" if role == "descriptors" else "genres"
                self.assertTrue(terms.locator(f".{role} a[href^='/music/{kind}/']").first.is_visible(), role)
            for selector in ("button.cue", "button.related-link", ".track-download[download]"):
                self.assertTrue(card.locator(selector).is_visible(), selector)

    def test_album_cue_and_queue(self):
        p = self.open("/music/psion/")
        self.assert_no_guide_filters(p)
        self.assert_song_details(p)
        self.assertEqual(p.locator("article.guide-song").evaluate_all(
            "cards => cards.map(card => card.dataset.key)"
        ), ["psion:1", "psion:2", "psion:3"])
        projection = p.locator("article.guide-song[data-key='psion:1']")
        self.assertEqual(projection.get_attribute("id"), "psion-track-1")
        self.assertTrue(projection.locator(".track-download").is_visible())
        projection.locator("button.cue").click()
        self.assertGreater(p.evaluate("document.querySelector('audio').currentTime"), 0)
        p.evaluate("hear([32,100]); end(); hear([0,100]); end(); hear([0,100]); end()")
        self.assertEqual(self.playback_starts(p), [
            ["Projection", "manual"], ["Shadow", "autoplay"], ["Channel", "autoplay"]
        ])

    def test_shared_song_has_its_own_preview_and_player(self):
        p = self.open("/music/solace/#solace-track-8")
        p.evaluate("""() => {
          Object.defineProperty(navigator, 'clipboard', {
            value: {writeText: url => window.copiedSong = url}
          })
        }""")
        p.locator("#solace-track-8 .copy-link").click()
        self.assertEqual(p.evaluate("window.copiedSong"), "https://beareab.test/music/solace/prudent/")
        p.goto(p.evaluate("window.copiedSong"))
        play = p.locator("main .transport [data-toggle='solace:8']")
        play.wait_for()
        self.assertEqual(p.locator("h1").inner_text(), "Prudent")
        self.assertEqual(p.locator("meta[property='og:title']").get_attribute("content"),
                         "Prudent by beareab — Post-rock · Trip hop · Indie rock")
        self.assertEqual(p.locator("main .words-link").count(), 0)
        self.assertEqual(self.playback_starts(p), [])
        play.click()
        self.assertEqual(self.playback_starts(p), [["Prudent", "manual"]])
        p.locator("main .byline a").click()
        p.wait_for_selector("main.release-page .transport [data-toggle='solace:8']")
        self.assertEqual(p.locator("meta[property='og:type']").get_attribute("content"), "music.album")
        p.go_back()
        play.wait_for()
        self.assertEqual(p.locator("meta[property='og:type']").get_attribute("content"), "music.song")
        self.assertEqual(play.get_attribute("aria-label"), "Pause Prudent")
        self.assertEqual(p.locator(".catalog-feature.spinning").count(), 1)
        p.locator(".related-link").click()
        p.locator(".related-songs a[href^='/music/solace/']").first.click()
        p.wait_for_selector("main.track-page:not([data-track='8']) .transport")
        self.assertEqual(p.locator(".catalog-feature.has-playback").count(), 0)
        self.assertTrue(p.locator(".now-bar [data-toggle='solace:8']").is_visible())
        self.assertEqual(self.playback_starts(p), [["Prudent", "manual"]])

    def test_album_to_genre_playlist_and_back(self):
        p = self.open("/music/psion/")
        channel = p.locator("article.guide-song[data-key='psion:3']")
        channel.locator(".quick-genres a[href='/music/genres/screamo/']").click()
        p.wait_for_url("**/music/genres/screamo/")
        p.wait_for_selector("button.guide-play")
        self.assert_no_guide_filters(p)
        self.assert_song_details(p)
        self.assertEqual(p.locator(".guide-list article.guide-song").evaluate_all(
            "cards => cards.map(card => card.id)"
        ), ["considerate", "spectacle", "shadow", "channel", "love", "problems", "dialect",
            "cottage", "desolate", "orwell"])
        p.locator(".guide-play").click()
        p.locator("#channel a[href^='/music/psion/']").first.click()
        p.wait_for_selector("main.release-page article.guide-song[data-key='psion:3']")
        self.assertEqual(urlsplit(p.url).path, "/music/psion/")
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))
        # Opening an album cannot replace the playlist that started playback.
        p.evaluate("hear([0,100]); end()")
        self.assertEqual(self.playback_starts(p), [
            ["Considerate", "manual"], ["Spectacle", "autoplay"]
        ])
        p.go_back()
        p.wait_for_selector(".guide-list #shadow")
        p.go_forward()
        channel.locator(".song-toggle").wait_for()
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))

    def test_solace_genre_roles_and_descriptor_links(self):
        p = self.open("/music/solace/")
        prudent = p.locator("article.guide-song[data-key='solace:8'] .guide-terms")
        desolate = p.locator("article.guide-song[data-key='solace:11'] .guide-terms")
        for card, role, genre in [
            (prudent, "primary", "post-rock"), (prudent, "secondary", "trip-hop"),
            (desolate, "primary", "emo"), (desolate, "secondary", "screamo"),
            (desolate, "additional", "lo-fi-indie")
        ]:
            self.assertEqual(card.locator(f".{role} a[href='/music/genres/{genre}/']").count(), 1)
        for tag in ("acoustic-rock", "folk-rock", "folk-punk"):
            link = f"a[href='/music/genres/{tag}/']"
            self.assertEqual(prudent.locator(".additional " + link).count(), 1)
            self.assertEqual(desolate.locator(link).count(), 0)
        self.assertEqual(prudent.locator(".descriptors a[href='/music/moods/acoustic/']").count(), 1)
        self.assertEqual(desolate.locator("a[href='/music/moods/acoustic/']").count(), 0)

    def test_cottage_and_curve_join_the_hardcore_punk_queue(self):
        p = self.open("/music/solace/#solace-track-3")
        self.assertIn("Shirley Jackson", p.locator("#solace-track-3 .credit").inner_text())
        p.locator("#solace-track-3 .related-link").click()
        dialog = p.get_by_role("dialog", name="More like Cottage")
        self.assertTrue(dialog.locator(".related-songs .round-play").first.is_visible())
        dialog.locator(".dismiss").click()
        self.assertEqual(self.playback_starts(p), [])
        self.assertEqual(p.locator("#solace-track-5 .additional a[href='/music/genres/hardcore-punk/']").count(), 1)
        p.locator("#solace-track-3 .secondary a[href='/music/genres/hardcore-punk/']").click()
        p.wait_for_url("**/music/genres/hardcore-punk/")
        p.locator(".guide-play").click()
        p.evaluate("for (let i = 0; i < 3; i++) { hear([0,100]); end() }")
        self.assertEqual(self.playback_starts(p), [
            ["Considerate", "manual"], ["Limit", "autoplay"], ["Dialect", "autoplay"], ["Cottage", "autoplay"]
        ])
        p.evaluate("hear([0,100]); end()")
        self.assertEqual(self.playback_starts(p)[-1], ["Curve", "autoplay"])
        self.assertEqual(p.locator(".scene-songs a").all_text_contents(),
                         ["Considerate", "Limit", "Dialect", "Cottage", "Curve", "Desolate", "Orwell", "Cope"])

    def test_descriptor_link_opens_playable_playlist(self):
        p = self.open("/music/solace/")
        desolate = p.locator("article.guide-song[data-key='solace:11']")
        desolate.locator(".song-toggle").click()
        desolate.locator(".guide-terms .descriptors a[href='/music/moods/anxious/']").click()
        p.wait_for_url("**/music/moods/anxious/")
        p.wait_for_selector("button.guide-play")
        self.assert_no_guide_filters(p)
        self.assert_song_details(p)
        self.assertEqual(p.locator(".guide-list article.guide-song").evaluate_all(
            "cards => cards.map(card => card.id)"
        ), ["projection", "shadow", "love", "dialect", "desolate", "orwell"])
        p.locator(".guide-play").click()
        p.evaluate("hear([0,100]); end(); hear([0,100]); end()")
        self.assertEqual(self.playback_starts(p), [
            ["Projection", "manual"], ["Shadow", "autoplay"], ["Love", "autoplay"]
        ])

    def test_genre_directory_links_directly_to_playlists(self):
        p = self.open("/music/genres/")
        self.assert_no_guide_filters(p)
        self.assertEqual(p.locator("main .guide-song").count(), 0)
        p.locator(".scene-index a[href='/music/genres/screamo/']").click()
        p.wait_for_url("**/music/genres/screamo/")
        p.wait_for_selector(".scene-heading")
        p.wait_for_selector(".guide-play")
        self.assertTrue(p.locator(".guide-list #desolate").is_visible())

    def test_scene_links_reveal_songs_without_playing_them(self):
        p = self.open("/music/genres/death-metal/")
        for name in ("problems", "channel", "channel"):
            song = p.locator("#" + name)
            self.assertFalse(song.locator(".guide-terms").is_visible())
            p.locator(f'.scene-songs a[href="#{name}"]').click()
            song.locator(".guide-terms").wait_for()
            self.assertEqual(urlsplit(p.url).fragment, name)
            song.locator(".song-toggle").click()
        self.assertEqual(self.playback_starts(p), [])

    def test_genre_story_keeps_only_history_and_navigation(self):
        scenes = json.loads((ROOT / "scripts/genre-scenes.json").read_text())
        for genre in ("Emo", "Thrash metal"):
            with self.subTest(genre=genre):
                slug = genre.lower().replace(" ", "-")
                p = self.open(f"/music/genres/{slug}/#history")
                story = p.locator("#history")
                self.assertNotIn("In beareab’s music", story.text_content())
                copy = story.locator(".scene-copy p")
                self.assertTrue(copy.first.is_visible())
                self.assertEqual(copy.all_text_contents(), scenes[genre]["history"].split("\n\n"))
                self.assertTrue(story.locator(".nearby a").first.is_visible())
                story.locator("summary").click()
                self.assertTrue(story.locator("details a").first.is_visible())
                links = story.locator(".scene-songs a")
                self.assertTrue(links.first.is_visible())
                self.assertEqual(links.evaluate_all("links => links.map(link => link.hash)"),
                                 p.locator(".guide-list article").evaluate_all(
                                     "rows => rows.map(row => '#' + row.id)"))

    def test_shared_links_land_at_section_start_after_mobile_layout(self):
        for path, target in (("/music/genres/post-hardcore/", "#history"),
                             ("/music/solace/", "#listen")):
            with self.subTest(path=path):
                p = self.open(path + target, consent=None)
                p.evaluate("document.fonts.ready")
                top = p.locator(target).bounding_box()["y"]
                self.assertGreaterEqual(top, p.locator(".site-header").bounding_box()["height"])
                self.assertLess(top, 145)

    def test_mobile_cover_playback_and_details_are_independent(self):
        p = self.open("/music/psion/")
        p.set_viewport_size({"width": 375, "height": 812})
        row = p.locator("#psion-track-1")
        image = row.locator(".guide-cover img")
        play = row.locator(".guide-cover button")
        toggle = row.locator(".song-toggle")
        toggle.wait_for()
        self.assertAlmostEqual(row.bounding_box()["width"], p.locator("#listen .section-row").bounding_box()["width"], delta=1)
        cover = image.bounding_box()
        self.assertEqual((cover["width"], cover["height"]), (46, 46))
        self.assertEqual(cover, play.bounding_box())
        play.click()
        self.assertEqual(toggle.get_attribute("aria-expanded"), "false")
        toggle.click()
        self.assertEqual(play.get_attribute("aria-label"), "Pause Projection")
        for selector in (".track-download[download]", ".words-link", ".copy-link",
                         ".guide-actions .cue", ".related-link", ".guide-terms .descriptors"):
            self.assertTrue(row.locator(selector).is_visible(), selector)
        play.click()
        self.assertEqual(play.get_attribute("aria-label"), "Play Projection")
        self.assertEqual(toggle.get_attribute("aria-expanded"), "true")
        self.assertEqual(self.playback_starts(p), [["Projection", "manual"]])
        p.set_viewport_size({"width": 1440, "height": 900})
        self.assertGreater(image.bounding_box()["width"], 100)
        self.assertEqual(row.locator(".compact-label:visible").count(), 0)

    def test_desktop_track_labels_stay_separate_during_a_site_update(self):
        # An open player keeps the original stylesheet as it fetches new pages.
        for path in ("/music/psion/", "/music/genres/emo/", "/music/moods/anxious/"):
            with self.subTest(path=path):
                p = self.open(path)
                p.set_viewport_size({"width": 1440, "height": 900})
                p.evaluate("document.fonts.ready")
                rows = p.locator(".guide-terms p")
                self.assertGreaterEqual(rows.count(), 4)
                for legacy in (False, True):
                    if legacy:
                        p.add_style_tag(content="""
                            .guide-terms span {display:inline-block; margin-left:-6.8rem;
                                width:6.4rem; text-transform:uppercase}
                        """)
                    failures = rows.evaluate_all("""rows => rows.flatMap(row => {
                        const label = row.firstElementChild.getBoundingClientRect()
                        return [...row.querySelectorAll("a")].filter(link => {
                            const box = link.getBoundingClientRect()
                            return box.left < label.right - 1 ||
                                box.right > row.getBoundingClientRect().right + 1 ||
                                getComputedStyle(link).textTransform === "uppercase"
                        }).map(a => a.textContent)
                    })""")
                    self.assertEqual(failures, [], f"legacy stylesheet = {legacy}")

    def test_compact_release_on_narrow_phone(self):
        p = self.open("/music/archivulance/")
        p.set_viewport_size({"width": 320, "height": 720})
        row = p.locator("[data-release-player] .track-row").first
        cover = row.locator(".track-start img")
        cover.wait_for()
        self.assertEqual(cover.bounding_box()["width"], 46)
        self.assertTrue(row.locator(".duration").is_visible())
        row.locator(".track-start").click()
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))
        self.assertTrue(p.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def test_phone_deep_link_and_desktop_tags(self):
        p = self.open("/music/solace/#solace-track-4")
        p.locator("#solace-track-4 .guide-terms").wait_for()
        self.assertEqual(p.locator(".guide-terms:visible").count(), 1)
        self.assertEqual(p.locator(".guide-song .round-play:visible").count(), 13)
        p.set_viewport_size({"width": 1440, "height": 900})
        self.assertEqual(p.locator(".guide-terms:visible").count(), 13)
        self.assertEqual(p.locator(".song-toggle:visible").count(), 0)
        p.set_viewport_size({"width": 375, "height": 780})
        self.assertEqual(p.locator(".guide-terms:visible").count(), 1)

    def test_search_queue_and_record_survive_return(self):
        p = self.open("/music.html")
        p.set_viewport_size({"width": 1440, "height": 900})
        p.locator("#find").fill("postrock")
        count = p.locator("#matches article").count()
        self.assertGreater(count, 0)
        p.locator("#find").fill("post-rock")
        self.assertEqual(p.locator("#matches article").count(), count)
        p.locator("#find").fill("screamo")
        p.locator("#matches .round-play").first.click()
        p.locator(".console .skip").last.click()
        p.locator(".console .skip").last.click()
        self.assertEqual(self.playback_starts(p), [
            ["Considerate", "manual"], ["Spectacle", "manual"], ["Shadow", "manual"]
        ])
        p.locator(".next-release").click()
        self.assertFalse(p.locator(".disc").is_visible())
        p.locator(".previous-release").click()
        hero = p.locator(".catalog-feature")
        self.assertEqual(hero.locator(".playing-title strong").inner_text(), "Shadow")
        self.assertTrue(hero.locator(".disc").is_visible())
        self.assertEqual(hero.locator(".slide-record").count(), 0)
        hero.locator(".art-slot").click()
        p.wait_for_selector("[data-release-hero] .disc")
        self.assertEqual(hero.locator(".slide-record").count(), 0)
        self.assertEqual(hero.locator(".playing-title strong").inner_text(), "Shadow")
        p.go_back()
        p.wait_for_selector("[data-catalog-player] .disc")
        self.assertEqual(p.locator("#find").input_value(), "screamo")
        self.assertEqual(p.locator("#matches article").count(), 10)
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))
        self.assertEqual(hero.locator(".slide-record").count(), 0)

    def test_failed_or_blocked_playback_and_scrub_only(self):
        p = self.open()
        p.evaluate("""() => {
          const input = document.querySelector('main input[type=range]')
          input.value = 9900; input.dispatchEvent(new Event('input'))
          window.blockPlay = true; tap('main [data-toggle="psion:1"]')
        }""")
        self.assertEqual(p.evaluate("commands('event')"), [])
        p.evaluate("""() => {
          window.blockPlay = false; tap('main [data-toggle="psion:1"]')
          hear([0,25]); fail(); tap('main [data-toggle="psion:1"]')
          hear([0,3]); tap('.close-bar')
        }""")
        self.assertEqual(p.evaluate("commands('event').map(c=>c[0])"),
                         ["audio_start", "audio_start", "audio_skip"])

    def test_consent_follows_first_player_without_covering_it(self):
        for path, lead in (("/", ".front"), ("/music.html", "[data-catalog-player]"),
                           ("/music/solace/", "[data-release-hero]")):
            p = self.open(path, consent=None)
            p.wait_for_selector(f"{lead} [data-toggle]")
            p.evaluate("document.fonts.ready")
            for width, height in [(360, 780), (390, 844), (1366, 768), (320, 640)]:
                with self.subTest(path=path, width=width):
                    p.set_viewport_size({"width": width, "height": height})
                    row = p.locator(f"main > {lead} + .analytics-consent")
                    self.assertEqual(row.count(), 1)
                    self.assertEqual(row.evaluate("el => getComputedStyle(el).position"), "static")
                    player = p.locator(f"{lead} [data-toggle]").first.bounding_box()
                    self.assertGreaterEqual(row.bounding_box()["y"], player["y"] + player["height"])
                    allow, decline = [b.bounding_box() for b in row.locator("button").all()]
                    self.assertAlmostEqual(allow["width"], decline["width"], delta=1)
                    self.assertGreaterEqual(allow["height"], 44)
                    self.assertLessEqual(decline["x"] + decline["width"], width)
                    if width >= 360:
                        self.assertLessEqual(decline["y"] + decline["height"], height)
            self.assertEqual(p.evaluate("commands('config')"), [])

    def test_consent_on_player_navigation_and_saved_decline(self):
        p = self.open("/", consent=None)
        p.evaluate("""() => {
          window.startedHere = true
          tap('[data-home-player] [data-toggle]')
          tap('.nav-list a[href="/music.html"]')
        }""")
        p.wait_for_selector("[data-catalog-player] + .analytics-consent")
        self.assertTrue(p.evaluate("window.startedHere"))
        self.assertEqual(p.locator(".analytics-consent").count(), 1)
        self.assertFalse(p.locator(".analytics-consent input").is_checked())
        self.assertEqual(p.evaluate("commands('event')"), [])
        p.locator("[data-consent-action=decline]").click()
        self.assertEqual(p.evaluate(f"localStorage.getItem('{KEY}')"), "denied")
        p.evaluate("""tap('.nav-list a[href="/about.html"]')""")
        p.wait_for_selector(".about-layout")
        self.assertTrue(p.evaluate("window.startedHere"))
        self.assertEqual(p.locator(".analytics-consent").count(), 0)
        p.reload()
        p.wait_for_selector(".now-bar", state="attached")
        self.assertEqual(p.locator(".analytics-consent, script[src*='googletagmanager']").count(), 0)
        p.evaluate("beareabAnalytics.reset()")
        self.assertEqual(p.locator(".about-copy > section:first-child + .analytics-consent").count(), 1)

    def test_failed_consent_storage_keeps_analytics_off_on_refresh(self):
        p = self.open("/", consent=None)
        p.evaluate("""() => {
          Storage.prototype.setItem = () => { throw new Error('blocked') }
          tap('[data-consent-action=allow]')
          beareabAnalytics.refresh()
        }""")
        self.assertEqual(p.locator(".analytics-consent, script[src*='googletagmanager']").count(), 0)
        self.assertEqual(p.evaluate("commands('config')"), [])

    def test_default_basic_opt_in_and_no_backfill(self):
        p = self.open(consent=None)
        self.assertFalse(p.locator(".analytics-consent input").is_checked())
        self.assertEqual(p.locator('script[src*="googletagmanager"]').count(), 0)
        p.evaluate("""() => {
          tap('main [data-toggle="psion:1"]'); hear([0,35])
          tap('[data-consent-action=allow]'); end()
        }""")
        self.assertEqual(p.evaluate("commands('event')"), [])
        self.assertFalse(p.evaluate("commands('config')[0][1].allow_google_signals"))
        self.assertEqual(p.evaluate(f"localStorage.getItem('{KEY}')"), "granted")

    def test_enhanced_is_optional_and_reversible(self):
        p = self.open("/privacy.html", consent=None)
        p.locator(".analytics-consent input").check()
        p.locator("[data-consent-action=allow]").click()
        self.assertEqual(p.evaluate(f"localStorage.getItem('{KEY}')"), "enhanced")
        p.locator("[data-analytics-choice=allow]").click()
        p.locator("[data-analytics-choice=enhanced]").click()
        configs = p.evaluate("commands('config').map(c=>c[1])")
        self.assertEqual([c["allow_google_signals"] for c in configs], [True, False, True])
        self.assertTrue(all(not c["allow_ad_personalization_signals"] for c in configs))
        self.assertEqual(sum(c["send_page_view"] for c in configs), 1)
        self.assertEqual(p.locator('script[src*="googletagmanager"]').count(), 1)
        p.evaluate("document.cookie='_ga=stub;path=/'")
        p.locator("[data-analytics-choice=deny]").click()
        self.assertNotIn("_ga=", p.evaluate("document.cookie"))
        self.assertFalse(p.evaluate("beareabAnalytics.track('test')"))
        p.locator("[data-analytics-choice=reset]").click()
        self.assertIsNone(p.evaluate(f"localStorage.getItem('{KEY}')"))
        self.assertFalse(p.locator(".analytics-consent input").is_checked())

    def test_withdrawal_discards_current_listen(self):
        p = self.open()
        self.assertFalse(p.evaluate("commands('config')[0][1].allow_google_signals"))
        p.evaluate("""() => {
          tap('main [data-toggle="psion:1"]')
          beareabAnalytics.decline(); hear([0,40]); beareabAnalytics.allow(); end()
        }""")
        self.assertEqual(p.evaluate("commands('event').map(c=>c[0])"), ["audio_start"])

    def test_restored_page_honors_changed_choice(self):
        p = self.open(consent="enhanced")
        self.assertTrue(p.evaluate("commands('config')[0][1].allow_google_signals"))
        p.evaluate("""() => {
          tap('main [data-toggle="psion:1"]'); hear([0,20]); exitPage(true)
          localStorage.setItem("beareab-analytics-consent-v1", "denied")
          dispatchEvent(new PageTransitionEvent("pageshow", {persisted:true}))
          hear([0,95]); end()
        }""")
        self.assertEqual(p.evaluate("commands('event').map(c=>c[0])"), ["audio_start"])

    def test_privacy_signals_override_saved_consent(self):
        for signal in ("doNotTrack", "globalPrivacyControl"):
            with self.subTest(signal=signal):
                p = self.open(consent="enhanced", signal=signal)
                p.evaluate("""() => {
                  beareabAnalytics.allow(); tap('main [data-toggle="psion:1"]')
                  hear([0,95]); end(); tap('[data-press-asset=kit]')
                }""")
                self.assertEqual(p.evaluate("commands('config')"), [])
                self.assertEqual(p.evaluate("commands('event')"), [])
                p.evaluate("beareabAnalytics.reset()")
                self.assertEqual(p.locator(".analytics-consent, script[src*='googletagmanager']").count(), 0)

    def test_download_clicks(self):
        p = self.open()
        p.evaluate("document.querySelectorAll('main a[download]').forEach(a=>a.click())")
        events = p.evaluate("commands('event')")
        self.assertEqual(len(events), p.locator("main a[download]").count())
        self.assertTrue(all(name == "press_download" for name, _ in events))
        self.assertIn("kit", [fields["asset_name"] for _, fields in events])
        p = self.open("/music/eyesplice-split/")
        p.evaluate("""() => {
          document.querySelectorAll('main .format-option').forEach(a=>a.click())
          tap('main [aria-label="Download"]')
          tap('dialog .format-option span')
        }""")
        events = p.evaluate("commands('event')")
        self.assertEqual([fields["download_format"] for _, fields in events],
                         ["flac_zip", "mp3_320_zip", "mp3_128_zip", "flac_zip"])
        for name, fields in events:
            self.assertEqual(name, "release_download")
            self.assertEqual(fields["project"], "beareab")
            self.assertEqual(fields["release_id"], "eyesplice-split")

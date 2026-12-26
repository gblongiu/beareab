"""Offline GA4 player tests. Run with Python Playwright and Chromium installed."""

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
            if url.hostname == "beareab.test" and source.suffix in {".js", ".html", ".css", ".json", ".woff2"}:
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

    def test_same_song_timecodes_share_one_listen(self):
        p = self.open("/music/genres/mathcore/")
        first, second = p.locator("#temptation .guide-reading > p .timecode").all()
        first.click()
        t = p.evaluate("document.querySelector('audio').currentTime")
        second.click()
        self.assertGreater(p.evaluate("document.querySelector('audio').currentTime"), t)
        self.assertEqual(p.evaluate("commands('event').map(e=>e[0])"), ["audio_start"])
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))

    def test_guide_cues_filter_queue_and_back(self):
        p = self.open("/music/genres/")
        p.locator("#spectacle button.cue").click()
        self.assertGreater(p.evaluate("document.querySelector('audio').currentTime"), 0)
        p.locator("#tag-search").fill("mathcore")
        p.locator("input[name=genre][value=mathcore]").check()
        self.assertEqual(p.locator(".guide-song:visible").count(), 3)
        p.evaluate("hear([85,100]); end()")
        p.locator(".guide-chip button").click()
        p.locator("#tag-search").fill("trip hop")
        p.locator("input[name=genre][value=trip-hop]").check()
        p.evaluate("hear([0,100]); end()")
        starts = p.evaluate("""commands('event').filter(([n]) => n==='audio_start')
            .map(([,p]) => [p.track_title,p.playback_origin])""")
        self.assertEqual(starts, [
            ["Spectacle", "manual"], ["Limit", "autoplay"], ["Prudent", "autoplay"]
        ])
        p.locator(".guide-reset").click()
        p.locator("#cope summary").click()
        p.locator("#cope .primary a").first.click()
        self.assertIn("genre=hardcore-punk", p.url)
        p.go_back()
        p.wait_for_selector("#cope details[open]")
        p.locator(".scene-index a[href='/music/genres/hardcore-punk/']").click()
        p.wait_for_selector(".scene-heading")
        p.go_back()
        p.wait_for_selector("#cope details[open]")
        self.assertGreater(p.evaluate("scrollY"), 1000)
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))

    def test_guide_exclusion_tier_album_and_history(self):
        p = self.open("/music/genres/?genre=screamo&exclude=post-rock&from=solace")
        ids = lambda: p.locator(".guide-song:visible").evaluate_all("rows => rows.map(row => row.id)")
        self.assertEqual(ids(), ["spectacle", "channel", "problems", "dialect", "cottage", "desolate", "orwell"])
        p.locator(".guide-options summary").click()
        p.locator("input[name=tier][value=primary]").check()
        self.assertEqual(ids(), ["channel", "dialect", "cottage"])
        p.locator("#cottage .guide-terms [data-mood=ominous]").click()
        self.assertEqual(ids(), ["channel", "cottage"])
        p.go_back()
        self.assertEqual(ids(), ["channel", "dialect", "cottage"])
        p.locator(".guide-back").click()
        self.assertEqual(len(ids()), 13)
        self.assertEqual(ids()[0], "limit")
        p.locator(".guide-reset").click()
        self.assertEqual(len(ids()), 19)
        self.assertEqual(p.locator(".guide-chip").count(), 0)

    def test_guide_search_multi_release_and_exclusions(self):
        p = self.open("/music/genres/")
        p.locator("button[data-group=album]").click()
        p.locator("input[name=album][value=solace]").check()
        p.locator("input[name=album][value=psion]").check()
        self.assertEqual(p.locator(".guide-song:visible").count(), 16)
        self.assertFalse(p.locator(".guide-back").is_visible())
        p.reload()
        p.wait_for_selector(".guide-filters")
        self.assertEqual(p.locator("input[name=album]:checked").count(), 2)
        p.locator("#tag-search").fill("skramz")
        p.locator("input[name=genre][value=screamo]").check()
        p.locator("button[data-group=exclude]").click()
        p.locator("#tag-search").fill("postrock")
        p.locator("input[name=exclude][value=post-rock]").check()
        p.locator("button[data-group=album]").click()
        p.locator(".clear-group").click()
        self.assertEqual(p.locator(".guide-song:visible").count(), 7)
        self.assertEqual(p.locator("input[name=album]:checked").count(), 0)
        p.go_back()
        self.assertEqual(p.locator("input[name=album]:checked").count(), 2)
        self.assertTrue(p.locator("input[name=exclude][value=post-rock]").is_checked())

    def test_guide_directory_keeps_playing_mix_and_search(self):
        p = self.open("/")
        p.locator(".discover-links a[href='/music/genres/']").click()
        p.wait_for_selector(".guide-filters")
        p.locator("input[name=genre][value=screamo]").check()
        p.locator(".guide-play").click()
        p.locator(".menu-toggle").click()
        p.locator(".nav-list a[href$='#scenes']").click()
        p.wait_for_url("**/?genre=screamo#scenes")
        p.locator(".scene-index input").fill("postrock")
        p.locator(".scene-index .history[href$='/post-rock/']").click()
        p.wait_for_selector(".scene-heading")
        p.go_back()
        p.wait_for_selector(".guide-filters")
        self.assertEqual(p.locator(".scene-index input").input_value(), "postrock")
        self.assertTrue(p.locator("input[name=genre][value=screamo]").is_checked())
        self.assertFalse(p.evaluate("document.querySelector('audio').paused"))

    def test_guide_acoustic_tags_on_prudent(self):
        p = self.open("/music/genres/")
        for tag in ("acoustic-rock", "folk-rock", "folk-punk"):
            self.assertEqual(p.locator(f"#prudent .additional [data-genre={tag}]").count(), 1)
            self.assertEqual(p.locator(f"#desolate [data-genre={tag}]").count(), 0)
        self.assertEqual(p.locator("#prudent .descriptors [data-mood=acoustic]").count(), 1)
        self.assertEqual(p.locator("#desolate [data-mood=acoustic]").count(), 0)

    def test_guide_mix_order_and_recommendations(self):
        p = self.open("/music/genres/?mix=switchbacks")
        ids = lambda: p.locator(".guide-song:visible").evaluate_all("rows => rows.map(row => row.id)")
        self.assertEqual(ids(), ["projection", "problems", "figment", "spectacle", "prudent", "love"])
        p.locator(".guide-view").click()
        self.assertTrue(p.locator("#figment .expand-song").is_visible())
        p.locator(".guide-play").click()
        p.evaluate("hear([0,100]); end()")
        titles = p.evaluate("commands('event').filter(([n])=>n==='audio_start').map(([,p])=>p.track_title)")
        self.assertEqual(titles, ["Projection", "Problems"])
        p.locator("#figment .expand-song").click()
        p.locator("#figment .guide-like").click()
        self.assertEqual(ids()[0], "figment")
        self.assertEqual(len(ids()), 6)
        self.assertGreater(p.locator(".guide-song:visible .shared").count(), 1)
        mix = ids()
        p.reload()
        p.wait_for_selector(".guide-filters")
        self.assertEqual(ids(), mix)
        self.assertTrue(p.evaluate("document.querySelector('audio').paused"))

    def test_guide_queue_still_follows_filters_after_visiting_history(self):
        p = self.open("/music/genres/?genre=screamo")
        p.locator(".guide-play").click()
        p.locator(".guide-context .history").click()
        p.wait_for_selector(".scene-heading")
        p.go_back()
        p.wait_for_selector(".guide-filters")
        p.locator("button[data-group=album]").click()
        p.locator("input[name=album][value=solace]").check()
        expected = p.locator(".guide-song:visible h2 a").first.inner_text()
        p.evaluate("hear([0,100]); end()")
        titles = p.evaluate("commands('event').filter(([n])=>n==='audio_start').map(([,p])=>p.track_title)")
        self.assertEqual(titles, ["Spectacle", expected])

    def test_inline_genre_keeps_the_mix_and_album_context(self):
        p = self.open("/music/genres/?mix=switchbacks")
        p.locator("#spectacle summary").click()
        p.locator("#spectacle .guide-reading [data-genre=mathcore]").first.click()
        self.assertIn("mix=switchbacks", p.url)
        self.assertIn("genre=mathcore", p.url)
        self.assertEqual(p.locator(".guide-song:visible").count(), 1)
        self.assertTrue(p.locator("#spectacle").is_visible())
        self.assertEqual(p.locator(".guide-back").inner_text(), "All on Spectacle")

    def test_scene_cues_follow_the_song_named_in_the_history(self):
        p = self.open("/music/genres/death-metal/")
        cues = p.locator(".scene-copy .timecode").all()
        self.assertEqual(len(cues), 2)
        for cue in cues:
            cue.click()
        titles = p.evaluate("commands('event').filter(([n])=>n==='audio_start').map(([,p])=>p.track_title)")
        self.assertEqual(titles, ["Problems", "Channel"])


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
        self.assertEqual(p.locator("main > .analytics-consent:first-child").count(), 1)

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

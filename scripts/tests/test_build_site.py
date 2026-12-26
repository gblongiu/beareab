import sys
import tempfile
import unittest
import zipfile
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

from build_site import stage_site  # noqa: E402


class BuildSiteTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary_directory.name) / "repository"
        self.root.mkdir()
        for relative in ("404.html", "CNAME", "index.html", "robots.txt", "sitemap.xml"):
            (self.root / relative).write_text(relative, encoding="utf-8")

    def tearDown(self):
        self.temporary_directory.cleanup()

    def test_staging_uses_explicit_pages_and_referenced_assets_only(self):
        (self.root / "assets").mkdir()
        (self.root / "assets" / "cover.jpg").write_bytes(b"cover")
        (self.root / "assets" / "unused.jpg").write_bytes(b"unused")
        (self.root / "index.html").write_text(
            '<img src="/assets/cover.jpg" alt="">',
            encoding="utf-8",
        )
        (self.root / "music").mkdir()
        (self.root / "music" / "index.html").write_text("music", encoding="utf-8")
        (self.root / "scripts").mkdir()
        (self.root / "scripts" / "private.py").write_text("private", encoding="utf-8")
        (self.root / "README.md").write_text("private", encoding="utf-8")

        output = Path(self.temporary_directory.name) / "artifact"
        count, _ = stage_site(self.root, output)

        self.assertEqual(count, 7)
        self.assertTrue((output / "assets" / "cover.jpg").is_file())
        self.assertFalse((output / "assets" / "unused.jpg").exists())
        self.assertTrue((output / "music" / "index.html").is_file())
        self.assertFalse((output / "scripts").exists())
        self.assertFalse((output / "README.md").exists())

    def test_press_photos_are_fresh_and_unique_only_in_the_staged_kit(self):
        kit = Path("assets/press/beareab-press.zip")
        source = self.root / kit
        source.parent.mkdir(parents=True)
        vocals = "Images/Gabriel Long - Spectacle - Vocals.jpg"
        guitar = "Images/Gabriel Long - Spectacle - Guitar.jpg"
        still = "Images/Gabriel Long - Spectacle - Portrait.jpg"
        with zipfile.ZipFile(source, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("beareab.txt", b"original bio")
            archive.writestr("Images/Gabriel Long.jpg", b"portrait")
            archive.writestr(vocals, b"old still")
        original = source.read_bytes()
        (self.root / "assets/beareab-spectacle-vocals.jpg").write_bytes(b"vocals")
        (self.root / "assets/beareab-spectacle-guitar.jpg").write_bytes(b"guitar")
        (self.root / "assets/beareab-spectacle-close.jpg").write_bytes(b"still")
        (self.root / "press.html").write_text(
            '<a href="/assets/beareab-spectacle-close.jpg">Still</a>'
            '<a href="/assets/press/beareab-press.zip">Kit</a>'
            '<a href="/assets/beareab-spectacle-vocals.jpg">Vocals</a>'
            '<a href="/assets/beareab-spectacle-guitar.jpg">Guitar</a>',
            encoding="utf-8",
        )

        output = self.root / "_site"
        for _ in range(2):
            count, size = stage_site(self.root, output)
            self.assertEqual(source.read_bytes(), original)
            with zipfile.ZipFile(output / kit) as archive:
                self.assertCountEqual(
                    archive.namelist(), ["beareab.txt", "Images/Gabriel Long.jpg", vocals, guitar, still]
                )
                self.assertEqual(archive.read("beareab.txt"), b"original bio")
                self.assertEqual(archive.read("Images/Gabriel Long.jpg"), b"portrait")
                self.assertEqual(archive.read(vocals), b"vocals")
                self.assertEqual(archive.read(guitar), b"guitar")
                self.assertEqual(archive.read(still), b"still")
            staged = [path for path in output.rglob("*") if path.is_file()]
            self.assertEqual(count, len(staged))
            self.assertEqual(size, sum(path.stat().st_size for path in staged))

    def test_staging_refuses_to_replace_repository_root(self):
        with self.assertRaises(ValueError):
            stage_site(self.root, self.root)

    def test_staging_rejects_missing_referenced_asset(self):
        (self.root / "index.html").write_text(
            '<img src="/assets/missing.jpg" alt="">',
            encoding="utf-8",
        )

        output = Path(self.temporary_directory.name) / "artifact"
        with self.assertRaisesRegex(ValueError, "missing assets"):
            stage_site(self.root, output)


if __name__ == "__main__":
    unittest.main()

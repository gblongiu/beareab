#!/usr/bin/env ruby

require "cgi"
require "json"
require "rexml/document"
require "set"

ROOT = File.expand_path("..", __dir__)
SITE_URL = "https://beareab.com"

catalog = JSON.parse(File.read(File.join(ROOT, "music-catalog.json")))
lyrics = JSON.parse(File.read(File.join(ROOT, "music-lyrics.json")))
metadata = JSON.parse(File.read(File.join(ROOT, "music-release-metadata.json")))
errors = []

def slugify(value)
  value.downcase
    .encode("ASCII", invalid: :replace, undef: :replace, replace: "")
    .gsub(/[^a-z0-9]+/, "-")
    .gsub(/\A-+|-+\z/, "")
end

def release_path(release_id)
  "/music/#{release_id}/"
end

def song_path(release_id, track)
  "#{release_path(release_id)}#{slugify(track.fetch("title"))}/"
end

def lyric_path(release_id, track)
  "#{release_path(release_id)}lyrics/#{slugify(track.fetch("title"))}/"
end

def attributes(tag)
  tag.scan(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/m).to_h do |key, _, value|
    [key, CGI.unescapeHTML(value)]
  end
end

def share_fields(html)
  fields = Hash.new { |hash, key| hash[key] = [] }
  html.scan(/<meta\b[^>]*>/).each do |tag|
    attrs = attributes(tag)
    key = attrs["property"] || attrs["name"]
    fields[key] << attrs["content"].to_s if key
  end
  fields
end

def validate_song_page(html, release_id, release, track, has_lyrics, expected_tags, errors)
  path = song_path(release_id, track)
  fields = share_fields(html)
  %w[og:title og:description og:image twitter:title twitter:image].each do |key|
    unless fields[key].size == 1 && !fields[key].first.strip.empty?
      errors << "#{path}: expected one nonempty #{key}"
    end
  end
  seconds = track.fetch("duration").round
  title = fields["og:title"].first.to_s
  image = fields["og:image"].first.to_s
  {
    "og:type" => "music.song",
    "og:url" => SITE_URL + path,
    "music:album" => SITE_URL + release_path(release_id),
    "music:duration" => seconds.to_s,
    "twitter:title" => title,
    "twitter:image" => image
  }.each do |key, expected|
    errors << "#{path}: expected #{key} to be #{expected.inspect}" unless fields[key] == [expected]
  end

  [track.fetch("title"), release.fetch("artist")].each do |name|
    errors << "#{path}: og:title lacks #{name.inspect}" unless title.downcase.include?(name.downcase)
  end
  if release["artist"] == "beareab"
    genres = track.fetch("guide").values_at("primary", "secondary").flatten.first(3)
    # Check the tag sequence independently of the separators used for display.
    pattern = genres.map { |name| "(?<![\\w-])#{Regexp.escape(name)}(?![\\w-])" }.join(".*?")
    errors << "#{path}: og:title must include #{genres.join(', ')} in order" unless title.match?(/#{pattern}/i)
  end
  duration = seconds >= 3600 ? format("%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60) :
    format("%d:%02d", seconds / 60, seconds % 60)
  description = fields["og:description"].first.to_s
  unless description.downcase.include?(release.fetch("title").downcase) && description.match?(/(?<![\d:])#{duration}(?!\d)/)
    errors << "#{path}: og:description must identify the release and duration (#{duration})"
  end
  card = "/assets/song-cards/#{release_id}-#{slugify(track.fetch("title"))}.jpg"
  errors << "#{path}: incorrect preview image" unless image == SITE_URL + card
  errors << "#{path}: missing #{card}" unless File.file?(File.join(ROOT, card))
  if expected_tags
    links = html.scan(%r{href="(/music/(?:genres|moods)/[^/"]+/)"}).flatten
    errors << "#{path}: incorrect song tags" unless links == expected_tags
  end

  main = html.match(%r{(<main\b[^>]*>)(.*?)</main>}m)
  attrs = attributes(main ? main[1] : "")
  unless attrs["data-release"] == release_id && attrs["data-track"] == track.fetch("number").to_s
    errors << "#{path}: main must identify the release and track number"
  end
  links = (main ? main[2] : "").scan(/<a\b[^>]*>/).map { |tag| attributes(tag)["href"] }
  errors << "#{path}: missing fallback audio link" unless links.include?(track.fetch("source"))
  if has_lyrics && !links.include?(lyric_path(release_id, track))
    errors << "#{path}: missing link to the lyric page"
  end
end

def local_target(root, raw_url)
  path = raw_url.split(/[?#]/, 2).first
  return if path.nil? || path.empty? || !path.start_with?("/")

  path == "/" ? File.join(root, "index.html") :
    path.end_with?("/") ? File.join(root, path, "index.html") : File.join(root, path)
end

scenes = JSON.parse(File.read(File.join(__dir__, "genre-scenes.json")))
histories = scenes.to_h do |name, scene|
  ["/music/genres/#{slugify(name)}/", scene.fetch("history")]
end
expected_pages = {"/music/genres/" => File.join(ROOT, "music", "genres", "index.html")}
song_pages = {}
album_tracks = {}
playlists = Hash.new { |hash, path| hash[path] = [] }
track_tags = {}
catalog.each do |release_id, release|
  album = release_path(release_id)
  expected_pages[album] = File.join(ROOT, "music", release_id, "index.html")
  album_tracks[album] = [] if release["artist"] == "beareab"
  release.fetch("tracks").each do |track|
    key = "#{release_id}:#{track.fetch("number")}"
    path = song_path(release_id, track)
    errors << "#{path}: duplicate song URL" if song_pages.key?(path)
    song_pages[path] = [release_id, release, track, lyrics.key?(key), key]
    expected_pages[path] = File.join(ROOT, path, "index.html")
    if album_tracks.key?(album)
      album_tracks[album] << key
      guide = track.fetch("guide")
      genres = guide.values_at("primary", "secondary", "additional").flatten
      moods = (guide.fetch("moods") + guide.fetch("descriptors")).map(&:downcase).uniq
      track_tags[key] = genres.map { |name| "/music/genres/#{slugify(name)}/" } +
                        moods.map { |name| "/music/moods/#{slugify(name)}/" }
      track_tags[key].each { |path| playlists[path] << key }
    end
    next unless lyrics.key?(key)

    expected_pages[lyric_path(release_id, track)] = File.join(
      ROOT,
      "music",
      release_id,
      "lyrics",
      slugify(track.fetch("title")),
      "index.html"
    )
  end
end

unless playlists.keys.grep(%r{\A/music/genres/}).sort == histories.keys.sort
  errors << "Genre histories must match the genres assigned to songs"
end
playlists.each_key do |path|
  expected_pages[path] = File.join(ROOT, path, "index.html")
end

actual_pages = Dir[File.join(ROOT, "music", "**", "index.html")].to_set
missing_pages = expected_pages.values.reject { |path| File.file?(path) }
extra_pages = actual_pages - expected_pages.values.to_set
errors << "Missing generated pages: #{missing_pages.join(", ")}" unless missing_pages.empty?
errors << "Unexpected generated pages: #{extra_pages.to_a.join(", ")}" unless extra_pages.empty?

expected_pages.each do |web_path, file_path|
  next unless File.file?(file_path)

  html = File.read(file_path)
  if song_pages.key?(web_path)
    release_id, release, track, has_lyrics, key = song_pages.fetch(web_path)
    validate_song_page(html, release_id, release, track, has_lyrics, track_tags[key], errors)
  elsif web_path == "/music/genres/"
    links = html.scan(/<a\b[^>]*\shref=["']([^"']+)["']/).flatten
    (histories.keys - links).each { |path| errors << "#{web_path}: missing genre link #{path}" }
  elsif histories.key?(web_path)
    main = html[%r{<main\b[^>]*>(.*?)</main>}m, 1].to_s
    text = CGI.unescapeHTML(main.gsub(/<[^>]+>/, "")).split.join(" ")
    errors << "#{web_path}: missing scene history" unless text.include?(histories[web_path].split.join(" "))
  end

  # Read only song cards. Matching a data-key in a player button or a link
  # in the surrounding prose should never satisfy a missing song or tag.
  keys = []
  html.scan(%r{<article\b([^>]*)>(.*?)</article>}m) do |attrs, body|
    next unless attrs[/\bclass=["']([^"']*)["']/, 1].to_s.split.include?("guide-song")

    key = attrs[/\bdata-key=["']([^"']+)["']/, 1]
    keys << key
    unless track_tags.key?(key)
      errors << "#{web_path}: unknown or missing song key #{key.inspect}"
      next
    end
    terms = body[%r{<div\b[^>]*\bclass=["']guide-terms["'][^>]*>(.*?)</div>}m, 1].to_s
    links = terms.scan(/<a\b[^>]*\shref=["']([^"']+)["']/).flatten
    (links | track_tags[key]).each do |link|
      expected = track_tags[key].include?(link) ? 1 : 0
      next if links.count(link) == expected
      errors << "#{web_path}: #{key} expected #{expected} tag link(s) to #{link}, found #{links.count(link)}"
    end
  end
  if album_tracks.key?(web_path)
    errors << "#{web_path}: song cards must follow the album track list" unless keys == album_tracks[web_path]
  elsif playlists.key?(web_path)
    unless keys.tally == playlists[web_path].tally
      errors << "#{web_path}: expected songs #{playlists[web_path].inspect}, found #{keys.inspect}"
    end
  elsif keys.any?
    errors << "#{web_path}: unexpected song cards outside an album or playlist"
  end

  canonical = "#{SITE_URL}#{web_path}"
  title = CGI.unescapeHTML(html[/<title>(.*?)<\/title>/m, 1].to_s)
  description = CGI.unescapeHTML(html[/<meta name="description" content="([^"]*)">/, 1].to_s)
  canonicals = html.scan(/<link\b[^>]*>/).map { |tag| attributes(tag) }
                   .select { |attrs| attrs["rel"] == "canonical" }.map { |attrs| attrs["href"] }
  h1_count = html.scan(/<h1(?:\s[^>]*)?>/).length
  json_blocks = html.scan(/<script type="application\/ld\+json">\s*(.*?)\s*<\/script>/m).flatten

  errors << "#{web_path}: expected one canonical #{canonical}, found #{canonicals.inspect}" unless canonicals == [canonical]
  errors << "#{web_path}: expected one h1, found #{h1_count}" unless h1_count == 1
  errors << "#{web_path}: title is empty" if title.empty?
  errors << "#{web_path}: title exceeds 65 characters (#{title.length})" if title.length > 65
  errors << "#{web_path}: meta description is empty" if description.empty?
  errors << "#{web_path}: meta description exceeds 160 characters (#{description.length})" if description.length > 160
  errors << "#{web_path}: missing JSON-LD" if json_blocks.empty?
  json_blocks.each_with_index do |json, index|
    parsed = JSON.parse(json)
    stack = [parsed]
    until stack.empty?
      value = stack.pop
      case value
      when Hash
        raw_types = value["@type"]
        node_types = raw_types.is_a?(Array) ? raw_types : [raw_types]
        if node_types.include?("MusicAlbum") && value.key?("duration")
          errors << "#{web_path}: MusicAlbum must not declare duration"
        end
        if value["@id"].is_a?(String) && value["@id"].split("#", -1).length > 2
          errors << "#{web_path}: JSON-LD @id contains multiple fragments (#{value["@id"]})"
        end
        stack.concat(value.values)
      when Array
        stack.concat(value)
      end
    end
  rescue JSON::ParserError => error
    errors << "#{web_path}: JSON-LD block #{index + 1} is invalid (#{error.message})"
  end

  html.scan(/(?:href|src)="([^"]+)"/).flatten.each do |url|
    target = local_target(ROOT, url)
    errors << "#{web_path}: missing local target #{url}" if target && !File.exist?(target)
  end
end

catalog.each do |release_id, release|
  release_file = expected_pages.fetch(release_path(release_id))
  next unless File.file?(release_file)

  release_html = File.read(release_file)
  release_meta = metadata.fetch(release_id)
  fields = share_fields(release_html)
  expected_song_urls = release.fetch("tracks").map do |track|
    SITE_URL + song_path(release_id, track)
  end

  errors << "#{release_path(release_id)}: og:type must be music.album" unless fields["og:type"] == ["music.album"]
  unless fields["music:musician"] == ["#{SITE_URL}/about.html"]
    errors << "#{release_path(release_id)}: music:musician must identify the About profile"
  end
  unless fields["music:song"] == expected_song_urls
    errors << "#{release_path(release_id)}: music:song relations must match published music.song pages"
  end
  has_lyrics = release.fetch("tracks").any? { |track| lyrics.key?("#{release_id}:#{track.fetch("number")}") }
  if !has_lyrics && release_html.include?("published lyrics")
    errors << "#{release_path(release_id)}: claims to have published lyrics when none exist"
  end
  release_meta.fetch("downloads").each do |download|
    errors << "#{release_path(release_id)}: missing #{download.fetch("name")} download" unless release_html.include?(download.fetch("url"))
  end

  release.fetch("tracks").each do |track|
    track_key = "#{release_id}:#{track.fetch("number")}"
    next unless lyrics.key?(track_key)

    target_path = lyric_path(release_id, track)
    errors << "#{release_path(release_id)}: missing link to #{target_path}" unless release_html.include?(%{href="#{target_path}"})
    errors << "#{release_path(release_id)}: duplicates full lyrics for #{track.fetch("title")}" if release_html.include?(CGI.escapeHTML(lyrics.fetch(track_key)))
    next unless File.file?(expected_pages.fetch(target_path))

    lyric_html = File.read(expected_pages.fetch(target_path))
    errors << "#{target_path}: og:type must be music.song" unless lyric_html.include?(%{<meta property="og:type" content="music.song">})
    errors << "#{target_path}: music:musician must identify the About profile" unless lyric_html.include?(%{<meta property="music:musician" content="#{SITE_URL}/about.html">})
  end
end

music_html = File.read(File.join(ROOT, "music.html"))
catalog.each_key do |release_id|
  expected_link = %{href="#{release_path(release_id)}"}
  errors << "music.html: missing release link #{expected_link}" unless music_html.include?(expected_link)
end

begin
  sitemap = REXML::Document.new(File.read(File.join(ROOT, "sitemap.xml")))
  sitemap_urls = REXML::XPath.match(sitemap, "//*[local-name()='loc']").map(&:text).to_set
  expected_pages.each_key do |web_path|
    url = "#{SITE_URL}#{web_path}"
    errors << "sitemap.xml: missing #{url}" unless sitemap_urls.include?(url)
  end
rescue REXML::ParseException => error
  errors << "sitemap.xml is invalid XML (#{error.message})"
end

if errors.empty?
  puts "Validated #{expected_pages.length} generated music pages, #{catalog.length} releases, #{song_pages.length} songs and #{lyrics.length} lyric pages."
else
  warn "Music page validation failed with #{errors.length} error#{errors.length == 1 ? "" : "s"}:"
  errors.each { |error| warn "  - #{error}" }
  exit 1
end

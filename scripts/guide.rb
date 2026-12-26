# Album tracks, genre histories and descriptor playlists share one song template.
require "erb"
SCENES = JSON.parse(File.read(File.join(__dir__, "genre-scenes.json"))).freeze
GENRES_PATH = "/music/genres/"

def tag_path(value, kind = "genre")
  "/music/#{kind}s/#{slugify(value)}/"
end

def genres(track)
  track.fetch("guide").values_at("primary", "secondary", "additional").flatten
end

def check_guide(catalog)
  listed = catalog.values.select { |r| r["artist"] == "beareab" }.flat_map do |record|
    tracks = record.fetch("tracks")
    labels = record.fetch("genres")
    unless labels.any? && labels.uniq == labels && (labels - tracks.flat_map { |t| genres(t) }).empty?
      abort "Invalid release genres for #{record['title']}"
    end
    tracks
  end
  anchors = listed.map { |t| slugify(t.fetch("title")) }
  abort "Duplicate song anchor" unless anchors.uniq == anchors
  listed.each do |song|
    g = song.fetch("guide")
    %w[primary secondary additional moods descriptors].each do |field|
      values = g.fetch(field)
      abort "Invalid #{field} for #{song['title']}" unless values.is_a?(Array) && values.any? && values.uniq == values && values.all? { |v| v.is_a?(String) && !v.strip.empty? }
    end
    abort "Duplicate genre" unless genres(song).uniq == genres(song)
    abort "Invalid listening cue" unless g["cue"].is_a?(Integer) && g["cue"].between?(0, song["duration"] - 1)
    abort "Missing song description" if g.fetch("note").strip.empty?
  end
  abort "Genre pages and track tags disagree" unless listed.flat_map { |s| genres(s) }.uniq.sort == SCENES.keys.sort
  SCENES.each do |name, scene|
    abort "Unknown related genre in #{name}" unless (scene.fetch("related") - SCENES.keys).empty?
    abort "No sources for #{name}" unless scene.fetch("sources").any? && scene["sources"].all? { |s| s["url"].start_with?("https://") }
  end
end

# Tags use real links, including in the plain HTML catalog and lyric sheets.
def tag_link(label, kind = "genre", value: label)
  %(<a data-#{kind}="#{slugify(value)}" href="#{tag_path(value, kind)}">#{h(label)}</a>)
end

def genre_links(names)
  names.map { |genre| tag_link(genre) }.join(" · ")
end

def release_tags(release)
  return "" unless release["genres"]

  %(<span class="player-genres">#{genre_links(release["genres"])}</span>)
end

def short_tags(track)
  g = track.fetch("guide")
  genre_links(g["primary"] + g["secondary"])
end

def descriptors(guide)
  (guide["moods"] + guide["descriptors"]).map(&:downcase).uniq
end

# Curly double quotes in genre commentary mark song titles. Quoted lyric
# fragments use single quotes, so they stay separate from the song links.
GENRE_ALIASES = {"skramz" => "Screamo", "emotional hardcore" => "Emocore", "folk-punk" => "Folk punk"}.freeze

def editorial_terms(moods)
  terms = moods.to_h { |value| [value, ["mood", value]] }
  SCENES.each_key { |name| terms[name.downcase] = ["genre", name] }
  GENRE_ALIASES.each { |name, value| terms[name] = ["genre", value] }
  words = Regexp.union(terms.keys.sort_by { |s| -s.size })
  [terms, /(?<![\w-])(?:#{words.source})(?![\w-])|“[^”]+”/i]
end

def listening_text(text, vocabulary, songs: {})
  terms, pattern = vocabulary
  # Always escape the plain segments. No source text is treated as HTML.
  text.split(/(#{pattern})/).map do |token|
    if (term = terms[token.downcase])
      tag_link(token, term[0], value: term[1])
    elsif token.start_with?("“") && (title = token[1...-1].sub(/[,.]\z/, "")) && songs.key?(title)
      h(token).sub(h(title), %(<a href="##{slugify(title)}">#{h(title)}</a>))
    else
      h(token)
    end
  end.join
end

def project_description(text)
  h(text).gsub(/\belectronic\b/i) { |word| %(<a href="/music.html#ucygrx">#{word}</a>) }
end


SONG_TEMPLATE = ERB.new(File.read(File.join(__dir__, "song.html.erb")), trim_mode: "-")

def album_songs(id, album, meta, lyrics)
  album.fetch("tracks").map do |track|
    key = "#{id}:#{track.fetch('number')}"
    anchor = track_anchor(id, track["number"])
    {id: id, key: key, album: album, track: track, words: lyrics.key?(key), anchor: anchor,
     cover: "#{optimized_artwork_base(meta)}-480.webp", path: "#{release_path(id)}##{anchor}"}
  end
end

def song_cards(songs, vocabulary, on_album: false)
  songs.map do |song|
    track = song[:track]
    guide = track.fetch("guide")
    anchor = on_album ? song[:anchor] : slugify(track["title"])
    SONG_TEMPLATE.result(binding)
  end.join
end

def playlist_pages(all_songs, moods, vocabulary, music_html, asset_versions)
  header = music_html.match(%r{<body>.*?</header>}m)[0].sub(' aria-current="page"', "")
  menu = header.sub(%(href="#{GENRES_PATH}"), %(href="#{GENRES_PATH}" aria-current="page"))
  footer = music_html.match(%r{<footer class="site-footer">.*</html>}m)[0]
  template = ERB.new(File.read(File.join(__dir__, "guide.html.erb")), trim_mode: "-")
  directory = SCENES.keys.sort.map do |genre|
    matches = all_songs.select { |s| genres(s[:track]).include?(genre) }
    {name: genre, path: tag_path(genre), songs: matches, scene: SCENES.fetch(genre)}
  end
  playlists = directory + moods.map do |mood|
    matches = all_songs.select { |s| descriptors(s[:track]["guide"]).include?(mood) }
    {name: mood, path: tag_path(mood, "mood"), songs: matches}
  end
  pages = [{path: GENRES_PATH}] + playlists
  abort "Ambiguous playlist URL" unless pages.map { |entry| entry[:path] }.uniq.length == pages.length
  pages.to_h do |entry|
    name, path, scene, songs = entry.values_at(:name, :path, :scene, :songs)
    if songs
      by_title = songs.to_h { |s| [s[:track]["title"], s[:track]] }
      if scene
        connection = scene.fetch("connection")
        abort "Missing commentary for #{name}" if connection.strip.empty?
        abort "Remove timestamps from #{name} prose" if connection.match?(/\b\d+:\d{2}\b/)
        titles = connection.scan(/“([^”]+)”/).flatten.map { |t| t.sub(/[,.]\z/, "") }.uniq
        unknown = titles - by_title.keys
        abort "Songs outside the #{name} playlist: #{unknown.join(', ')}" if unknown.any?
        minimum = [2, songs.size].min
        abort "Include #{minimum} distinct song examples in #{name}" if titles.size < minimum
      end
      display = scene ? name : name.capitalize
      title = scene ? "#{name} | beareab genres" : "#{display} | beareab moods and sounds"
      description = scene ? "Listen to #{name.downcase} from beareab. Explore its history, related sounds and where you can hear it on each record." :
        "Play beareab songs tagged “#{name}” and explore each song’s lyrics, genres and free downloads."
      items = songs.map { |song| [song[:track]["title"], song[:path]] }
    else
      title = "Genres | beareab playlists"
      description = "Explore beareab’s music by genre. Each genre has a playlist, a history of the sound and links to related music."
      items = directory.map { |genre| [genre[:name], genre[:path]] }
    end
    url = "#{SITE_URL}#{path}"
    schema = {
      "@context" => "https://schema.org", "@type" => "CollectionPage", "name" => title, "url" => url,
      "description" => description, "isPartOf" => {"@id" => "#{SITE_URL}/#website"},
      "about" => {"@id" => "#{SITE_URL}/#beareab", "@type" => "MusicGroup", "name" => "beareab"},
      "mainEntity" => {"@type" => "ItemList", "numberOfItems" => items.length, "itemListElement" =>
        items.each_with_index.map do |(label, target), i|
          {"@type" => "ListItem", "position" => i+1, "name" => label, "url" => SITE_URL + target}
        end}
    }
    [path, template.result(binding)]
  end
end

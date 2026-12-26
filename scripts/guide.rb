# Build the listening guide as ordinary linked pages. The same editorial
# records drive the player, the catalog search, and the no-script pages.
require "erb"
SCENES = JSON.parse(File.read(File.join(__dir__, "genre-scenes.json"))).freeze
GUIDE_PATH = "/music/genres/"

def scene_path(name)
  "#{GUIDE_PATH}#{slugify(name)}/"
end

def genres(track)
  track.fetch("guide").values_at("primary", "secondary", "additional").flatten
end

def check_guide(catalog)
  listed = catalog.values.select { |r| r["artist"] == "beareab" }.flat_map { |r| r.fetch("tracks") }
  anchors = listed.map { |t| slugify(t.fetch("title")) }
  abort "Duplicate guide anchor" unless anchors.uniq == anchors
  SETS.each_value do |_, _, ids|
    abort "Invalid listening order" unless ids.uniq == ids && (ids - anchors).empty?
  end
  listed.each do |song|
    g = song.fetch("guide")
    %w[primary secondary additional moods descriptors].each do |field|
      values = g.fetch(field)
      abort "Invalid #{field} for #{song['title']}" unless values.is_a?(Array) && values.any? && values.uniq == values && values.all? { |v| v.is_a?(String) && !v.strip.empty? }
    end
    abort "Duplicate genre" unless genres(song).uniq == genres(song)
    abort "Invalid listening cue" unless g["cue"].is_a?(Integer) && g["cue"].between?(0, song["duration"] - 1)
    %w[note detail].each { |key| abort "Missing #{key}" if g.fetch(key).strip.empty? }
  end
  abort "Genre pages and track tags disagree" unless listed.flat_map { |s| genres(s) }.uniq.sort == SCENES.keys.sort
  SCENES.each do |name, scene|
    abort "Unknown related genre in #{name}" unless (scene.fetch("related") - SCENES.keys).empty?
    abort "No sources for #{name}" unless scene.fetch("sources").any? && scene["sources"].all? { |s| s["url"].start_with?("https://") }
  end
end

# Tags use real links, including in the plain HTML catalog and lyric sheets.
def tag_link(label, kind = "genre", from: nil, value: label)
  slug = slugify(value)
  context = from ? "&amp;from=#{from}" : ""
  %(<a data-#{kind}="#{slug}" href="#{GUIDE_PATH}?#{kind}=#{slug}#{context}">#{h(label)}</a>)
end

def genre_links(names, from: nil)
  names.map { |genre| tag_link(genre, from: from) }.join(" · ")
end

def short_tags(track, id)
  g = track.fetch("guide")
  genre_links(g["primary"] + g["secondary"], from: id) +
    %( · <a class="all-tags" href="#{GUIDE_PATH}?from=#{id}##{slugify(track['title'])}">All tags</a>)
end

def descriptors(guide)
  (guide["moods"] + guide["descriptors"]).map(&:downcase).uniq
end

# Link each term once per occurrence. A scene can discuss several songs, so
# a listening cue belongs to the most recently named song in that paragraph.
GENRE_ALIASES = {"skramz" => "Screamo", "emotional hardcore" => "Emocore", "folk-punk" => "Folk punk"}.freeze

def editorial_terms(moods)
  terms = moods.to_h { |value| [value, ["mood", value]] }
  SCENES.each_key { |name| terms[name.downcase] = ["genre", name] }
  GENRE_ALIASES.each { |name, value| terms[name] = ["genre", value] }
  words = Regexp.union(terms.keys.sort_by { |s| -s.size })
  [terms, /(?<![\w-])(?:#{words.source})(?![\w-])|“[^”]+”|\b\d+:\d{2}\b/i]
end

def listening_text(text, vocabulary, song: nil, songs: {})
  terms, pattern = vocabulary
  # Always escape the plain segments. No source text is treated as HTML.
  text.split(/(#{pattern})/).map do |token|
    if (term = terms[token.downcase])
      tag_link(token, term[0], value: term[1])
    elsif token.start_with?("“") && (title = token[1...-1].sub(/[,.]\z/, "")) && songs.key?(title)
      song = songs.fetch(title)
      h(token).sub(h(title), %(<a href="##{slugify(title)}">#{h(title)}</a>))
    elsif token.match?(/\A\d+:\d{2}\z/)
      minutes, seconds = token.split(":").map(&:to_i)
      offset = minutes * 60 + seconds
      abort "Unmatched listening cue #{token}" unless song && offset < song.fetch("duration") && seconds < 60
      %(<a class="timecode" data-track="#{slugify(song['title'])}" data-position="#{offset}" href="#{h(song['source'])}#t=#{offset}" aria-label="Play #{h(song['title'])} from #{token}">#{token}</a>)
    else
      h(token)
    end
  end.join
end

def project_description(text)
  h(text).gsub(/\belectronic\b/i) { |word| %(<a href="/music.html#ucygrx">#{word}</a>) }
end


# Deliberate running orders, independent of album and genre ranking.
SETS = {
  "switchbacks" => ["Switchbacks", "Start with a whisper of guitar, hit the loudest turn, then come out somewhere quieter. Six songs across four releases.", %w[projection problems figment spectacle prudent love]],
  "pressure" => ["Under pressure", "The beat keeps shifting under your feet. Follow it from the first jolt of Limit to the long low ending of Shadow.", %w[limit temptation spectacle problems channel shadow]],
  "after-hours" => ["After hours", "The room gets quieter after the first outburst in Love. Follow the spaces between the notes all the way to Desolate.", %w[love figment prudent obstruct desolate]]
}.freeze

def guide_pages(catalog, metadata, lyrics, music_html, asset_versions)
  projects = catalog.select { |_, album| album["artist"] == "beareab" }
  all_songs = projects.flat_map do |id, album|
    album.fetch("tracks").map do |track|
      key = "#{id}:#{track.fetch('number')}"
      {id: id, key: key, album: album, track: track, words: lyrics.key?(key),
       cover: "#{optimized_artwork_base(metadata.fetch(id))}-480.webp",
       path: "#{release_path(id)}##{track_anchor(id, track['number'])}"}
    end
  end
  moods = all_songs.flat_map { |s| descriptors(s[:track]["guide"]) }.uniq.sort
  vocabulary = editorial_terms(moods)
  header = music_html.match(%r{<body>.*?</header>}m)[0].sub(' aria-current="page"', "")
  footer = music_html.match(%r{<footer class="site-footer">.*</html>}m)[0]
  template = ERB.new(File.read(File.join(__dir__, "guide.html.erb")), trim_mode: "-")
  [nil, *SCENES.keys].map do |name|
    scene = SCENES[name]
    current = scene ? "#{GUIDE_PATH}#scenes" : GUIDE_PATH
    menu = header.sub(%(href="#{current}"), %(href="#{current}" aria-current="page"))
    songs = name ? all_songs.select { |s| genres(s[:track]).include?(name) } : all_songs
    by_title = songs.to_h { |s| [s[:track]["title"], s[:track]] }
    path = name ? scene_path(name) : GUIDE_PATH
    title = name ? "#{name} in beareab’s music | Genres & scenes" : "beareab listening guide | Songs by genre, mood and scene"
    description = name ? "Hear #{name.downcase} in beareab’s songs. Explore the scene, its history and related sounds with listening notes and timestamped cues." :
      "Explore beareab by genre and mood. Follow the connections between screamo, noise rock, post-rock and more, with listening notes for all 19 songs."
    url = "#{SITE_URL}#{path}"
    schema = {
      "@context" => "https://schema.org", "@type" => "CollectionPage", "name" => title, "url" => url,
      "description" => description, "isPartOf" => {"@id" => "#{SITE_URL}/#website"},
      "about" => {"@id" => "#{SITE_URL}/#beareab", "@type" => "MusicGroup", "name" => "beareab"},
      "mainEntity" => {"@type" => "ItemList", "numberOfItems" => songs.length, "itemListElement" =>
        songs.each_with_index.map do |song, i|
          {"@type" => "ListItem", "position" => i+1, "name" => song[:track]["title"], "url" => SITE_URL + song[:path]}
        end}
    }
    [path, template.result(binding)]
  end.to_h
end

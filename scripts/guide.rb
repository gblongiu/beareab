# Build the listening guide as ordinary linked pages. The same editorial
# records drive the player, the catalog search, and the no-script pages.
require "erb"
SCENES = JSON.parse(File.read(File.join(__dir__, "genre-scenes.json"))).freeze
GUIDE_PATH = "/music/genres/"

def scene_path(name)
  "#{GUIDE_PATH}#{slugify(name)}/"
end

def genres(track)
  track.fetch("guide").values_at("primary", "secondary").flatten
end

def check_guide(catalog)
  listed = catalog.values.select { |r| r["artist"] == "beareab" }.flat_map { |r| r.fetch("tracks") }
  anchors = listed.map { |t| slugify(t.fetch("title")) }
  abort "Duplicate guide anchor" unless anchors.uniq == anchors
  listed.each do |song|
    g = song.fetch("guide")
    %w[primary secondary moods descriptors].each do |field|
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

def genre_links(names)
  names.map { |genre| %(<a href="#{scene_path(genre)}">#{h(genre)}</a>) }.join(" · ")
end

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
  moods = all_songs.flat_map { |s| s[:track]["guide"]["moods"] }.uniq.sort
  menu = music_html.match(%r{<body>.*?</header>}m)[0]
  footer = music_html.match(%r{<footer class="site-footer">.*</html>}m)[0]
  template = ERB.new(File.read(File.join(__dir__, "guide.html.erb")), trim_mode: "-")
  [nil, *SCENES.keys].map do |name|
    scene = SCENES[name]
    songs = name ? all_songs.select { |s| genres(s[:track]).include?(name) } : all_songs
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

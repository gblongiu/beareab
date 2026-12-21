// With JS off or the catalog unavailable, each song stays a normal lyric page link.
async function mountSampler(section) {
  const response = await fetch("/music-catalog.json?v=20260727-2")
  if (!response.ok) return
  const catalog = await response.json()
  const songs = [...section.querySelectorAll("[data-song]")].map(link => {
    const { song, release, number, quote } = link.dataset
    const album = catalog[release]
    const track = album.tracks.find(item => item.number === Number(number))
    if (!track?.source) throw new Error("Song unavailable")
    return { song, release, quote, link, album, track, url: link.href }
  })
  const audio = section.querySelector("audio")
  const covers = section.querySelectorAll("[data-cover]")
  const status = section.querySelector(".listen-status")
  const seek = section.querySelector("input")
  const elapsed = section.querySelector(".elapsed")
  const length = section.querySelector(".length")
  const line = section.querySelector(".song-line")
  const copy = section.querySelector("[data-copy]")
  const details = section.querySelector("[data-song-page]")
  let current
  let started = false
  let engaged = false
  let copyTimer

  function time(seconds) {
    const value = Math.floor(seconds)
    return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0")
  }

  function report(name, extra = {}) {
    const { release, album, track } = current
    window.beareabAnalytics?.track(name, {
      project: album.artist, release_id: release, release_title: album.title,
      track_id: release + ":" + track.number, track_title: track.title,
      track_number: track.number, duration_seconds: Math.round(track.duration),
      ...extra
    })
  }

  function updateButtons() {
    for (const item of songs) {
      const selected = item === current
      const playing = selected && !audio.paused
      item.link.classList.toggle("playing", playing)
      item.link.setAttribute("aria-current", String(selected))
      item.link.setAttribute("aria-label", (playing ? "Pause " : "Play ") + item.track.title)
    }
  }

  function updateTime() {
    const duration = audio.duration || current.track.duration
    const position = audio.currentTime
    elapsed.textContent = time(position)
    seek.value = Math.round(position / duration * 1000)
    seek.style.setProperty("--played", seek.value / 10 + "%")
    seek.setAttribute("aria-valuetext", time(position) + " of " + length.textContent)
  }

  function choose(item) {
    if (item === current) return
    audio.pause()
    current = item
    started = engaged = false
    audio.src = item.track.source
    seek.disabled = true
    seek.setAttribute("aria-label", "Seek in " + item.track.title)
    length.textContent = time(Math.round(item.track.duration))
    line.textContent = "“" + item.quote + "”"
    details.href = item.url
    status.textContent = ""
    copy.textContent = "Copy song link"
    covers.forEach(cover => { cover.hidden = cover.dataset.cover !== item.song })
    updateButtons()
    updateTime()
  }

  function selectFromUrl() {
    const match = songs.find(item => "#" + item.song === location.hash)
    if (match || !current) choose(match || songs[0])
  }

  function play(item) {
    choose(item)
    status.textContent = ""
    audio.play().catch(error => {
      if (current !== item || error.name === "AbortError") return
      status.textContent = "Couldn’t start the audio. Try the download on the lyrics page."
      updateButtons()
    })
  }

  songs.forEach(item => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = item.link.className
    button.append(...item.link.childNodes)
    item.link.replaceWith(button)
    item.link = button
    button.addEventListener("click", () => {
      if (item === current && !audio.paused) audio.pause()
      else play(item)
    })
  })
  audio.addEventListener("error", () => {
    status.textContent = "Couldn’t load this song. Try the download on the lyrics page."
    updateButtons()
  })
  audio.addEventListener("play", updateButtons)
  audio.addEventListener("pause", updateButtons)
  audio.addEventListener("playing", () => {
    if (!started) report("audio_start")
    started = true
  })
  audio.addEventListener("loadedmetadata", () => { seek.disabled = false })
  audio.addEventListener("timeupdate", () => {
    updateTime()
    if (!started || engaged) return
    let seconds = 0
    for (let i = 0; i < audio.played.length; i++) {
      seconds += audio.played.end(i) - audio.played.start(i)
    }
    if (seconds >= 30) {
      engaged = true
      report("audio_engaged", { engagement_seconds: 30 })
    }
  })
  audio.addEventListener("ended", () => {
    report("audio_complete")
    started = engaged = false
    const next = songs[songs.indexOf(current) + 1]
    if (next) play(next)
    else updateButtons()
  })
  seek.addEventListener("input", () => {
    audio.currentTime = audio.duration * Number(seek.value) / 1000
    updateTime()
  })
  copy.addEventListener("click", async () => {
    const url = new URL("/#" + current.song, location.origin).href
    try {
      await navigator.clipboard.writeText(url)
      copy.textContent = "Link copied"
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => { copy.textContent = "Copy song link" }, 2500)
    } catch {
      status.textContent = "Song link  " + url
    }
  })

  selectFromUrl()
  section.querySelector(".listen-transport").hidden = false
  copy.hidden = false
  window.addEventListener("hashchange", selectFromUrl)
}

mountSampler(document.querySelector(".listen")).catch(() => {
  // The original links work even if streaming data is unreachable.
})

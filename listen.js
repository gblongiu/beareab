// A single audio element outlives the views that control it. Every catalog
// entry has a stable key, including tracks 1 and 3 of the split.
const paths = {
  forward: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
  back: '<path d="M21 12H4m7-7-7 7 7 7"/>',
  grid: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  play: '<path fill="currentColor" stroke="none" d="M6 3.8v16.4c0 .8.9 1.3 1.6.9L21 12.9c.7-.4.7-1.4 0-1.8L7.6 2.9c-.7-.4-1.6.1-1.6.9Z"/>',
  pause: '<path stroke-width="4" d="M8 4v16M16 4v16"/>',
  next: '<path fill="currentColor" stroke="none" d="M4 4v16l13-8Z"/><path stroke-width="2.5" d="M18 4v16"/>',
  previous: '<path fill="currentColor" stroke="none" d="M20 4v16L7 12Z"/><path stroke-width="2.5" d="M6 4v16"/>',
  link: '<path d="M10 14l4-4m-7 1-2 2a4 4 0 0 0 6 6l2-2m4-4 2-2a4 4 0 0 0-6-6l-2 2"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  lyrics: '<path d="M3 5h18M3 10h15M3 15h17M3 20h9"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3Zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3Zm13 0 6 6m0-6-6 6"/>'
}

export function icon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>'
}

export function el(tag, cls, content) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (content !== undefined) node.textContent = content
  return node
}

export function action(label, symbol, cls, run, visible = false) {
  const btn = el("button", cls)
  btn.type = "button"
  btn.setAttribute("aria-label", label)
  btn.title = label
  if (symbol) btn.innerHTML = icon(symbol)
  if (visible) btn.append(document.createTextNode(label))
  btn.addEventListener("click", run)
  return btn
}

export function link(text, href, cls) {
  const a = el("a", cls, text)
  a.href = href
  return a
}

export function clock(seconds) {
  const n = Math.max(0, Math.round(seconds || 0))
  const pad = value => String(value).padStart(2, "0")
  return (n >= 3600 ? Math.floor(n / 3600) + ":" + pad(Math.floor(n / 60) % 60) :
    Math.floor(n / 60)) + ":" + pad(n % 60)
}

export function report(event, song, extra = {}) {
  return window.beareabAnalytics?.track(event, {
    project: song.album.artist, release_id: song.release, release_title: song.album.title,
    track_id: song.key, track_title: song.title, track_number: song.number,
    duration_seconds: Math.round(song.duration), ...extra
  })
}

export function createPlayer(waves, artistTracks) {
  const initial = document.querySelector(".basic-player audio")
  const audio = initial || new Audio()
  const alreadyPlaying = Boolean(initial && (!initial.paused || initial.currentTime > 0))
  if (!alreadyPlaying) {
    audio.removeAttribute("src")
    audio.load()
  }
  audio.controls = false
  audio.preload = "none"
  audio.playsInline = true
  audio.hidden = true
  document.body.append(audio)
  let active = null
  let queue = []
  let playbackOrigin = "manual"
  let listen = null
  let replay = false
  let waitedFor = null
  let pending = 0
  const notify = new EventTarget()
  const change = () => notify.dispatchEvent(new Event("change"))
  let timer
  const toast = el("div", "toast")
  toast.setAttribute("role","status")
  document.body.append(toast)

  function announce(message) {
    toast.textContent = message
    clearTimeout(timer)
    timer = setTimeout(() => { toast.textContent = "" }, 2000)
  }

  function adopt(song, order) {
    active = song
    queue = order
    if (audio.currentTime > 0) begin()
  }

  function begin() {
    if (!active || listen || audio.paused || audio.error || audio.ended) return
    currentRecord = active.release
    const measured = report("audio_start", active, {playback_origin:playbackOrigin})
    listen = {measured, engaged:false}
  }

  // The browser merges overlapping played ranges, so repeating a passage or
  // jumping over one never inflates the amount of the track actually played.
  function playedSeconds() {
    const ranges = audio.played
    let seconds = 0
    for (let i=0; i<ranges.length; i++) seconds += ranges.end(i) - ranges.start(i)
    if (!listen.engaged && seconds >= 30) {
      report("audio_engaged", active, {engagement_seconds:30, playback_origin:playbackOrigin})
      listen.engaged = true
    }
    return seconds
  }

  function finish(ended = false) {
    if (listen?.measured && !audio.error) {
      const seconds = playedSeconds()
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : active.duration
      const fields = {playback_origin:playbackOrigin}
      if (ended) report("audio_complete", active, fields)
      if (duration > 0) {
        const outcome = seconds >= duration * .9 ? "audio_full" :
          seconds >= duration * .1 ? "audio_partial" : "audio_skip"
        report(outcome, active, fields)
      }
    }
    listen = null
  }

  function prepareReplay() {
    // Replaying the same URL otherwise carries the previous played ranges.
    if (!replay && !audio.error) return
    replay = false
    audio.load()
  }

  function toggle(song, order, start = true, origin = "manual") {
    if (!song) return
    if (active === song && !audio.paused && !audio.error && start) {
      audio.pause()
      return
    }
    const switched = active !== song
    if (switched) {
      audio.pause()
      finish()
      if (song.release !== currentRecord) currentRecord = null
      replay = false
      active = song
      waitedFor = null
      audio.src = song.source
    }
    queue = order || song.album.tracks
    // Start playback inside the tap, before rendering or updating lock-screen controls.
    if (start) resume(origin)
    change()
    if (switched && "mediaSession" in navigator && window.MediaMetadata) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: song.title, album: song.album.title, artist: song.album.artist,
          artwork: [{src: song.meta.artwork, sizes:"700x700", type:"image/jpeg"}]
        })
      } catch { /* Lock-screen artwork is optional. */ }
    }
  }

  function resume(origin = "manual") {
    if (!active) return
    const song = active
    // A pause and resume belong to the same listen, including queue playback.
    if (!listen) playbackOrigin = origin
    prepareReplay()
    toast.textContent = ""
    audio.play().catch(error => {
      if (active !== song || error.name === "AbortError") return
      announce(error.name === "NotAllowedError" ? "Tap play to start the song." : "Couldn’t load the song. Tap play to retry.")
      change()
    })
  }

  // An explicit skip can leave a single, but autoplay still ends with its queue.
  function skipOrder(song, order) {
    if (order.length !== 1) return order
    if (song === active && queue.length > 1) return queue
    return artistTracks.get(song.album.artist)
  }

  function step(amount, song = active, order = queue) {
    if (!song) return
    const sequence = skipOrder(song, order)
    // A single's page can stay open as the listener skips through the catalog.
    const from = order.length === 1 && sequence === queue ? active : song
    const position = sequence.indexOf(from)
    const index = position < 0 ? (amount > 0 ? 0 : sequence.length-1) : position + amount
    const next = sequence[(index+sequence.length)%sequence.length]
    if (next && next !== active) toggle(next, sequence)
  }

  function seek(song, order, fraction) {
    if (active !== song) toggle(song, order, false)
    prepareReplay()
    const position = Math.min(1, Math.max(0, fraction))
    if (audio.readyState > 0) {
      audio.currentTime = position * audio.duration
    } else {
      waitedFor = active
      pending = position
      if (audio.networkState !== audio.NETWORK_LOADING && audio.paused) audio.load()
    }
    progress()
  }

  // Use the existing audio element, reporting session and deferred metadata seek.
  function playFrom(song, order, seconds) {
    seek(song, order, seconds / song.duration)
    queue = order
    if (audio.paused) resume()
    sync()
  }

  function progress() {
    document.querySelectorAll("[data-scrub]").forEach(box => {
      const here = active?.key === box.dataset.scrub
      const total = Number(box.dataset.seconds)
      const time = here ? (waitedFor === active ? pending * total : audio.currentTime) : 0
      const fraction = here ? time / (audio.duration || total) : 0
      const range = box.querySelector("input")
      range.value = Math.round(fraction * 10000)
      range.setAttribute("aria-valuetext", clock(time) + " of " + clock(total))
      box.style.setProperty("--done", (100 * fraction) + "%")
      box.querySelector(".time-now").textContent = clock(time)
    })
  }

  // A listen belongs to a song. The sleeve stays open across the whole record,
  // even while the next track buffers or the player is on a different page.
  let currentRecord = null
  let lastSleeve = null
  let spinningSince = null
  let elapsed = 0

  // Browsers can prefer an exact-size site icon over a newly appended one.
  // Swap all the tab icons together, leaving touch icons and the manifest alone.
  const siteIcons = [...document.head.querySelectorAll('link[rel~="icon"]')]
  let coverIcon = null
  let pageTitle = document.title
  function setPageTitle(title) {
    pageTitle = title
    // Safari can keep the favicon it selected at page load.
    const display = currentRecord ? active.title + " — " + active.album.artist : pageTitle
    if (document.title !== display) document.title = display
  }

  function refreshTab() {
    // While a new source buffers, Firefox may prefer a briefly restored
    // 16px site icon over the next cover. Swap directly between covers.
    if (!currentRecord && active && !audio.paused && !audio.error && !audio.ended) return
    setPageTitle(pageTitle)
    const artwork = currentRecord && active.meta.tabIcon
    if (!artwork) {
      if (!coverIcon) return
      coverIcon.remove()
      coverIcon = null
      document.head.append(...siteIcons)
      return
    }
    if (coverIcon?.getAttribute("href") === artwork) return
    // A same-origin PNG also works with canvas fingerprinting protection.
    const next = el("link")
    next.rel = "icon"
    next.type = "image/png"
    next.sizes = "64x64"
    next.href = artwork
    if (coverIcon) coverIcon.replaceWith(next)
    else {
      siteIcons.forEach(node => node.remove())
      document.head.append(next)
    }
    coverIcon = next
  }

  function refreshRecord() {
    const now = performance.now()
    if (spinningSince !== null) elapsed += now - spinningSince
    if (!currentRecord) elapsed = 0
    spinningSince = listen && !audio.paused && !audio.error ? now : null
    const hero = document.querySelector(".catalog-feature")
    const sleeve = hero?.querySelector(".art-slot")
    const sameSleeve = sleeve === lastSleeve
    lastSleeve = sleeve
    if (!sleeve) return
    const open = currentRecord === hero.dataset.tone &&
      (!hero.dataset.recording || hero.dataset.recording === active?.key)
    // Navigation paints the correct position immediately. Only a change in
    // playback on an existing sleeve should animate it sliding in or out.
    const wasOpen = hero.classList.contains("has-playback")
    if (open !== wasOpen) {
      sleeve.classList.toggle("slide-record", sameSleeve)
      hero.classList.toggle("has-playback", open)
    }
    hero.classList.toggle("spinning", open && spinningSince !== null)
    if (open && (!sameSleeve || !wasOpen)) {
      const turn = sleeve.querySelector(".disc-label").getAnimations?.().find(a => a.animationName === "turn")
      if (turn) turn.currentTime = elapsed
    }
  }

  function refresh() {
    document.querySelectorAll("[data-toggle]").forEach(btn => {
      const selected = active?.key === btn.dataset.toggle
      const playing = selected && !audio.paused && !audio.error
      if (btn.classList.contains("is-running") !== playing) {
        btn.classList.toggle("is-running", playing)
        btn.querySelector("svg").outerHTML = icon(playing ? "pause" : "play")
      }
      btn.setAttribute("aria-label", (playing ? "Pause " : "Play ") + btn.dataset.title)
      btn.title = btn.getAttribute("aria-label")
      btn.closest(".track-row, .record, .download-card")?.classList.toggle("is-active", selected)
    })
    document.body.classList.toggle("playing", !audio.paused && !audio.error)
    refreshTab()
    refreshRecord()
    progress()
  }

  function playButton(song, order, cls) {
    const btn = action("Play " + song.title, "play", cls || "round-play", () => toggle(song,order))
    btn.dataset.toggle = song.key
    btn.dataset.title = song.title
    return btn
  }

  function timeline(song, order, plain) {
    const box = el("div","timeline" + (plain ? " flat" : ""))
    box.dataset.scrub = song.key
    box.dataset.seconds = song.duration
    const surface = el("div","wave")
    const range = el("input")
    range.type = "range"
    range.min = 0
    range.max = 10000
    range.value = 0
    range.step = 1
    range.setAttribute("aria-label", "Seek in " + song.title)
    range.addEventListener("input", () => seek(song, order, Number(range.value)/10000))
    range.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
      event.preventDefault()
      const delta = (event.key === "ArrowRight" ? 5 : -5) / song.duration
      seek(song, order, Number(range.value) / 10000 + delta)
    })
    const samples = waves[song.key]
    if (!plain && samples) {
      const peaks = []
      for (let i=0; i<samples.length; i+=3) {
        const amplitude = Math.max(2, Math.round((samples[i]+samples[i+1]+samples[i+2])/6))
        peaks.push("M" + (i+1) + " " + (52-amplitude) + "v" + amplitude*2)
      }
      surface.innerHTML = '<svg viewBox="0 0 384 104" preserveAspectRatio="none" aria-hidden="true"><path d="' + peaks.join("") + '" stroke-width="1.9" stroke="currentColor"/></svg>'
      surface.append(surface.firstChild.cloneNode(true))
    } else surface.classList.add("no-wave")
    surface.append(range)
    box.append(surface,el("span","time-now","0:00"),el("span","time-total",clock(song.duration)))
    return box
  }

  function controls(song, order, compact = false) {
    const group = el("div","transport")
    const steps = el("div","steps")
    const sequence = skipOrder(song, order)
    const canSkip = sequence.length > 1 || (sequence.length && !sequence.includes(song))
    function skip(amount) {
      return action(amount > 0 ? "Next track" : "Previous track", amount > 0 ? "next" : "previous",
        "skip", () => step(amount, song, order))
    }
    if (canSkip) steps.append(skip(-1))
    steps.append(playButton(song, order))
    if (canSkip) steps.append(skip(1))
    group.append(steps, timeline(song,order,compact))
    return group
  }

  const bar = el("aside","now-bar night")
  bar.setAttribute("aria-label","Now playing")
  bar.hidden = true
  document.body.append(bar)
  let shown = null
  let shownOrder
  function refreshDock() {
    if (active && (active !== shown || queue !== shownOrder)) {
      shown = active
      shownOrder = queue
      const cover = el("img")
      cover.alt = ""
      cover.width = cover.height = 54
      cover.src = active.meta.artwork
      const info = link("", active.url,"bar-info")
      const name = el("div")
      const {artist,title} = active.album
      const subtitle = title.startsWith(artist + " / ") ? title : artist + " / " + title
      name.append(el("strong",null,active.title),el("span",null,subtitle))
      info.append(cover,name)
      const wrap = el("div","shell")
      const volume = el("input","volume")
      volume.setAttribute("aria-label","Volume")
      volume.type = "range"
      volume.min = "0"
      volume.max = "1"
      volume.step = "0.02"
      volume.value = audio.volume
      volume.addEventListener("input", () => { audio.volume = Number(volume.value); audio.muted = false })
      const mute = action("Mute","volume","mute", () => {
        if (audio.volume === 0) {
          audio.volume = 1
          audio.muted = false
        } else audio.muted = !audio.muted
      })
      audio.onvolumechange = () => {
        const off = audio.muted || audio.volume === 0
        mute.innerHTML = icon(off ? "mute" : "volume")
        mute.setAttribute("aria-label", off ? "Unmute" : "Mute")
        mute.title = mute.getAttribute("aria-label")
        volume.value = audio.muted ? 0 : audio.volume
      }
      audio.onvolumechange()
      const close = action("Stop and close player","close","close-bar", () => {
        audio.pause()
        finish()
        currentRecord = null
        active = shown = null
        waitedFor = null
        audio.removeAttribute("src")
        audio.load()
        if ("mediaSession" in navigator) navigator.mediaSession.metadata = null
        change()
      })
      wrap.append(info,controls(active, queue, true),mute,volume,close)
      bar.replaceChildren(wrap)
    }
    const inline = active && document.querySelector('main .transport [data-toggle="' + active.key + '"]')
    const rect = inline?.getBoundingClientRect()
    const visible = active && (!inline || inline.dataset.toggle !== active.key ||
      rect.bottom < document.querySelector(".site-header").offsetHeight || rect.top > window.innerHeight - 10)
    bar.hidden = !visible
    document.body.classList.toggle("docked", Boolean(visible))
  }
  function sync() { refreshDock(); refresh() }
  audio.addEventListener("loadedmetadata", () => {
    if (waitedFor && waitedFor === active) {
      waitedFor = null
      audio.currentTime = pending * audio.duration
    }
    progress()
  })
  audio.addEventListener("timeupdate", () => {
    progress()
    if (listen?.measured && !listen.engaged && !audio.error) playedSeconds()
  })
  audio.addEventListener("playing", () => {
    begin()
    sync()
  })
  audio.addEventListener("play",sync)
  audio.addEventListener("pause",sync)
  audio.addEventListener("ended", () => {
    if (!listen || !audio.ended || audio.error) return
    finish(true)
    replay = true
    const next = queue[queue.indexOf(active) + 1]
    if (next) toggle(next, queue, true, "autoplay")
    else currentRecord = null
    sync()
  })
  window.addEventListener("pagehide", event => {
    if (!event.persisted) finish()
  })
  window.addEventListener("beareab-analytics-disabled", () => {
    if (listen) listen.measured = false
  })
  if ("mediaSession" in navigator) {
    const actions = { play:()=>resume(), pause:()=>audio.pause(), nexttrack:()=>step(1), previoustrack:()=>step(-1) }
    for (const [name,fn] of Object.entries(actions)) {
      try { navigator.mediaSession.setActionHandler(name, fn) } catch { /* Browser lacks this control. */ }
    }
  }
  window.addEventListener("scroll",refreshDock,{passive:true})
  window.addEventListener("resize",refreshDock)
  audio.addEventListener("error", () => {
    if (!active || !audio.error) return
    listen = null
    currentRecord = null
    announce("Couldn’t load the song. Tap play to retry.")
    sync()
  })
  return {
    get active(){return active}, get queue(){return queue},
    adoptInitial(song, order) { if (alreadyPlaying) adopt(song, order) },
    toggle, controls, playButton, playFrom, sync, announce, setPageTitle,
    onChange(fn){ notify.addEventListener("change", fn) }
  }
}

import {action, clock, createPlayer, el, icon, link, report} from "./listen.js?v=20261228-5"

const one = (selector, parent=document) => parent.querySelector(selector)
const all = (selector, parent=document) => [...parent.querySelectorAll(selector)]
const menu = one(".menu-toggle")
function toggleMenu(open) {
  if (menu.getAttribute("aria-expanded") === String(open)) return
  menu.setAttribute("aria-expanded", String(open))
  menu.textContent = open ? "Close" : "Menu"
  one(".site-header").classList.toggle("open", open)
}
one("#navigation").before(menu)
menu.hidden = false
menu.addEventListener("click", () => toggleMenu(menu.getAttribute("aria-expanded") !== "true"))
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    toggleMenu(false)
    menu.focus()
  }
})
document.addEventListener("click", e => {
  if (!menu.contains(e.target)) toggleMenu(false)
})

async function load(filename) {
  const r = await fetch("/" + filename + ".json?v=20261228-4")
  if (!r.ok) throw new Error("Unavailable " + filename)
  return r.json()
}

const [albums, data, lyrics, waves] = await Promise.all([
  load("music-catalog"), load("music-release-metadata"), load("music-lyrics").catch(()=>({})),
  load("waveforms").catch(()=>({}))
])
const releases = Object.keys(albums)
const slug=word=>word.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")
const tracks = releases.flatMap(id => {
  const album = albums[id]
  return album.tracks.map(song => {
    const key = id + ":" + song.number
    const anchor = id + "-track-" + song.number
    const page = "/music/" + id + "/"
    const words = lyrics[key]
    return Object.assign(song, { album, key, release:id, meta:data[id], anchor, page, words,
      url: page + slug(song.title) + "/",
      sheet: words ? page + "lyrics/" + slug(song.title) + "/" : null
    })
  })
})
const artistTracks = new Map([...new Set(tracks.map(t=>t.album.artist))]
  .map(artist=>[artist,tracks.filter(t=>t.album.artist===artist)]))
const player = createPlayer(waves, artistTracks)
if (one("[data-home-player]")) {
  const homeQueue = all("[data-song]").map(a=>tracks.find(t=>t.release===a.dataset.release && t.number===Number(a.dataset.number)))
  player.adoptInitial(homeQueue[0],homeQueue)
} else if (one("[data-catalog-player]")) {
  player.adoptInitial(tracks[0],artistTracks.get(tracks[0].album.artist))
}
const record = id => Object.hasOwn(albums,id) ? albums[id] : null
const single = song => song.album.tracks.length === 1
const art = (song,size=700) => song.meta.artwork.replace("/downloads/","/optimized/").replace(".jpg","-" + size + ".webp")
function artwork(song, small=false) {
  const img = el("img")
  img.alt = small ? "" : song.meta.artworkAlt
  img.width = img.height = small ? 64 : 700
  img.src = art(song, small ? 480 : 700)
  return img
}

function openPanel(label, content) {
  const dialog = el("dialog","drawer")
  const head = el("div","dialog-head")
  dialog.setAttribute("aria-label", label)
  head.append(el("h2",null,label),action("Close","close","dismiss",()=>dialog.close()))
  dialog.append(head,content)
  dialog.addEventListener("close",()=>dialog.remove(),{once:true})
  dialog.addEventListener("click",event=>{
    if (event.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (event.clientX < r.x || event.clientX > r.right || event.clientY < r.y || event.clientY > r.bottom) dialog.close()
  })
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}

// Measure the widest written line once in the site's typeface. Container units
// then keep the same size across all verses, even when the phone rotates.
async function fitLyrics(root, words) {
  if (!words || !document.fonts || !CSS.supports("width", "1cqi")) return
  await document.fonts.ready
  if (!root.isConnected) return
  const sample = el("p","verse",words)
  sample.style.cssText = "position:absolute;visibility:hidden;white-space:pre;width:max-content;font-optical-sizing:none;margin:0"
  root.append(sample)
  const lineEms = sample.getBoundingClientRect().width / parseFloat(getComputedStyle(sample).fontSize)
  sample.remove()
  // Leave a little room for subpixel rounding across the entire line.
  if (lineEms) root.style.setProperty("--lyric-fit", (96 / lineEms) + "cqi")
}

function lyricPanel(song) {
  const text = el("div","dialog-content song-lyrics")
  text.append(el("p","eyebrow",song.album.artist + " / " + song.album.title))
  for (const verse of song.words.split(/\n\n+/)) text.append(el("p","verse",verse))
  for (const note of [song.credits, song.lyricsCredit]) if (note) text.append(el("p","lyrics-credit",note))
  text.append(link("Open lyric page ↗",song.sheet,"more"))
  const dialog = openPanel(song.title,text)
  one(".dialog-head",dialog).prepend(player.playButton(song,song.album.tracks))
  fitLyrics(text,song.words)
  player.sync()
  report("lyrics_view",song)
}

function files(song) {
  const content = el("div","dialog-content")
  const options = el("div","format-options")
  for (const file of song.meta.downloads) {
    const a=link("",file.url,"format-option")
    a.setAttribute("aria-label",file.label)
    a.append(el("span","format-name",file.name),el("span","format-detail",file.size))
    options.append(a)
  }
  downloadLabels(options,song)
  content.append(el("p",null,song.meta.rightsNote || "Choose a format. Each ZIP includes the cover art."),options)
  openPanel("Download " + song.album.title,content)
}

function downloadLabels(parent,song) {
  all(".format-option",parent).forEach(a => {
    a.dataset.release = song.release
    a.dataset.artist = song.album.artist
    a.dataset.title = song.album.title
  })
}
function copyButton(song) {
  return action("Copy song link","link","copy-link",async () => {
    const url = new URL(song.url,location.origin).href
    try {
      await navigator.clipboard.writeText(url)
      player.announce("Link copied for " + song.title)
    } catch {
      const box = el("div","dialog-content")
      const text = el("input")
      text.setAttribute("aria-label","Song link")
      text.value = url
      text.readOnly = true
      box.append(text)
      openPanel("Copy song link",box)
      text.select()
    }
  })
}

const tagPath=(type,value)=>"/music/"+type+"s/"+slug(value)+"/"
const songGenres=song=>song.guide ? [...song.guide.primary,...song.guide.secondary,...song.guide.additional] : []
const voice=song=>song.guide?.descriptors.includes("instrumental")?"instrumental":"vocal"
const terms=song=>song.guide ? [...songGenres(song),...song.guide.moods,...song.guide.descriptors,
  voice(song),songGenres(song).includes("Screamo")?"skramz":""] : []

function songTags(cls,names,descriptions=[]) {
  const tags=el("span",cls)
  function add(a) {
    if(tags.childNodes.length) tags.append(" · ")
    tags.append(a)
  }
  for(const [type,values] of [["genre",names],["mood",descriptions]]) {
    for(const name of values) {
      const value=slug(name)
      const a=link(name,tagPath(type,name))
      a.dataset[type]=value
      add(a)
    }
  }
  return tags
}

function trackList(order, inDialog=false) {
  const list=el("ol","track-list")
  for (const song of order) {
    const row = el("li","track-row")
    if (!inDialog) row.id = song.anchor
    const play = player.playButton(song,order,"track-start")
    if (!inDialog) {
      const cover = el("span","track-art")
      const image = artwork(song,true)
      image.loading = "lazy"
      cover.append(image,play.querySelector("svg"))
      play.append(cover)
    }
    play.prepend(el("span","track-no",String(song.number).padStart(2,"0")))
    const title=el("span","track-title")
    for (const part of song.title.split("_")) {
      if (title.hasChildNodes()) title.append("_",el("wbr"))
      title.append(part)
    }
    play.append(title)
    row.append(play)
    if (song.words) row.append(link("Lyrics",song.sheet,"words-link"))
    row.append(el("span","duration",clock(song.duration)),copyButton(song))
    if(song.guide) row.append(songTags("track-genres",[...song.guide.primary,...song.guide.secondary]))
    if (song.credits) row.append(el("p","credit",song.credits))
    if (song.lyricsCredit) row.append(el("p","credit",song.lyricsCredit))
    list.append(row)
  }
  return list
}

const showQueue = song => {
  const box=el("div","dialog-content")
  box.append(trackList(song.album.tracks,true),link("Full release ↗",song.page,"more"))
  const dialog = openPanel(song.album.title,box)
  dialog.addEventListener("click",event=>{ if (event.target.closest(".track-start")) dialog.close() })
  player.sync()
}

function sleeve(song, artLink) {
  const disc = el("span","disc")
  const label = el("span","disc-label")
  label.append(el("b",null,song.album.artist),el("small",null,String(new Date(song.meta.date).getUTCFullYear())))
  disc.setAttribute("aria-hidden","true")
  disc.append(label)
  artLink.prepend(disc)
}

function releasePicker(root,song) {
  const counter = el("div","browse-releases")
  const index = releases.indexOf(song.release)
  function move(amount) {
    const id = releases[(index + amount + releases.length) % releases.length]
    const target = player.active?.release === id ? player.active : albums[id].tracks[0]
    featured(root, target, true)
    player.sync()
    const key=amount===1 ? ".next-release" : ".previous-release"
    one(key,root).focus({preventScroll:true})
  }
  const position=el("span","micro",String(index+1).padStart(2,"0")+" / "+releases.length)
  position.setAttribute("aria-label","Release " + (index+1) + " of " + releases.length)
  counter.append(action("Previous release","back","previous-release",()=>move(-1)),position,
    action("Next release","forward","next-release",()=>move(1)))
  return counter
}

const featureOrders = new WeakMap()
function featured(root, song, isCatalog) {
  const id = song.release
  const {album,meta}=song
  const order = song===player.active ? player.queue : isCatalog ? artistTracks.get(album.artist) : album.tracks
  const sameSong = one("[data-scrub]",root)?.dataset.scrub === song.key
  if (sameSong && featureOrders.get(root)===order) return
  featureOrders.set(root,order)
  if (sameSong) {
    one(".transport",root).replaceWith(player.controls(song,order))
    return
  }
  const info = el("div","record-info")
  const label = el("div","byline")
  const date = new Date(meta.date + "T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})
  const type=id==="eyesplice-split" ? "Split" : meta.releaseType.replace("Release","")
  label.append(el("span","eyebrow",album.artist),el("span",null,type),el("span",null,date))
  const title=el(isCatalog?"h2":"h1",album.title.length>9?"long-title":"")
  if (isCatalog) title.append(link(album.title,song.page))
  else title.textContent = album.title
  const intro = el("div","release-intro")
  if(isCatalog) {
    const top = el("div","feature-top")
    top.append(label,releasePicker(root,song))
    title.setAttribute("aria-live","polite")
    intro.append(top,title)
  } else intro.append(label,title)
  const note = el("p","record-text")
  for(const word of meta.description.split(/(\belectronic\b)/i)) {
    note.append(word.toLowerCase()==="electronic" ? link(word,"/music.html#ucygrx") : word)
  }
  const playerWrap = el("div","console")
  if (!single(song)) {
    const track = el("div","playing-title")
    track.append(el("span","track-no",String(song.number).padStart(2,"0")),el("strong",null,song.title))
    if (isCatalog) track.append(action("Track list","list","tiny-link",()=>showQueue(song),true))
    else track.append(link("Track list ↓","#listen","tiny-link"))
    playerWrap.append(track)
  }
  playerWrap.append(player.controls(song,order))
  const options = el("div","record-links")
  if (song.words) options.append(action("Lyrics","lyrics","",()=>lyricPanel(song),true))
  options.append(action("Download","download","",()=>files(song),true))
  options.append(link("Bandcamp ↗",meta.bandcamp),copyButton(song))
  info.append(intro,note)
  if(album.genres) note.append(songTags("player-genres",album.genres))
  info.append(playerWrap,options)
  root.style.setProperty("--cover", 'url("' + art(song,480) + '")')
  // Keep the same sleeve and rotating label between songs on a record.
  if (root.dataset.tone===id && one(".disc",root)) {
    one(".record-info",root).replaceWith(info)
    return
  }
  const group = el("div","shell release-layout")
  const artLink = isCatalog ? link("",song.page,"art-slot") : el("div","art-slot")
  if (isCatalog) artLink.setAttribute("aria-label","Open " + album.title)
  artLink.append(artwork(song))
  sleeve(song,artLink)
  group.append(artLink,info)
  root.classList.remove("has-playback","spinning")
  root.dataset.tone=id
  root.replaceChildren(group)
}

let changed = ()=>{}
let fragment = ()=>{}
function home() {
  const slot=one("[data-home-player]")
  const picks = all("[data-song]").map(a => {
    const song=albums[a.dataset.release].tracks.find(t=>t.number===Number(a.dataset.number))
    return {song,a,slug:a.dataset.song}
  })
  const order=picks.map(p=>p.song)
  const run=picks.filter(p=>p.a.closest("#instrumentals")).map(p=>p.song)
  const playAll=one("[data-play-instrumentals]")
  playAll.hidden=false
  playAll.insertAdjacentHTML("afterbegin",icon("play"))
  playAll.addEventListener("click",()=>player.playFrom(run[0],run,0))
  function show(song) {
    if (!order.includes(song)) return
    const sequence=song===player.active && player.queue.length>1 ? player.queue : run.includes(song) ? run : order
    if (one("[data-scrub]",slot)?.dataset.scrub===song.key && featureOrders.get(slot)===sequence) return
    featureOrders.set(slot,sequence)
    const caption = el("div","home-caption")
    const name = link(song.title,song.url,"home-title")
    const labels=el("div")
    const source = single(song) ? "Single" : song.album.title
    labels.append(el("span","micro",source + " · " + song.meta.date.slice(0,4)),name)
    const pic=link("",song.page,"mini-cover")
    pic.append(artwork(song,true))
    pic.setAttribute("aria-label","Open " + song.album.title)
    caption.append(pic,labels,copyButton(song))
    const actions = el("div","home-actions")
    if (song.words) actions.append(action("Lyrics","lyrics","",()=>lyricPanel(song),true))
    else if(voice(song)==="instrumental") actions.append(link("Instrumental",tagPath("mood","instrumental")))
    actions.append(action("Free download","download","",()=>files(song),true),link("Bandcamp ↗",song.meta.bandcamp))
    slot.replaceChildren(caption,player.controls(song,sequence),actions)
  }
  for (const pick of picks) {
    const button=run.includes(pick.song) ? player.playButton(pick.song,run) : player.playButton(pick.song,order,"card-play")
    pick.a.replaceWith(button)
  }
  changed=()=>{ if(order.includes(player.active)) show(player.active) }
  fragment=()=>{
    const requested=picks.find(p=>"#"+p.slug===location.hash)
    // Preserve previously shared links to tracks no longer on the home page.
    if (!requested && location.hash) {
      const archived=tracks.find(t=>t.words && "#"+t.title.toLowerCase()===location.hash)
      if (archived) {
        const destination = new URL(archived.url, location.href)
        destination.search = location.search
        location.replace(destination.href)
        return
      }
    }
    show(requested?.song || (order.includes(player.active)?player.active:order[0]))
    if(requested)window.scrollTo({top:0,behavior:"instant"})
  }
  fragment()
}

function releasePage(main) {
  const album=record(main.dataset.release)
  let song=album.tracks.find(t=>"#"+t.anchor===location.hash) ||
    album.tracks.find(t=>t===player.active) || album.tracks[0]
  const show=s=>featured(one("[data-release-hero]"),s,false)
  show(song)
  const mount = one("[data-release-player]")
  if (mount.classList.contains("guide-list")) songCards(main,album.tracks)
  else mount.replaceChildren(trackList(album.tracks))
  downloadLabels(main,song)
  changed=()=>{if (album.tracks.includes(player.active))show(player.active)}
  fragment=()=>{
    const next=album.tracks.find(t=>"#"+t.anchor===location.hash)
    if (next) {
      show(next)
      if (!next.guide) return window.scrollTo({top:0,behavior:"instant"})
    }
    revealSong()
  }
  fragment()
}

function trackPage(main) {
  const song=record(main.dataset.release).tracks.find(t=>t.number===Number(main.dataset.track))
  one(".catalog-feature",main).style.setProperty("--cover", 'url("' + art(song,480) + '")')
  one("[data-track-player]",main).replaceChildren(player.controls(song,[song]))
  one(".track-download",main).insertAdjacentHTML("afterbegin",icon("download"))
  one(".words-link",main)?.insertAdjacentHTML("afterbegin",icon("lyrics"))
  const copy=copyButton(song)
  copy.append(el("span",null,"Copy link"))
  one(".record-links",main).append(copy)
  const related=one(".related-link",main)
  if (related) {
    related.hidden=false
    related.addEventListener("click",()=>similarSongs(song))
  }
}

function sheet(main) {
  const album = record(main.dataset.release)
  const song = album.tracks.find(t=>t.number===Number(main.dataset.track))
  const mount=one("[data-lyric-player]")
  mount.id=song.anchor
  mount.replaceChildren(player.controls(song,[song]),copyButton(song))
  fitLyrics(one(".song-lyrics",main),song.words)
  downloadLabels(main,song)
  report("lyrics_view",song)
}

function catalog() {
  const feature=one("[data-catalog-player]")
  const menu=one(".catalog-nav nav")
  const input=one("#find")
  const results=one("#matches")
  const count=one(".result-count")
  const clean=s=>s.toLowerCase().replace(/[’']/g,"").replace(/[^a-z0-9]+/g," ").trim()
  let filter="catalog"
  const sections=all(".download-catalog")
  const show=song=>featured(feature,song,true)
  const view=one(".view-switch")
  let tracksMode=Boolean(history.state?.showTracks)
  input.value=history.state?.musicQuery || ""
  function rememberSearch() {
    history.replaceState({...history.state,musicQuery:input.value,showTracks:tracksMode},"")
  }
  view.hidden=false
  for (const btn of all("button",view)) {
    const isTracks=btn.dataset.mode==="tracks"
    btn.insertAdjacentHTML("afterbegin",icon(isTracks?"list":"grid"))
    btn.addEventListener("click",()=>{
      tracksMode=isTracks
      input.value=""
      rememberSearch()
      redraw()
    })
  }
  const cards=all(".download-card")
  for (const card of cards) {
    const id=card.id.replace(/-download$/,"")
    const album=record(id)
    downloadLabels(card,album.tracks[0])
    const picture=one("picture",card)
    const cover=link("","/music/"+id+"/","cover")
    cover.setAttribute("aria-label","Open " + album.title)
    picture.replaceWith(cover)
    cover.append(picture)
    const play = player.playButton(album.tracks[0],album.tracks,"card-play")
    play.dataset.title=album.title
    card.append(play)
    const overview=one(".release-overview",card)
    const meta=one(".release-meta",overview)
    const type=id==="eyesplice-split"?"Split":data[id].releaseType.replace("Release","")
    meta.textContent = type + " · " + data[id].date.slice(0,4) + " · " + clock(album.tracks.reduce((a,s)=>a+s.duration,0))
    overview.append(meta)
    one("details",card).hidden=true
  }
  function redraw() {
    const q=clean(input.value)
    all("a",menu).forEach(a=>a.setAttribute("aria-current",String(a.hash==="#"+filter)))
    const list=Boolean(q) || tracksMode
    for(const btn of all("button",view)) btn.setAttribute("aria-pressed",String((btn.dataset.mode==="tracks")===list))
    for (const section of sections) section.hidden=list || (filter!=="catalog" && section.id!==filter)
    results.replaceChildren()
    results.hidden=!list
    count.textContent=""
    if (!list) {
      player.sync()
      return
    }
    const compact=q.replaceAll(" ","")
    const tagMatches=text=>clean(text).replaceAll(" ","").includes(compact)
    const found=tracks.filter(song=>(filter==="catalog" || filter===song.album.artist) &&
      ([song.title,song.album.title,song.album.artist,song.words||""].some(text=>clean(text).includes(q)) ||
        terms(song).some(tagMatches)))
    if(q) count.textContent = found.length ? found.length + (found.length===1?" track":" tracks") :
      "No matches. Try a shorter title or a few words from a song."
    for (const song of found) {
      const row=el("article","result")
      const detail=el("div","result-info")
      const words=el("div")
      const title=link("",song.url)
      title.append(el("strong",null,song.title))
      words.append(title,el("small",null,song.album.artist+" / "+song.album.title))
      if(song.guide) {
        const {moods,descriptors,primary,secondary}=song.guide
        const genres=songGenres(song).filter(g=>primary.includes(g)||secondary.includes(g)||q&&tagMatches(g))
        const tags=q ? [...new Set([...moods,...descriptors].filter(tagMatches))] : moods
        words.append(songTags("match-genre",genres,tags))
      }
      if(q && song.words) {
        const match = song.words.split("\n").find(line=>clean(line).includes(q))
        if(match)words.append(el("span","snippet","“"+match+"”"))
      }
      const thumbnail=artwork(song,true)
      thumbnail.loading="lazy"
      const artLink=link("",song.url)
      artLink.append(thumbnail)
      artLink.setAttribute("aria-label","Open "+song.title)
      detail.append(artLink,words)
      row.append(player.playButton(song,found),detail)
      if(song.words)row.append(link("Lyrics",song.sheet,"words-link"))
      row.append(el("span","duration",clock(song.duration)))
      results.append(row)
    }
    player.sync()
  }
  one(".search-tools").hidden=false
  input.addEventListener("input",()=>{rememberSearch();redraw()})
  menu.addEventListener("click",event=>{
    const a=event.target.closest("a")
    if (!a || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    filter=a.hash.slice(1)
    history.replaceState(history.state,"",a.hash)
    redraw()
  })
  fragment=()=>{
    const hash=location.hash.slice(1)
    if(["beareab","ucygrx","catalog"].includes(hash)) {
      filter=hash
      redraw()
      if (hash!=="catalog" && !player.active)show(tracks.find(t=>t.album.artist===hash))
      one("#catalog").scrollIntoView({behavior:"instant"})
      return
    }
    const song=tracks.find(t=>t.anchor===hash) || record(hash.replace(/-download$/,""))?.tracks[0]
    if(song) {
      show(song)
      window.scrollTo({top:0,behavior:"instant"})
    }
  }
  show(player.active || tracks[0])
  changed=()=>{if(player.active)show(player.active)}
  one("main").classList.add("ready")
  redraw()
  fragment()
}

// A shared primary genre counts more than a passing resemblance. A weighted
// intersection over union keeps densely tagged songs from winning by default.
function affinityTags(guide) {
  const weights=new Map()
  for(const [role,weight] of [["primary",6],["secondary",3],["additional",1],["moods",2],["descriptors",1]]) {
    const facet=["moods","descriptors"].includes(role)?"mood":"genre"
    for(const name of guide[role]) weights.set(facet+":"+slug(name),weight)
  }
  return weights
}
function similarity(a,b) {
  let shared=0,total=0
  for(const tag of new Set([...a.keys(),...b.keys()])) {
    const x=a.get(tag)||0,y=b.get(tag)||0
    shared+=Math.min(x,y)
    total+=Math.max(x,y)
  }
  return shared/total
}

// Keep the album and playlist running orders separate. Following a link
// never changes what is playing. Only a play or cue action changes the queue.
function similarSongs(song) {
  const seed=affinityTags(song.guide)
  const order=tracks.filter(t=>t.guide && t!==song)
    .map(t=>[t,similarity(seed,affinityTags(t.guide))])
    .filter(([,score])=>score>0).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([t])=>t)
  const list=el("div","dialog-content related-songs")
  for(const track of order) {
    const row=el("div")
    const title=link("",track.url)
    title.append(el("strong",null,track.title),el("span","micro",track.album.title))
    row.append(player.playButton(track,order),title,el("span","duration",clock(track.duration)))
    list.append(row)
  }
  const dialog=openPanel("More like "+song.title,list)
  list.addEventListener("click",e=>{if(e.target.closest("button,a")) dialog.close()})
  player.sync()
}

// The static page contains all the tags and links. Only the compact layout
// collapses them. Remember an open song when a listener follows a tag and returns.
function expandSong(row,open) {
  row.querySelector(".song-toggle").setAttribute("aria-expanded",String(open))
  row.classList.toggle("expanded",open)
}
function revealSong() {
  const row=document.getElementById(location.hash.slice(1))
  // The unenhanced page is taller. Re-align section links once the compact
  // list has its final height, including when opening a shared URL directly.
  if (row?.matches(".guide-song")) expandSong(row,true)
  else if (!row?.matches("#history,#songs,#listen")) return
  row.scrollIntoView({behavior:"instant"})
}
function songSummary(row,song,open) {
  const title=one("h2",row)
  const toggle=el("button","song-toggle")
  toggle.type="button"
  toggle.setAttribute("aria-label",song.title+" — song details")
  toggle.append(el("span",null,song.title),el("span","duration",clock(song.duration)))
  const panels=all(".guide-foot,.guide-terms,.credit",row)
  toggle.setAttribute("aria-controls",panels.map((panel,i)=>panel.id=row.id+"-panel-"+i).join(" "))
  toggle.addEventListener("click",()=>{
    expandSong(row,!row.classList.contains("expanded"))
    const openSongs=all(".guide-song.expanded").map(item=>item.id)
    history.replaceState({...history.state,openSongs},"")
  })
  title.append(toggle)
  title.after(songTags("quick-genres",song.guide.primary))
  expandSong(row,open)
}

function songCards(main,albumOrder) {
  const rows=all(".guide-song",main)
  const order=albumOrder || rows.map(row=>tracks.find(t=>t.key===row.dataset.key))
  const saved=history.state?.openSongs
  for(const [i,row] of rows.entries()) {
    const song=order[i]
    songSummary(row,song,saved ? saved.includes(row.id) : rows.length===1)
    one(".guide-mp3",row).replaceWith(player.playButton(song,order))
    const copy=copyButton(song)
    one(".guide-permalink",row).replaceWith(copy)
    const file=one(".track-download",row)
    const longLabel=el("span","download-label")
    longLabel.append(...file.childNodes)
    file.append(longLabel,el("span","compact-label","MP3"))
    file.insertAdjacentHTML("afterbegin",icon("download"))
    one(".words-link",row)?.insertAdjacentHTML("afterbegin",icon("lyrics"))
    copy.append(el("span","compact-label","Copy link"))
    const jump=one(".cue",row)
    const cue=action(jump.textContent,"play","cue",()=>player.playFrom(song,order,song.guide.cue),true)
    cue.setAttribute("aria-label","Play "+song.title+" from "+clock(song.guide.cue))
    jump.replaceWith(cue)
    const related=action("More like this",null,"related-link",()=>similarSongs(song),true)
    related.setAttribute("aria-label","More like "+song.title)
    cue.after(related)
  }
  main.classList.add("song-summaries")
  if(!albumOrder) {
    fragment=revealSong
    fragment()
  }
  const play=one(".guide-play",main)
  if(play) {
    play.hidden=false
    play.insertAdjacentHTML("afterbegin",icon("play"))
    play.addEventListener("click",()=>player.playFrom(order[0],order,0))
  }
}

function genreDirectory(main) {
  // Follow links shared before the albums had their own song cards.
  const params=new URLSearchParams(location.search)
  const album=record(params.get("album"))
  const song=tracks.find(t=>t.guide && slug(t.title)===(location.hash.slice(1)||params.get("like")))
  if(song) return location.replace(song.url)
  for(const kind of ["genre","mood"]) {
    const value=params.get(kind)
    if(!value) continue
    const known=tracks.some(t=>t.guide && (kind==="genre" ? songGenres(t) :
      [...t.guide.moods,...t.guide.descriptors]).some(name=>slug(name)===value))
    if(known) return location.replace(tagPath(kind,value))
  }
  if(album) return location.replace(album.tracks[0].page+"#listen")
  const search=one(".scene-index input",main)
  const searchKey=word=>slug(word.normalize("NFD").replace(/[\u0300-\u036f]/g,"")).replace(/-/g,"")
  const entries=all(".scene-index nav a",main).map(link=>[link,searchKey(link.textContent)])
  const status=one(".scene-index [role=status]",main)
  function filter() {
    const query=searchKey(search.value)
    let count=0
    for(const [link,terms] of entries) {
      link.hidden=!terms.includes(query)
      if(!link.hidden) count++
    }
    status.textContent=!query?"":count ? count+(count===1?" genre":" genres") : "No matches. Try a genre, place or decade."
  }
  search.parentElement.hidden=false
  search.value=history.state?.genreQuery||""
  search.addEventListener("input",()=>{
    history.replaceState({...history.state,genreQuery:search.value},"")
    filter()
  })
  filter()
}

function radio() {
  for (const row of all("[data-radio]")) {
    const song = tracks.find(t => t.key === row.dataset.radio)
    if (song) row.replaceChildren(player.controls(song, [song]))
  }
}

function mount() {
  const main=one("main")
  changed=()=>{}
  fragment=()=>{}
  if (one("[data-home-player]")) home()
  else if (one("[data-catalog-player]")) catalog()
  else if (main.classList.contains("release-page")) releasePage(main)
  else if (main.classList.contains("track-page")) trackPage(main)
  else if (main.classList.contains("lyric-page")) sheet(main)
  else if (main.classList.contains("playlist")) songCards(main)
  else if (main.classList.contains("genres")) genreDirectory(main)
  else if (main.classList.contains("press")) radio()
  player.sync()
  window.beareabAnalytics?.refresh?.()
}
player.onChange(()=>{
  const prev=document.activeElement
  const skip=prev.closest(".transport") && prev.matches(".skip") ? prev.title : null
  const container=prev.closest(".now-bar") ? ".now-bar" : "main"
  changed()
  player.sync()
  if(skip && !prev.isConnected) {
    all(container+" .skip").find(x=>x.title===skip)?.focus({preventScroll:true})
  }
})
window.addEventListener("hashchange",()=>{fragment();player.sync()})
mount()

// Preserve playback only while the listener has a track loaded. Serve normal
// links otherwise. Keep document metadata and back/forward navigation in sync.
let loadedPath=location.pathname + location.search
let navigation
async function visit(url, push) {
  navigation?.abort()
  const request=navigation=new AbortController()
  try {
    const response=await fetch(url,{signal:request.signal})
    if (!response.ok || response.redirected) throw new Error("Use browser navigation")
    const doc=new DOMParser().parseFromString(await response.text(),"text/html")
    const next=one("main#main",doc)
    if (!next || !one(".site-header",doc) || !one("script[type=module]",doc)) throw new Error("Not a site page")
    if (request.signal.aborted) return
    if(push) {
      history.replaceState({...history.state,scrollY},"")
      history.pushState(null,"",url)
    }
    loadedPath=location.pathname + location.search
    one("dialog[open]")?.close()
    one(".basic-player audio",next)?.remove()
    one("main").replaceWith(next)
    player.setPageTitle(doc.title)
    const metadata='meta[name=description],meta[name=robots],meta[property],meta[name^="twitter:"],link[rel=canonical],link[rel=prev],link[rel=next],script[type="application/ld+json"]'
    all(metadata,document.head).forEach(n=>n.remove())
    document.head.append(...all(metadata,doc.head))
    all(".nav-list a").forEach(a=>{
      a.removeAttribute("aria-current")
      if (one(".nav-list a[aria-current]",doc)?.getAttribute("href")===a.getAttribute("href")) a.setAttribute("aria-current","page")
    })
    window.scrollTo({top:0,behavior:"instant"})
    next.tabIndex=-1
    next.focus({preventScroll:true})
    mount()
    if (!push && Number.isFinite(history.state?.scrollY)) {
      window.scrollTo({top:history.state.scrollY,behavior:"instant"})
    } else if (url.hash && !url.hash.includes("-track-") && !one("[data-catalog-player]")) {
      document.getElementById(url.hash.slice(1))?.scrollIntoView({behavior:"instant"})
    }
    player.sync()
  } catch (error) {
    if (!request.signal.aborted) location.assign(url.href)
  }
}

document.addEventListener("click",event=>{
  const a=event.target.closest("a[href]")
  if (event.defaultPrevented || event.button!==0 || !a || a.target || a.hasAttribute("download") ||
    event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const url=new URL(a.href)
  if(url.origin!==location.origin || !/^\/(?:[\w-]+\.html|music\/[\w/-]+\/)?$/.test(url.pathname)) return
  if(url.pathname+url.search===loadedPath && url.hash) {
    if (url.hash===location.hash && document.getElementById(url.hash.slice(1))?.matches(".guide-song")) {
      event.preventDefault()
      fragment()
      player.sync()
    }
    return
  }
  if(!player.active) return
  event.preventDefault()
  visit(url,true)
})
window.addEventListener("popstate",()=>{
  navigation?.abort()
  if(location.pathname+location.search===loadedPath) return
  visit(new URL(location.href),false)
})

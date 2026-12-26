import {action, clock, createPlayer, el, icon, link, report} from "./listen.js?v=20261226-5"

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
  const r = await fetch("/" + filename + ".json?v=20261226-5")
  if (!r.ok) throw new Error("Unavailable " + filename)
  return r.json()
}

const [albums, data, lyrics, waves] = await Promise.all([
  load("music-catalog"), load("music-release-metadata"), load("music-lyrics").catch(()=>({})),
  load("waveforms").catch(()=>({}))
])
const player = createPlayer(waves)
const releases = Object.keys(albums)
const tracks = releases.flatMap(id => {
  const album = albums[id]
  return album.tracks.map(song => {
    const key = id + ":" + song.number
    const anchor = id + "-track-" + song.number
    const page = "/music/" + id + "/"
    const words = lyrics[key]
    return Object.assign(song, { album, key, release:id, meta:data[id], anchor, page, words,
      url: page + "#" + anchor,
      sheet: words ? page + "lyrics/" + song.title.toLowerCase() + "/" : null
    })
  })
})
if (one("[data-home-player]")) {
  const homeQueue = all("[data-song]").map(a=>tracks.find(t=>t.release===a.dataset.release && t.number===Number(a.dataset.number)))
  player.adoptInitial(homeQueue[0],homeQueue)
} else if (one("[data-catalog-player]")) {
  player.adoptInitial(tracks[0],tracks.filter(t=>t.album.artist===tracks[0].album.artist))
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

function lyricPanel(song) {
  const text = el("div","dialog-content song-lyrics")
  text.append(el("p","eyebrow",song.album.artist + " / " + song.album.title))
  for (const verse of song.words.split(/\n\n+/)) text.append(el("p","verse",verse))
  for (const note of [song.credits, song.lyricsCredit]) if (note) text.append(el("p","lyrics-credit",note))
  text.append(link("Open lyric page ↗",song.sheet,"more"))
  const dialog = openPanel(song.title,text)
  one(".dialog-head",dialog).prepend(player.playButton(song,song.album.tracks))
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
function copyButton(song, path=song.url) {
  return action("Copy song link","link","copy-link",async () => {
    const url = new URL(path,location.origin).href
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

const guideUrl=song=>"/music/genres/#"+song.title.toLowerCase()
const songGenres=song=>song.guide ? [...song.guide.primary,...song.guide.secondary] : []
const terms=song=>song.guide ? [...songGenres(song),...song.guide.moods,...song.guide.descriptors,
  song.words?"vocal":"instrumental",songGenres(song).includes("Screamo")?"skramz":""] : []

function trackList(order, inDialog=false) {
  const list=el("ol","track-list")
  for (const song of order) {
    const row = el("li","track-row")
    if (!inDialog) row.id = song.anchor
    const play = player.playButton(song,order,"track-start")
    play.prepend(el("span","track-no",String(song.number).padStart(2,"0")))
    play.append(el("span","track-title",song.title))
    row.append(play)
    if (song.words) row.append(link("Lyrics",song.sheet,"words-link"))
    row.append(el("span","duration",clock(song.duration)),copyButton(song))
    if(song.guide) row.append(link(songGenres(song).join(" · ")+" ↗",guideUrl(song),"track-genres"))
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

function sleeve(root, song, artLink) {
  const disc = el("span","disc")
  const label = el("span","disc-label")
  label.append(el("b",null,song.album.artist),el("small",null,String(new Date(song.meta.date).getUTCFullYear())))
  disc.setAttribute("aria-hidden","true")
  disc.append(label)
  artLink.prepend(disc)
  const counter = el("div","browse-releases")
  const index = releases.indexOf(song.release)
  function move(amount) {
    const id = releases[(index + amount + releases.length) % releases.length]
    const target = albums[id].tracks[0]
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

function featured(root, song, isCatalog) {
  if (one("[data-scrub]", root)?.dataset.scrub === song.key) return
  const id = song.release
  const {album,meta}=song
  const order = isCatalog ? tracks.filter(item => item.album.artist === album.artist) : album.tracks
  const group = el("div","shell release-layout")
  const artLink = isCatalog ? link("",song.page,"art-slot") : el("div","art-slot")
  if (isCatalog) artLink.setAttribute("aria-label","Open " + album.title)
  const existing=one(".art-slot picture",root)
  const cover=existing && one("img",existing).getAttribute("src")===meta.artwork ? existing : artwork(song)
  artLink.append(cover)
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
    top.append(label,sleeve(root,song,artLink))
    title.setAttribute("aria-live","polite")
    intro.append(top,title)
  } else intro.append(label,title)
  const note = el("p","record-text",meta.description)
  const playerWrap = el("div","console")
  if (!single(song)) {
    const track = el("div","playing-title")
    track.append(el("span","track-no",String(song.number).padStart(2,"0")),el("strong",null,song.title))
    if (isCatalog) track.append(action("Track list","list","tiny-link",()=>showQueue(song),true))
    playerWrap.append(track)
  }
  playerWrap.append(player.controls(song,order))
  const options = el("div","record-links")
  if (song.words) options.append(action("Lyrics","lyrics","",()=>lyricPanel(song),true))
  options.append(action("Download","download","",()=>files(song),true))
  options.append(link("Bandcamp ↗",meta.bandcamp),copyButton(song))
  info.append(intro,note)
  if(song.guide) note.append(link(song.guide.primary.join(" · ")+" ↗",guideUrl(song),"player-genres"))
  info.append(playerWrap,options)
  group.append(artLink,info)
  root.style.setProperty("--cover", 'url("' + art(song,480) + '")')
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
  function show(song) {
    if (one("[data-scrub]", slot)?.dataset.scrub === song.key) return
    const slug = picks.find(p=>p.song===song)?.slug
    if (!slug) return
    const caption = el("div","home-caption")
    const name = link(song.title,song.url,"home-title")
    const labels=el("div")
    const source = single(song) ? "Single" : song.album.title
    labels.append(el("span","micro",source + " · " + song.meta.date.slice(0,4)),name)
    const pic=link("",song.page,"mini-cover")
    pic.append(artwork(song,true))
    pic.setAttribute("aria-label","Open " + song.album.title)
    caption.append(pic,labels,copyButton(song,"/#"+slug))
    const actions = el("div","home-actions")
    if (song.words) actions.append(action("Lyrics","lyrics","",()=>lyricPanel(song),true))
    else actions.append(link("Instrumental · "+song.album.title,song.url))
    actions.append(action("Free download","download","",()=>files(song),true),link("Bandcamp ↗",song.meta.bandcamp))
    slot.replaceChildren(caption,player.controls(song,order),actions)
  }
  for (const pick of picks) {
    const button=player.playButton(pick.song,order,"card-play")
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
  mount.replaceChildren(trackList(album.tracks))
  downloadLabels(main,song)
  changed=()=>{if (album.tracks.includes(player.active))show(player.active)}
  fragment=()=>{
    const next=album.tracks.find(t=>"#"+t.anchor===location.hash)
    if (next) { show(next); window.scrollTo({top:0,behavior:"instant"}) }
  }
  fragment()
}

function sheet(main) {
  const album = record(main.dataset.release)
  const song = album.tracks.find(t=>t.number===Number(main.dataset.track))
  const mount=one("[data-lyric-player]")
  mount.id=song.anchor
  mount.replaceChildren(player.controls(song,[song]),copyButton(song,song.sheet))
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
  let tracksMode=false
  view.hidden=false
  for (const btn of all("button",view)) {
    const isTracks=btn.dataset.mode==="tracks"
    btn.insertAdjacentHTML("afterbegin",icon(isTracks?"list":"grid"))
    btn.addEventListener("click",()=>{
      tracksMode=isTracks
      input.value=""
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
    const found=tracks.filter(song=>(filter==="catalog" || filter===song.album.artist) &&
      [song.title,song.album.title,song.album.artist,song.words||"",...terms(song)].some(text=>clean(text).includes(q)))
    if(q) count.textContent = found.length ? found.length + (found.length===1?" track":" tracks") :
      "No matches. Try a shorter title or a few words from a song."
    for (const song of found) {
      const row=el("article","result")
      const detail=link("",song.url,"result-info")
      const words=el("div")
      words.append(el("strong",null,song.title),el("small",null,song.album.artist+" / "+song.album.title))
      if(song.guide)words.append(el("small","match-genre",songGenres(song).join(" · ")+" / "+song.guide.moods.join(", ")))
      if(q && song.words) {
        const match = song.words.split("\n").find(line=>clean(line).includes(q))
        if(match)words.append(el("span","snippet","“"+match+"”"))
      }
      const thumbnail=artwork(song,true)
      thumbnail.loading="lazy"
      detail.append(thumbnail,words)
      row.append(player.playButton(song,found),detail)
      if(song.words)row.append(link("Lyrics",song.sheet,"words-link"))
      row.append(el("span","duration",clock(song.duration)))
      results.append(row)
    }
    player.sync()
  }
  one(".search-tools").hidden=false
  input.addEventListener("input",redraw)
  menu.addEventListener("click",event=>{
    const a=event.target.closest("a")
    if (!a || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    filter=a.hash.slice(1)
    history.replaceState(null,"",a.hash)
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

// The guide keeps ordinary release links and timed MP3s usable without JS.
function listeningGuide(main) {
  const filters=one(".guide-filters",main)
  const controls=all(".guide-filters select",main)
  const slug=word=>word.toLowerCase().replace(/[^a-z0-9]+/g,"-")
  const rows=all(".guide-song",main).map(row=>{
    const song=tracks.find(t=>t.key===row.dataset.key)
    const guide=song.guide
    const genre=[...guide.primary,...guide.secondary].map(slug)
    const fields={genre,with:genre,mood:guide.moods.map(slug),voice:[song.words?"vocal":"instrumental"]}
    const jump=one(".cue",row)
    const cue=action(jump.textContent,"play","cue",()=>player.playFrom(song,order,guide.cue),true)
    cue.setAttribute("aria-label","Play "+song.title+" from "+clock(guide.cue))
    jump.replaceWith(cue)
    one(".guide-permalink",row).replaceWith(copyButton(song,"/music/genres/#"+row.id))
    return {row,song,fields}
  })
  let order=[]
  function address() {
    const url=new URL(location.pathname,location.origin)
    for(const field of controls) if(field.value) url.searchParams.set(field.name,field.value)
    return url
  }
  function filterSongs(write=false) {
    const fits=(item,ignore)=>controls.every(f=>!f.value || f===ignore || item.fields[f.name].includes(f.value))
    const matches=rows.filter(item=>fits(item))
    const previous=order
    order=matches.map(item=>item.song)
    player.replaceQueue(previous,order)
    for(const item of rows) {
      item.row.hidden=!matches.includes(item)
      if(!item.row.hidden) {
        const play=player.playButton(item.song,order,"round-play")
        one(".guide-mp3,[data-toggle]",item.row).replaceWith(play)
      }
    }
    if(filters) {
      // Recalculate available combinations without making any filter a dead end.
      for(const field of controls) {
        const other=controls.find(f=>f.name===(field.name==="genre"?"with":"genre"))
        for(const option of field.options) {
          const value=option.value
          const available=rows.filter(item=>fits(item,field)&&item.fields[field.name].includes(value)).length
          const duplicate=["genre","with"].includes(field.name)&&value===other.value
          option.disabled=Boolean(value && value!==field.value && (duplicate || !available))
          if(value) {
            option.dataset.caption ||= option.textContent
            option.textContent=option.dataset.caption+" ("+available+")"
          }
        }
      }
      const time=clock(order.reduce((n,s)=>n+s.duration,0))
      one("[role=status]",main).textContent=order.length ?
        order.length+(order.length===1?" song":" songs")+" · "+time : "No songs match. Reset or change a filter."
      const share=one(".guide-share",main)
      share.hidden=false
      share.disabled=!order.length
      if(write) {
        const url=new URL(location.href)
        for(const f of controls) f.value ? url.searchParams.set(f.name,f.value) : url.searchParams.delete(f.name)
        url.hash=""
        history.replaceState(null,"",url)
        loadedPath=url.pathname+url.search
      }
    }
    player.sync()
  }
  if(filters) {
    const incoming=new URLSearchParams(location.search)
    for(const field of controls) field.value=incoming.get(field.name)||""
    filters.hidden=false
    one(".guide-reset",main).hidden=false
    filters.addEventListener("change",()=>filterSongs(true))
    one(".guide-reset",main).addEventListener("click",()=>{
      for(const field of controls) field.value=""
      filterSongs(true)
      controls[0].focus({preventScroll:true})
    })
    const share=one(".guide-share",main)
    share.insertAdjacentHTML("afterbegin",icon("link"))
    share.addEventListener("click",async()=>{
      const url=address().href
      try {
        await navigator.clipboard.writeText(url)
        player.announce("Selection link copied")
      } catch {
        const box=el("div","dialog-content")
        const input=el("input")
        input.setAttribute("aria-label","Selection link")
        input.readOnly=true
        input.value=url
        box.append(input)
        openPanel("Copy selection link",box)
        input.select()
      }
    })
  }
  filterSongs()
  fragment=()=>{
    const target=document.getElementById(location.hash.slice(1))
    if(target && main.contains(target)) target.scrollIntoView({behavior:"instant"})
  }
  fragment()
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
  else if (main.classList.contains("lyric-page")) sheet(main)
  else if (main.classList.contains("listening-guide")) listeningGuide(main)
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
      if(one("main.listening-guide")) {
        const notes=all(".guide-song:has(details[open])").map(row=>row.id)
        history.replaceState({guideY:scrollY,notes},"")
      }
      history.pushState(null,"",url)
    }
    loadedPath=location.pathname + location.search
    one("dialog[open]")?.close()
    one(".basic-player audio",next)?.remove()
    one("main").replaceWith(next)
    document.title=doc.title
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
    if (!push && next.classList.contains("listening-guide") && Number.isFinite(history.state?.guideY)) {
      for(const id of history.state.notes) {
        const details=document.getElementById(id)?.querySelector("details")
        if(details) details.open=true
      }
      window.scrollTo({top:history.state.guideY,behavior:"instant"})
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
  if (!player.active || event.defaultPrevented || event.button!==0 || !a || a.target || a.hasAttribute("download") ||
    event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const url=new URL(a.href)
  if(url.origin!==location.origin || !/^\/(?:[\w-]+\.html|music\/[\w/-]+\/)?$/.test(url.pathname)) return
  if(url.pathname+url.search===loadedPath && url.hash) {
    if (url.hash===location.hash && url.hash.includes("-track-")) {
      event.preventDefault()
      fragment()
      player.sync()
    }
    return
  }
  event.preventDefault()
  visit(url,true)
})
window.addEventListener("popstate",()=>{
  if(location.pathname+location.search!==loadedPath)visit(new URL(location.href),false)
})

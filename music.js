import {action, clock, createPlayer, el, icon, link, report} from "./listen.js?v=20261226-7"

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
  const r = await fetch("/" + filename + ".json?v=20261226-7")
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

const guidePath="/music/genres/"
const slug=word=>word.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")
const songGenres=song=>song.guide ? [...song.guide.primary,...song.guide.secondary,...song.guide.additional] : []
const voice=song=>song.guide?.descriptors.includes("instrumental")?"instrumental":"vocal"
const terms=song=>song.guide ? [...songGenres(song),...song.guide.moods,...song.guide.descriptors,
  voice(song),songGenres(song).includes("Screamo")?"skramz":""] : []

function songTags(song,cls,names,descriptions=[]) {
  const tags=el("span",cls)
  const context="?from="+song.release
  function add(a) {
    if(tags.childNodes.length) tags.append(" · ")
    tags.append(a)
  }
  for(const [type,values] of [["genre",names],["mood",descriptions]]) {
    for(const name of values) {
      const value=slug(name)
      const a=link(name,guidePath+"?"+type+"="+value+"&from="+song.release)
      a.dataset[type]=value
      add(a)
    }
  }
  const more=link("All tags",guidePath+context+"#"+slug(song.title),"all-tags")
  more.setAttribute("aria-label","All tags and listening notes for "+song.title)
  add(more)
  return tags
}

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
    if(song.guide) row.append(songTags(song,"track-genres",[...song.guide.primary,...song.guide.secondary]))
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
  const note = el("p","record-text")
  for(const word of meta.description.split(/(\belectronic\b)/i)) {
    note.append(word.toLowerCase()==="electronic" ? link(word,"/music.html#ucygrx") : word)
  }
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
  if(song.guide) note.append(songTags(song,"player-genres",song.guide.primary))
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
    else if(voice(song)==="instrumental") actions.append(link("Instrumental",guidePath+"?mood=instrumental&from="+song.release))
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
      const detail=el("div","result-info")
      const words=el("div")
      const title=link("",song.url)
      title.append(el("strong",null,song.title))
      words.append(title,el("small",null,song.album.artist+" / "+song.album.title))
      if(song.guide) {
        const {moods,descriptors,primary,secondary}=song.guide
        const genres=songGenres(song).filter(g=>primary.includes(g)||secondary.includes(g)||q&&clean(g).includes(q))
        const tags=q ? [...moods,...descriptors].filter(d=>clean(d).includes(q)) : moods
        words.append(songTags(song,"match-genre",genres,tags))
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

// Only catalog values can become filters. Keep shared links independent of
// navigation context, campaign parameters and any other incoming query string.
const pluralFilters=["genre","mood","album","exclude"]
function guideState(params,choices) {
  const state={}
  for(const [key,allowed] of Object.entries(choices)) {
    let values=params.getAll(key)
    if(key==="genre") values.push(...params.getAll("with"))
    values=values.filter(value=>allowed.has(value))
    state[key]=pluralFilters.includes(key) ? [...new Set(values)] : values[0]||""
  }
  if(state.like) state.mix=""
  return state
}

function guideAddress(state,share=false) {
  const url=new URL(guidePath,location.origin)
  for(const [key,items] of Object.entries(state)) {
    if(share && key==="from") continue
    for(const value of [].concat(items)) if(value) url.searchParams.append(key,value)
  }
  return url
}

function withFilter(state,key,value) {
  const next={...state}
  if(pluralFilters.includes(key)) {
    const values=state[key]
    next[key]=values.includes(value) ? values.filter(v=>v!==value) : [...values,value]
    if(key==="genre") next.exclude=state.exclude.filter(v=>v!==value)
    if(key==="exclude") next.genre=state.genre.filter(v=>v!==value)
    if(key==="album" && !next.album.length) next.from=state.album[0]
  } else {
    next[key]=value
  }
  return next
}

function accepts(fields,state) {
  if(state.album.length && !state.album.includes(fields.album) || state.voice && state.voice!==fields.voice) return false
  if(state.exclude.some(g=>fields.genre.includes(g))) return false
  const test=(want,have)=>!want.length || (state.match==="any" ?
    want.some(k=>have.includes(k)) : want.every(k=>have.includes(k)))
  return test(state.genre,fields[state.tier||"genre"]) && test(state.mood,fields.mood)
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

const searchKey=word=>slug(word.normalize("NFD").replace(/[\u0300-\u036f]/g,"")).replace(/-/g,"")

// A short row of common choices opens into the full alphabetical list.
// Keep every checkbox in the document so focus and checked state survive filtering.
function tagPicker(filters,rows) {
  const buttons=all("button[data-group]",filters)
  const search=one("#tag-search",filters)
  const more=one(".show-tags",filters)
  const clear=one(".clear-group",filters)
  const noResults=one(".filter-empty",filters)
  const names={genre:"genres",mood:"moods & sounds",album:"releases",exclude:"exclusions"}
  const prompts={genre:"Find a genre",mood:"Find a mood or sound",album:"Find a release",exclude:"Find a genre to leave out"}
  const groups={}
  for(const button of buttons) {
    const key=button.dataset.group
    const panel=one("#choices-"+key,filters)
    const items=all("input",panel).map(input=>{
      const label=input.parentElement
      const name=one("span",label).textContent
      // A common passing influence shouldn't crowd a defining sound out of the short list.
      const tag=(key==="exclude"?"genre":key)+":"+input.value
      const weight=rows.reduce((sum,row)=>sum+(row.weights.get(tag)||0),0)
      const terms=[searchKey(name),searchKey(input.value)]
      return {input,label,number:one("small",label),terms,weight}
    })
    groups[key]={items,button,panel}
    button.addEventListener("click",()=>open(key))
  }
  let active="genre", expanded=false, order=[]
  function open(key) {
    active=key
    expanded=false
    search.value=""
    search.placeholder=prompts[key]
    search.setAttribute("aria-label",prompts[key])
    for(const [id,{panel,button}] of Object.entries(groups)) {
      panel.hidden=id!==key
      button.setAttribute("aria-pressed",id===key)
    }
    more.setAttribute("aria-controls","choices-"+key)
    refresh(true)
  }
  function refresh(reorder=false) {
    const {items,panel}=groups[active]
    const query=searchKey(search.value)
    const whole=expanded||Boolean(query)
    if(reorder) {
      // Show the most useful options first, without moving a checkbox under a click.
      order=whole||active==="album" ? items : [...items].sort((a,b)=>
        b.input.checked-a.input.checked || a.input.disabled-b.input.disabled ||
        Boolean(b.count)-Boolean(a.count) || b.weight-a.weight)
      panel.replaceChildren(...order.map(i=>i.label))
      panel.scrollTop=0
    }
    let found=0
    for(const [position,item] of order.entries()) {
      const {label}=item
      label.hidden=query ? !item.terms.some(term=>term.includes(query)) : !expanded && position>=8 && !item.input.checked
      if(!label.hidden) found++
    }
    noResults.hidden=found>0
    more.hidden=items.length<=8 || Boolean(query)
    more.setAttribute("aria-expanded",expanded)
    more.textContent=expanded?"Show fewer ↑":"Show all "+items.length+" "+(active==="exclude"?"genres":names[active])+" ↓"
    panel.classList.toggle("full",whole)
    clear.hidden=!items.some(i=>i.input.checked)
    clear.textContent="Clear "+names[active]
  }
  search.addEventListener("input",()=>refresh(true))
  one("button",noResults).addEventListener("click",()=>{
    search.value=""
    refresh(true)
    search.focus()
  })
  more.addEventListener("click",()=>{
    expanded=!expanded
    refresh(true)
    if(!expanded) filters.scrollIntoView({block:"nearest"})
  })
  return {
    open,
    clearWith(fn){clear.addEventListener("click",()=>{
      fn(active)
      open(active)
      groups[active].button.focus({preventScroll:true})
    })},
    update(state,pool) {
      for(const [key,{items,button}] of Object.entries(groups)) {
        const size=state[key].length
        one("span",button).textContent=size||""
        for(const item of items) {
          const {input,number}=item
          const value=input.value
          input.checked=state[key].includes(value)
          // The number beside a tag counts matching tracks, or tracks to remove.
          const candidate=withFilter(state,key,value)
          const countState=key==="exclude" ? {...state,exclude:state.exclude.filter(v=>v!==value)} :
            (key==="album"||state.match==="any") ? {...candidate,[key]:[value]} : input.checked?state:candidate
          const count=pool.filter(row=>accepts(row.fields,countState) &&
            (key!=="exclude" || row.fields.genre.includes(value))).length
          item.count=count
          // Keep exclusions in place as listeners add other releases to their mix.
          input.disabled=!input.checked && (key==="exclude" ? !pool.some(row=>accepts(row.fields,candidate)) : !count)
          number.textContent=key==="exclude" && count ? "−"+count : count
          number.setAttribute("aria-label",count+(count===1?" song":" songs")+(key==="exclude"?" to remove":""))
        }
      }
      refresh()
    }
  }
}

function sceneSearch(main) {
  const index=one(".scene-index",main)
  const search=one("input",index)
  const entries=all("nav>div",index).map(row=>[row,searchKey(row.textContent)])
  const status=one("[role=status]",index)
  search.parentElement.hidden=false
  function filterScenes() {
    const query=searchKey(search.value)
    let count=0
    for(const [row,terms] of entries) {
      row.hidden=!terms.includes(query)
      if(!row.hidden) count++
    }
    status.textContent=!query?"":count ? count+(count===1?" scene":" scenes") : "No scenes found. Try a genre, place or decade."
  }
  search.addEventListener("input",()=>{
    filterScenes()
    history.replaceState({...history.state,sceneQuery:search.value},"")
  })
  if(history.state?.sceneQuery) {
    search.value=history.state.sceneQuery
    filterScenes()
  }
}


let restoreGuide
// Remember which guide started playback across visits to lyrics and histories.
const guideQueues=new WeakMap()
function listeningGuide(main) {
  sceneSearch(main)
  const filters=one(".guide-filters",main)
  const list=one(".guide-list",main)
  const play=one(".guide-play",main)
  const status=one(".guide-toolbar [role=status]",main)
  let order=[]
  const rows=all(".guide-song",main).map(row=>{
    const song=tracks.find(t=>t.key===row.dataset.key)
    const g=song.guide
    const fields={genre:songGenres(song).map(slug),mood:[...g.moods,...g.descriptors].map(slug),
      album:song.release,voice:voice(song)}
    for(const role of ["primary","secondary","additional"]) fields[role]=g[role].map(slug)
    const jump=one(".cue",row)
    const cue=action(jump.textContent,"play","cue",()=>player.playFrom(song,order,g.cue),true)
    cue.setAttribute("aria-label","Play "+song.title+" from "+clock(g.cue))
    jump.replaceWith(cue)
    one(".guide-permalink",row).replaceWith(copyButton(song,guidePath+"#"+row.id))
    return {row,song,fields,weights:affinityTags(g)}
  })

  for(const mark of all("a.timecode",main)) {
    const song=rows.find(item=>item.row.id===mark.dataset.track).song
    const button=action(mark.textContent,null,"timecode",()=>player.playFrom(song,order,Number(mark.dataset.position)),true)
    button.setAttribute("aria-label",mark.getAttribute("aria-label"))
    button.title=button.getAttribute("aria-label")
    mark.replaceWith(button)
  }
  const view=one(".guide-view",main)
  const expand=all(".expand-song",list)
  view.hidden=false
  function compact(on) {
    list.classList.toggle("compact",on)
    view.textContent=on?"Full guide":"Track list"
    view.insertAdjacentHTML("afterbegin",icon(on?"grid":"list"))
    for(const btn of expand) btn.hidden=!on
  }
  compact(false)
  view.addEventListener("click",()=>compact(!list.classList.contains("compact")))
  for(const btn of expand) {
    btn.addEventListener("click",()=>{
      const row=btn.closest("article")
      compact(false)
      row.scrollIntoView({behavior:"instant"})
      one("h2 a",row).focus({preventScroll:true})
    })
  }

  function show(matches) {
    order=matches.map(item=>item.song)
    if(guideQueues.get(player.queue)===location.pathname) player.replaceQueue(player.queue,order)
    guideQueues.set(order,location.pathname)
    for(const item of rows) item.row.hidden=!matches.includes(item)
    matches.forEach(({row,song},index)=>{
      // DOM order, keyboard traversal and player order must always agree.
      if(list.children[index]!==row) list.insertBefore(row,list.children[index])
      one(".guide-mp3,[data-toggle]",row).replaceWith(player.playButton(song,order,"round-play"))
    })
    play.disabled=!order.length
    status.textContent=order.length ? order.length+(order.length===1?" song":" songs")+" · "+
      clock(order.reduce((n,s)=>n+s.duration,0)) : "No matches. Remove a tag or choose All songs."
    player.sync()
  }
  play.hidden=false
  play.insertAdjacentHTML("afterbegin",icon("play"))
  play.addEventListener("click",()=>{if(order.length) player.playFrom(order[0],order,0)})

  if(filters) {
    const picker=tagPicker(filters,rows)
    const choices={}
    for(const field of all("input[name]",filters)) {
      if(!choices[field.name]) choices[field.name]=new Map()
      if(field.value) choices[field.name].set(field.value,field.nextElementSibling.textContent)
    }
    const keys=Object.keys(choices)
    const radios=all("input[type=radio]",filters)
    const mixes=all(".guide-sets [data-mix]",main)
    choices.from=choices.album
    choices.mix=new Map(mixes.map(a=>[a.dataset.mix,a.textContent]))
    choices.like=new Map(rows.map(item=>[item.row.id,item.song.title]))
    const empty=guideState(new URLSearchParams(),choices)
    const chips=one(".guide-chips",main)
    const context=one(".guide-context",main)
    const copy=one(".mix-copy",main)
    const reset=one(".guide-reset",main)
    const back=one(".guide-back",main)
    const share=one(".guide-share",main)
    const options=one(".guide-options",filters)
    const tagLinks=all("a[data-genre],a[data-mood]",list)
    let state
    const read=()=>guideState(new URLSearchParams(location.search),choices)
    function pathFor(key) {
      const ids=mixes.find(a=>a.dataset.mix===key)?.dataset.songs.split(" ")
      return ids?.map(id=>rows.find(item=>item.row.id===id))
    }
    function ranking(seed) {
      return rows.map(item=>[item,similarity(seed.weights,item.weights)])
        .filter(([,score])=>score>0).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([item])=>item)
    }
    function chip(key,value,caption) {
      const wrap=el("span","guide-chip")
      const remove=action("Remove "+caption,null,"",()=>{
        const next=withFilter(state,key,pluralFilters.includes(key)?value:"")
        change(next,true)
      })
      remove.append(caption,el("span",null,"×"))
      wrap.append(remove)
      chips.append(wrap)
    }

    function render(next) {
      state=next
      const seed=rows.find(item=>item.row.id===state.like)
      const mix=mixes.find(a=>a.dataset.mix===state.mix)
      const pool=seed ? ranking(seed) : pathFor(state.mix)||rows
      const matches=pool.filter(item=>accepts(item.fields,state))
      const from=state.album.length===1?state.album[0]:state.from
      chips.replaceChildren()
      context.replaceChildren()
      for(const a of all(".guide-sets a",main)) {
        const selected=a===mix || !a.dataset.mix && state.voice==="instrumental"
        if(selected) a.setAttribute("aria-current","true")
        else a.removeAttribute("aria-current")
      }
      if(mix) chip("mix",state.mix,mix.textContent)
      if(seed) chip("like",state.like,"Like "+seed.song.title)
      copy.hidden=!mix && !seed
      copy.textContent=mix?.dataset.copy || (seed ? "The closest matches to "+seed.song.title+" by genre and feel. A red underline marks a shared tag." : "")

      for(const key of keys) {
        for(const value of [].concat(state[key])) {
          if(!value) continue
          const caption=choices[key].get(value)
          chip(key,value,(key==="exclude"?"Without ":"")+caption)
        }
      }
      for(const radio of radios) {
        radio.checked=radio.value===state[radio.name]
        const candidate=withFilter(state,radio.name,radio.value)
        radio.disabled=!radio.checked && !!radio.value && !pool.some(row=>accepts(row.fields,candidate))
      }
      picker.update(state,pool)
      for(const genre of state.genre) {
        const name=choices.genre.get(genre).split(" (")[0]
        context.append(link(name+" history ↗",guidePath+genre+"/","history"))
      }
      for(const tag of tagLinks) {
        const key=tag.dataset.genre?"genre":"mood"
        const value=tag.dataset[key]
        const selected=state[key].includes(value)
        const target=withFilter(state,key,value)
        if(!target.from && target.album.length<2) target.from=tag.closest(".guide-song").dataset.key.split(":")[0]
        // A different role on a visible song should still lead somewhere.
        if(!selected && key==="genre" && target.tier && !pool.some(i=>accepts(i.fields,target))) target.tier=""
        // A note can mention a sound outside this selection. In that case,
        // take listeners to the catalog matches and preserve the album link.
        const outside=!selected && tag.closest(".guide-reading") && !pool.some(i=>accepts(i.fields,target))
        tag.href=guideAddress(outside ? {...empty,from:target.from,[key]:[value]} : target)
        if(selected) tag.setAttribute("aria-current","true")
        else tag.removeAttribute("aria-current")
        tag.classList.toggle("shared",Boolean(seed?.weights.has(key+":"+value)))
        tag.title=(selected?"Remove ":outside?"See all songs tagged ":"Filter by ")+tag.textContent
      }
      back.hidden=!from
      if(from) {
        back.textContent="All on "+albums[from].title
        back.href=guideAddress({...empty,album:[from]})
      }
      share.disabled=!matches.length
      show(matches)
    }
    function change(next,move=false) {
      const url=guideAddress(next)
      navigation?.abort()
      if(url.href!==location.href) {
        history.replaceState({...history.state,guideY:scrollY},"")
        history.pushState(null,"",url)
        loadedPath=url.pathname+url.search
      }
      render(next)
      if(move) {
        filters.focus({preventScroll:true})
        filters.scrollIntoView({block:"start",behavior:"instant"})
      }
    }
    restoreGuide=()=>{
      const next=read()
      render(next)
      if(location.hash) fragment()
      loadedPath=location.pathname+location.search
      if(Number.isFinite(history.state?.guideY)) window.scrollTo({top:history.state.guideY,behavior:"instant"})
    }
    for(const node of [filters,reset,share,one(".guide-sets",main)]) node.hidden=false
    filters.addEventListener("change",event=>{
      const {name,value}=event.target
      if(keys.includes(name)) change(withFilter(state,name,value))
    })
    picker.clearWith(key=>change({...state,[key]:[]}))
    reset.addEventListener("click",()=>{
      change({...empty,from:state.album.length===1?state.album[0]:state.from},true)
      picker.open("genre")
    })
    main.addEventListener("click",event=>{
      const a=event.target.closest("a")
      if(!a || event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if(a.pathname!==guidePath || !a.search || a.hash) return
      event.preventDefault()
      const next=guideState(new URL(a.href).searchParams,choices)
      if(!next.album.length && (state.from || state.album.length===1)) next.from=state.from || state.album[0]
      change(next,true)
      picker.open(a.dataset.mood?"mood":"genre")
    })
    share.insertAdjacentHTML("afterbegin",icon("link"))
    share.addEventListener("click",async()=>{
      const url=guideAddress(state,true).href
      try {
        await navigator.clipboard.writeText(url)
        player.announce("Mix link copied")
      } catch {
        const box=el("div","dialog-content")
        const input=el("input")
        input.setAttribute("aria-label","Selection link")
        input.readOnly=true
        input.value=url
        box.append(input)
        openPanel("Copy mix link",box)
        input.select()
      }
    })
    render(read())
    picker.open(state.mood.length && !state.genre.length?"mood":"genre")
    options.open=Boolean(state.match||state.voice||state.tier)
    if(!location.hash && (state.genre.length||state.mood.length||state.album.length||state.mix||state.like||state.voice||state.exclude.length)) {
      filters.scrollIntoView({behavior:"instant"})
    }
  } else show(rows)

  fragment=()=>{
    if(filters) {
      const current=guidePath+(location.hash==="#scenes"?"#scenes":"")
      for(const a of all(".nav-list a")) {
        if(a.getAttribute("href")===current) a.setAttribute("aria-current","page")
        else a.removeAttribute("aria-current")
      }
    }
    const target=document.getElementById(location.hash.slice(1))
    if(target && main.contains(target)) {
      if(target.matches(".guide-song")) compact(false)
      target.scrollIntoView({behavior:"instant"})
    }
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
  restoreGuide=null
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
        history.replaceState({...history.state,guideY:scrollY,notes},"")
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
      for(const id of history.state.notes||[]) {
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
  if (event.defaultPrevented || event.button!==0 || !a || a.target || a.hasAttribute("download") ||
    event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  // Jump between the directory and controls without discarding a mix.
  if(location.pathname===guidePath && location.search && a.closest(".nav-list") && a.pathname===guidePath) {
    event.preventDefault()
    const target=a.hash||"#filters"
    if(location.hash===target) fragment()
    else location.hash=target
    return
  }
  if(!player.active) return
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
  navigation?.abort()
  if(location.pathname+location.search===loadedPath) return
  if(restoreGuide && location.pathname===guidePath) restoreGuide()
  else visit(new URL(location.href),false)
})

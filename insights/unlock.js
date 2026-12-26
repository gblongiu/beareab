(() => {
  'use strict'
  const el = id => document.getElementById(id)
  const input = el('keyfile'), status = el('status'), button = el('choose')
  if (window.top !== window.self || !window.crypto?.subtle || !window.DecompressionStream) {
    status.textContent = 'Open this page directly in a current browser over HTTPS.'
    button.disabled = true
    return
  }
  // Compatibility with a cached copy of the original key-only page.
  const modern = Boolean(el('setup-passkey'))
  const SLOT = 'beareab.owner.passkey.v1', LOCK = 'beareab.owner.locked.v1'
  const enc = new TextEncoder(), random = n => crypto.getRandomValues(new Uint8Array(n))
  const decode = s => Uint8Array.from(atob(s), ch=>ch.charCodeAt(0))
  const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  const canUse = modern && window.PublicKeyCredential && navigator.credentials && location.hostname === 'beareab.com'
  let saved, locked = false, pending, countdown, active, busy=false, storage=false
  try {
    saved = JSON.parse(localStorage.getItem(SLOT))
    storage = true
  } catch {}
  try {
    locked = sessionStorage.getItem(LOCK) === '1'
    sessionStorage.removeItem(LOCK)
  } catch { locked=true }
  const clock = () => {
    clearTimeout(countdown)
    countdown=setTimeout(()=>{ discard();show('Setup timed out. Choose the key file again.') },90000)
  }
  function discard(){
    clearTimeout(countdown)
    pending?.bytes.fill(0)
    pending=null
  }
  window.addEventListener('pagehide',()=>{active?.abort();discard()})
  function show(text=''){
    status.textContent=text
    button.disabled=busy
    if(!modern)return
    const returning=!!(canUse && saved)
    el('hint').textContent=pending
      ? 'Use your personal passkey to protect an encrypted copy of the key in this browser. Keep your original key file as a backup.'
      : returning?'Verify with your passkey to open your private dashboard.':'Select your owner key file to open your private dashboard.'
    el('setup-option').hidden=!!pending || !canUse || !storage || !!saved
    el('setup-passkey').disabled=busy
    el('use-passkey').hidden=!returning
    el('use-passkey').disabled=busy
    el('forget-passkey').hidden=!saved
    el('forget-passkey').disabled=busy
    el('forget-note').hidden=true
    button.hidden=!!pending
    button.className=returning?'soft':''
    el('create-passkey').hidden=el('skip').hidden=!pending
    el('create-passkey').disabled=el('skip').disabled=busy
  }
  async function readApp(bytes){
    if (bytes.length !== 32) throw Error()
    const key = await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt'])
    const response = await fetch('/insights/report.bin',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)})
    if (!response.ok) throw Error('fetch')
    const sealed = new Uint8Array(await response.arrayBuffer())
    const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12)},key,sealed.subarray(12))
    const content = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(content).json()
  }
  async function enter({bytes,app}){
    let resource, localKey, cacheKey
    try {
      const seed = await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveKey'])
      const derive = purpose=>crypto.subtle.deriveKey({
        name:'HKDF',hash:'SHA-256',salt:enc.encode('beareab.com/insights/v1'),info:enc.encode(purpose)
      },seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
      localKey = await derive('local play counts')
      cacheKey = await derive('local report snapshot')
    }catch{ /* Key-only access remains available. */ }finally{bytes.fill(0)}
    try {
      const style=document.createElement('style')
      style.textContent=app.css
      resource=URL.createObjectURL(new Blob([app.js],{type:'text/javascript'}))
      document.head.append(style)
      const dashboard=await import(resource)
      if(localKey)dashboard.enableStorage?.(localKey,cacheKey)
      el('gate-css').remove()
      document.title='beareab · Listener analytics'
    }finally{ if(resource)URL.revokeObjectURL(resource) }
  }
  function failed(e,other){
    busy=false
    const network=e.message==='fetch'||e.name==='TimeoutError'||(e instanceof TypeError&&/fetch|network|load failed/i.test(e.message))
    show(network?'Could not load the dashboard. Check your connection and try again.':other)
  }
  // The signed-in user's authenticator supplies the PRF. Only the wrapped key,
  // random salt, IV and credential identifier are kept in this browser.
  async function wrappingKey(credential){
    const out=credential?.getClientExtensionResults()?.prf?.results?.first
    if(!out || out.byteLength!==32)throw Error('unsupported')
    try{return await crypto.subtle.importKey('raw',out,'AES-GCM',false,['encrypt','decrypt'])}
    finally{new Uint8Array(out).fill(0)}
  }
  const params=rec=>({name:'AES-GCM',iv:decode(rec.iv),additionalData:enc.encode(SLOT+'|'+location.origin+'|'+rec.id)})
  async function verify(rec,signal){
    const credential=await navigator.credentials.get({signal,publicKey:{
      challenge:random(32),timeout:60000,rpId:location.hostname,userVerification:'required',
      allowCredentials:[{type:'public-key',id:decode(rec.id)}],
      extensions:{prf:{eval:{first:decode(rec.salt)}}}
    }})
    if(!credential || encode(credential.rawId)!==rec.id)throw Error('cancelled')
    return wrappingKey(credential)
  }
  async function enroll(){
    if(busy||!pending)return
    clearTimeout(countdown)
    busy=true;show('Confirm with your passkey provider…')
    active=new AbortController()
    const salt=random(32)
    try{
      if(typeof PublicKeyCredential.getClientCapabilities==='function'){
        const caps=await PublicKeyCredential.getClientCapabilities().catch(()=>({}))
        if(caps['extension:prf']===false)throw Error('unsupported')
      }
      const credential=await navigator.credentials.create({signal:active.signal,publicKey:{
        rp:{id:location.hostname,name:'beareab'},user:{id:random(32),name:'beareab owner',displayName:'beareab owner'},
        challenge:random(32),timeout:60000,attestation:'none',
        pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],
        authenticatorSelection:{residentKey:'required',userVerification:'required'},
        extensions:{prf:{eval:{first:salt}}}
      }})
      const prf=credential?.getClientExtensionResults()?.prf
      if(!prf?.enabled&&!prf?.results?.first)throw Error('unsupported')
      const rec={id:encode(credential.rawId),salt:encode(salt),iv:encode(random(12))}
      const key=prf.results?.first?await wrappingKey(credential):await verify(rec,active.signal)
      rec.wrapped=encode(await crypto.subtle.encrypt(params(rec),key,pending.bytes))
      if(localStorage.getItem(SLOT)!==null)throw Error('occupied')
      localStorage.setItem(SLOT,JSON.stringify(rec))
    }catch(e){
      busy=false
      if(pending)clock()
      show(e.message==='unsupported'?'This browser or passkey provider lacks PRF support. Use your owner file or try a different browser.':"The shortcut wasn't saved. Try again or continue with your owner key.")
      return
    }finally{active=null}
    await finish()
  }
  async function finish(){
    const item=pending
    if(!item)return
    pending=null
    clearTimeout(countdown)
    busy=true;show('Opening…')
    try{await enter(item)}catch(e){failed(e,'Could not open the dashboard. Reload and try again.')}
  }
  async function use(automatic=false){
    if(!saved||busy)return
    busy=true;show('Verify with your passkey…')
    active=new AbortController()
    let bytes
    try{
      const key=await verify(saved,active.signal)
      bytes=new Uint8Array(await crypto.subtle.decrypt(params(saved),key,decode(saved.wrapped)))
      const app=await readApp(bytes)
      await enter({bytes,app})
    }catch(e){failed(e,automatic?'Choose Unlock with passkey or use your owner key.':'Passkey unlock did not finish. Try again or choose your owner key.')}
    finally{bytes?.fill(0);active=null}
  }
  button.onclick=()=>input.click()
  input.onchange=async()=>{
    let file=input.files[0]
    input.value=''
    if(!file||busy)return
    busy=true;show('Unlocking…')
    let bytes
    try{
      if(file.size>512)throw Error()
      const data=JSON.parse(await file.text())
      file=null
      if(data.site!=='beareab.com')throw Error()
      bytes=decode(data.key)
      data.key=''
      const app=await readApp(bytes)
      if(canUse&&storage&&!saved&&el('setup-passkey').checked){
        pending={bytes,app};bytes=null;busy=false;clock();show()
      }else await enter({bytes,app})
    }catch(e){failed(e,'This file could not unlock the dashboard. Choose the original beareab owner key.')}
    finally{bytes?.fill(0)}
  }
  if(modern){
    el('create-passkey').onclick=enroll
    el('skip').onclick=finish
    el('use-passkey').onclick=()=>use(false)
    el('forget-passkey').onclick=()=>{el('forget-note').hidden=false}
    el('cancel-forget').onclick=()=>show()
    el('confirm-forget').onclick=()=>{
      try{localStorage.removeItem(SLOT);saved=null;el('setup-passkey').checked=false;show('Shortcut removed from this browser.')}
      catch{show('Unable to clear this shortcut. Check browser storage permissions.')}
    }
  }
  show()
  if(canUse&&saved&&!locked)use(true)
})()

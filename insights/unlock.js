(() => {
  'use strict'
  const input = document.getElementById('keyfile')
  const status = document.getElementById('status')
  const button = document.getElementById('choose')
  if (window.top !== window.self || !window.crypto?.subtle || !window.DecompressionStream) {
    status.textContent = 'Open this page directly in a current browser over HTTPS.'
    button.disabled = true
    return
  }
  button.onclick = () => input.click()
  input.onchange = async () => {
    let file = input.files[0]
    input.value = ''
    if (!file) return
    button.disabled = true
    status.textContent = 'Unlocking…'
    let resource
    try {
      if (file.size > 512) throw Error()
      const data = JSON.parse(await file.text())
      file = null
      if (data.site !== 'beareab.com') throw Error()
      const bytes = Uint8Array.from(atob(data.key), c=>c.charCodeAt(0))
      if (bytes.length !== 32) throw Error()
      const key = await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt'])
      // Derive a non-exportable key for optional device-local storage.
      // The application never receives the file key or its raw bytes.
      let localKey
      try {
        const seed = await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveKey'])
        const enc = new TextEncoder()
        localKey = await crypto.subtle.deriveKey({
          name:'HKDF', hash:'SHA-256', salt:enc.encode('beareab.com/insights/v1'),
          info:enc.encode('local play counts')
        },seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
      } catch { /* The dashboard can run without local storage. */ }
      data.key = ''
      bytes.fill(0)
      const response = await fetch('/insights/report.bin',{cache:'no-store',credentials:'omit',redirect:'error'})
      if (!response.ok) throw Error('fetch')
      const sealed = new Uint8Array(await response.arrayBuffer())
      const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.subarray(0,12)},key,sealed.subarray(12))
      const content = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))
      const app = await new Response(content).json()
      const style = document.createElement('style')
      style.textContent = app.css
      resource = URL.createObjectURL(new Blob([app.js],{type:'text/javascript'}))
      document.head.append(style)
      const dashboard = await import(resource)
      if (localKey) dashboard.enableStorage?.(localKey)
      document.getElementById('gate-css').remove()
      document.title = 'beareab · Listener analytics'
    } catch (e) {
      status.textContent = e instanceof TypeError || e.message === 'fetch' ? 'Could not load the dashboard. Check your connection and try again.' : 'This file could not unlock the dashboard. Choose the original beareab owner key.'
      button.disabled = false
    } finally {
      if (resource) URL.revokeObjectURL(resource)
    }
  }
})()

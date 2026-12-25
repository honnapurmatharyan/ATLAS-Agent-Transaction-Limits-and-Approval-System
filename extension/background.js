// ATLAS Cart Capture: background service worker.
// Talks only to the local ATLAS backend. It never contacts a store's cart,
// checkout or payment endpoints, and it never handles passwords or payment data.
const ATLAS = 'http://127.0.0.1:8000'
const ATLAS_UI = `${ATLAS}/`

async function fetchWithTimeout(url, options = {}, ms = 3000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try { return await fetch(url, { ...options, signal: controller.signal }) } finally { clearTimeout(timer) }
}

async function checkConnection() {
  let connected = false
  try {
    const response = await fetchWithTimeout(`${ATLAS}/api/health`)
    connected = response.ok && (await response.json()).status === 'ok'
  } catch { connected = false }
  await chrome.action.setBadgeText({ text: connected ? '' : 'OFF' })
  await chrome.action.setBadgeBackgroundColor({ color: '#b42318' })
  await chrome.storage.local.set({ atlasConnected: connected, atlasCheckedAt: Date.now() })
  return connected
}

async function openAtlas() {
  const tabs = await chrome.tabs.query({ url: `${ATLAS}/*` })
  if (tabs.length > 0 && tabs[0].id !== undefined) {
    await chrome.tabs.update(tabs[0].id, { active: true })
    if (tabs[0].windowId !== undefined) await chrome.windows.update(tabs[0].windowId, { focused: true })
  } else {
    await chrome.tabs.create({ url: ATLAS_UI })
  }
}

async function sendCapture(payload) {
  try {
    const response = await fetchWithTimeout(`${ATLAS}/api/cart/capture`, {
      method: 'POST',
      credentials: 'include', // the item goes to the ATLAS profile logged in here
      headers: { 'Content-Type': 'application/json', 'X-ATLAS-Extension': '1' },
      body: JSON.stringify(payload),
    }, 5000)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) return { ok: false, detail: typeof data.detail === 'string' ? data.detail : 'ATLAS could not add this item.' }
    await openAtlas()
    return { ok: true, capture: data }
  } catch {
    await checkConnection()
    return { ok: false, detail: 'ATLAS is not running. Start ATLAS on this laptop and try again.' }
  }
}

// Per-site capture for sellers outside the built-in trusted list. The popup asks Chrome for
// permission on that one site (a user click is required); then the content script is
// registered for it. ATLAS refuses look-alike and unsafe sites before anything is enabled.
async function assessSite(url) {
  try {
    const response = await fetchWithTimeout(`${ATLAS}/api/sellers/assess?url=${encodeURIComponent(url)}`)
    if (!response.ok) return { ok: false, detail: 'ATLAS could not check this site.' }
    return { ok: true, seller: await response.json() }
  } catch {
    return { ok: false, detail: 'ATLAS is not running. Start ATLAS on this laptop and try again.' }
  }
}

const siteScriptId = host => `atlas-site-${host}`

async function siteEnabled(host) {
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [siteScriptId(host)] })
  return scripts.length > 0
}

async function enableSite(tabId, url) {
  const check = await assessSite(url)
  if (!check.ok) return check
  if (check.seller.tier === 'blocked') return { ok: false, detail: `ATLAS blocked this site: ${check.seller.reason}.` }
  const host = check.seller.host
  const origin = `https://${host}/*`
  if (!(await chrome.permissions.contains({ origins: [origin] }))) return { ok: false, detail: 'Chrome permission for this site was not granted.' }
  if (!(await siteEnabled(host))) {
    await chrome.scripting.registerContentScripts([{ id: siteScriptId(host), matches: [origin], js: ['content.js'], runAt: 'document_idle', allFrames: false }])
  }
  if (tabId !== undefined) await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(() => undefined)
  return { ok: true, seller: check.seller }
}

async function disableSite(host) {
  if (await siteEnabled(host)) await chrome.scripting.unregisterContentScripts({ ids: [siteScriptId(host)] })
  await chrome.permissions.remove({ origins: [`https://${host}/*`] }).catch(() => false)
  return { ok: true }
}

function scheduleHealthChecks() {
  chrome.alarms.create('atlas-health', { periodInMinutes: 0.5 })
  checkConnection()
}

chrome.runtime.onInstalled.addListener(async () => {
  const { captureEnabled } = await chrome.storage.local.get('captureEnabled')
  if (captureEnabled === undefined) await chrome.storage.local.set({ captureEnabled: true })
  scheduleHealthChecks()
})
chrome.runtime.onStartup.addListener(scheduleHealthChecks)
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'atlas-health') checkConnection() })

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false
  if (message?.type === 'capture') { sendCapture(message.payload).then(sendResponse); return true }
  if (message?.type === 'status') { checkConnection().then(connected => sendResponse({ connected })); return true }
  if (message?.type === 'assess-site') { assessSite(message.url).then(async result => sendResponse(result.ok ? { ...result, enabled: await siteEnabled(result.seller.host) } : result)); return true }
  if (message?.type === 'enable-site') { enableSite(message.tabId, message.url).then(sendResponse); return true }
  if (message?.type === 'disable-site') { disableSite(message.host).then(sendResponse); return true }
  if (message?.type === 'open-atlas') { openAtlas().then(() => sendResponse({ ok: true })); return true }
  return false
})

const statusBox = document.getElementById('status')
const statusText = document.getElementById('status-text')
const enabled = document.getElementById('enabled')

chrome.runtime.sendMessage({ type: 'status' }, response => {
  const connected = Boolean(response?.connected)
  statusBox.className = `status ${connected ? 'on' : 'off'}`
  statusText.textContent = connected ? 'Connected to ATLAS on this laptop' : 'ATLAS is not running'
})
chrome.storage.local.get('captureEnabled', ({ captureEnabled }) => { enabled.checked = captureEnabled !== false })
enabled.addEventListener('change', () => chrome.storage.local.set({ captureEnabled: enabled.checked }))
document.getElementById('open').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'open-atlas' }, () => window.close()))

// Show the current site's seller label and let the user turn capture on for a site
// that is not built in. Chrome's own permission prompt appears for that one site.
const site = document.getElementById('site')
const siteText = document.getElementById('site-text')
const siteToggle = document.getElementById('site-toggle')

function showSite(text, kind) { site.hidden = false; site.className = `site ${kind || ''}`; siteText.textContent = text }

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  const url = tab?.url || ''
  if (!url.startsWith('https://')) return
  chrome.runtime.sendMessage({ type: 'assess-site', url }, response => {
    if (!response?.ok) { showSite(response?.detail || 'ATLAS could not check this site.', 'bad'); return }
    const seller = response.seller
    if (seller.tier === 'blocked') { showSite(`Blocked: ${seller.host}. ${seller.reason}.`, 'bad'); return }
    if (seller.tier === 'trusted') { showSite(`Trusted seller: ${seller.label}. Capture is on here.`); return }
    const origin = `https://${seller.host}/*`
    const render = enabled => {
      showSite(enabled ? `⚠ ${seller.host} is not on the ATLAS trusted list. Capture is on for this site.`
                       : `⚠ ${seller.host} is not on the ATLAS trusted list. Turn capture on only if you trust this shop.`, 'warn')
      siteToggle.hidden = false
      siteToggle.textContent = enabled ? 'Turn off for this site' : 'Turn on for this site'
      siteToggle.onclick = () => {
        if (enabled) { chrome.runtime.sendMessage({ type: 'disable-site', host: seller.host }, () => render(false)); return }
        chrome.permissions.request({ origins: [origin] }, granted => {
          if (!granted) { showSite('Chrome permission was not granted, so capture stays off here.', 'warn'); return }
          chrome.runtime.sendMessage({ type: 'enable-site', tabId: tab.id, url }, result => {
            if (result?.ok) render(true); else showSite(result?.detail || 'Could not turn capture on.', 'bad')
          })
        })
      }
    }
    render(Boolean(response.enabled))
  })
})

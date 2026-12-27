# ATLAS Cart Capture (browser extension)

Turns **Add to cart / Add to bag / Buy now** on trusted India stores (official brand stores plus Amazon India, Flipkart, Croma, Reliance Digital, Vijay Sales, Tata CLiQ, Myntra, AJIO, Nykaa, JioMart, Meesho, boAt and Noise), and on any other shop you turn it on for, into an ATLAS fake-money simulation. The store's real cart is never used, no order is placed, and the extension never sees passwords or payment details.

## Install once (Chrome or Edge)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this `extension` folder.
4. Pin **ATLAS Cart Capture** to the toolbar if you like.

The extension stays installed across browser and laptop restarts. Its ID is fixed by the `key` in `manifest.json` (`kmbbfpjlcdkcaeanicfcbnmigechhfjd`), and the backend only accepts captures from that ID.

## Always connected

The extension talks to ATLAS at `http://127.0.0.1:8000`. To have ATLAS running whenever you sign in to Windows, run once from the ATLAS folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

The toolbar icon shows a red **OFF** badge when ATLAS isn't running. Click the icon to see the status, turn capture on or off, or open ATLAS.

## Other shops

On a shop that isn't built in, click the toolbar icon. The popup shows how ATLAS labels the site:

- **Trusted**: capture is already on.
- **Unknown**: you see a warning and a **Turn on for this site** button. Chrome asks for permission on that one site only. Use **Turn off for this site** to remove it again.
- **Blocked**: look-alike or unsafe sites (for example `amaz0n-deals.in`) cannot be turned on, and the backend refuses captures from them anyway.

Capturing from an unknown seller does not make it payable. It can only be paid if you add that seller to your mandate in ATLAS.

After updating the extension files, click **Reload** on `chrome://extensions`.

## What happens on a click

1. On a store page where capture is on, you click Add to cart. The extension stops the store's action.
2. A small ATLAS panel shows the product, the price read from the page (structured product data first, then page meta tags) and the options it detected. You can correct the name and options; the price is read only.
3. **Add to ATLAS cart** sends them to your local ATLAS and opens it. ATLAS re-checks the seller with the same trust rules as search.
4. In ATLAS you confirm that the store shows this price, and the options, then the normal mandate, policy check, your approval and fake-money payment follow.

## Limits

- If no price can be read from the page, the item is added but ATLAS cannot pay for it.
- A captured item belongs to the profile logged in to ATLAS in the same browser.
- Some stores keep Add to cart grey until you choose a location or a size. Do that first; a grey button does nothing.
- Store pages change. Button and option detection is heuristic; if a store's button isn't caught, use ATLAS search and the manual path. Captured details are always shown to you to correct.
- The page price is what the page displayed, not a verified checkout price.
- Built-in stores are listed in `manifest.json` → `content_scripts.matches`. Keep it in sync with `TRUSTED_SELLERS` in `backend/atlas/seller_trust.py`.
- Seller labels judge the host name only. "Trusted" does not prove a page is genuine or a price is right.

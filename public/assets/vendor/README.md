# Vendored libraries (pinned)

Served from our own domain so the strict Content-Security-Policy needs no third-party script host and
check-in doesn't depend on a CDN on event night. Update only deliberately: replace the folder, bump the
version in the folder name and every `<script>`/`import` that references it, and update the hashes below.

| Library | Version | License | Used by | Files (sha256) |
|---|---|---|---|---|
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | 1.4.4 | MIT (header in `qrcode.js`) | `ticket.html` (draws the QR code in the browser) | `qrcode.js` 18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780 |
| [supabase-js](https://github.com/supabase/supabase-js) | 2.45.4 | MIT (`LICENSE`) | every page with a database connection (`assets/js/supabase.js` loads the UMD build) | `supabase.js` 8596965fe918e656600a1b568d3a168f5c0d3d22a600886bb6f44a6555db01e7 · `591.supabase.js` 9c305b77dab63dd79eb96efab9069366fb2255bd8731d6b862287558d2560406 (error stub for Node's `ws`, loaded only if realtime runs outside a browser) |
| [qr-scanner](https://github.com/nimiq/qr-scanner) | 1.4.2 | MIT (`LICENSE`) | `admin/check-in.html` (camera scanning, works on iPhone Safari) | `qr-scanner.min.js` 0564e4cf84b94cac80213b4f779bd215bb0876a91c19df28baf97766f4fd5484 · `qr-scanner-worker.min.js` f4d8445f5a15c4e5f71a8c8c062c6443f09db370b8d3fe1fbdc7fe7889630d14 |

Downloaded from the npm registry (`npm pack qrcode-generator@1.4.4 qr-scanner@1.4.2 @supabase/supabase-js@2.45.4`; supabase-js files are `dist/umd/*`).
qr-scanner starts its decoder in a Web Worker from a `blob:` URL where the browser has no built-in
BarcodeDetector (e.g. iPhone Safari), which is why the CSP has `worker-src 'self' blob:`.

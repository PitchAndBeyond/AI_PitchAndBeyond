# Vendored libraries (pinned)

Served from our own domain so the strict Content-Security-Policy needs no third-party script host and
check-in doesn't depend on a CDN on event night. Update only deliberately: replace the folder, bump the
version in the folder name and every `<script>`/`import` that references it, and update the hashes below.

| Library | Version | License | Used by | Files (sha256) |
|---|---|---|---|---|
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | 1.4.4 | MIT (header in `qrcode.js`) | `ticket.html` (draws the QR code in the browser) | `qrcode.js` 18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780 |
| [supabase-js](https://github.com/supabase/supabase-js) | 2.120.0 | MIT (`LICENSE`) | every page with a database connection (`assets/js/supabase.js` loads the UMD build). 2.105+ is needed for passkeys (`signInWithPasskey`, `registerPasskey`, `auth.passkey.*`) | `supabase.js` 41d8bb734a812c41b876a55beb410fe817b5f3910effa2c0cae5199efdd1e474 (single UMD file; no extra chunks) |
| [qr-scanner](https://github.com/nimiq/qr-scanner) | 1.4.2 | MIT (`LICENSE`) | `admin/check-in.html` (camera scanning, works on iPhone Safari) | `qr-scanner.min.js` 0564e4cf84b94cac80213b4f779bd215bb0876a91c19df28baf97766f4fd5484 · `qr-scanner-worker.min.js` f4d8445f5a15c4e5f71a8c8c062c6443f09db370b8d3fe1fbdc7fe7889630d14 |

Downloaded from the npm registry (`npm pack qrcode-generator@1.4.4 qr-scanner@1.4.2 @supabase/supabase-js@2.120.0`; supabase-js file is `dist/umd/supabase.js`, checked for `eval`/`new Function`/dynamic `import()`/remote loads: none, so the strict CSP needs no change).
qr-scanner starts its decoder in a Web Worker from a `blob:` URL where the browser has no built-in
BarcodeDetector (e.g. iPhone Safari), which is why the CSP has `worker-src 'self' blob:`.

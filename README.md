# GDPRedact

> Redact sensitive data in one or more PDFs, export the redacted PDFs and share them.

Desktop app (Electron) that detects and redacts sensitive data in PDFs: **all detection and redaction happens locally**, documents never leave your computer. Includes an optional credit server (Node.js + SQLite) with Stripe payments.

<!-- Add a screenshot here: ![GDPRedact](docs/screenshot.png) -->

## Features

- **Automatic detection** (regex, client-side): emails, IBAN, Italian tax code (Codice Fiscale), VAT number (Partita IVA), credit cards (Luhn), phone numbers, dates, license plates.
- **Local AI detection**: multilingual NER model running with `@huggingface/transformers` (no data sent to external services).
- **Manual boxes** and **custom terms**.
- **True redaction**: every page is rasterized with black boxes and the PDF is rebuilt from images only, so the underlying text **cannot be recovered**. Original metadata is not copied.
- **Sharing**: show in folder, send via email, Save as. Output in `Documents/Redacted PDFs`.
- **Credits**: 100 free tokens, then 100 tokens = €1 (1 document = 1 token).

## Requirements

- Node.js 20+ (tested with Node 24) and npm
- macOS, Windows or Linux for the Electron app

## Quick start (test mode, no payments)

```bash
# 1. credit server
cd server && npm install && cp .env.example .env && npm start

# 2. in another terminal: the app
npm install && npm start
```

Without `STRIPE_SECRET_KEY` the server starts in **test mode**: the "Buy credits" button credits tokens immediately, with no real payment. The initial 100 free tokens are assigned on the device's first registration.

## Configuration

| Variable | Where | Description |
|---|---|---|
| `PORT` | `server/.env` | Credit server port (default `4000`) |
| `PUBLIC_URL` | `server/.env` | Public server URL (HTTPS in production) |
| `STRIPE_SECRET_KEY` | `server/.env` | Stripe secret key; if empty, test mode is used |
| `STRIPE_WEBHOOK_SECRET` | `server/.env` | Stripe webhook secret |
| `FREE_TOKENS` / `PACK_TOKENS` / `PACK_CENTS` | `server/.env` | Free tokens, tokens per pack, price in cents |
| `REDACTOR_API` | app environment | Credit server URL (default `http://localhost:4000`) |
| `REDACTOR_MODEL` | app environment | Hugging Face NER model repo (default `Xenova/bert-base-multilingual-cased-ner-hrl`) |

Example: `REDACTOR_API=https://your-server.example npm start`

## Real payments (Stripe)

1. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `PUBLIC_URL` (https) in `server/.env`.
2. Configure a Stripe webhook to `POST {PUBLIC_URL}/webhook` for the `checkout.session.completed` event.
3. Restart the server: the log will show `Stripe` instead of `TEST MODE`.

The server must be reachable by Stripe: locally you can use an HTTPS tunnel (e.g. Cloudflare Tunnel or ngrok).

## AI model

- `Xenova/bert-base-multilingual-cased-ner-hrl` (multilingual NER, quantized ONNX, ~178 MB) running locally with `@huggingface/transformers`.
- Downloaded on first use to `userData/models`, then works offline.
- Recognizes person names, locations and organizations; regexes cover structured data (IBAN, tax code, etc.).
- Base model license: AFL-3.0. Verify it is compatible with your distribution.

## Project structure

```
main.js            Electron main process (window, IPC, AI, export)
preload.js         secure bridge to the renderer
renderer/          UI (HTML/CSS/JS, regex detectors)
server/            Express + SQLite + Stripe credit server
```

## Privacy

- PDFs are processed only on the user's computer.
- The credit server only receives a random device ID, the balance and consumption requests; no document content.
- The exported PDF is made of images: text is not selectable or searchable by design.

## Limitations / TODO

- Scanned PDFs (no text layer): manual boxes only (integrate tesseract.js for OCR).
- The output PDF is not searchable/selectable.
- The 100 free tokens are tied to the device: fine for testing, not for production (that needs user accounts/email).

## Support the project

GDPRedact is free and open source. If you find it useful, you can buy me a coffee:

- ☕ [Buy Me a Coffee](https://www.buymeacoffee.com/YOUR_NAME)
- 💜 [GitHub Sponsors](https://github.com/sponsors/dondendo89)
- ❤️ [Ko-fi](https://ko-fi.com/YOUR_NAME)

Donations are voluntary and do not grant credits or extra features.

## License

Code released under the [MIT](LICENSE) license.
The AI model downloaded at runtime is subject to its own license (AFL-3.0).

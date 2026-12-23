# Kalimat extension (Chrome / Edge / Brave, desktop)

Under any YouTube video that has Arabic captions, the Arabic words appear one by one as they are spoken, each with transliteration and a Spanish/English gloss, and the full phrase translated underneath.
Free: no server, no account, no API key. It reads YouTube's own captions inside your browser and translates through Google Translate's public endpoint (unofficial: it can rate-limit or change).

## Install (2 minutes)
1. Download this folder (`arabic-extension`) to your computer.
2. Chrome → `chrome://extensions` → turn on **Developer mode** (top right).
3. **Load unpacked** → pick the `arabic-extension` folder.
4. Open a YouTube video with Arabic captions. The box "Kalimat" appears under the player. Press play.

`ES | EN` in the box switches the translation language.

## Limits
- The video must have Arabic captions (manual or automatic). Without them there is nothing to show.
- Automatic captions give per-word times; manual captions only per phrase, so words are spread over each phrase by letter count (approximate sync).
- Translations: first 1500 distinct words and 400 phrases of a video, glosses are single-word machine translations (often wrong for Arabic without context).
- Desktop only. Phones' browsers do not run Chrome extensions.
- Never run against the real YouTube page by its author; see Tests.

## Tests
`node tests/test.mjs` (needs Playwright). They use a fake YouTube page and a fake translator, so they prove the logic, not that YouTube's current page layout or caption URLs still work.

# Kalimat · كلمات — learn Arabic from videos

Web app (installable PWA) at `/arabic/`. A YouTube video plays and its Arabic words appear one by one, in sync with the audio.
Tap a word to pause and see transliteration + meaning (ES / EN / both), then save it to your vocabulary.

* **New lesson** tab: paste a YouTube link and your words (`árabe | transliteración | español | inglés`, blank line = new phrase), play the video and press MARK as each word is said. Lessons are stored in the browser (and can be downloaded as JSON).
* The built-in demo lesson uses a practice clock (no video) so the app can be tried without any video.
* Tests: `node arabic/tests/test.mjs` (Playwright). The YouTube player is **not** covered by tests (YouTube is unreachable from the build sandbox).
* Limits: lessons/vocabulary live only in this browser (no accounts or sync); only videos that allow embedding work; no quizzes yet.

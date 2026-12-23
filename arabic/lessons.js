// Built-in demo lesson. videoId '' = practice mode (a simulated clock, no video) so the app can be tried without any video.
// Lessons you create in the app are stored in your browser; see "New lesson".
// lines[n] = translation of phrase n. Word fields: ar (Arabic), tr (transliteration), es, en, t (second the word starts), line (group shown together).
export const SAMPLE = [{
  id: 'demo-greetings', title: { es: 'Saludos básicos', en: 'Basic greetings' }, level: 'A1', videoId: '',
  lines: [{ es: '¡Hola! ¿Cómo estás?', en: 'Hello! How are you?' }, { es: 'Estoy bien.', en: "I'm fine." }, { es: 'Muchas gracias.', en: 'Thank you very much.' }, { es: 'Me llamo Ali.', en: 'My name is Ali.' }],
  words: [
    { ar: 'مرحبا', tr: 'marḥaban', es: 'hola', en: 'hello', t: 0.5, line: 0 },
    { ar: 'كيف', tr: 'kayfa', es: 'cómo', en: 'how', t: 2.0, line: 0 },
    { ar: 'حالك', tr: 'ḥāluka', es: 'tu estado (¿cómo estás?)', en: 'your state (how are you?)', t: 2.8, line: 0 },
    { ar: 'أنا', tr: 'anā', es: 'yo', en: 'I', t: 5.0, line: 1 },
    { ar: 'بخير', tr: 'bi-khayr', es: 'bien', en: 'fine', t: 5.8, line: 1 },
    { ar: 'شكرا', tr: 'shukran', es: 'gracias', en: 'thank you', t: 8.0, line: 2 },
    { ar: 'جزيلا', tr: 'jazīlan', es: 'muchísimas', en: 'very much', t: 9.0, line: 2 },
    { ar: 'اسمي', tr: 'ismī', es: 'mi nombre', en: 'my name', t: 11.5, line: 3 },
    { ar: 'علي', tr: 'ʿAlī', es: 'Ali (nombre)', en: 'Ali (a name)', t: 12.4, line: 3 },
  ],
}];

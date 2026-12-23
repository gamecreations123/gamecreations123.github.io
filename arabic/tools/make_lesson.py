#!/usr/bin/env python3
"""Make a Kalimat lesson (every Arabic word + its start time) from a YouTube video's Arabic captions. Free; run it on YOUR computer.

  pip install yt-dlp
  python make_lesson.py "https://youtu.be/VIDEO_ID" -o lesson.json
  python make_lesson.py --from-file captions.ar.json3 --video-id VIDEO_ID --title "My lesson" -o lesson.json   (no internet needed)

Then either import lesson.json in the app (Create tab -> "Import lesson file") or copy it to arabic/library/ and list it in library/index.json.
Needs a video that HAS Arabic captions (manual or automatic). Word times: automatic captions carry per-word times; for manual captions the
words of each caption are spread over its duration by letter count.
"""
import argparse, glob, json, os, re, subprocess, sys, tempfile

AR = re.compile(r'[\u0600-\u06FF]')
EDGE = re.compile(r'^[^\w\u0600-\u06FF]+|[^\w\u0600-\u06FF]+$|^[\u060C\u061B\u061F\u066A-\u066D\u06D4]+|[\u060C\u061B\u061F\u066A-\u066D\u06D4]+$')   # incl. Arabic , ; ? marks


def parse_json3(data, video_id='', title=''):
    words, lines = [], []
    for ev in data.get('events', []):
        segs = [s for s in ev.get('segs', []) if s.get('utf8', '').strip()]
        if not segs:
            continue
        t0, dur = ev.get('tStartMs', 0), ev.get('dDurationMs', 3000)
        starts = [t0 + s.get('tOffsetMs', 0) for s in segs]
        ends = starts[1:] + [t0 + dur]
        line, n_before = len(lines), len(words)
        for s, a, b in zip(segs, starts, ends):
            toks = [EDGE.sub('', w) for w in re.sub(r'\[[^\]]*\]|\([^)]*\)', ' ', s['utf8']).split()]
            toks = [w for w in toks if AR.search(w)]
            total, at, span = sum(len(w) for w in toks) or 1, a, max(b - a, 300) * 0.95
            for w in toks:
                words.append({'ar': w, 'tr': '', 'es': '', 'en': '', 't': round(at / 1000, 2), 'line': line})
                at += len(w) / total * span
        if len(words) > n_before:
            lines.append({'es': '', 'en': ''})
        # words belonging to a skipped (empty) event would leave a gap in line numbers; lines only grows when words were added
    words.sort(key=lambda w: w['t'])
    # renumber lines in time order (shortcut: heavily overlapping rolling captions can interleave phrases; fine for normal captions)
    order = {l: i for i, l in enumerate(dict.fromkeys(w['line'] for w in words))}
    for w in words:
        w['line'] = order[w['line']]
    return {'id': 'yt-' + (video_id or 'lesson'), 'title': title or video_id or 'Lesson', 'level': '', 'videoId': video_id, 'words': words, 'lines': [{'es': '', 'en': ''} for _ in order]}


def fetch(url):
    d = tempfile.mkdtemp()
    cmd = ['yt-dlp', '--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', 'ar.*,ar', '--sub-format', 'json3',
           '--write-info-json', '-o', os.path.join(d, '%(id)s'), url]
    subprocess.run(cmd, check=True)
    subs = sorted(glob.glob(os.path.join(d, '*.json3')))
    if not subs:
        sys.exit('This video has no Arabic captions (manual or automatic), so words cannot be extracted.')
    info = json.load(open(glob.glob(os.path.join(d, '*.info.json'))[0], encoding='utf8'))
    return json.load(open(subs[0], encoding='utf8')), info['id'], info.get('title', '')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('url', nargs='?'); ap.add_argument('-o', '--out', default='lesson.json')
    ap.add_argument('--from-file'); ap.add_argument('--video-id', default=''); ap.add_argument('--title', default='')
    a = ap.parse_args()
    if a.from_file:
        data, vid, title = json.load(open(a.from_file, encoding='utf8')), a.video_id, a.title
    elif a.url:
        data, vid, title = fetch(a.url)
        title = a.title or title
    else:
        ap.error('give a YouTube URL or --from-file')
    lesson = parse_json3(data, vid, title)
    json.dump(lesson, open(a.out, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print(f"{len(lesson['words'])} words in {len(lesson['lines'])} phrases -> {a.out}")

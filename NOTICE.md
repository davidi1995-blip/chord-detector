# NOTICE

Copyright (c) 2026 the owner of this repository. All rights reserved.

This code is published only so the site can be served. No license is granted to copy, modify or distribute it.

## Third-party components bundled in this app

| Component | Where | License | Commercial use |
|---|---|---|---|
| Rubik font (The Rubik Project Authors) | `fonts/rubik-*.woff2` | SIL Open Font License 1.1, see `fonts/OFL-Rubik.txt` | Allowed |
| Assistant font (The Assistant Project Authors; based on Source Sans Pro, Reserved Font Name "Source") | `fonts/assistant-*.woff2` | SIL Open Font License 1.1, see `fonts/OFL-Assistant.txt` | Allowed |

The font files are unmodified Hebrew and Latin subsets served by Google Fonts. They are not sold on their own.

There are no JavaScript libraries, npm packages or other third-party code. The app uses only browser built-in APIs (Web Audio, MediaDevices, Service Worker, Wake Lock).

## Original work

- `index.html`, `tuner.html`, `setup.html`, `about.html`, `chords.js`, `sw.js` and `worker*.js` were written for this project.
- The algorithms are well-known published techniques, implemented from scratch: chroma features, chord templates, Viterbi smoothing, and YIN pitch detection (de Cheveigné and Kawahara, 2002).
- The icons in `icons/` were drawn for this project. Their text is set in DejaVu Sans Bold, whose license allows this use. The font file itself is not included.

## External services (not bundled)

- **AudD** (song recognition, api.audd.io). Governed by AudD's own terms. The user supplies their own API key, which is kept only on the device.
- **Cloudflare Workers** (the optional links service in `worker.js`, deployed by the user).
- **Links** to Tab4u and Ultimate Guitar. The app shows no lyrics or chord sheets from these sites. It links only to their pages.

## Trademarks

Tab4u, Ultimate Guitar, AudD, Cloudflare, Google and Bing are trademarks of their owners. This app is not affiliated with, endorsed by or sponsored by any of them. Their names appear only as plain text to say where a link goes.

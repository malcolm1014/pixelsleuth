# PixelSleuth

Drop in a picture and see what is hidden in it, in plain words. It does the work of binwalk (files inside files), zsteg (messages in pixel bits) and steghide (password-locked data), entirely in the browser. Pictures are never uploaded.

- Build: `node build.mjs` writes `index.html` (the whole app in one file) and `dist/core.cjs` (the engine, for Node).
- Test: `node tests/test.cjs`. Add a core path and a folder of clean PNG/BMP pictures to count false alarms: `node tests/test.cjs dist/core.cjs my-photos/`

## Known limits

- The pixel-bit scan needs exact pixels, so it does not run on JPEGs.
- Random-looking keys (such as `AKIA...`) hidden more than one bit deep are listed as "weak" in the hidden-bit table and do not raise an alarm, because smooth photos produce similar text by chance.
- steghide data locked with an uncommon password leaves no reliable sign. Of steghide's ciphers, only AES-128 and "none" can be opened.

## Licence and credits

GPL-2.0-or-later (see LICENSE), because the steghide part is based on steghide's GPL source. Signature data (`data/`) and behaviour from binwalk (MIT, notice in `data-LICENSE-binwalk.txt`); pixel-scan behaviour from zsteg (MIT).

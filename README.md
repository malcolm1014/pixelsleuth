# PixelSleuth

Drop in a picture and see what is hidden in it, in plain words. It does the work of binwalk (files inside files), zsteg (messages in pixel bits) and steghide (password-locked data), entirely in the browser. Pictures are never uploaded.

- Build: `node build.mjs` writes `index.html` (the whole app in one file) and `dist/core.cjs` (the engine, for Node).
- Test: `node tests/test.cjs`. Add a core path and a folder of clean PNG/BMP pictures to count false alarms: `node tests/test.cjs dist/core.cjs my-photos/`

## Known limits

- The pixel-bit scan needs exact pixels, so it does not run on JPEGs.
- Random-looking keys (such as `AKIA...`) hidden more than one bit deep are listed as "weak" in the hidden-bit table and do not raise an alarm, because smooth photos produce similar text by chance.
- steghide data locked with an uncommon password leaves no reliable sign. Of steghide's ciphers, only AES-128 and "none" can be opened.

## Where did this picture come from?

PixelSleuth separates **proof** from **clues**.

- **Proof:** Content Credentials (C2PA). It checks the signature, every signed part, the match with the picture, the trusted timestamp and the certificate chain, all offline. The official C2PA trust list and the older, frozen one are built in and are reported separately.
- **Clues:** AI labels and generator settings, invisible watermarks written by the open-source `invisible-watermark` library (Stable Diffusion, SDXL, FLUX), whether camera details agree with each other and with the built-in preview, traces of an earlier JPEG save, editing programs, and stamps left by websites.
- **Corner logos:** the see-through star Gemini prints and the five coloured squares DALL·E 2 used. The star check found 71 of 80 pictures stamped for testing and one real Gemini picture, with no false hits on 476 others. It can't see a white star on a white background. The DALL·E 2 check has only been tried on made-up examples.
- **China's AI label** is read as made with AI, possibly AI or suspected AI. Only the first counts as strong.
- **X-ray views** show re-save differences, grain, edges, lowest bits and colour. They never affect the result.

What it can't do:

- It doesn't judge from how a picture looks. With no evidence left in the file, the answer is "can't tell".
- It can't read SynthID and similar private watermarks. It reports them when a signed record mentions them, and links to Google's own checker, where you would upload the picture yourself.
- Invisible watermarks are usually lost when a picture is saved as a JPEG at quality 80 or below.
- An earlier JPEG save is found only when the later save used a higher quality, and can be missed in small or very smooth pictures.
- It can't check signatures on some file types that use partial or streamed protection. It says so when that happens.
- A valid signature shows who signed a file and that it hasn't changed. It doesn't show that the scene was genuine.

### Every stored detail

The app lists all EXIF, GPS, XMP, IPTC, colour profile and JPEG packing details, Apple's private notes and the records Samsung phones add after the picture. Entries it can't name are still listed by number.

- **Cross-checks:** it compares details that are stored twice or depend on each other (shutter, lens opening, focal length, clock, GPS time, maker's notes) and reports contradictions. So far this has been tested only on made-up phone details, not on real originals.
- **Phone AI edits:** it reads Samsung's `genAIType` and Apple's Clean Up and Image Playground labels. These follow published descriptions and have also been tested only on made-up files.
- **Packing style:** a nearly flat custom JPEG table was found in 27 of 27 AI pictures in one set, and in 1 of 36 other JPEGs. It may only identify the website that saved them, so it is shown as a hint and never counted.
- **No camera details doesn't mean AI.** Websites and messaging apps remove them from real photos too.

### Place and time

If a photo has GPS, the app checks the camera clock's time zone against the longitude, and works out the sun's height, direction and expected shadows for that place and time. It also notes daylight brightness while the sun was down. All of it works offline, with no map. The tests use made-up phone details, and a match is only a clue.

### Seal a photo

Makes a receipt (`.seal.json`) from an original before it is posted: a SHA-256 fingerprint, a visual fingerprint and, by default, only non-private camera details. The receipt has no signature. It becomes evidence only once an outside service such as OpenTimestamps has stamped the receipt file. It shows a file existed by a certain time, not that it is genuine.

The visual fingerprint was measured on 97 pictures. Web-size copies differed by at most 14 of 255, and unrelated pictures by 126 on average. Up to 16 is called the same picture. A recoloured, retouched version of one picture scored 22, so 17 to 70 is reported as "something may have changed". Small edits can go unnoticed, and cropping 10% off each edge defeats the match.

### Mark as AI

Adds a visible "AI-generated" or "Edited with AI" stamp and the IPTC `DigitalSourceType` label to a new copy. The copy doesn't keep the original's metadata or signed record. Any mark like this can be removed.

### Match to a camera

Give it 20 to 50 original photos from one camera and it learns the sensor's flaw pattern (PRNU), then scores other pictures against it. 60 or more counts as a match. So far it has been measured only on simulated cameras: with 30 known photos, 20/20 originals matched, 18/20 pictures shrunk to 75% matched, and none of 360 wrong-camera comparisons did (highest score 24). Recent phones process photos heavily, and two of the same model can look alike, so check a second phone of that model where it matters. No match proves nothing.

### Why there is no "looks like AI" score

It was tried. Sensor pattern, grain against brightness, hidden frequencies and colour grain were measured on 84 AI pictures from 19 generators and 68 real ones, and always judged on generators the test hadn't seen. Once both groups were cropped and re-saved the same way, the result was no better than a coin toss (AUC 0.47 to 0.52). Guessing from file type and size alone scored 0.86, which is how a careless test can look good.

The certificate lists are in `trust/`. They change over time, so refresh them now and then.

## Licence and credits

GPL-2.0-or-later (see LICENSE), because the steghide part is based on steghide's GPL source. Signature data (`data/`) and behaviour from binwalk (MIT, notice in `data-LICENSE-binwalk.txt`); pixel-scan behaviour from zsteg (MIT).

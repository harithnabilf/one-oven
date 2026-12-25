# Status

> **The video needs Harith's own voice.** The rules ask for a video under two minutes that includes the entrant explaining the project, "not AI generated". So there is no finished video here, on purpose. `submission/video-kit/` has the silent footage, a word-for-word script timed to it, and one command that puts the voice recording on the footage. Do not use text-to-speech.

Deadline: **11 January 2027, 16:00 UTC** (12 January, 00:00 in Malaysia). Branch: `claude/vibrant-cerf-2wtcx0`, folder `agentic-web/`.

## Steps left, in order

Run them inside `agentic-web/`, with Node 22.15 or newer. Nothing needs installing for the site itself.

1. **Try it.** Run `npm start`, open http://127.0.0.1:8080/, press **Ask the cooks**, then **Allow all**. It should go from 2 of 5 to 5 of 5.

2. **Make the public repository.** Copy the contents of `agentic-web/` to the top of a new public GitHub repository, for example `one-oven`. Put its address in `sites.config.json` as `"repo": "https://github.com/NAME/one-oven"`, so the pages link to it. Do this before deploying.

3. **Log in to Cloudflare** (free plan):

   ```bash
   npx wrangler@4.177.0 login
   ```

   Find the `workers.dev` subdomain in the Cloudflare dashboard under Workers & Pages. Use only the name part, without `.workers.dev`.

4. **Deploy.** This creates six workers on that account: `one-oven` and one for each recipe site. They need separate addresses, because the idea is that independent sites answer. Do not use GitHub Pages for them: one shared address would break the permission for each site.

   ```bash
   npm run deploy -- SUBDOMAIN --dry-run
   ```

   ```bash
   npm run deploy -- SUBDOMAIN
   ```

5. **Check the live site by hand.** Open `https://one-oven.SUBDOMAIN.workers.dev/` in a private window and repeat step 1. Then open `/publish`, press **Use a sample**, type any https address and download the ZIP.

6. **Run the official check on the live sites.** It downloads the organisers' checker at the pinned commit, needs Chrome, and rewrites `docs/conformance.md`. Expect five PASS. Commit the file.

   ```bash
   npm run conformance -- --live SUBDOMAIN
   ```

   Optional but useful: set `CONFORMANCE_OTARI_API_KEY` to a key with a small spending limit first. The check then also makes one real model request for each site. Hackathon registrants can claim free Otari credits (first 100 only).

7. **Try the assistant with a real key.** On the live page, open **AI model settings**, connect Otari or OpenRouter, and send two or three of the sample requests. See "Not tested" below for why this matters.

8. **Record the voice.** Read `submission/video-kit/SCRIPT.md` aloud while the footage plays. A phone is fine. Then:

   ```bash
   submission/video-kit/add-voice.sh my-voice.m4a
   ```

   It writes `submission/video.mp4`. On Windows use `add-voice.bat`. Add `--camera face.mp4` to show a webcam in the corner.

9. **Upload to YouTube** as Public, with `submission/video-kit/captions.srt` as the captions. Check that the length is under 2:00.

10. **Submit on Devpost.** Everything to paste is in `submission/FORM.md`. Replace `SUBDOMAIN`, add the repository and video links, and upload `submission/thumb.png` and the three screenshots.

11. **Optional, good for reach.** Open a pull request to [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) that adds One Oven to `docs/agentic_websites.md`. The row is at the end of `submission/FORM.md`.

To change something after deploying, edit it and run step 4 again.

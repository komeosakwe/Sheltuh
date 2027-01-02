---
name: side-by-side
description: Before/after screenshots of a visible web UI change at phone (390×844) and desktop (1440×900), stitched into labelled before|after PNGs. Use for every visible change, before asking code-reviewer to check it against the design.
---

# Side-by-side screenshots

"Before" is `origin/main` (a second worktree, skill `worktree`) or, for a
flagged feature, the same tree with the flag off (one server at a time:
shoot with the flag off, restart with it on, shoot again). "After" is
your branch. Demo mode means no Supabase env: a fresh worktree has no
`.env.local`; if yours does, use a worktree without one.

1. Pick free ports and start your own dev server in each tree, in demo
   mode (no Supabase env), and note the pids:

   ```bash
   port() { python3 -c 'import socket;s=socket.socket();s.bind(("",0));print(s.getsockname()[1])'; }
   A=$(port); (cd "$BEFORE_TREE" && env -u NEXT_PUBLIC_SUPABASE_URL -u NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY npx next dev -p $A >/tmp/before.log 2>&1 & echo $! >/tmp/before.pid)
   B=$(port); (cd "$AFTER_TREE"  && env -u NEXT_PUBLIC_SUPABASE_URL -u NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY npx next dev -p $B >/tmp/after.log 2>&1 & echo $! >/tmp/after.pid)
   ```

   Wait until `curl -sf localhost:$A/ >/dev/null` succeeds (first compile
   is slow).

2. Save as `shots.cjs` in a scratch folder and run it with the repo's
   Playwright on the module path:
   `NODE_PATH=$AFTER_TREE/node_modules node shots.cjs $A before /page/path`,
   then the same with `$B after`.

   ```js
   const { chromium } = require('playwright');
   const [port, label, path = '/'] = process.argv.slice(2);
   const sizes = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };
   (async () => {
     const browser = await chromium.launch();
     for (const [name, viewport] of Object.entries(sizes)) {
       const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
       await page.goto(`http://localhost:${port}${path}`, { waitUntil: 'networkidle' });
       await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
       await page.waitForTimeout(500);
       await page.screenshot({ path: `${label}-${name}.png`, fullPage: false });
       await page.close();
     }
     await browser.close();
   })();
   ```

   Add clicks or `fullPage: true` when the change is below the fold or
   behind an interaction.

3. Stitch with PIL, one image per size:

   ```python
   from PIL import Image, ImageDraw
   for size in ("phone", "desktop"):
       a, b = Image.open(f"before-{size}.png"), Image.open(f"after-{size}.png")
       pad = 60; out = Image.new("RGB", (a.width + b.width + pad, max(a.height, b.height) + pad), "white")
       out.paste(a, (0, pad)); out.paste(b, (a.width + pad, pad))
       d = ImageDraw.Draw(out); d.text((10, 10), "BEFORE", fill="black"); d.text((a.width + pad + 10, 10), "AFTER", fill="black")
       out.save(f"side-by-side-{size}.png")
   ```

4. Stop only your servers: `kill $(cat /tmp/before.pid) $(cat /tmp/after.pid)`.
   Don't commit the PNGs; give their paths in your report.

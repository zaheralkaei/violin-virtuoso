# Contact sheet of stage views: python3 tools/sheet.py URL out.png "view:t,view:t,..." [cols]
import sys, asyncio
from playwright.async_api import async_playwright
from PIL import Image, ImageDraw
async def main():
    url, out, spec = sys.argv[1], sys.argv[2], sys.argv[3]
    cols = int(sys.argv[4]) if len(sys.argv) > 4 else 3
    shots = [s.split(':') for s in spec.split(',')]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width': 1280, 'height': 860})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(url)
        await pg.wait_for_function('window.vv && window.vv.tl && document.querySelector("#osmd svg")', timeout=60000)
        ims = []
        for view, t in shots:
            await pg.evaluate(f'window.vv.setSingleView("{view}"); window.vv.seekTo({t})')
            await pg.wait_for_timeout(1400)
            path = f'/tmp/sheet_{len(ims)}.png'
            await pg.locator('#stage').screenshot(path=path)
            im = Image.open(path).convert('RGB'); im.thumbnail((620, 420))
            d = ImageDraw.Draw(im); d.rectangle([0,0,170,22], fill=(0,0,0)); d.text((6,5), f'{view} t={t}', fill=(255,255,0))
            ims.append(im)
        for e in errs: print('pageerror', e)
        await b.close()
    w, h = ims[0].size
    rows = (len(ims) + cols - 1) // cols
    sheet = Image.new('RGB', (w * cols, h * rows), (30, 30, 30))
    for i, im in enumerate(ims): sheet.paste(im, ((i % cols) * w, (i // cols) * h))
    sheet.save(out)
asyncio.run(main())

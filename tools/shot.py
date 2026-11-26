# Screenshot helper: python3 tools/shot.py URL out.png [width height]
import sys, asyncio
from playwright.async_api import async_playwright
async def main():
    url, out = sys.argv[1], sys.argv[2]
    w = int(sys.argv[3]) if len(sys.argv) > 3 else 1280
    h = int(sys.argv[4]) if len(sys.argv) > 4 else 800
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])
        pg = await b.new_page(viewport={'width': w, 'height': h})
        logs = []
        pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
        pg.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
        await pg.goto(url)
        try:
            import os
            await pg.wait_for_function(os.environ.get('READY', 'window.ready === true'), timeout=60000)
            if os.environ.get('JS'): await pg.evaluate(os.environ['JS'])
        except Exception as e:
            logs.append(f'timeout: {e}')
        await pg.wait_for_timeout(int(sys.argv[5]) if len(sys.argv) > 5 else 500)
        await pg.screenshot(path=out)
        for l in logs[-15:]: print(l)
        await b.close()
asyncio.run(main())

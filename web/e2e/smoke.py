"""End-to-end smoke test against a built site (vite preview). Run: python3 e2e/smoke.py http://localhost:4173/"""
import asyncio, sys, os
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
failures = []

def check(cond, msg):
    print(('  ok   ' if cond else '  FAIL ') + msg)
    if not cond: failures.append(msg)

async def editor_text(pg):
    return await pg.evaluate("document.querySelector('.cm-content').innerText")

async def set_editor(pg, text):
    await pg.click('.cm-content')
    await pg.keyboard.press('ControlOrMeta+a')
    await pg.keyboard.press('Delete')
    await pg.keyboard.insert_text(text)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900}, permissions=['clipboard-read', 'clipboard-write'])
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'Content Security Policy' in m.text and errors.append(m.text))
        await pg.goto(URL)
        await pg.wait_for_selector('text=Total return', timeout=20000)
        check(True, 'initial backtest renders')

        # 1. Optimizer -> "Use these" rewrites params and re-runs
        await pg.click('#tab-optimize')
        await pg.click('text=/Test \\d+ combinations/')
        await pg.wait_for_selector('text=Use these', timeout=20000)
        first = await pg.evaluate("[...document.querySelectorAll('tbody tr')][0].querySelectorAll('td')[1].innerText")
        await pg.click('text=Use these >> nth=0')
        await pg.wait_for_timeout(800)
        txt = await editor_text(pg)
        check(f'param fast = {first} in' in txt, f'"Use these" set fast = {first}')

        # 2. Syntax error shows line-numbered message and disables Run
        await set_editor(pg, 'entry long when close > \n')
        await pg.wait_for_selector('text=Expression is incomplete', timeout=5000)
        check(True, 'incomplete expression reported')
        disabled = await pg.is_disabled('button:has-text("Run backtest")')
        check(disabled, 'Run disabled while strategy has errors')
        await set_editor(pg, 'entry long when sma(close) > 1\n')
        await pg.wait_for_selector('text=/Usage: sma\\(series, length\\)/', timeout=5000)
        check(True, 'arity error explains usage')
        await set_editor(pg, 'entry long when close > close[-1]\n')
        await pg.keyboard.press('ControlOrMeta+Enter')
        await pg.wait_for_selector('text=/look into the future/', timeout=5000)
        check(True, 'look-ahead index rejected')

        # 3. CSV upload (NSE-style, newest first, DD-Mon-YYYY dates)
        await set_editor(pg, 'entry long when close > sma(close, 3)\nexit long when close < sma(close, 3)\n')
        rows = ['Date,OPEN,HIGH,LOW,close,VOLUME']
        import datetime, math
        d0 = datetime.date(2023, 1, 2)
        for i in range(300):
            d = d0 + datetime.timedelta(days=i)
            c = 100 + 10 * math.sin(i / 9) + i * 0.05
            rows.append(f'{d.strftime("%d-%b-%Y")},{c-0.5:.2f},{c+1:.2f},{c-1:.2f},{c:.2f},{1000+i}')
        csv = '\n'.join([rows[0]] + rows[1:][::-1])
        open('/tmp/nse.csv', 'w').write(csv)
        await pg.click('[role=tab]:has-text("Your CSV")')
        await pg.set_input_files('input[type=file]', '/tmp/nse.csv')
        last = (d0 + datetime.timedelta(days=299)).isoformat()
        await pg.wait_for_selector(f'text=/nse.csv: 300 bars from 2023-01-02 to {last}/', timeout=10000)
        check(True, 'NSE-format CSV parsed, sorted ascending')
        await pg.wait_for_timeout(500)
        trades = await pg.evaluate("document.body.innerText.match(/(\\d+) trades over/)?.[1]")
        check(trades is not None and int(trades) > 3, f'backtest ran on uploaded CSV ({trades} trades)')

        # 4. Bad file rejected with guidance
        open('/tmp/bad.csv', 'w').write('foo,bar\n1,2\n')
        await pg.set_input_files('input[type=file]', '/tmp/bad.csv')
        await pg.wait_for_selector('text=/date\\/time column/', timeout=5000)
        check(True, 'CSV without date column explains the problem')

        # 5. Share link round-trip
        await pg.click('button:has-text("Copy share link")')
        await pg.wait_for_timeout(300)
        link = await pg.evaluate('navigator.clipboard.readText()')
        check('#s=' in link, 'share link copied')
        pg2 = await ctx.new_page()
        await pg2.goto(link)
        await pg2.wait_for_selector('.cm-content', timeout=10000)
        await pg2.wait_for_timeout(1500)
        t2 = await editor_text(pg2)
        check('sma(close, 3)' in t2, 'shared link restores strategy')

        # 6. Guide opens and closes with Escape
        await pg.click('button:has-text("How it works")')
        await pg.wait_for_selector('text=Write rules, not code')
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(200)
        check(not await pg.is_visible('text=Write rules, not code'), 'guide closes on Escape')

        # 7. Mobile: no horizontal scroll
        m = await b.new_page(viewport={'width': 390, 'height': 844})
        await m.goto(URL)
        await m.wait_for_selector('text=Total return', timeout=20000)
        sw = await m.evaluate('document.documentElement.scrollWidth')
        check(sw <= 390, f'no sideways scroll at 390px (scrollWidth={sw})')

        check(not errors, f'no page errors or CSP violations {errors[:3]}')
        await b.close()
    print(f"\n{'PASS' if not failures else 'FAILED: ' + str(len(failures))}")
    sys.exit(1 if failures else 0)

asyncio.run(main())

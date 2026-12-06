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

        # 0. Beginners start in the menus; changing a menu re-writes the code
        check(await pg.get_attribute('[role=radio]:has-text("Menus")', 'aria-checked') == 'true', 'new visitors start in the menus')
        await pg.fill('input[aria-label="Second value: length in bars"] >> nth=0', '20')
        await pg.wait_for_selector('text=Settings changed. Run again', timeout=3000)
        await pg.click('button:has-text("Run backtest")')
        await pg.wait_for_timeout(800)
        await pg.click('[role=radio]:has-text("Code")')
        txt = await editor_text(pg)
        check('crossover(close, sma(close, 20))' in txt, 'menu change shows up in the code')
        check(await pg.is_enabled('button:has-text("Run backtest")'), 'builder code compiles')
        await pg.click('[role=radio]:has-text("Menus")')
        await pg.click('button:has-text("Remove") >> nth=0')
        await pg.wait_for_selector('text=Add at least one condition for when to buy.', timeout=3000)
        check(True, 'empty entry explained in plain words')
        await pg.click('button:has-text("+ Add a condition") >> nth=0')
        await pg.click('[role=radio]:has-text("Code")')
        await set_editor(pg, (await editor_text(pg)) + '# my note\n')
        await pg.click('[role=radio]:has-text("Menus")')
        await pg.wait_for_selector('text=/written in code, so the menus/', timeout=3000)
        check(True, 'hand-edited code locks the menus with an explanation')
        await pg.click('button:has-text("Start over in menus")')
        await pg.wait_for_selector('text=Buy when all of these are true', timeout=3000)
        check(True, 'start over in menus restores the builder')
        await pg.wait_for_timeout(800)

        # 0b. Stress test: bad-luck numbers appear without pressing anything
        await pg.click('#tab-stress')
        await pg.wait_for_selector('text=Worst fall, 1-in-20 bad luck', timeout=5000)
        check(True, 'Monte Carlo card renders')
        check(await pg.is_visible("text=There's nothing to tune yet"), 'walk-forward explains it needs ranges')

        # 0c. Results say what was tested and what the rule is doing now
        ctxt = await pg.inner_text('text=/Tested on/ >> xpath=..')
        check('Synthetic sample' in ctxt and 'As of the last candle' in ctxt, 'results say what was tested and the current position')

        # 0d. Optimizer without code: tick a number in the menus, optimize, put the winner back in the menus
        await pg.click('#tab-optimize')
        await pg.click('label:has-text("Length of the simple moving average") >> nth=0')
        await pg.wait_for_selector('text=/\\d+ combinations in total/', timeout=3000)
        await pg.click('text=/Test \\d+ combinations/')
        await pg.wait_for_selector('text=Use these', timeout=20000)
        best = await pg.evaluate("[...document.querySelectorAll('tbody tr')][0].querySelectorAll('td')[1].innerText")
        await pg.click('text=Use these >> nth=0')
        await pg.wait_for_timeout(900)
        check(await pg.get_attribute('[role=radio]:has-text("Menus")', 'aria-checked') == 'true', 'menus stay on after applying optimizer results')
        got = await pg.input_value('input[aria-label="Second value: length in bars"] >> nth=0')
        check(got == best.strip(), f'optimizer winner ({best.strip()}) shows up in the menus ({got})')
        await pg.click('#tab-stress')
        check(not await pg.is_visible("text=There's nothing to tune yet"), 'walk-forward unlocks once a number has a range')

        # 1. Optimizer (template with ranged params)
        await pg.select_option('select[aria-label="Start from a template"]', 'golden-cross')
        await pg.wait_for_timeout(1200)
        await pg.click('#tab-optimize')
        await pg.click('text=/Test \\d+ combinations/')
        await pg.wait_for_selector('text=Use these', timeout=20000)
        first = await pg.evaluate("[...document.querySelectorAll('tbody tr')][0].querySelectorAll('td')[1].innerText")
        await pg.click('text=Use these >> nth=0')
        await pg.wait_for_timeout(800)
        txt = await editor_text(pg)
        check(f'param fast = {first} in' in txt, f'"Use these" set fast = {first}')

        # 1b. Walk-forward on the template
        await pg.click('#tab-stress')
        await pg.click('button:has-text("Run walk-forward")')
        await pg.wait_for_selector('text=Unseen stretches that made money', timeout=60000)
        n = await pg.evaluate("[...document.querySelectorAll('section')].find(s => s.innerText.startsWith('Walk-forward')).querySelectorAll('tbody tr').length")
        check(n == 4, f'walk-forward ran 4 rounds ({n})')

        # 1c. Other markets, with the stock service mocked: three good tickers and one unknown
        import random
        def fake_csv(seed):
            rnd = random.Random(seed); px = 100.0; out = ['time,open,high,low,close,volume']; t = 1262304000
            for i in range(1500):
                px *= 1 + rnd.gauss(0.0004, 0.015); out.append(f'{t + i*86400},{px:.4f},{px*1.01:.4f},{px*0.99:.4f},{px:.4f},1000')
            return '\n'.join(out) + '\n'
        async def chart(route):
            sym = route.request.url.split('symbol=')[1].split('&')[0]
            if sym == 'ZZZ':
                await route.fulfill(status=404, content_type='application/json', body='{"error":"No stock called ZZZ"}')
            else:
                await route.fulfill(status=200, content_type='text/csv', body=fake_csv(sym))
        await pg.route('**/api/chart**', chart)
        await pg.select_option('#mk-basket', 'custom')
        await pg.fill('#mk-custom', 'aaa, BBB ccc zzz')
        await pg.click('button:has-text("Run on these markets")')
        await pg.wait_for_selector('button:has-text("Run on these markets"):not([disabled])', timeout=30000)
        body = await pg.evaluate("[...document.querySelectorAll('section')].find(s => s.innerText.startsWith('Other markets')).innerText")
        check('No stock called ZZZ' in body, 'unknown ticker shows its error in its row')
        check(' of 3 markets' in body, 'verdict counts the 3 markets that ran')
        await pg.unroute('**/api/chart**')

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
        await pg.wait_for_selector('text=Start here')
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(200)
        check(not await pg.is_visible('text=Start here'), 'guide closes on Escape')

        # 7. Mobile: no horizontal scroll
        m = await b.new_page(viewport={'width': 390, 'height': 844})
        await m.goto(URL)
        await m.wait_for_selector('text=Total return', timeout=20000)
        sw = await m.evaluate('document.documentElement.scrollWidth')
        check(sw <= 390, f'no sideways scroll at 390px (scrollWidth={sw})')
        await m.click('#tab-stress')
        await m.wait_for_selector('text=Worst fall, 1-in-20 bad luck', timeout=5000)
        sw = await m.evaluate('document.documentElement.scrollWidth')
        check(sw <= 390, f'stress tab: no sideways scroll at 390px (scrollWidth={sw})')
        await m.screenshot(path='/tmp/m-stress.png', full_page=True)

        check(not errors, f'no page errors or CSP violations {errors[:3]}')
        await b.close()
    print(f"\n{'PASS' if not failures else 'FAILED: ' + str(len(failures))}")
    sys.exit(1 if failures else 0)

asyncio.run(main())

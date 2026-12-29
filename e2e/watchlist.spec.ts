import { expect, test } from './stocka';

const EXAMPLES = ['AAPL', 'MSFT', 'GOOG', 'SPY', '^GSPC', 'BTC-USD'];

test.describe('the watchlist', () => {
  test('has the same prices and changes as the pages of its stocks', async ({ page, stocka }) => {
    await stocka.open();
    await expect(stocka.watched).toHaveText(
      EXAMPLES.map((symbol) => new RegExp(`^\\s*${symbol.replace('^', '\\^')} `)),
    );
    const lines: Record<string, { price: string; change: string }> = {};
    for (const symbol of EXAMPLES) {
      const line = stocka.line(symbol);
      await expect(line.locator('.change')).toHaveText(/%/);
      await expect(line.getByRole('img', { name: /^(Up|Down) in one year$/ })).toBeVisible();
      lines[symbol] = {
        price: (await line.locator('.price').innerText()).trim(),
        change: (await line.locator('.change').innerText()).trim(),
      };
    }
    for (const symbol of EXAMPLES) {
      await stocka.line(symbol).getByRole('link').click();
      await expect(stocka.price).toHaveText(lines[symbol].price.split(' ')[0]);
      const change = await page.getByTestId('change').innerText();
      // The page has the amount as well: ▼ 4.40 (1.58%).
      expect(change.replace(/ .*\(/, ' ').replace(')', '')).toBe(lines[symbol].change);
      await page.goBack();
    }
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`shows gains in green and losses in red, ${colorScheme}`, async ({ page, stocka }) => {
      await page.emulateMedia({ colorScheme });
      await stocka.open();
      const colors = new Map<string, string>();
      for (const symbol of EXAMPLES) {
        const change = stocka.line(symbol).locator('.change');
        await expect(change).toHaveText(/%/);
        const [red, green] = await change.evaluate((element) =>
          getComputedStyle(element).color.match(/\d+/g)!.map(Number),
        );
        colors.set((await change.innerText()).trim().charAt(0), green > red ? 'green' : 'red');
      }
      expect([...colors].sort()).toEqual([['▲', 'green'], ['▼', 'red']]);
    });
  }

  test('keeps a stock, and still has it after a visit elsewhere', async ({ page, stocka }) => {
    await stocka.open('/?symbol=BRK-B');
    await stocka.expectQuote('Berkshire Hathaway Inc.', '502.30');
    await page.evaluate(() => Object.assign(window, { isSamePage: true }));
    await expect(stocka.watch).toHaveAttribute('aria-pressed', 'false');
    await stocka.watch.click();
    await expect(stocka.watch).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('link', { name: 'Stocka' }).click();
    await expect(page).toHaveURL('/');
    await expect(stocka.watched.first()).toContainText('BRK-B Berkshire Hathaway Inc.');
    await expect(stocka.line('BRK-B').locator('.price')).toHaveText(/502\.30/);
    await expect(stocka.watched).toHaveCount(EXAMPLES.length + 1);
    await expect(stocka.field).toBeFocused();
    expect(await page.evaluate(() => 'isSamePage' in window)).toBe(true);

    await page.goto('about:blank');
    await stocka.open();
    await expect(stocka.watched.first()).toContainText('BRK-B Berkshire Hathaway Inc.');
    await expect(stocka.line('BRK-B').locator('.price')).toHaveText(/502\.30/);
  });

  test('is there before the application, unless it is somebody’s own', async ({ page, stocka }) => {
    const release = await stocka.hold('**/main-*.js');
    await page.goto('/', { waitUntil: 'commit' });
    await expect(stocka.line('AAPL')).toBeVisible();
    release();
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);

    await stocka.line('MSFT').getByRole('button').click();
    const releaseAgain = await stocka.hold('**/main-*.js');
    await page.goto('/', { waitUntil: 'commit' });
    await expect(stocka.heading).toBeVisible();
    // The examples in the page are not this person's list. They must not even flash by.
    await expect(stocka.line('AAPL')).toBeHidden();
    releaseAgain();
    await expect(stocka.line('AAPL')).toBeVisible();
    await expect(stocka.line('MSFT')).toHaveCount(0);
  });

  test('needs no connection to come back from a stock', async ({ context, page, stocka }) => {
    await stocka.open();
    await expect(stocka.line('BTC-USD').locator('.price')).toHaveText(/88,012\.40/);
    await stocka.line('MSFT').getByRole('link').click();
    await stocka.expectQuote('Microsoft Corporation', '486.21');
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    await page.goBack();
    await expect(stocka.line('BTC-USD').locator('.price')).toHaveText(/88,012\.40/, {
      timeout: 1_000,
    });
    await expect(stocka.button('Try again')).toHaveCount(0);
  });

  test('is the same in every tab', async ({ context, page, stocka }) => {
    await stocka.open();
    const other = new (stocka.constructor as new (page: unknown) => typeof stocka)(
      await context.newPage(),
    );
    await other.open('/?symbol=BRK-B');
    await other.expectQuote('Berkshire Hathaway Inc.', '502.30');
    await other.watch.click();
    await expect(stocka.line('BRK-B').locator('.price')).toHaveText(/502\.30/);
    await page.getByRole('button', { name: 'Remove BRK-B from the watchlist' }).click();
    await expect(other.watch).toHaveAttribute('aria-pressed', 'false');
  });

  test('opens a stock at the top of its page, and comes back to the same place of a long list', async ({
    page,
    stocka,
  }) => {
    const others = Array.from({ length: 28 }, (_, i) => `N${i}`);
    await stocka.saveWatchlist('MSFT', ...others, 'AAPL');
    await stocka.open();
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);
    await stocka.line('AAPL').scrollIntoViewIfNeeded();
    const position = () => page.evaluate(() => Math.round(scrollY));
    const place = await position();
    expect(place).toBeGreaterThan(300);

    await stocka.line('AAPL').getByRole('link').click();
    await stocka.expectQuote('Apple Inc.', '273.55');
    expect(await position()).toBe(0);
    await page.goBack();
    await expect(stocka.line('AAPL')).toBeInViewport();
    expect(await position()).toBe(place);
    await page.goForward();
    await stocka.expectQuote('Apple Inc.', '273.55');
    expect(await position()).toBe(0);
  });

  test('can be emptied without a mouse, and filled again', async ({ page, stocka }) => {
    await stocka.open();
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);
    await stocka.line('AAPL').getByRole('button').focus();
    for (let left = EXAMPLES.length; left > 0; left--) {
      await expect(stocka.watched).toHaveCount(left);
      await page.keyboard.press('Enter');
    }
    await expect(page.getByText('There is nothing on it.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('There is nothing on it.')).toBeVisible();
    await stocka.button('Bring the examples back').click();
    await expect(stocka.watched).toHaveCount(EXAMPLES.length);
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);
  });
});

test.describe('when the watchlist has a problem', () => {
  test('a slow stock keeps nobody waiting, and a failed one gets another chance', async ({
    stocka,
  }) => {
    // The simulated Yahoo never answers for the first one, and its server has an error for the second.
    await stocka.saveWatchlist('EHANG', 'E500', 'NOPE', 'AAPL');
    await stocka.open();
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/, { timeout: 2_000 });
    await expect(stocka.line('EHANG').locator('.price')).toHaveText('');
    await expect(stocka.line('NOPE').locator('.price')).toHaveText(/no prices/);
    await expect(stocka.line('E500').locator('.price')).toHaveText(/failed/);
    await expect(stocka.line('EHANG').locator('.price')).toHaveText(/failed/);
    await stocka.button('Try again').click();
    await expect(stocka.line('EHANG').locator('.price')).toHaveText('');
    await expect(stocka.line('EHANG').locator('.price')).toHaveText(/failed/);
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);
  });

  test('a server that cannot be reached is no reason to lose the list', async ({
    page,
    stocka,
  }) => {
    await page.route('**/api/overview?*', (route) => route.abort());
    await stocka.open();
    for (const symbol of EXAMPLES)
      await expect(stocka.line(symbol).locator('.price')).toHaveText(/failed/);
    await page.unroute('**/api/overview?*');
    await stocka.button('Try again').click();
    for (const symbol of EXAMPLES)
      await expect(stocka.line(symbol).locator('.change')).toHaveText(/%/);
    await expect(stocka.button('Try again')).toHaveCount(0);
  });

  test('damaged data in the browser leads back to the examples', async ({ page, stocka }) => {
    await page.addInitScript(() => localStorage.setItem('stocka-watchlist', '[{"symbol":'));
    await stocka.open();
    await expect(stocka.watched).toHaveCount(EXAMPLES.length);
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);
  });

  test('a browser that saves nothing can still do everything else', async ({ page, stocka }) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Access is denied for this document.', 'SecurityError');
        },
      }),
    );
    await stocka.open('/?symbol=BRK-B');
    await stocka.expectQuote('Berkshire Hathaway Inc.', '502.30');
    await stocka.watch.click();
    await page.getByRole('link', { name: 'Stocka' }).click();
    await expect(stocka.line('BRK-B').locator('.price')).toHaveText(/502\.30/);
  });
});

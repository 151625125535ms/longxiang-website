const { test, expect } = require('@playwright/test');

const BASE = process.env.TEST_BASE || 'http://localhost:3000';

test('葡语和法语询盘失败显示本地化提示，保留输入并允许重试', async ({ page }) => {
    let attempt = 0;
    await page.route('**/api/inquiries', route => {
        if (++attempt === 1) return route.abort('failed');
        if (attempt === 2) return route.fulfill({ status: 500, json: { error: 'Internal server error' } });
        return route.fulfill({ status: 201, json: { ok: true } });
    });
    for (const [locale, message] of [
        ['pt', 'Não foi possível enviar a mensagem. Tente novamente mais tarde.'],
        ['fr', 'Échec de l’envoi. Veuillez réessayer plus tard.']
    ]) {
        attempt = 0;
        await page.goto(BASE + '/' + locale + '/contact.html');
        const form = page.locator('#contactForm');
        const submit = form.locator('button[type="submit"]');
        await form.locator('[name="name"]').fill('Teste');
        await form.locator('[name="email"]').fill('test@example.invalid');
        const input = form.locator('[name="message"]');
        await input.fill('Test');
        for (let i = 1; i <= 2; i++) {
            await submit.click();
            await expect.poll(() => attempt).toBe(i);
            await expect(submit).toBeEnabled();
            await expect(form.locator('.form-status.error')).toHaveText(message);
            await expect(input).toHaveValue('Test');
        }
        await submit.click();
        await expect(form.locator('.form-status.success')).toBeVisible();
        await expect(input).toHaveValue('');
    }
});

test('五语首页使用规范 URL，语言切换不再生成 index.html', async ({ page, request }) => {
    const homes = [
        { locale: 'en', path: '/' },
        { locale: 'ar', path: '/ar/' },
        { locale: 'fr', path: '/fr/' },
        { locale: 'ru', path: '/ru/' },
        { locale: 'pt', path: '/pt/' }
    ];
    for (const home of homes) {
        await page.goto(BASE + home.path, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', BASE + home.path);
        await expect(page.locator('.navbar .nav-logo')).toHaveAttribute('href', home.path);
        const alternates = await page.locator('link[rel="alternate"][hreflang]').evaluateAll(function (links) {
            return links.map(function (link) { return link.getAttribute('href'); });
        });
        expect(alternates).toEqual([
            BASE + '/',
            BASE + '/ar/',
            BASE + '/fr/',
            BASE + '/ru/',
            BASE + '/pt/',
            BASE + '/'
        ]);
        await expect(page.locator('.language-switcher option[value="pt"]')).toHaveText('Português');
    }

    const alias = await request.get(BASE + '/fr/index.html?utm_source=playwright', { maxRedirects: 0 });
    expect(alias.status()).toBe(301);
    expect(alias.headers().location).toBe('/fr/?utm_source=playwright');

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.selectOption('.language-switcher select', 'fr');
    await page.waitForURL(BASE + '/fr/');
    expect(page.url()).toBe(BASE + '/fr/');
});

test('葡语直达链接优先于以前保存的语言，禁用存储仍可切换', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('site_lang', 'fr'));
    await page.goto(BASE + '/pt/products.html', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.language-switcher select')).toHaveValue('pt');
    expect(page.url()).toBe(BASE + '/pt/products.html');

    const restricted = await page.context().newPage();
    await restricted.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
            get() { throw new DOMException('Storage unavailable', 'SecurityError'); }
        });
    });
    await restricted.goto(BASE + '/products.html', { waitUntil: 'domcontentloaded' });
    const selector = restricted.locator('.language-switcher select');
    await expect(selector).toBeVisible();
    await selector.selectOption('pt');
    await restricted.waitForURL(BASE + '/pt/products.html');
    await expect(selector).toHaveValue('pt');
    await restricted.close();
});

test('未知页面仍能切换语言并回到对应首页', async ({ page }) => {
    const response = await page.goto(BASE + '/ar/no-such-catalog-item.html', { waitUntil: 'domcontentloaded' });
    expect(response.status()).toBe(404);
    await expect(page.locator('.language-switcher option[value="pt"]')).toHaveText('Português');
    await page.selectOption('.language-switcher select', 'pt');
    await page.waitForURL(BASE + '/pt/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt');
});

test('五语产品目录使用显式 locale 轻量接口', async ({ page }) => {
    const cases = [
        { locale: 'en', path: '/products.html', dir: 'ltr' },
        { locale: 'ar', path: '/ar/products.html', dir: 'rtl' },
        { locale: 'fr', path: '/fr/products.html', dir: 'ltr' },
        { locale: 'ru', path: '/ru/products.html', dir: 'ltr' },
        { locale: 'pt', path: '/pt/products.html', dir: 'ltr' }
    ];
    for (const item of cases) {
        await page.setViewportSize(item.locale === 'ar' ? { width: 390, height: 844 } : { width: 1280, height: 900 });
        const responsePromise = page.waitForResponse(function (response) {
            return response.url().includes('/api/products?locale=' + item.locale) && response.status() === 200;
        });
        await page.goto(BASE + item.path, { waitUntil: 'domcontentloaded' });
        const response = await responsePromise;
        const payload = await response.json();
        expect(payload.ok).toBe(true);
        expect(payload.meta.locale).toBe(item.locale);
        expect(Array.isArray(payload.data)).toBe(true);
        expect(payload.data.length).toBeGreaterThan(0);
        expect(payload.data[0]).not.toHaveProperty('nameAr');
        expect(payload.data[0]).not.toHaveProperty('description');
        await expect(page.locator('#products-container .product-card').first()).toBeVisible();
        if (item.dir === 'rtl') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
        const computedDirection = await page.locator('html').evaluate(function (node) {
            return window.getComputedStyle(node).direction;
        });
        expect(computedDirection).toBe(item.dir);
        const overflow = await page.evaluate(function () {
            return document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
        });
        expect(overflow).toBe(false);
    }
});

test('首页、证书和内容页使用当前语言接口', async ({ page }) => {
    const checks = [
        { path: '/fr/', api: '/api/products?locale=fr', selector: '#featured-products-container .product-card' },
        { path: '/ru/certifications.html', api: '/api/certifications?locale=ru', selector: '[data-content-page="certifications"]' },
        { path: '/ar/about.html', api: '/api/content-blocks/about-us?locale=ar', selector: '[data-content-page="about-us"]' }
    ];
    for (const check of checks) {
        const responsePromise = page.waitForResponse(function (response) {
            return response.url().includes(check.api) && response.status() === 200;
        });
        await page.goto(BASE + check.path, { waitUntil: 'domcontentloaded' });
        await responsePromise;
        await expect(page.locator(check.selector).first()).toBeVisible();
    }
});

test('比较页最多请求三个本地化详情且不下载全量列表', async ({ page, request }) => {
    const response = await request.get(BASE + '/api/products?locale=en');
    const products = (await response.json()).data.slice(0, 4);
    const productRequests = [];
    page.on('request', function (req) {
        const url = new URL(req.url());
        if (url.pathname.indexOf('/api/products') === 0) productRequests.push(url.pathname + url.search);
    });
    await page.goto(BASE + '/compare.html?ids=' + products.map(function (product) { return product.id; }).join(','), { waitUntil: 'networkidle' });
    const detailRequests = productRequests.filter(function (url) { return /^\/api\/products\/[^?]+\?locale=en$/.test(url); });
    const listRequests = productRequests.filter(function (url) { return url === '/api/products?locale=en'; });
    expect(detailRequests).toHaveLength(3);
    expect(listRequests).toHaveLength(0);
    await expect(page.locator('#comparison-container')).toBeVisible();
});

test('详情切换为葡萄牙语后保留当前产品并读取已发布译文', async ({ page, request }) => {
    const listResponse = await request.get(BASE + '/api/products?locale=en');
    const list = await listResponse.json();
    const product = list.data[0];

    const detailResponsePromise = page.waitForResponse(function (response) {
        return response.url().includes('/api/products/' + encodeURIComponent(product.slug) + '?locale=ar') && response.status() === 200;
    });
    await page.goto(BASE + '/ar/products/' + encodeURIComponent(product.slug), { waitUntil: 'domcontentloaded' });
    const detailResponse = await detailResponsePromise;
    const detail = await detailResponse.json();
    expect(detail.data.description).toBeTruthy();
    expect(Array.isArray(detail.data.specs)).toBe(true);
    expect(Array.isArray(detail.data.images)).toBe(true);
    await expect(page.locator('#product-title')).toBeVisible();

    const slug = encodeURIComponent(product.slug);
    const portuguese = page.waitForResponse(res => res.url().endsWith('/api/products/' + slug + '?locale=pt'));
    await page.selectOption('.language-switcher select', 'pt');
    await page.waitForURL(BASE + '/pt/products/' + slug);
    const response = await portuguese;
    expect(response.status()).toBe(200);
    const translated = (await response.json()).data;
    expect(translated.slug).toBe(product.slug);
    await expect(page.locator('[data-product-hydrated="true"]')).toBeAttached();
    await expect(page.locator('#product-title')).toHaveText(translated.name);
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', page.url());
    const raw = await request.get(page.url());
    expect(raw.status()).toBe(200);
    const seo = await page.evaluate(html => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return { title: doc.title, description: doc.querySelector('meta[name="description"]').content };
    }, await raw.text());
    await expect(page).toHaveTitle(seo.title);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', seo.description);
});

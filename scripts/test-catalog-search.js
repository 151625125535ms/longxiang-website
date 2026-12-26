'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');
const { renderProductListHtml } = require('../server/lib/productListHtmlRenderer');

const root = path.join(__dirname, '..');
const taxonomy = [{ group: 'transformer', label: 'Transformer', children: [] }];
const products = [
    { id: 't1', name: 'Oil-Immersed Power Transformer', group: 'transformer' },
    { id: 't2', name: 'SCB Dry Transformer', group: 'transformer' }
];
const contentBlock = { body: {}, version: 1 };

async function scenario(browser, beforeScript, fallback) {
    const page = await browser.newPage();
    const query = { search: beforeScript ? 'SCB' : '' };
    const shell = fs.readFileSync(path.join(root, 'products.html'), 'utf8');
    const html = renderProductListHtml(shell, { locale: 'en', products, taxonomy, query, contentBlock });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.route('**/*', route => route.request().resourceType() === 'document'
            ? route.fulfill({ contentType: 'text/html', body: html.replace(/<script\b[^>]*\bsrc=[^>]+><\/script>/gi, '') })
            : route.abort());
        await page.goto('https://catalog.test/products.html?' + new URLSearchParams(query));
        const field = page.locator('#catalog-search');
        const count = () => page.locator('#products-container .product-card').count();
        const search = () => new URL(page.url()).searchParams.get('search');
        if (beforeScript) {
            assert.equal(await field.inputValue(), 'SCB');
            await field.fill('');
        }
        await page.evaluate(({ products, taxonomy, contentBlock, fallback }) => {
            const pending = new Promise(resolve => { window.releaseCatalog = () => resolve(products); });
            window.LongxiangI18n = {
                currentLocale: () => 'en',
                fetchLocalizedJson: url => url === '/api/products' ? pending :
                    (fallback ? Promise.reject(new Error('offline')) : Promise.resolve(taxonomy))
            };
            window.longxiangContentPagePromise = Promise.resolve(contentBlock);
        }, { products, taxonomy, contentBlock, fallback });
        for (const name of ['content-presentation-i18n', 'content-page-presentation', 'product-presentation-i18n', 'product-page-presentation', 'products-list']) {
            await page.addScriptTag({ path: path.join(root, 'js', name + '.js') });
        }
        if (!beforeScript) {
            await field.fill('SCB');
            await field.press('Enter');
            assert.equal(await count(), 2, 'retain initial results until data arrives');
        }
        await page.evaluate(() => window.releaseCatalog());
        await page.waitForSelector('[data-product-hydrated="true"]', { timeout: 5000 });
        assert.equal(await field.inputValue(), beforeScript ? '' : 'SCB');
        assert.equal(search(), beforeScript ? null : 'SCB');
        assert.equal(await count(), beforeScript ? 2 : 1);
        await field.fill('');
        await field.pressSequentially('oil immersed');
        assert.equal(await field.inputValue(), 'oil immersed');
        assert.equal(search(), 'oil immersed');
        await page.locator('.catalog-search-submit').click();
        assert.equal(await count(), 1);
        assert.match(await page.locator('.product-card h4').innerText(), /Oil-Immersed/);
        await field.fill('no-such-product');
        assert.equal(await count(), 0);
        await page.locator('.catalog-clear-filters').click();
        assert.equal(search(), null);
        assert.equal(await field.inputValue(), '');
        assert.equal(await count(), 2);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
}

async function main() {
    const browser = await chromium.launch(fs.existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
    try {
        await scenario(browser, false, false);
        await scenario(browser, true, false);
        await scenario(browser, false, true);
        console.log('Catalog search: early edits, slow requests, multiword matches and clear OK');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

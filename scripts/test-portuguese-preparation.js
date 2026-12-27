'use strict';

// 测试专用：浏览器中的预览全部由 Playwright 提供，不注册站点路由，不连接生产库。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { chromium } = require('@playwright/test');
const { PAGE_SHELLS } = require('./i18n-page-model');
const { loadLocaleRegistry, createLocaleRegistry } = require('../server/lib/localeRegistry');
const { createTranslationWriter } = require('../server/lib/translationWriter');
const { createContentBlock, updateContentBlock } = require('../server/lib/contentBlockLifecycle');
const { renderProductListHtml } = require('../server/lib/productListHtmlRenderer');
const { renderProductDetailBodyHtml } = require('../server/lib/productDetailHtmlRenderer');
const { renderContentPageHtml } = require('../server/lib/contentPageHtmlRenderer');
const { renderGlobalShellHtml } = require('../server/lib/globalShellHtmlRenderer');
const { CONTENT_BLOCK_SEEDS } = require('../server/lib/contentBlockSeeds');
const { plannedPathMatcher, publicFileRoutes } = require('../server/lib/i18nRoutes');
const { createPublicTranslationReadAdapter } = require('../server/lib/publicTranslationReadAdapter');

const root = path.resolve(__dirname, '..');
const registry = loadLocaleRegistry();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pt = registry.get('pt');

function editingRegistry() {
    const preview = registry.legacyConfig();
    preview.supportedLocales = preview.supportedLocales.filter(code => code !== 'pt');
    preview.plannedLocales.pt = { ...preview.locales.pt, workflowState: 'editing', includeInSitemap: false };
    delete preview.locales.pt;
    return createLocaleRegistry(preview);
}

function verifyBoundaries() {
    assert.equal(pt.state, 'supported');
    assert.equal(pt.isEditable, true);
    assert.equal(pt.isPublic, true);
    assert.equal(pt.isSelectable, true);
    assert.equal(pt.includeInSitemap, true);
    assert.deepEqual(registry.publicEntries.map(entry => entry.code), ['en', 'ar', 'fr', 'ru', 'pt']);
    assert(publicFileRoutes('products.html').includes('/pt/products.html'));
    assert(!plannedPathMatcher()('/pt/products.html'));
    const planned = plannedPathMatcher(editingRegistry());
    for (const route of ['/pt', '/pt/', '/PT/about.html', '/%70t/index.html', '//pt//contact.html', '/pt/products/item']) {
        assert(planned(route), route);
    }
    assert(!planned('/pt-other/index.html'));
    for (const { file } of PAGE_SHELLS) {
        const html = read('pt/' + file);
        assert.match(html, /<html lang="pt" dir="ltr">/);
        assert.equal(/name="robots" content="noindex/.test(html), file === '404.html');
        assert(html.includes('/js/i18n/pt.js?'));
        assert.match(html, /<title>[^<]+<\/title>/);
        assert(!/Loading |Search products|Back to top/.test(html), file);
        assert(html.includes('/js/locale-manifest.js?v=' + registry.hash));
        if (['index.html', 'products.html'].includes(file)) {
            for (const entry of registry.publicEntries) {
                const live = read(path.join(entry.code === 'en' ? '' : entry.code, file));
                assert(live.includes('hreflang="pt" href="https://www.lxenelectric.com/pt/'));
            }
        }
    }
}

function verifyWriter() {
    const db = new Database(':memory:');
    try {
        db.exec(read('server/db/schema.sql'));
        require('../server/db/migrations').runMigrations(db);
        db.exec("INSERT INTO categories(id,type,slug,name_en) VALUES (1,'product','example','Example')");
        db.exec("INSERT INTO categories(id,type,parent_id,slug,name_en) VALUES (2,'product',1,'child','Child')");
        db.exec("INSERT INTO products(id, category_id, legacy_id, slug, name_en, status, version) VALUES (1, 2, 'p1', 'p1', 'Example', 'published', 1)");
        db.exec("INSERT INTO product_specs(id, product_id, spec_key, spec_value, spec_code) VALUES (1, 1, 'Model', 'A1', 'model')");
        db.exec("INSERT INTO certifications(id,name_en) VALUES (1,'Example')");
        const registry = editingRegistry();
        const writer = createTranslationWriter({ db, registry });
        for (const entityType of ['product', 'category', 'certification']) {
            const request = { entityType, entityId: 1, locale: 'pt' };
            const before = writer.getState(request);
            assert.equal(before.draft, null);
            const change = { ...request, values: { name: 'Exemplo' }, expectedVersion: 0 };
            if (entityType === 'product') {
                assert.equal(before.specs[0].specValue, 'A1');
                change.specValues = [{ productSpecId: 1, label: 'Modelo', valueText: 'A1' }];
            }
            const saved = writer.saveDraft(change);
            assert.equal(saved.draft.values.name, 'Exemplo');
            const state = writer.publishDraft({ ...request, expectedDraftVersion: saved.draft.version, expectedPublishedRevisionId: null });
            assert.equal(state.published.values.name, 'Exemplo');
            if (entityType === 'product') assert.equal(state.published.specValues[0].label, 'Modelo');
            assert.equal(state.locale.isPublic, false);
        }
        const block = createContentBlock({ db, registry, seed: {
            slug: 'home', title_en: 'Home',
            body_json: { hero: { title: 'Welcome', href: 'products.html', backgroundImage: 'a.webp' }, cards: [{ title: 'Card A' }, { title: 'Card B' }] }
        } });
        const request = { entityType: 'content_block', entityId: block.after.id, locale: 'pt' };
        const overlay = { overlayVersion: 1, values: { '/hero/title': 'Boas-vindas' }, replacements: {} };
        const save = { ...request, expectedVersion: 0, values: { title: 'Início', translation_json: overlay } };
        assert.throws(() => writer.saveDraft({ ...save, values: { translation_json: {
            ...overlay, values: { '/hero/href': 'invalid' }
        } } }), { code: 'INVALID_CONTENT_OVERLAY' });
        assert.equal(writer.getState(request).draft, null);
        const { draft } = writer.saveDraft(save);
        assert.equal(draft.values.base_structure_hash, block.schema.baseStructureHash);
        assert.throws(() => writer.saveDraft(save), { code: 'VERSION_CONFLICT' });
        const result = writer.publishDraft({ ...request, expectedDraftVersion: draft.version, expectedPublishedRevisionId: null });
        assert.deepEqual(result.published.values.translation_json, overlay);
        assert.equal(writer.getState({ ...request, locale: 'en' }).published.values.title, 'Home');
        assert.equal(db.prepare('SELECT body_json FROM content_blocks WHERE id=?').get(block.after.id).body_json, block.after.body_json);
        const legacy = createPublicTranslationReadAdapter({ db, registry, source: 'legacy' });
        assert.throws(() => legacy.readLocalizedContentBlock('home', 'pt'), { code: 'LOCALE_NOT_PUBLIC' });
        assert.equal(db.prepare('SELECT name_en FROM products WHERE id = 1').get().name_en, 'Example');
        const listed = legacy.readLocalizedProducts('en');
        assert.equal(listed.length, 1);
        assert.equal(listed[0].name, 'Example');
        assert(!JSON.stringify(listed).includes('Exemplo'));
        const revision = createPublicTranslationReadAdapter({ db, registry, source: 'revision' });
        assert.throws(() => revision.readLocalizedContentBlock('home', 'pt'), { code: 'LOCALE_NOT_PUBLIC' });
        const live = createPublicTranslationReadAdapter({ db, registry: loadLocaleRegistry(), source: 'legacy' });
        assert.equal(live.readLocalizedContentBlock('home', 'pt').body.hero.title, 'Boas-vindas');
        verifyInternalEdits(db, registry, writer, request, result, revision);
    } finally {
        db.close();
    }
}

function verifyInternalEdits(db, registry, writer, request, initial, reader) {
    const contentBlockId = request.entityId;
    const state = () => writer.getState(request);
    const edit = (change, afterWrite) => {
        const row = db.prepare('SELECT version, body_json FROM content_blocks WHERE id = ?').get(contentBlockId);
        const body = JSON.parse(row.body_json);
        change(body);
        return updateContentBlock({ db, registry, contentBlockId, expectedVersion: row.version, next: { body_json: body }, afterWrite });
    };
    const titleOnly = edit(body => { body.hero.title = 'New title'; });
    assert.equal(titleOnly.structureChanged, false);
    assert.deepEqual(state(), initial);
    const replaceImage = body => { body.hero.backgroundImage = 'b.webp'; };
    const before = db.serialize();
    assert.throws(() => edit(replaceImage, () => { throw new Error('模拟失败'); }), /模拟失败/);
    assert.deepEqual(db.serialize(), before, '必须一并回滚页面、修订、草稿和审计记录');
    const changed = edit(replaceImage);
    const reviewed = state();
    assert.equal(reviewed.published, null);
    assert.equal(reviewed.history[0].id, initial.published.id);
    assert.deepEqual(reviewed.history[0].values, initial.published.values);
    assert.deepEqual(reviewed.draft.values.translation_json, initial.published.values.translation_json);
    assert.equal(reviewed.draft.values.base_structure_hash, changed.schema.baseStructureHash);
    assert.equal(reviewed.draft.publishedAt, null);
    assert.equal(reviewed.draft.isStale, false);
    assert.throws(() => reader.readLocalizedContentBlock('home', 'pt'), { code: 'LOCALE_NOT_PUBLIC' });
    const publish = draft => writer.publishDraft({ ...request, expectedDraftVersion: draft.version, expectedPublishedRevisionId: null });
    publish(reviewed.draft);
    const [cardA, cardB] = JSON.parse(changed.after.body_json).cards.map(card => '/cards/@' + card._translationId + '/title');
    const overlay = structuredClone(reviewed.draft.values.translation_json);
    overlay.values[cardA] = 'Cartão A';
    overlay.values[cardB] = 'Cartão B';
    const manual = writer.saveDraft({ ...request, expectedVersion: 0, values: { title: 'Revisão', translation_json: overlay } }).draft;
    edit(body => { body.cards.reverse(); body.cards.push({ title: 'Card C' }); });
    const moved = state();
    assert.equal(moved.published, null);
    assert.equal(moved.draft.id, manual.id);
    assert.equal(moved.draft.version, manual.version + 1);
    assert.equal(moved.draft.values.title, 'Revisão');
    assert.deepEqual(moved.draft.values.translation_json, overlay);
    assert.throws(() => publish(manual), { code: 'VERSION_CONFLICT' });
    edit(body => { body.cards.shift(); });
    const trimmed = state().draft;
    assert.equal(trimmed.values.translation_json.values[cardA], 'Cartão A');
    assert.equal(trimmed.values.translation_json.values[cardB], undefined);
    assert.equal(trimmed.isStale, false);
    publish(trimmed);
    const live = createPublicTranslationReadAdapter({ db, registry: loadLocaleRegistry(), source: 'legacy' });
    const body = live.readLocalizedContentBlock('home', 'pt').body;
    assert.equal(body.hero.backgroundImage, 'b.webp');
    assert.deepEqual(body.cards.map(card => card.title), ['Cartão A', 'Card C']);
}

const blocks = Object.fromEntries(CONTENT_BLOCK_SEEDS.map(s => [s.slug, { slug: s.slug, body: s.body_json, version: 1 }]));
blocks.education = { slug: 'education', version: 1, body: {
    hero: { title: 'Parcerias educacionais', subtitle: 'Formação prática' }, sections: [], cta: { title: 'Contato' }
} };
const products = [{
    id: 'p1', slug: 'p1', name: 'Equipamento de demonstração', description: 'Produto de exemplo',
    image: 'assets/a.webp', images: ['assets/a.webp', 'assets/b.webp'], group: 'transformer', category: 'dry',
    groupLabel: 'Transformadores', categoryLabel: 'Exemplo', specs: [['Model', 'A1'], ['Rated voltage', 'B2']]
}];
const taxonomy = [{ group: 'transformer', label: 'Transformadores', children: [] }];
const pages = { 'index.html': 'home', 'about.html': 'about-us', 'contact.html': 'contact', 'solutions.html': 'solutions' };
const api = {
    '/api/products': products, '/api/products/p1': products[0], '/api/product-categories': taxonomy, '/api/company': {},
    '/api/certifications': [{ id: 1, name: 'Exemplo', category: 'example', image: 'assets/a.webp' }]
};
function preview(file) {
    let html = read('pt/' + file);
    const options = { locale: 'pt', products, taxonomy, contentBlock: blocks['product-pages'] };
    if (file === 'products.html') html = renderProductListHtml(html, { ...options, query: {}, requireSeoSchema: true });
    if (file === 'product-detail.html') html = renderProductDetailBodyHtml(html, { ...options, product: products[0] });
    const slug = pages[file];
    if (slug) html = renderContentPageHtml(html, { locale: 'pt', slug, block: blocks[slug] });
    return renderGlobalShellHtml(html, { locale: 'pt', pathname: '/pt/' + file, shell: blocks['global-shell'], company: {} });
}

async function verifyPreview() {
    const html = new Map(PAGE_SHELLS.map(({ file }) => ['/pt/' + file, preview(file)]));
    const browser = await chromium.launch(fs.existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => {
            const { origin, pathname, searchParams } = new URL(route.request().url());
            if (origin !== 'https://preview.test') return route.fulfill({ body: '' });
            if (html.has(pathname)) return route.fulfill({ contentType: 'text/html', body: html.get(pathname) });
            if (/^\/js\/(?:i18n\/)?[\w-]+\.js$/.test(pathname) || ['/css/styles.css', '/css/product-gallery.css'].includes(pathname)) {
                return route.fulfill({ path: path.join(root, pathname) });
            }
            if (pathname.startsWith('/api/')) {
                const data = api[pathname] || blocks[pathname.replace('/api/content-blocks/', '')];
                if (!data || (pathname !== '/api/company' && searchParams.get('locale') !== 'pt')) errors.push(pathname);
                return route.fulfill({ json: { ok: true, data } });
            }
            return route.fulfill({ body: '' });
        });

        for (const width of [1360, 390]) {
            await page.setViewportSize({ width, height: 844 });
            for (const { file } of PAGE_SHELLS) {
                const suffix = file === 'product-detail.html' ? '?id=p1' : file === 'compare.html' ? '?ids=p1' : '';
                await page.goto('https://preview.test/pt/' + file + suffix, { waitUntil: 'networkidle' });
                const reject = page.locator('[data-consent-reject]:visible');
                if (await reject.isVisible()) await reject.click();
                const message = file + ' / ' + width;
                assert.equal(await page.evaluate(() => window.LongxiangI18n.currentLocale()), 'pt', message);
                assert.equal(await page.locator('meta[name="robots"][content*="noindex"]').count(), file === '404.html' ? 1 : 0);
                assert.equal(await page.locator('[data-content-fallback="static"]').count(), 0, message);
                assert((await page.locator('h1').first().innerText()).trim(), message);
                assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), message);
                assert.doesNotMatch(await page.title(), /Not Found|About Longxiang|Contact Longxiang|Solutions|Certificates/);
                const body = await page.locator('body').innerText();
                assert.doesNotMatch(body, /Loading |To be updated|The company supports|Browse products/);
                if (file === 'products.html') {
                    const field = page.locator('#catalog-search');
                    assert.equal(await field.getAttribute('placeholder'), 'Buscar por nome ou modelo');
                    await field.fill('zzzz');
                    await page.getByText(/Nenhum resultado/).first().waitFor();
                    await field.fill('demonstração');
                    await page.locator('.product-card-clickarea').first().waitFor();
                }
                if (file === 'product-detail.html') {
                    const next = page.locator('[data-product-gallery-step="next"]');
                    const thumbnails = page.locator('.product-gallery-thumbnails');
                    assert.equal(await thumbnails.evaluate(el => getComputedStyle(el).display), 'grid');
                    if (width > 900) {
                        const box = await next.boundingBox();
                        assert(box && box.width === 30 && box.height === 30, '桌面图库按钮未正确加载样式');
                        await next.click();
                    } else {
                        assert.equal(await next.isVisible(), false);
                        await thumbnails.locator('[data-product-gallery-thumbnail]').nth(1).click();
                    }
                    assert.equal(await page.locator('[data-product-gallery-current]').textContent(), '2');
                    const specs = page.locator('#specs-body');
                    assert.equal(await specs.locator('tr').first().locator('td').first().textContent(), 'Modelo');
                    assert.match(await specs.innerText(), /TENSÃO NOMINAL\s+B2/i);
                    const summary = page.locator('.product-decision-grid strong');
                    assert.equal(await summary.nth(1).textContent(), 'B2');
                    assert.notEqual(await summary.nth(2).textContent(), 'B2');
                }
                if (file === 'compare.html') assert.match(body, /Especificação/);
                if (file === 'education.html') assert.match(body, /Formação profissional/);
                if (file === 'certifications.html') assert.match(body, /Exibindo 1 de 1/);
                if (file === 'contact.html') assert.match(body, /Enviar consulta/);
                if (file === '404.html') assert.match(body, /Página não encontrada/);
            }
        }
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

verifyBoundaries();
verifyWriter();
verifyPreview().then(() => console.log('葡萄牙语检查通过：公开路由、预留隔离、后台修订、桌面及移动端。')).catch(error => {
    console.error(error);
    process.exitCode = 1;
});

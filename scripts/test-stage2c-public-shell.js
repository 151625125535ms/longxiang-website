'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { readPublicContentBlock, localizePublicContentBlock } = require('../server/lib/publicContentBlocks');
const { readPublicCompanyView } = require('../server/lib/publicCompanyView');
const { renderGlobalShellHtml, versionHydrationScripts } = require('../server/lib/globalShellHtmlRenderer');

const root = path.join(__dirname, '..');
const forbidden = ['17513354200', 'hnlxdq2003@163.com', '100 million RMB', '100 مليون يوان صيني', 'whatsapp'];
const locales = [
    ['en', 'index.html', '/'],
    ['ar', 'ar/index.html', '/ar/'],
    ['fr', 'fr/index.html', '/fr/'],
    ['ru', 'ru/index.html', '/ru/'],
    ['pt', 'pt/index.html', '/pt/']
];

const company = readPublicCompanyView();
assert.strictEqual(company.email, 'henanlxgj@163.com');
assert.strictEqual(company.address, 'Xinzheng City, Zhengzhou City, Henan Province, P.R. China');
assert.strictEqual(company.phone, undefined);
assert.strictEqual(company.whatsapp, undefined);

const block = readPublicContentBlock('global-shell');
assert(block && block.version > 0);
assert(!/whatsapp/i.test(JSON.stringify(block)), 'global-shell exposes WhatsApp configuration');
const contactBlock = readPublicContentBlock('contact');
assert(contactBlock && contactBlock.version > 0);
assert(!/whatsapp/i.test(JSON.stringify(contactBlock)), 'contact block exposes WhatsApp configuration');

const versionedProductScripts = versionHydrationScripts('<script src="../js/products-list.js?v=old"></script><script src="js/product-detail.js"></script><script src="js/education.js?v=old"></script>');
const unchangedDictionary = '<script src="/js/content-presentation-i18n.js?v=20260711"></script>';
assert.strictEqual(versionHydrationScripts(unchangedDictionary), unchangedDictionary);
const catalogVersion = '20261227-catalog-links';
assert(versionedProductScripts.includes('/js/products-list.js?v=' + catalogVersion));
['products.html', 'ar/products.html', 'fr/products.html', 'ru/products.html', 'pt/products.html'].forEach(function (file) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert(html.includes('products-list.js?v=' + catalogVersion), file + ' has stale catalog navigation');
    assert(html.includes('css/styles.css?v=' + catalogVersion), file + ' has stale catalog styles');
});
assert(versionedProductScripts.includes('/js/product-detail.js?v=20261227-pt-live'));
assert(versionedProductScripts.includes('/js/education.js?v=20261227-pt-live'));
['content-page-presentation', 'product-page-presentation', 'product-presentation-i18n'].forEach(function (name) {
    const versioned = versionHydrationScripts('<script src="/js/' + name + '.js?v=old"></script>');
    const version = name === 'product-page-presentation' ? catalogVersion : '20261227-pt-live';
    assert(versioned.includes('/js/' + name + '.js?v=' + version));
});

['product-detail.html', 'ar/product-detail.html', 'fr/product-detail.html', 'ru/product-detail.html', 'pt/product-detail.html'].forEach(function (file) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert(html.includes('product-detail.js?v=20261227-pt-live'), file + ' must load the current locale API product detail script');
    assert(html.includes('css/product-gallery.css?'), file + ' 未加载产品图库样式');
});

locales.forEach(function ([locale, file, pathname]) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const localized = localizePublicContentBlock(block, locale);
    const rendered = renderGlobalShellHtml(html, {
        locale,
        pathname,
        shell: localized,
        company
    });
    assert(rendered.includes('data-ssr-shell="true"'));
    assert(rendered.includes('data-shell-version="' + block.version + '"'));
    assert((rendered.match(/class="nav-item/g) || []).length >= 6);
    assert(rendered.includes('class="footer-grid"'));
    assert(rendered.includes('henanlxgj@163.com'));
    assert(rendered.includes('https://www.lxelec.cn/'));
    assert(rendered.includes('/js/main.js?v=20261227-pt-live'));
    assert(rendered.includes('/js/content-pages.js?v=20261227-pt-live'));
    const homeLogoPattern = new RegExp('href="' + (locale === 'en' ? '/' : '/' + locale + '/') + '" class="nav-logo"', 'g');
    assert((rendered.match(homeLogoPattern) || []).length >= 2, locale + ' must localize both header and footer logo links');
    const hydrationScripts = Array.from(rendered.matchAll(/src=["']([^"']*js\/(?:main|content-pages)\.js[^"']*)["']/gi)).map(function (match) { return match[1]; });
    assert(hydrationScripts.length >= 2);
    assert(hydrationScripts.every(function (src) { return src.endsWith('?v=20261227-pt-live'); }));
    forbidden.forEach(function (value) {
        assert(!rendered.toLowerCase().includes(value.toLowerCase()), locale + ' exposed ' + value);
    });
});

console.log('Stage 2C public shell tests passed.');

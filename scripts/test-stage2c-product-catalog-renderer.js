'use strict';

const assert = require('assert');
const presentation = require('../js/product-page-presentation');
const { renderProductListHtml } = require('../server/lib/productListHtmlRenderer');

const products = [
    { id: 't-1', slug: 'transformer-one', group: 'transformer', subCategory: 'oil', name: 'Transformer <One>', nameFr: 'Transformateur Un', shortDesc: 'Primary', shortDescFr: 'Principal', image: 'full.jpg', cardImage: 'card.webp' },
    { id: 't-2', slug: 'transformer-two', group: 'transformer', subCategory: 'dry', name: 'Transformer Two', shortDesc: 'Secondary', image: 'full-2.jpg' },
    { id: 's-1', slug: 'switchgear-one', group: 'switchgear', subCategory: 'mv', name: 'Switchgear', shortDesc: 'MV', image: 'switch.jpg' }
];
const taxonomy = [
    { group: 'transformer', label: 'Transformer', labelFr: 'Transformateurs', children: [{ sub: 'oil', label: 'Oil', labelFr: 'Huile' }, { sub: 'dry', label: 'Dry', labelFr: 'Sec' }] },
    { group: 'switchgear', label: 'Switchgear', labelFr: 'Appareillage', children: [{ sub: 'mv', label: 'MV' }] }
];
const contentBlock = { version: 26, body: { productsHero: { backgroundImage: 'assets/hero/product.webp' }, listingSupport: { title: 'Support', items: [] }, listingCta: { title: 'Contact', text: 'Project', button: { label: 'Send', href: 'contact.html' } } } };
const view = presentation.presentCatalog({ locale: 'fr', products, taxonomy, query: { group: 'transformer', sub: 'oil' }, contentBlock, contentVersion: 26 });
assert.strictEqual(view.kind, 'catalog');
assert.strictEqual(view.state.group, 'transformer');
assert.strictEqual(view.state.sub, 'oil');
assert(view.fragments.cards.includes('card.webp'));
assert(!view.fragments.cards.includes('full.jpg'));
assert(view.fragments.cards.includes('/fr/products/transformer-one'));
assert(!view.fragments.cards.includes('<One>'));

const shell = '<html><head></head><body><section class="page-hero"></section><main data-content-page="product-pages" data-product-page-kind="listing"><div class="product-tree-body"></div><h2 id="catalog-title"></h2><p id="catalog-summary"></p><div class="catalog-filter-status" hidden><span id="catalog-current-filter"></span></div><div id="products-container"></div><nav class="catalog-pagination"></nav><details class="catalog-index"><div class="catalog-index-groups"></div></details><section data-product-listing-support></section><section data-product-listing-cta></section></main><script src="js/products-list.js"></script></body></html>';
const rendered = renderProductListHtml(shell, { locale: 'fr', products, taxonomy, query: { group: 'transformer', sub: 'oil' }, contentBlock });
assert(rendered.includes('data-product-ssr="catalog"'));
assert(rendered.includes('data-product-view-key="' + view.key + '"'));
assert(rendered.includes('Transformateur Un'));
assert(rendered.includes('product-page-presentation.js'));
assert(rendered.includes('href="/fr/products/switchgear-one"'), '索引需包含当前筛选条件之外的产品');
assert(rendered.includes('href="/fr/products.html?group=switchgear"'));
assert(rendered.includes('href="/fr/products.html?group=transformer&amp;sub=dry"'));
assert(!rendered.includes('data-catalog-page='), '单页结果不生成分页');

const many = Array.from({ length: presentation.PAGE_SIZE * 3 + 1 }, (_, i) => ({
    id: 'item-' + i, name: 'AC & DC <test> ' + i, group: 'transformer', subCategory: 'oil'
}));
for (const locale of require('../config/locales.json').supportedLocales) {
    const base = (locale === 'en' ? '' : '/' + locale) + '/products';
    const catalog = query => presentation.presentCatalog({ locale, products: many.concat(products[2]), taxonomy, query }).fragments;
    const first = catalog({});
    assert(first.pagination.includes('href="' + base + '.html?page=2"'));
    assert(first.pagination.includes('aria-current="page">1</span>'));
    assert(!first.pagination.includes('page=1'));
    assert(catalog({ page: 2 }).pagination.includes('href="' + base + '.html"'));
    const index = Array.from(first.index.matchAll(/<a href="([^"]+)"/g), match => match[1]);
    assert.deepStrictEqual(index, many.map(item => base + '/' + item.id).concat(base + '/switchgear-one'));
    assert(!first.index.includes('<test>'));
    const filtered = catalog({ group: 'transformer', sub: 'oil', search: 'AC & DC', page: 2 });
    assert(filtered.pagination.includes('href="' + base + '.html?group=transformer&amp;sub=oil&amp;search=AC+%26+DC&amp;page=3"'));
    assert(filtered.tree.includes('href="' + base + '.html?group=switchgear&amp;search=AC+%26+DC"'));
    assert(!filtered.tree.includes('page='));
    assert.strictEqual(filtered.index, first.index);
    assert.strictEqual(catalog({ search: 'no match' }).index, first.index);
}
assert(rendered.includes('product-presentation-i18n.js'));
assert(rendered.includes('content-presentation-i18n.js'));
assert(rendered.includes("background-image: url('../assets/hero/product.webp')"));
assert(!rendered.includes('Product Schema'));
const unsafeCta = presentation.presentCatalog({ locale: 'en', products, taxonomy, query: {}, contentBlock: { body: { listingCta: { title: 'Safe', text: 'Safe', button: { label: 'Open', href: 'javascript:alert(1)' } } } } });
assert(unsafeCta.fragments.cta.includes('href="#"'));
assert(!unsafeCta.fragments.cta.includes('javascript:'));
const changedDescription = JSON.parse(JSON.stringify(products));
changedDescription[0].shortDescFr = 'Description changée';
assert.notStrictEqual(view.key, presentation.presentCatalog({ locale: 'fr', products: changedDescription, taxonomy, query: { group: 'transformer', sub: 'oil' }, contentBlock, contentVersion: 26 }).key);
const changedTaxonomy = JSON.parse(JSON.stringify(taxonomy));
changedTaxonomy[0].labelFr = 'Transformateurs modifiés';
assert.notStrictEqual(view.key, presentation.presentCatalog({ locale: 'fr', products, taxonomy: changedTaxonomy, query: { group: 'transformer', sub: 'oil' }, contentBlock, contentVersion: 26 }).key);
console.log('Stage 2C product catalog renderer tests passed.');

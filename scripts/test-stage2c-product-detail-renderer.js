'use strict';

const assert = require('assert');
const presentation = require('../js/product-page-presentation');
const { renderProductDetailBodyHtml } = require('../server/lib/productDetailHtmlRenderer');

const product = {
    id: 'p-1', slug: 'main-product', group: 'transformer', category: 'oil',
    name: 'Main <Product>', nameFr: 'Produit principal', description: 'Overview:\nSafe & useful.\n- First item', descriptionFr: 'Vue d’ensemble:\nSûr et utile.',
    image: 'full-quality.jpg', images: [
        { src: 'full-quality.jpg', isCover: true },
        { src: 'detail-view.jpg', isCover: false },
        { src: 'side-view.jpg', isCover: false }
    ], cardImage: 'thumbnail.webp', categoryLabel: 'Oil', categoryLabelFr: 'Huile', capacities: ['100 kVA'], voltages: ['10 kV'], specs: [['Capacity', '100 kVA'], ['Standard', 'IEC 60076']]
};
const related = { id: 'p-2', slug: 'related-product', group: 'transformer', category: 'oil', name: 'Related', nameFr: 'Associé', shortDesc: 'Other', shortDescFr: 'Autre', image: 'related-full.jpg' };
const block = { version: 26, body: {
    detailHero: { backgroundImage: 'assets/hero/product.webp' },
    detailLabels: { specsTitle: 'Product Parameter', specsTitleFr: 'Paramètres du produit', faqTitle: 'Product FAQ', faqTitleFr: 'FAQ produit', relatedTitleFr: 'Produits associés' },
    detailSupport: { title: 'Support', titleFr: 'Support', items: [{ title: 'Review', titleFr: 'Revue', text: 'Parameters', textFr: 'Paramètres' }] },
    detailFaq: [{ question: 'Question?', questionFr: 'Question ?', answer: 'Answer.', answerFr: 'Réponse.' }],
    inquiryForm: { title: 'Product Inquiry', titleFr: 'Demande produit', submitLabel: 'Submit', submitLabelFr: 'Envoyer', productMessageTemplate: 'I need {name} ({id})', productMessageTemplateFr: 'Je demande {name} ({id})', fields: [{ name: 'name', label: 'Name', labelFr: 'Nom', type: 'text', required: true }, { name: 'message', label: 'Message', labelFr: 'Message', type: 'textarea', productMessage: true }] }
} };
const view = presentation.presentDetail({ locale: 'fr', product, products: [product, related], contentBlock: block, contentVersion: 26 });
assert.strictEqual(view.kind, 'detail');
assert.strictEqual(view.image.src, '../full-quality.jpg');
assert.strictEqual(view.images.length, 3);
assert(view.fragments.gallery.includes('data-product-gallery-thumbnail'));
assert(view.fragments.gallery.indexOf('../detail-view.jpg') < view.fragments.gallery.indexOf('../side-view.jpg'));
assert(!view.image.src.includes('thumbnail'));
assert(view.fragments.title.includes('Produit principal'));
assert(view.fragments.specs.includes('Capacité'));
assert(view.fragments.related.includes('/fr/products/related-product'));
const series = Array.from({ length: 12 }, (_, i) => ({
    id: 'item-' + i, group: 'transformer', category: i % 3 ? 'oil' : 'dry'
}));
const others = { id: 'other', group: 'switchgear', category: 'oil' };
const catalog = series.concat(others);
const incoming = new Set();
for (const item of series) {
    const links = presentation.relatedProducts(item, catalog);
    assert.strictEqual(new Set(links).size, 3);
    assert(links.every(link => link.id !== item.id && link.group === item.group));
    assert(links.slice(0, 2).every(link => link.category === item.category));
    links.forEach(link => incoming.add(link.id));
}
assert.deepStrictEqual(incoming, new Set(series.map(item => item.id)));
assert.deepStrictEqual(presentation.relatedProducts(others, catalog), []);
assert.deepStrictEqual(presentation.relatedProducts(product, [related]), [related]);
assert(view.fragments.inquiry.includes('Je demande Produit principal (p-1)'));
assert(!view.fragments.description.includes('<Product>'));

function summaries(locale, fields) {
    const detail = presentation.presentDetail({
        locale, product: { ...product, voltages: [], capacities: [], ...fields },
        products: [], contentBlock: block, contentVersion: 26
    });
    const values = Array.from(detail.fragments.decision.matchAll(/<strong[^>]*>(.*?)<\/strong>/g), m => m[1]);
    return { voltage: values[1], capacity: values[2], ...detail.fragments };
}

for (const locale of ['en', 'ar', 'fr', 'ru', 'pt']) {
    const storage = summaries(locale, { specs: [
        ['PV Module', '620Wp'], ['Rated Output Power', '2kW'], ['Rated Battery Voltage', '25.6V'],
        ['Rated Output Voltage', '230Vac'], ['Rated Capacity', '120Ah'], ['Maximum Peak Power', '4kW']
    ] });
    assert.strictEqual(storage.voltage, '230Vac');
    assert.strictEqual(storage.capacity, '120Ah');
    assert(storage.selection.includes('230Vac') && storage.selection.includes('120Ah'));
    assert(!/620Wp|2kW|25\.6V/.test(storage.selection));
    assert(storage.specs.includes('620Wp') && storage.specs.includes('2kW'));

    const compensation = summaries(locale, { voltages: ['10kV', '6kV'], specs: [
        ['Rated Voltage', '12kV'], ['Long-Term Operating Voltage', '10kV'], ['Rated Frequency', '50Hz']
    ] });
    assert.strictEqual(compensation.voltage, '10kV / 6kV');
    assert(!/12kV|50Hz/.test(compensation.capacity + compensation.selection));
    assert(compensation.specs.includes('12kV'));
    const cabinet = summaries(locale, { voltages: ['3kV', '6kV', '7.2kV', '12kV'], specs: [
        ['Short-Circuit Withstand', '31.5kA'], ['Rated Voltage', '3kV, 6kV, 7.2kV, 12kV'], ['Standards', 'IEC 298']
    ] });
    assert.strictEqual(cabinet.voltage, '3kV / 6kV / 7.2kV / 12kV');
    assert(!cabinet.capacity.includes('kV'));
    assert(cabinet.selection.includes('IEC 298') && !cabinet.selection.includes('31.5kA'));
}

const localizedLabels = {
    ar: ['جهد الخرج المقنن', 'السعة المقننة', 'المعايير'],
    fr: ['Tension nominale de sortie', 'Capacité nominale', 'Normes'],
    ru: ['Номинальное выходное напряжение', 'Номинальная ёмкость', 'Стандарты'],
    pt: ['Tensão nominal de saída', 'Capacidade nominal', 'Normas']
};
for (const [locale, [voltage, capacity, standard]] of Object.entries(localizedLabels)) {
    const result = summaries(locale, { voltages: ['620Wp'], capacities: ['12kV'], specs: [
        ['Rated Power', '6kW'], ['Voltage Accuracy', '1%'], ['Standby Power', '25W'],
        [voltage, '230Vac'], [capacity + ' (Ah)', '200Ah'], [standard, 'IEC 60076']
    ] });
    assert.strictEqual(result.voltage, '230Vac');
    assert.strictEqual(result.capacity, '200Ah');
    assert(result.selection.includes('IEC 60076'));
}
const combined = summaries('pt', { specs: [
    ['Tensão de entrada / saída', 'AC220V 50Hz ±20%'], ['Potência nominal', '7kW']
] });
assert.strictEqual(combined.voltage, 'AC220V 50Hz ±20%');
assert(!combined.capacity.includes('7kW'));
assert.strictEqual(summaries('pt', { specs: [['Potência nominal', '500 kVA']] }).capacity, '500 kVA');
const battery = summaries('ru', { specs: [['Rated Capacity', '120Ah'], ['Rated Output Voltage', '230Vac (single-phase)']] });
assert(battery.decision.includes('Ёмкость батареи'));
assert(battery.selection.includes('Ёмкость батареи: 120Ah'));
assert(battery.specs.includes('Номинальная ёмкость батареи'));
assert(!battery.voltage.includes('single-phase'));
assert(summaries('ru', { specs: [['Rated Capacity', '500 kVA']] }).specs.includes('Номинальная мощность'));
assert.strictEqual(summaries('en', { specs: [
    ['Voltage', '380V'], ['Voltage', '660V'], ['Rated Voltage', '380V / 660V']
] }).voltage, '380V / 660V');
const changedProduct = Object.assign({}, product, { categoryLabelFr: 'Catégorie modifiée', voltages: ['35 kV'] });
assert.notStrictEqual(view.key, presentation.presentDetail({ locale: 'fr', product: changedProduct, products: [changedProduct, related], contentBlock: block, contentVersion: 26 }).key);
const changedRelated = Object.assign({}, related, { nameFr: 'Associé modifié', image: 'related-new.jpg' });
assert.notStrictEqual(view.key, presentation.presentDetail({ locale: 'fr', product, products: [product, changedRelated], contentBlock: block, contentVersion: 26 }).key);
assert.notStrictEqual(view.key, presentation.presentDetail({ locale: 'fr', product, products: [product, related], contentBlock: block, contentVersion: 27 }).key);
const changedMedia = Object.assign({}, product, { images: [product.images[0], product.images[2], product.images[1]] });
assert.notStrictEqual(view.key, presentation.presentDetail({ locale: 'fr', product: changedMedia, products: [changedMedia, related], contentBlock: block, contentVersion: 26 }).key);
const singleView = presentation.presentDetail({ locale: 'fr', product: Object.assign({}, product, { images: [product.images[0]] }), products: [product, related], contentBlock: block, contentVersion: 26 });
assert(!singleView.fragments.gallery.includes('data-product-gallery-thumbnail'));
assert(singleView.fragments.gallery.includes('data-gallery-state="single"'));

const shell = '<html><head></head><body><section class="page-hero"><div class="breadcrumb"><span class="current" id="breadcrumb-product">Product</span></div><p id="page-title">Product</p><p id="page-subtitle">Details</p></section><main data-content-page="product-pages" data-product-page-kind="detail"><div class="product-media-gallery" data-product-gallery><div class="product-detail-main-image"><img id="main-product-image" src="" alt="" width="960" height="720" decoding="async" fetchpriority="high"></div></div><h1 id="product-title">Product</h1><div id="product-desc"></div><div data-product-decision-summary></div><div data-product-applications></div><div data-product-selection></div><h2 data-product-specs-title></h2><tbody id="specs-body"></tbody><div data-product-detail-support></div><div data-product-detail-faq></div><div data-product-related></div><aside data-product-detail-inquiry></aside></main><script src="js/product-detail.js"></script></body></html>';
const rendered = renderProductDetailBodyHtml(shell, { locale: 'fr', product, products: [product, related], contentBlock: block });
assert(rendered.includes('data-product-ssr="detail"'));
assert(rendered.includes('data-product-view-key="' + view.key + '"'));
assert(rendered.includes('src="../full-quality.jpg"'));
assert(rendered.includes('loading="eager"'));
assert(rendered.includes('fetchpriority="high"'));
assert(rendered.includes('data-gallery-state="multiple"'));
assert(rendered.includes('data-product-gallery-thumbnail'));
assert(rendered.indexOf('../detail-view.jpg') < rendered.indexOf('../side-view.jpg'));
assert(rendered.includes('<h1 id="product-title">Produit principal</h1>'));
assert(!rendered.includes('Main <Product>'));
assert(!rendered.includes('<Product>'));
assert(rendered.includes('product-detail-bootstrap'));
assert(rendered.includes('content-presentation-i18n.js'));
assert(rendered.includes("background-image: url('../assets/hero/product.webp')"));
assert(!rendered.includes('thumbnail.webp'));
assert(!/price|availability|aggregateRating|offers/i.test(rendered));
console.log('Stage 2C product detail renderer tests passed.');

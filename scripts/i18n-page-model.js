const fs = require('fs');
const path = require('path');
const { loadLocaleRegistry, normalizePathPrefix } = require('../server/lib/localeRegistry');

const DEFAULT_LOCALE_CONFIG_PATH = path.join(__dirname, '..', 'config', 'locales.json');

const BASE_STATIC_PAGES = [
    { basePath: '/', file: 'index.html', changefreq: 'weekly', priority: { default: '1.0', nonDefault: '0.8' } },
    { basePath: '/about.html', file: 'about.html', changefreq: 'monthly', priority: { default: '0.8', nonDefault: '0.6' }, block: 'about-us' },
    { basePath: '/products.html', file: 'products.html', changefreq: 'weekly', priority: { default: '0.9', nonDefault: '0.7' }, block: 'product-pages', staticAlternates: true },
    { basePath: '/solutions.html', file: 'solutions.html', changefreq: 'monthly', priority: { default: '0.8', nonDefault: '0.6' }, block: 'solutions' },
    { basePath: '/education.html', file: 'education.html', changefreq: 'monthly', priority: { default: '0.5', nonDefault: '0.4' }, block: 'education' },
    { basePath: '/certifications.html', file: 'certifications.html', changefreq: 'monthly', priority: { default: '0.7', nonDefault: '0.5' }, block: 'certifications' },
    { basePath: '/compare.html', file: 'compare.html', changefreq: 'monthly', priority: { default: '0.5', nonDefault: '0.5' }, block: 'compare' },
    { basePath: '/contact.html', file: 'contact.html', changefreq: 'monthly', priority: { default: '0.8', nonDefault: '0.6' }, block: 'contact' }
];

const PRODUCT_DETAIL_SHELL = {
    basePath: '/product-detail.html',
    file: 'product-detail.html'
};

const NOT_FOUND_SHELL = {
    basePath: '/404.html',
    file: '404.html'
};

const PAGE_SHELLS = BASE_STATIC_PAGES.concat([PRODUCT_DETAIL_SHELL, NOT_FOUND_SHELL]);

function loadLocaleConfig(configPath) {
    return loadLocaleRegistry(configPath || DEFAULT_LOCALE_CONFIG_PATH).legacyConfig();
}

function normalizeBasePath(value) {
    const pathname = String(value || '/').trim();
    if (!pathname || pathname === '/') return '/';
    return pathname.charAt(0) === '/' ? pathname : '/' + pathname;
}

function localeEntry(config, code) {
    const localeConfig = config && config.locales ? config.locales[code] || {} : {};
    const prefix = normalizePathPrefix(localeConfig.pathPrefix);

    return {
        code: code,
        label: localeConfig.label || code,
        nativeLabel: localeConfig.nativeLabel || localeConfig.label || code,
        htmlLang: localeConfig.htmlLang || code,
        hreflang: localeConfig.hreflang || localeConfig.htmlLang || code,
        dir: localeConfig.dir || '',
        pathPrefix: prefix,
        homePath: localeConfig.homePath || (prefix ? prefix + '/index.html' : '/'),
        fallbackLocale: localeConfig.fallbackLocale || null,
        includeInSitemap: localeConfig.includeInSitemap !== false
    };
}

function plannedLocaleEntry(config, code) {
    const localeConfig = config && config.plannedLocales ? config.plannedLocales[code] || {} : {};
    const prefix = normalizePathPrefix(localeConfig.pathPrefix);

    return {
        code: code,
        label: localeConfig.label || code,
        nativeLabel: localeConfig.nativeLabel || localeConfig.label || code,
        htmlLang: localeConfig.htmlLang || code,
        hreflang: localeConfig.hreflang || localeConfig.htmlLang || code,
        dir: localeConfig.dir || '',
        pathPrefix: prefix,
        homePath: localeConfig.homePath || (prefix ? prefix + '/index.html' : '/'),
        fallbackLocale: localeConfig.fallbackLocale || null,
        includeInSitemap: localeConfig.includeInSitemap === true
    };
}

function allLocaleEntries(config) {
    return (config.supportedLocales || []).map(function (code) {
        return localeEntry(config, code);
    });
}

function plannedLocaleEntries(config) {
    return Object.keys(config && config.plannedLocales ? config.plannedLocales : {}).map(function (code) {
        return plannedLocaleEntry(config, code);
    });
}

function sitemapLocaleEntries(config) {
    return allLocaleEntries(config).filter(function (locale) {
        return locale.includeInSitemap;
    });
}

function localizedStaticPath(basePath, locale) {
    const normalizedBasePath = normalizeBasePath(basePath);
    if (normalizedBasePath === '/') return locale.homePath;
    return locale.pathPrefix + normalizedBasePath;
}

function localizedStaticFile(baseFile, locale) {
    const normalizedFile = String(baseFile || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!locale.pathPrefix) return normalizedFile;
    return locale.pathPrefix.replace(/^\/+/, '') + '/' + normalizedFile;
}

function localizedHtmlFileExists(projectRoot, baseFile, locale) {
    return fs.existsSync(path.join(projectRoot, localizedStaticFile(baseFile, locale)));
}

function pageShellsForLocales(locales, projectRoot) {
    return (locales || []).reduce(function (shells, locale) {
        PAGE_SHELLS.forEach(function (page) {
            const file = localizedStaticFile(page.file, locale);
            shells.push({
                basePath: page.basePath,
                path: localizedStaticPath(page.basePath, locale),
                file: file,
                locale: locale.code,
                exists: Boolean(projectRoot) && localizedHtmlFileExists(projectRoot, page.file, locale)
            });
        });
        return shells;
    }, []);
}

function pageShellsForVerification(config, projectRoot) {
    return pageShellsForLocales(sitemapLocaleEntries(config), projectRoot);
}

function plannedPageShellsForVerification(config, projectRoot) {
    return pageShellsForLocales(plannedLocaleEntries(config), projectRoot);
}

function localizedProductPath(productId, locale) {
    return locale.pathPrefix + '/products/' + productId;
}

function pagePriority(page, locale, defaultLocale) {
    const priority = page.priority;
    if (priority && typeof priority === 'object') {
        return locale.code === defaultLocale.code ? priority.default : priority.nonDefault;
    }
    return priority;
}

function staticPagesForSitemap(config) {
    const defaultLocale = localeEntry(config, config.defaultLocale);

    return sitemapLocaleEntries(config).reduce(function (pages, locale) {
        BASE_STATIC_PAGES.forEach(function (page) {
            pages.push({
                basePath: page.basePath,
                path: localizedStaticPath(page.basePath, locale),
                file: localizedStaticFile(page.file, locale),
                changefreq: page.changefreq,
                priority: pagePriority(page, locale, defaultLocale),
                block: page.block,
                locale: locale.code,
                hreflang: locale.hreflang,
                staticAlternates: page.staticAlternates === true
            });
        });
        return pages;
    }, []);
}

function htmlPagesForVerification(config) {
    const pages = staticPagesForSitemap(config).map(function (page) {
        const locale = localeEntry(config, page.locale);
        return {
            file: page.file,
            lang: locale.htmlLang,
            dir: locale.dir,
            canonicalPath: page.staticAlternates ? page.path : '',
            alternates: page.staticAlternates ? alternatePathMap(config, page.basePath) : null
        };
    });

    sitemapLocaleEntries(config).forEach(function (locale) {
        pages.push({
            file: localizedStaticFile(PRODUCT_DETAIL_SHELL.file, locale),
            lang: locale.htmlLang,
            dir: locale.dir
        });
    });

    return pages;
}

// 公网审计按目标站点的已发布目录计算，不能依赖运行脚本的电脑上有同一份数据库。
async function publicSitemapInventory(baseUrl) {
    const config = loadLocaleConfig();
    const locales = sitemapLocaleEntries(config);
    const response = await fetch(new URL('/api/products', baseUrl), { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('产品目录返回 HTTP ' + response.status);
    const products = await response.json();
    if (!Array.isArray(products) || !products.length) throw new Error('公开产品目录为空或格式错误');
    const productPaths = new Set();
    for (const product of products) {
        const id = product.slug || product.id;
        if (!id) throw new Error('公开产品缺少标识');
        for (const locale of locales) productPaths.add(localizedProductPath(encodeURIComponent(id), locale));
    }
    if (productPaths.size !== products.length * locales.length) throw new Error('产品路径重复');
    return { products, productPaths, expectedCount: staticPagesForSitemap(config).length + productPaths.size };
}

function alternatePathMap(config, basePath) {
    const defaultLocale = localeEntry(config, config.defaultLocale);
    const alternates = sitemapLocaleEntries(config).reduce(function (acc, locale) {
        acc[locale.hreflang] = localizedStaticPath(basePath, locale);
        return acc;
    }, {});
    alternates['x-default'] = localizedStaticPath(basePath, defaultLocale);
    return alternates;
}

module.exports = {
    BASE_STATIC_PAGES,
    publicSitemapInventory,
    PAGE_SHELLS,
    PRODUCT_DETAIL_SHELL,
    NOT_FOUND_SHELL,
    loadLocaleConfig,
    normalizePathPrefix,
    localeEntry,
    plannedLocaleEntry,
    allLocaleEntries,
    plannedLocaleEntries,
    sitemapLocaleEntries,
    localizedStaticPath,
    localizedStaticFile,
    localizedHtmlFileExists,
    localizedProductPath,
    pageShellsForVerification,
    plannedPageShellsForVerification,
    staticPagesForSitemap,
    htmlPagesForVerification
};

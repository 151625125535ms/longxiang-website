'use strict';

const assert = require('assert');
const childProcess = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const SCHEMA_SQL = fs.readFileSync(path.join(ROOT, 'server', 'db', 'schema.sql'), 'utf8');
const ADMIN_USERNAME = 'translation-stage-b-browser';
const ADMIN_PASSWORD = 'TranslationBrowserPassword-2026';

function availablePort() {
    return new Promise(function (resolve, reject) {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', function () {
            const port = server.address().port;
            server.close(function () { resolve(port); });
        });
    });
}

function health(port) {
    return new Promise(function (resolve, reject) {
        const request = http.get('http://127.0.0.1:' + port + '/api/health', function (response) {
            response.resume();
            resolve(response.statusCode);
        });
        request.on('error', reject);
    });
}

async function waitForServer(port, child, output) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        if (child.exitCode != null) throw new Error('test server exited early:\n' + output.value);
        try {
            if (await health(port) === 200) return;
        } catch (error) {}
        await new Promise(function (resolve) { setTimeout(resolve, 150); });
    }
    throw new Error('test server did not become ready:\n' + output.value);
}

function stopServer(child) {
    if (!child || child.exitCode != null) return Promise.resolve();
    return new Promise(function (resolve) {
        const timer = setTimeout(function () {
            if (child.exitCode == null) child.kill('SIGKILL');
            resolve();
        }, 3000);
        child.once('exit', function () {
            clearTimeout(timer);
            resolve();
        });
        child.kill();
    });
}

async function confirmDialog(page) {
    await page.locator('#confirm-overlay').waitFor({ state: 'visible' });
    await page.locator('#confirm-ok').click();
}

async function main() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-translation-browser-'));
    const dbPath = path.join(directory, 'test.db');
    const db = new Database(dbPath);
    db.exec(SCHEMA_SQL);
    db.prepare(`
        INSERT INTO categories (id, type, slug, name_en, name_ar, name_fr, name_ru, is_active, sort_order)
        VALUES (1, 'product', 'browser-parent', 'Browser parent', 'فئة رئيسية', 'Parent', 'Родитель', 1, 1)
    `).run();
    db.prepare(`
        INSERT INTO categories (id, type, parent_id, slug, name_en, name_ar, name_fr, name_ru, is_active, sort_order)
        VALUES (2, 'product', 1, 'browser-child', 'Browser child', 'فئة فرعية', 'Enfant', 'Дочерняя', 1, 1)
    `).run();
    db.prepare(`
        INSERT INTO products
            (id, legacy_id, slug, status, category_id, name_en, name_ar, name_fr, name_ru, version, created_at, updated_at)
        VALUES
            (1, 'browser-product', 'browser-product', 'published', 2, 'Browser product', 'منتج المتصفح', 'Produit navigateur', 'Продукт браузера', 1, 1, 1)
    `).run();
    db.prepare(`
        INSERT INTO products (id, legacy_id, slug, status, category_id, name_en, name_ar, name_fr, name_ru)
        VALUES (2, 'other-product', 'other-product', 'published', 2, 'Other product', 'آخر', 'Autre', 'Другой')
    `).run();
    db.prepare(`
        INSERT INTO product_specs (id, product_id, spec_code, spec_key, spec_value, unit)
        VALUES (1, 1, 'rated-power', 'Rated power', '10 < 20 & 30', 'kW')
    `).run();
    require('./lib/translation-admin-fixture')(db);
    db.close();

    const port = await availablePort();
    const output = { value: '' };
    const child = childProcess.spawn(process.execPath, ['server/app.js'], {
        cwd: ROOT,
        env: Object.assign({}, process.env, {
            PORT: String(port),
            DB_PATH: dbPath,
            ADMIN_USERNAME,
            ADMIN_PASSWORD,
            JWT_SECRET: 'translation-stage-b-browser-secret'
        }),
        stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', function (chunk) { output.value += chunk.toString(); });
    child.stderr.on('data', function (chunk) { output.value += chunk.toString(); });

    let browser;
    try {
        await waitForServer(port, child, output);
        browser = await chromium.launch(fs.existsSync(chromium.executablePath()) ? { headless: true } : { headless: true, channel: 'chrome' });
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        page.setDefaultTimeout(15000);
        await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
        const errors = [];
        page.on('pageerror', function (error) { errors.push(error.message); });
        page.on('console', function (message) {
            if (message.type() === 'error') errors.push(message.text());
        });

        await page.goto('http://127.0.0.1:' + port + '/admin/login.html');
        await page.locator('#login-username').fill(ADMIN_USERNAME);
        await page.locator('#login-password').fill(ADMIN_PASSWORD);
        await Promise.all([
            page.waitForURL(/\/admin\/index\.html/),
            page.locator('#btn-login').click()
        ]);

        const origin = 'http://127.0.0.1:' + port;
        assert.strictEqual(await page.locator('[data-view="translations"]').count(), 0, '后台不提供翻译菜单');
        assert.strictEqual(await page.locator('#view-translations').isVisible(), false);
        await page.goto(origin + '/admin/index.html#translations');
        await page.locator('#view-translations.active').waitFor();
        const source = page.locator('.translation-spec-source').first();
        await source.waitFor();
        const unexpectedPrompts = [];
        function rejectPrompt(dialog) {
            unexpectedPrompts.push(dialog.message());
            return dialog.dismiss();
        }
        page.on('dialog', rejectPrompt);
        await page.selectOption('#translation-entity', '2');
        await page.locator('#translation-version-status strong').getByText('Other product').waitFor();
        await page.selectOption('#translation-entity-type', 'category');
        await page.locator('#translation-version-status strong').getByText('Browser parent').waitFor();
        await page.selectOption('#translation-entity-type', 'product');
        await source.waitFor();
        page.off('dialog', rejectPrompt);
        assert.deepStrictEqual(unexpectedPrompts, [], '只切换产品或内容类型不应提示未保存');
        await page.locator('[data-translation-locale="ar"]').click();
        const nameField = page.locator('#translation-field-name');
        await page.waitForFunction(function () {
            var field = document.getElementById('translation-field-name');
            return field && field.getAttribute('dir') === 'rtl';
        });
        assert.strictEqual(await source.locator('bdi').textContent(), '10 < 20 & 30');
        assert.match(await source.innerText(), /Rated power[\s\S]*单位：kW[\s\S]*rated-power/);
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await source.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth &&
            el.getBoundingClientRect().right <= window.innerWidth), true, '窄屏需完整展示规格原文');
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.locator('[data-spec-field="valueText"]').first().fill('10');
        page.once('dialog', rejectPrompt);
        await page.selectOption('#translation-entity', '2');
        assert.strictEqual(unexpectedPrompts.length, 1, '真实修改规格后应阻止无提示离开');
        assert.strictEqual(await page.locator('#translation-entity').inputValue(), '1');
        assert.strictEqual(await page.locator('[data-spec-field="valueText"]').first().inputValue(), '10');
        await nameField.fill('مسودة واجهة الترجمة');
        await page.locator('#translation-save-draft').click();
        await page.locator('#translation-version-status').getByText('有未发布草稿').waitFor();

        await page.reload();
        await page.locator('#view-translations.active').waitFor();
        await page.locator('[data-translation-locale="ar"]').click();
        await page.waitForFunction(function () {
            var field = document.getElementById('translation-field-name');
            return field && field.getAttribute('dir') === 'rtl';
        });
        assert.strictEqual(await nameField.inputValue(), 'مسودة واجهة الترجمة', 'draft must reload through the real admin page');

        await page.locator('#translation-publish-draft').click();
        await confirmDialog(page);
        await page.locator('#translation-version-status').getByText('已发布').waitFor();

        await nameField.fill('الإصدار الثاني من الواجهة');
        await page.locator('#translation-save-draft').click();
        await page.locator('#translation-publish-draft').click();
        await confirmDialog(page);
        const restoreButton = page.locator('[data-restore-revision]').first();
        await restoreButton.waitFor();
        await restoreButton.click();
        await confirmDialog(page);
        await page.waitForFunction(function () {
            var field = document.getElementById('translation-field-name');
            return field && field.value === 'مسودة واجهة الترجمة';
        });
        assert.strictEqual(await page.locator('#translation-field-name').inputValue(), 'مسودة واجهة الترجمة', 'restore must update the editor to the selected published revision');

        await nameField.fill('تعديل غير محفوظ');
        assert.strictEqual(await page.locator('#translation-publish-draft').isDisabled(), true, 'unsaved editor input must not publish the previous server draft');
        page.once('dialog', function (dialog) { dialog.dismiss(); });
        await page.locator('[data-translation-locale="pt"]').click();
        assert.strictEqual(await page.locator('[data-translation-locale="ar"]').getAttribute('class').then(function (value) {
            return value.indexOf('active') !== -1;
        }), true, 'cancelling the dirty-form prompt must keep the active locale');
        assert.strictEqual(await nameField.inputValue(), 'تعديل غير محفوظ');

        page.once('dialog', function (dialog) { dialog.accept(); });
        await page.locator('[data-translation-locale="pt"]').click();
        await page.waitForFunction(() => document.getElementById('translation-field-name')?.value === 'Browser product');
        assert.strictEqual(await page.locator('.translation-planned-notice').count(), 0);
        assert.strictEqual(await page.locator('[data-translation-locale="pt"] .translation-locale-state').count(), 0);
        await nameField.fill('Produto de demonstração');
        await page.locator('#translation-field-seo_title').fill('Título de demonstração');
        await page.locator('#translation-save-draft').click();
        await page.locator('#translation-version-status').getByText('有未发布草稿').waitFor();
        await page.reload();
        await page.locator('[data-translation-locale="pt"]').click();
        await page.waitForFunction(() => document.getElementById('translation-field-name')?.value === 'Produto de demonstração');
        const beforePublish = await page.request.get(origin + '/api/products?locale=pt');
        assert.strictEqual(beforePublish.status(), 200);
        assert.strictEqual((await beforePublish.json()).data[0].name, 'Browser product');
        assert.strictEqual(await nameField.inputValue(), 'Produto de demonstração');
        assert.strictEqual(await page.locator('#translation-field-seo_title').inputValue(), 'Título de demonstração');
        await page.locator('#translation-publish-draft').click();
        await confirmDialog(page);
        await page.locator('#translation-version-status').getByText('已发布').waitFor();
        const published = await page.request.get(origin + '/api/products?locale=pt');
        assert.strictEqual(published.status(), 200);
        assert.strictEqual((await published.json()).data[0].name, 'Produto de demonstração');
        const en = await page.request.get(origin + '/api/products?locale=en');
        assert.strictEqual(en.status(), 200);
        assert.ok(!(await en.text()).includes('Produto de demonstração'));

        await page.locator('[data-translation-locale="ar"]').click();
        await page.locator('#translation-field-name').fill('مسودة سيتم حذفها');
        await page.locator('#translation-save-draft').click();
        await page.locator('#translation-discard-draft').waitFor({ state: 'visible' });
        await page.locator('#translation-discard-draft').click();
        await confirmDialog(page);
        await page.locator('#translation-version-status').getByText('已发布').waitFor();
        assert.strictEqual(await page.locator('#translation-field-name').inputValue(), 'مسودة واجهة الترجمة', 'discarding a draft must restore the published value');

        const overflow = await page.locator('#view-translations').evaluate(function (node) {
            return node.scrollWidth > node.clientWidth + 1;
        });
        assert.strictEqual(overflow, false, 'translation workspace must not overflow the desktop viewport');
        assert.deepStrictEqual(errors, [], 'browser console/page errors:\n' + errors.join('\n'));

        const verifyDb = new Database(dbPath, { readonly: true });
        const row = verifyDb.prepare('SELECT name_ar FROM products WHERE id = 1').get();
        verifyDb.close();
        assert.strictEqual(row.name_ar, 'مسودة واجهة الترجمة');
    } finally {
        if (browser) await browser.close();
        await stopServer(child);
    }

    console.log('Stage B admin translation browser test passed.');
}

main().catch(function (error) {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
});

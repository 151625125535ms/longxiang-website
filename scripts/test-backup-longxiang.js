'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { run, expiredArchives, verifyArchive } = require('./backup-longxiang');
const { manifest: publishedImages, syncImages } = require('./sync-product-images');

async function main() {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longxiang-backup-test-')));
    const config = {
        root: path.join(root, 'site'),
        db: path.join(root, 'live.db'),
        uploads: path.join(root, 'external-uploads'),
        publicPrefix: 'uploads',
        backups: path.join(root, 'snapshots')
    };
    const db = new Database(config.db);
    try {
        db.pragma('journal_mode = WAL');
        db.pragma('wal_autocheckpoint = 0');
        db.exec(fs.readFileSync(path.join(__dirname, '../server/db/schema.sql'), 'utf8'));
        db.exec("INSERT INTO schema_migrations VALUES (1,'fixture',0)");
        db.exec("INSERT INTO products (id,name_en,slug,status) VALUES (1,'Test','test','published'),(2,'Draft','draft','draft'),(3,'Old','old','deleted')");
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.exec("INSERT INTO inquiries (id,name,email,message) VALUES (1,'Test','test@example.invalid','WAL only')");
        db.exec("INSERT INTO product_media (product_id,path,is_cover) VALUES (1,'uploads/cover.png',1),(1,'成品区/示例.jpg',0)");
        assert(fs.statSync(config.db + '-wal').size > 0);
        const card = 'assets/optimized/product-cards/test.webp';
        for (const name of ['external-uploads/cover.png', 'external-uploads/docs/leaf.pdf', '成品区/示例.jpg', card]) {
            const file = path.join(name.startsWith('external-uploads/') ? root : config.root, name);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, name);
        }
        const backups = config.backups;
        fs.mkdirSync(backups);
        const unrelated = ['manual.db', 'daily-test.tar.gz', 'daily-20260231-000000.tar.gz', 'daily-20261222-180000.tar.gz.bak'];
        for (const name of unrelated) fs.writeFileSync(path.join(backups, name), 'keep');
        for (let d = 10; d <= 18; d++) fs.writeFileSync(path.join(backups, 'daily-202612' + d + '-181701.tar.gz'), 'old');
        const latest = 'daily-20261219-081500.tar.gz'; // Same Beijing day as 18th at 18:17 UTC.
        const date = new Date('2026-12-19T08:15:00Z');
        const check = await run(config, date);
        assert.equal(check.retained, 8); // seven days plus a same-day manual rerun
        assert.equal(check.removed, 2);
        assert.equal(check.products, 3);
        assert.equal(check.inquiries, 1);
        assert.equal(check.media, 4);
        assert.equal(path.basename(check.target), latest);
        if (process.platform !== 'win32') assert.equal(fs.statSync(check.target).mode & 0o777, 0o600);
        for (const name of unrelated) assert.equal(fs.readFileSync(path.join(backups, name), 'utf8'), 'keep');
        assert.deepEqual(expiredArchives([latest, 'daily-20261218-181701.tar.gz', 'daily-20261218-155959.tar.gz'], latest), []);
        const restore = path.join(root, 'restore');
        fs.mkdirSync(restore);
        execFileSync('tar', ['-xzf', check.target, '-C', restore]);
        const folder = path.join(restore, latest.slice(0, -7));
        const copy = new Database(path.join(folder, 'data/longxiang.db'), { readonly: true, fileMustExist: true });
        try {
            assert.equal(copy.prepare('SELECT message FROM inquiries').pluck().get(), 'WAL only');
            assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok');
        } finally {
            copy.close();
        }
        assert.equal(fs.readFileSync(path.join(folder, card), 'utf8'), card);
        assert.equal(fs.readFileSync(path.join(folder, 'uploads/cover.png'), 'utf8'), 'external-uploads/cover.png');
        assert.equal(fs.readFileSync(path.join(folder, '成品区/示例.jpg'), 'utf8'), '成品区/示例.jpg');
        const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
        assert.equal(manifest.files.length, 5);
        const list = publishedImages(config);
        assert.deepEqual(list.map(f => f.path).sort(), [card, 'uploads/cover.png', '成品区/示例.jpg'].sort());
        const local = path.join(root, 'local');
        for (const item of list) fs.mkdirSync(path.dirname(path.join(local, item.path)), { recursive: true });
        const get = item => fs.readFileSync(path.join(folder, item.path));
        assert.equal((await syncImages(local, list)).missing, 3);
        await assert.rejects(syncImages(local, list, true, item => item.path === card ? Buffer.from('wrong') : get(item)), /differs/);
        assert.equal((await syncImages(local, list)).missing, 3);
        assert.equal((await syncImages(local, list, true, get)).synced, 3);
        assert.equal((await syncImages(local, list, true, get)).synced, 0);
        await assert.rejects(syncImages(local, [{ ...list[0], path: 'uploads/../secret.png' }], true, get), /Unsafe/);
        fs.writeFileSync(path.join(local, 'uploads/cover.png'), 'editing');
        await assert.rejects(syncImages(local, list, true, get), /Local changes/);
        assert.equal(fs.readFileSync(path.join(local, 'uploads/cover.png'), 'utf8'), 'editing');
        fs.writeFileSync(path.join(folder, card), 'damaged');
        const corrupt = path.join(root, 'damaged.tar.gz');
        execFileSync('tar', ['-czf', corrupt, '-C', restore, latest.slice(0, -7)]);
        assert.throws(() => verifyArchive(corrupt, root, latest.slice(0, -7), manifest), /Archive file mismatch/);
        const trial = await run(config, new Date('2026-12-19T08:16:00Z'), false);
        assert.equal(trial.removed, 0);
        assert.equal(trial.retained, 9);
        const before = fs.readdirSync(backups);
        const later = new Date('2026-12-20T08:15:00Z');
        await assert.rejects(run(config, date), /already exists/);
        await assert.rejects(run({ ...config, backups: path.join(config.root, 'backups') }, later), /outside/);
        await assert.rejects(run({ ...config, db: path.join(root, 'absent.db') }, later));
        db.exec("UPDATE product_media SET path='../private.png' WHERE is_cover=1");
        await assert.rejects(run(config, later), /Unsupported/);
        db.exec("UPDATE product_media SET path='uploads/cover.png' WHERE is_cover=1");
        fs.unlinkSync(path.join(config.uploads, 'cover.png'));
        await assert.rejects(run(config, later), /ENOENT/);
        assert.deepEqual(fs.readdirSync(backups), before);
        assert(db.pragma('journal_mode', { simple: true }) === 'wal');
        console.log('Daily backup: uncheckpointed WAL, restore, media, seven-day rotation and failure safety OK');
    } finally {
        db.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

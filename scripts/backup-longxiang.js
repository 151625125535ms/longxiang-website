'use strict';

// The only writable database here is a new file in a private staging directory.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { normalizePublicPath } = require('../server/lib/fileStore');
const { createVerifiedSqliteBackupFromConnection, validateIntegrity } = require('../server/lib/sqliteBackup');

const CARDS = 'assets/optimized/product-cards';
const DATABASE = 'data/longxiang.db';
const ARCHIVE = /^daily-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.tar\.gz$/;
const KEEP_DAYS = 7;

function options() {
    const root = fs.realpathSync(process.env.LONGXIANG_ROOT || path.join(__dirname, '..'));
    const envPath = process.env.LONGXIANG_ENV_FILE || path.join(root, '.env');
    const env = fs.existsSync(envPath) ? require('dotenv').parse(fs.readFileSync(envPath)) : {};
    const setting = (key, fallback) => process.env[key] || env[key] || fallback;
    const fromRoot = (key, fallback) => path.resolve(root, setting(key, fallback));
    return {
        root,
        db: fromRoot('DB_PATH', DATABASE),
        uploads: fromRoot('UPLOAD_DIR', 'uploads'),
        publicPrefix: setting('UPLOAD_PUBLIC_PATH', 'uploads').replace(/^\/+|\/+$/g, ''),
        backups: fromRoot('BACKUP_DIR', '../longxiang-backups')
    };
}

function fingerprint(db) {
    const schema = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").all();
    const digest = crypto.createHash('sha256').update(JSON.stringify(schema));
    const counts = {};
    for (const { name, type } of schema) {
        if (type !== 'table') continue;
        const table = '"' + name.replaceAll('"', '""') + '"';
        digest.update(JSON.stringify(name));
        let rows = 0;
        for (const row of db.prepare('SELECT * FROM ' + table).raw().safeIntegers().iterate()) {
            digest.update(JSON.stringify(row, (_, v) => typeof v === 'bigint' ? { integer: String(v) } : v));
            rows++;
        }
        counts[name] = rows;
    }
    for (const table of ['schema_migrations', 'products', 'product_media', 'inquiries', 'assets', 'content_blocks']) {
        if (counts[table] == null) throw new Error('Not a Longxiang database: missing ' + table);
    }
    return { counts, digest: digest.digest('hex') };
}

function checkedFile(root, relative) {
    if (!relative || /[\\\x00-\x1f:]/.test(relative) || relative.split('/').some(s => !s || s === '.' || s === '..')) {
        throw new Error('Invalid relative media path');
    }
    const file = path.join(root, relative);
    if (!fs.lstatSync(file).isFile() || fs.realpathSync(file) !== file) throw new Error('Unsafe media: ' + relative);
    return file;
}

function walk(dir, add, prefix = '') {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const name = prefix + entry.name;
        if (entry.isDirectory()) walk(path.join(dir, entry.name), add, name + '/');
        else if (entry.isFile()) add(name);
        else throw new Error('Unexpected link or special file: ' + name);
    }
}

function original(config, src) {
    const name = normalizePublicPath(src);
    if (name.startsWith(config.publicPrefix + '/')) {
        const relative = name.slice(config.publicPrefix.length + 1);
        return ['uploads/' + relative, checkedFile(config.uploads, relative)];
    }
    // Historical catalog images live outside UPLOAD_DIR. Never archive arbitrary DB paths.
    if (!/^(?:成品区|产品图片\(1\)|assets)\/.+\.(png|jpe?g|webp|avif|gif)$/i.test(name)) {
        throw new Error('Unsupported product image location');
    }
    return [name, checkedFile(config.root, name)];
}

function mediaFiles(config, db) {
    const files = new Map();
    const cards = path.join(config.root, CARDS);
    const add = (rel, file) => {
        if (files.has(rel) && files.get(rel) !== file) throw new Error('Archive name collision: ' + rel);
        files.set(rel, file);
    };
    walk(config.uploads, name => add('uploads/' + name, checkedFile(config.uploads, name)));
    walk(cards, name => {
        if (name.endsWith('.webp')) add(CARDS + '/' + name, checkedFile(cards, name));
    });
    const originals = db.prepare("SELECT DISTINCT path FROM product_media WHERE media_type = 'image' ORDER BY path").pluck().all();
    for (const src of originals) add(...original(config, src));
    return files;
}

function checksum(file) {
    const fd = fs.openSync(file, 'r');
    const buffer = Buffer.allocUnsafe(128 * 1024);
    const hash = crypto.createHash('sha256');
    try {
        let length;
        while ((length = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, length));
        return hash.digest('hex');
    } finally {
        fs.closeSync(fd);
    }
}

function openReadonly(file) {
    const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 3000 });
    db.pragma('query_only = ON');
    return db;
}

async function snapshot(config, tmp, stage) {
    const file = path.join(tmp, 'snapshot.db');
    const source = openReadonly(config.db);
    try {
        // Pin one WAL read snapshot for all comparisons, even if an editor publishes during backup.
        source.exec('BEGIN');
        const expected = fingerprint(source);
        const backup = await createVerifiedSqliteBackupFromConnection(source, { sourcePath: config.db, backupPath: file });
        const files = mediaFiles(config, source);
        source.exec('COMMIT');
        fs.mkdirSync(path.join(stage, 'data'));
        fs.renameSync(file, path.join(stage, DATABASE));
        return { expected, files, schemaVersion: backup.summary.schemaVersion };
    } finally {
        source.close();
    }
}

function verifyArchive(archive, tmp, name, expected) {
    const extract = path.join(tmp, 'verify');
    fs.mkdirSync(extract);
    execFileSync('tar', ['-xzf', archive, '-C', extract], { timeout: 180000 });
    const dir = path.join(extract, name);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    if (JSON.stringify(manifest) !== JSON.stringify(expected)) throw new Error('Archive manifest mismatch');
    const entries = new Map(manifest.files.map(f => [f.path, f.sha256]));
    walk(dir, name => {
        if (name === 'manifest.json') return;
        if (entries.get(name) !== checksum(checkedFile(dir, name))) throw new Error('Archive file mismatch: ' + name);
        entries.delete(name);
    });
    if (entries.size) throw new Error('Incomplete archive');
    const restored = openReadonly(path.join(dir, DATABASE));
    try {
        validateIntegrity(restored);
        if (restored.pragma('foreign_key_check').length) throw new Error('Foreign key violation');
        if (fingerprint(restored).digest !== manifest.database.digest) throw new Error('Archive database differs from source');
    } finally {
        restored.close();
    }
}

function archiveName(now) {
    return 'daily-' + now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-') + '.tar.gz';
}

function archiveTime(name) {
    const m = ARCHIVE.exec(name);
    if (!m) return null;
    const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
    return archiveName(date) === name ? date : null;
}

function expiredArchives(names, latest) {
    const days = new Set();
    const expired = [];
    if (!archiveTime(latest) || !names.includes(latest)) throw new Error('Missing new daily archive');
    for (const name of names.slice().sort().reverse()) {
        const date = archiveTime(name);
        if (!date || name > latest) continue;
        const day = new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
        if (!days.has(day) && days.size >= KEEP_DAYS) expired.push(name);
        else days.add(day);
    }
    return expired;
}

function dailyFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isFile() && archiveTime(e.name))
        .map(e => e.name);
}

function syncFile(file) {
    const fd = fs.openSync(file, process.platform === 'win32' ? 'r+' : 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

async function run(config, now = new Date(), rotate = true) {
    const archive = archiveName(now);
    const name = archive.slice(0, -7);
    const dir = config.backups;
    if (dir === config.root || dir.startsWith(config.root + path.sep) || config.root.startsWith(dir + path.sep)) {
        throw new Error('Use a dedicated BACKUP_DIR outside the checkout');
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || fs.realpathSync(dir) !== dir || dir === path.parse(dir).root ||
        (process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o022)))) {
        throw new Error('Unsafe backup destination');
    }
    for (const mediaRoot of [config.uploads, path.join(config.root, CARDS)]) {
        if (dir === mediaRoot || dir.startsWith(mediaRoot + path.sep) || mediaRoot.startsWith(dir + path.sep)) {
            throw new Error('Backup and media directories must be independent');
        }
    }
    const target = path.join(dir, archive);
    if (fs.existsSync(target)) throw new Error('Backup already exists: ' + archive);
    const tmp = fs.mkdtempSync(path.join(dir, '.daily-'));
    try {
        const stage = path.join(tmp, name);
        fs.mkdirSync(stage);
        const { expected, files, schemaVersion } = await snapshot(config, tmp, stage);
        const manifest = {
            createdAt: now.toISOString(), schemaVersion, database: expected,
            files: [{ path: DATABASE, sha256: checksum(path.join(stage, DATABASE)) }]
        };
        for (const [relative, source] of files) {
            const dest = path.join(stage, relative);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
            const mtime = fs.statSync(source).mtime;
            fs.utimesSync(dest, mtime, mtime);
            manifest.files.push({ path: relative, sha256: checksum(source) });
        }
        fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
        const pending = path.join(tmp, archive);
        execFileSync('tar', ['-czf', pending, '-C', tmp, name], { timeout: 180000 });
        verifyArchive(pending, tmp, name, manifest);
        fs.chmodSync(pending, 0o600);
        syncFile(pending);
        fs.linkSync(pending, target);
        if (process.platform === 'linux') syncFile(dir);
        const expired = expiredArchives(dailyFiles(dir), archive);
        if (rotate) {
            for (const old of expired) fs.unlinkSync(path.join(dir, old));
        }
        return { target, bytes: fs.statSync(target).size, schemaVersion, tables: Object.keys(expected.counts).length,
            inquiries: expected.counts.inquiries, products: expected.counts.products, media: files.size,
            removed: rotate ? expired.length : 0, retained: dailyFiles(dir).length };
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

if (require.main === module) {
    process.umask(0o077);
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== '--no-prune')) throw new Error('Usage: backup-longxiang.js [--no-prune]');
    run(options(), new Date(), !args.length).then(result => {
        console.log('Backup verified:', JSON.stringify(result));
    }).catch(error => {
        console.error(new Date().toISOString(), 'Backup failed:', error.message);
        process.exitCode = 1;
    });
}

module.exports = { options, run, expiredArchives, verifyArchive, original, checkedFile, checksum, openReadonly };

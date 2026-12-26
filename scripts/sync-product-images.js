'use strict';

// Run --manifest on the source over SSH. Pipe its JSON to the local check/apply command.
// Only public product images are transferred, never the DB, drafts or the entire uploads tree.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { options, original, checkedFile, checksum, openReadonly } = require('./backup-longxiang');
const { PROJECT_ROOT } = require('../server/lib/fileStore');

function manifest(config) {
    const { cardImagePublicPath } = require('../server/lib/productCardThumbnail');
    if (config.publicPrefix !== 'uploads') throw new Error('Unexpected public upload path');
    const db = openReadonly(config.db);
    const files = new Map();
    const add = (name, file) => files.set(name, { path: name, sha256: checksum(file), mtime: fs.statSync(file).mtimeMs });
    try {
        db.exec('BEGIN');
        const media = db.prepare("SELECT DISTINCT m.path FROM product_media m JOIN products p ON m.product_id=p.id WHERE p.status='published' AND m.media_type='image' ORDER BY m.path");
        for (const { path: src } of media.iterate()) add(...original(config, src));
        for (const item of db.prepare("SELECT id,slug,legacy_id FROM products WHERE status='published' ORDER BY id").iterate()) {
            const name = cardImagePublicPath(item);
            if (fs.existsSync(path.join(config.root, name))) add(name, checkedFile(config.root, name));
        }
        return Array.from(files.values());
    } finally {
        db.close();
    }
}

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const isCard = name => /^assets\/optimized\/product-cards\/[a-z0-9-]+\.webp$/.test(name);

function destination(root, name) {
    if (typeof name !== 'string' || !/^(?:uploads|成品区|产品图片\(1\)|assets\/optimized\/product-cards)\/[^/\\:?#%\x00-\x1f]+\.(?:jpe?g|png|webp|avif|gif)$/i.test(name) ||
        name.includes('..') || path.basename(name).startsWith('.')) throw new Error('Unsafe image path');
    const file = path.join(root, name);
    const parent = path.dirname(file);
    if (fs.realpathSync(parent) !== parent) throw new Error('Unexpected image directory');
    return file;
}

async function download(item) {
    const url = 'https://www.lxenelectric.com/' + item.path.split('/').map(encodeURIComponent).join('/') + '?v=' + item.sha256.slice(0, 16);
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Image HTTP ' + response.status);
    return Buffer.from(await response.arrayBuffer());
}

function digestAt(root, item) {
    const file = destination(root, item.path);
    return fs.existsSync(file) ? checksum(checkedFile(root, item.path)) : null;
}

async function syncImages(root, items, apply = false, get = download) {
    if (!Array.isArray(items) || !items.length) throw new Error('Missing image manifest');
    const seen = new Set();
    const changes = [];
    for (const item of items) {
        if (!/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isFinite(item.mtime) || item.mtime <= 0) throw new Error('Invalid image metadata');
        const current = digestAt(root, item);
        const key = item.path.toLowerCase();
        if (seen.has(key)) throw new Error('Duplicate path');
        seen.add(key);
        if (current !== item.sha256) changes.push({ item, current });
    }
    const result = { total: items.length, missing: changes.filter(c => !c.current).length,
        changed: changes.filter(c => c.current).length, synced: 0 };
    if (!apply || !changes.length) return result;
    // Do not overwrite any user-edited originals or runtime cards.
    for (const { item, current } of changes) {
        if (!current) continue;
        if (!isCard(item.path) || hash(execFileSync('git', ['show', 'HEAD:' + item.path], { cwd: root, maxBuffer: 10485760 })) !== current) {
            throw new Error('Local changes preserved: ' + item.path);
        }
    }
    const saved = path.join(root, 'backups', 'product-images');
    fs.mkdirSync(saved, { recursive: true, mode: 0o700 });
    if (fs.realpathSync(saved) !== saved) throw new Error('Unsafe image backup directory');
    const tmp = fs.mkdtempSync(path.join(saved, 'staging-'));
    try {
        for (const [i, { item }] of changes.entries()) {
            const bytes = await get(item);
            if (hash(bytes) !== item.sha256) throw new Error('Downloaded image differs from source: ' + item.path);
            const staged = path.join(tmp, String(i));
            fs.writeFileSync(staged, bytes, { flag: 'wx' });
            const date = new Date(item.mtime);
            fs.utimesSync(staged, date, date);
        }
        for (const [i, { item, current }] of changes.entries()) {
            const file = destination(root, item.path);
            if (digestAt(root, item) !== current) throw new Error('Image changed during sync');
            const staged = path.join(tmp, String(i));
            if (current) {
                const previous = path.join(saved, current + '.webp');
                if (!fs.existsSync(previous)) fs.copyFileSync(file, previous, fs.constants.COPYFILE_EXCL);
                if (checksum(checkedFile(saved, path.basename(previous))) !== current) throw new Error('Invalid rollback file');
                fs.renameSync(staged, file);
            } else {
                fs.linkSync(staged, file);
            }
            if (digestAt(root, item) !== item.sha256) throw new Error('Image verification failed');
            result.synced++;
        }
        return result;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

async function main(args) {
    if (args.length !== 1 || !['--manifest', '--check', '--apply'].includes(args[0])) {
        throw new Error('Usage: sync-product-images.js --manifest | --check | --apply');
    }
    if (args[0] === '--manifest') return manifest(options());
    const items = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    return syncImages(fs.realpathSync(PROJECT_ROOT), items, args[0] === '--apply');
}

if (require.main === module) {
    main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
        console.error('Image sync failed:', error.message);
        process.exitCode = 1;
    });
}

module.exports = { manifest, syncImages };

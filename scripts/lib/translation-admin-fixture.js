'use strict';

const { runMigrations } = require('../../server/db/migrations');
const { loadLocaleRegistry } = require('../../server/lib/localeRegistry');
const { analyzeTranslationBackfill, applyTranslationBackfill } = require('../../server/lib/translationBackfill');
const { analyzeContentOverlayMigration, applyContentOverlayMigration } = require('../../server/lib/contentOverlayMigration');

// 仅用于测试新建的临时库，按线上读取顺序补齐初始修订和内容结构。
module.exports = function prepareTranslationAdminFixture(db) {
    runMigrations(db);
    const options = { db, registry: loadLocaleRegistry() };
    const backfill = analyzeTranslationBackfill(options);
    applyTranslationBackfill({ ...options, expectedPlanHash: backfill.planHash });
    const overlay = analyzeContentOverlayMigration(options);
    applyContentOverlayMigration({ ...options, expectedPlanHash: overlay.planHash });
};

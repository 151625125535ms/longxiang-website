# 程序日包与图片同步

服务器沿用原 cron（UTC 18:17，北京时间次日 02:17）。在仓库根目录执行：

- `./scripts/backup-longxiang.sh --no-prune`：制作和复验新包，不轮换。
- `./scripts/backup-longxiang.sh`：验证成功后，只清理最近七个有包的北京时间日期之前的日包。当天多次运行均保留至过期。手工备份、其他文件与 Lightsail 快照不受影响。
- 从 NVM 或 PATH 选择 .nvmrc 要求的 Node，依赖项目安装的 better-sqlite3、系统 tar 与 flock。读取现有 DB_PATH、UPLOAD_DIR、UPLOAD_PUBLIC_PATH、BACKUP_DIR；备份目录必须在仓库外，仅由执行用户控制。
- 检查 logs/backup-longxiang.log 中的 Backup verified 及实际文件时间。失败时查磁盘、权限、Node 版本、媒体缺失与完整性，不退回复制活动主库。

日包名用 UTC。先在空的私有目录解压至独立路径，按 manifest.json 核对 SHA-256，检查 data/longxiang.db 完整性、外键、表统计与关键记录。uploads/ 对应外部上传目录，assets/optimized/product-cards/、成品区/ 和 产品图片(1)/ 对应仓库同名目录。不要将解压结果直接覆盖运行中的数据库或媒体。恢复生产数据另行确认，保留当前版本和备份后新增的数据。

## 同步已发布产品图到开发机

在本机从受信任的 SSH 主机读取清单，使用服务器 Node 24 的绝对路径：

```sh
ssh prod '/path/to/node /path/to/site/scripts/sync-product-images.js --manifest' | node scripts/sync-product-images.js --check
```

核对差异后把末尾的 `--check` 换为 `--apply`，结束后重新检查。仅从官网 HTTPS 获取与服务器哈希一致的已发布原图及卡片图，不读取询盘。保护已有本地修改；仅替换与 Git HEAD 一致的旧卡片，原文件按哈希留在 backups/product-images/。文件时间沿用源站，不提交运行时图片。

# 网站证书续期

## 范围与前提

- 仅处理 `lxenelectric.com`、`www.lxenelectric.com` 的源站证书。
- 使用现有 Let’s Encrypt 证书名称及 `/var/www/letsencrypt` webroot；保留 Cloudflare Full (strict)。
- 服务器配置安装、证书申请和 Nginx 重载须有用户明确授权。业务数据、应用进程和 `.cn` 不在范围内。
- 执行前核对 Git 状态、实际 Nginx 配置及证书，保留已有改动。模板依据 2026-09-17 线上配置，仅调整 HTTP 验证路径；后续安装必须先与实际配置比较。

## 备份与安装

1. 在 `/var/backups` 创建 root 所有、权限 700 的独立备份目录，用 `cp -a` 备份 `/etc/nginx` 与 `/etc/letsencrypt`，记录确切路径。私钥及备份不进入 Git。
2. 本地检查、定向审查后提交并推送 main；服务器仅执行 `git pull --ff-only origin main`。确认拉取内容仅为本次运维变更。
3. 创建 `/var/www/letsencrypt/.well-known/acme-challenge`，目录权限 755。以 root 所有、权限 644 安装 `deploy/nginx/longxiang-website.conf` 到 `/etc/nginx/sites-available/longxiang-website`，保留现有 sites-enabled 链接。
4. `nginx -t` 通过才执行 `systemctl reload nginx`。失败时立即还原备份中的站点配置并再次检查，不加载失败配置。
5. 以 root 所有、权限 755 将 `scripts/reload-longxiang-nginx.sh` 安装到 `/etc/letsencrypt/renewal-hooks/deploy/reload-longxiang-nginx`。

## Cloudflare 与公网验证

- 在变更前记录原规则和开关状态。验证路径 `/.well-known/acme-challenge/` 必须保持 HTTP 可达，排除域名跳转、HTTPS 强制跳转及缓存。
- 若 Always Use HTTPS 无法设置路径例外，先准备仅匹配本站普通路径的等价 HTTPS/www 跳转规则，再替换全站开关；保留正常页面的跳转与查询参数。现有域名跳转规则也须排除该路径。
- 使用随机名称、随机内容的临时文件验证两个域名。分别直连源站与通过 Cloudflare 请求，禁止自动跟随重定向；必须都是 200、正文一致，且没有缓存命中。
- 未通过公网验证不得申请证书或反复重试；先排查跳转、缓存和源站访问控制。不要通过降低 SSL 验证等级绕过故障。

## 续签与自动续期

公网验证通过后执行：

```bash
sudo certbot reconfigure --cert-name lxenelectric.com --authenticator webroot --webroot-path /var/www/letsencrypt --non-interactive
sudo certbot renew --cert-name lxenelectric.com --non-interactive --no-random-sleep-on-renew
```

`reconfigure` 使用测试签发验证并保存新方式，失败即停止。检查续期配置的 authenticator 为 webroot、两个域名使用同一验证目录。现有 nginx installer 可保留；部署钩子保证配置检查通过才平滑重载。

签发后检查：

```bash
sudo nginx -t
sudo certbot renew --cert-name lxenelectric.com --dry-run --run-deploy-hooks --non-interactive --no-random-sleep-on-renew
systemctl is-enabled snap.certbot.renew.timer
systemctl is-active snap.certbot.renew.timer
```

- 核对磁盘证书及源站 443 实际返回证书：有效期已更新，SAN 覆盖两个域名，证书链校验成功。仅检查 Cloudflare 边缘证书不能证明源站正常。
- 真实访问首页、英文/阿语页面与健康接口；526 消失，普通页面跳转保持正常，后端健康检查为 200。
- 删除本次生成的确切临时验证文件，保留验证目录、配置、钩子与定时器。

## 回滚

- 配置故障：只从本次备份恢复受影响站点配置及续期配置，`nginx -t` 成功后平滑重载；Cloudflare 恢复变更前记录的对应规则。
- 不覆盖新签发的有效证书，不整目录恢复 letsencrypt，不删除其他任务文件。旧证书已经过期，恢复旧证书不能恢复访问。
- 签发失败时保留可用的验证路径及备份，记录错误，避免连续申请触发签发限额；不得宣称网站已恢复。

## 2026-09-17 恢复记录

- 故障：旧源站证书于北京时间 2026-09-16 18:12:17 到期；续期验证此前被重定向并返回 404，过期后返回 526。
- 备份：`/var/backups/longxiang-tls-20260917-ZDZuLX`，root 所有、权限 700，包含变更前 Nginx 和 Let’s Encrypt 配置与证书。
- 已安装 `21a0a8b` 中的 Nginx 模板和部署钩子；用户在服务器终端完成安装，随后已核对文件内容及权限。
- Cloudflare 的 `Canonical redirect to www HTTPS` 规则增加下列表达式中的验证路径例外，保留动态跳转目标、301 和查询字符串；用户关闭全站 Always Use HTTPS，普通网页继续由该规则跳转。

```text
(
  http.host eq "lxenelectric.com"
  or (http.host eq "www.lxenelectric.com" and not ssl)
)
and not starts_with(http.request.uri.path, "/.well-known/acme-challenge/")
```

- 两个域名的验证文件通过源站及公网 HTTP 请求均为 200，正文 SHA-256 一致；公网响应为 `Cache-Control: no-store`、`CF-Cache-Status: DYNAMIC`，临时验证文件已清理。
- `certbot reconfigure`、正式续期、带 `--run-deploy-hooks` 的续期模拟均成功。续期配置已保存 webroot，两个域名均映射到 `/var/www/letsencrypt`；定时器为 enabled、active。
- 新证书到期时间：2026-12-16 12:52:05 UTC（北京时间 20:52:05）。源站实际提供的证书与磁盘证书指纹一致，两个域名的证书链及主机名校验通过。
- 验收：英文首页、阿语首页、公开健康接口均返回 200；HTTP 与裸域 HTTPS 的普通页面保持 301 到 www HTTPS，路径和查询参数保留；后端健康检查及 SQLite 可用性检查正常。
- 本次未改业务数据、未重启应用进程。Certbot 可能将 `nginx -t` 正常写入 stderr 的成功提示标为 `Hook ran with error output`；本次钩子退出成功，服务保持 active。

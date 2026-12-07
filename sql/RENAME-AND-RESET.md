# 数据库换库：保留旧题库并创建空库

当前服务使用的数据库名为 `law_for_police`。MySQL 没有可直接使用的 `RENAME DATABASE` 语句，因此不要尝试执行 `RENAME DATABASE`。推荐通过逻辑备份和恢复，把旧库完整复制为 `law_for_police-v1`，核对无误后再重建空的 `law_for_police`。

**执行前提：** 服务已经停止；使用 MySQL 管理员账号操作；确认服务器有足够磁盘空间。以下命令不会由应用自动执行。

## 1. 备份旧数据库

```bash
DUMP="/root/law_for_police-v1-$(date +%F-%H%M%S).sql"
mysqldump --single-transaction --routines --triggers --events --hex-blob \
  --default-character-set=utf8mb4 -u root -p law_for_police > "$DUMP"
test -s "$DUMP" && echo "备份文件已生成：$DUMP"
```

先确认备份文件存在且非空。建议再把备份复制到服务器以外的安全位置。

## 2. 恢复为旧库名称

```bash
mysql -u root -p -e 'CREATE DATABASE IF NOT EXISTS `law_for_police-v1` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'
mysql -u root -p 'law_for_police-v1' < "$DUMP"
```

## 3. 核对旧库副本

```bash
mysql -u root -p -e 'SHOW TABLES FROM `law_for_police`; SHOW TABLES FROM `law_for_police-v1`;'
mysql -u root -p <<'SQL'
SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_ROWS
FROM information_schema.TABLES
WHERE TABLE_SCHEMA IN ('law_for_police', 'law_for_police-v1')
ORDER BY TABLE_NAME, TABLE_SCHEMA;
SQL
```

确认 `law_for_police-v1` 中的表和数据均已恢复，再继续下一步。`TABLE_ROWS` 对 InnoDB 是估算值；如需严格核对，请对关键表分别执行 `COUNT(*)`。

## 4. 重建空的正式数据库并授权

```bash
mysql -u root -p <<'SQL'
DROP DATABASE `law_for_police`;
CREATE DATABASE `law_for_police`
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON `law_for_police`.* TO 'law_for_police'@'localhost';
GRANT SELECT
  ON `law_for_police-v1`.* TO 'law_for_police'@'localhost';
FLUSH PRIVILEGES;
SQL
```

这一步会删除原来的 `law_for_police`，所以只有在第 3 步确认副本完整后才能执行。旧库副本 `law_for_police-v1` 保留，并给应用数据库账号只读权限。

如果 MySQL 用户 `'law_for_police'@'localhost'` 尚不存在，先按 `00-create-database.sql` 创建用户；如果用户已经存在，保留原密码即可。`CREATE USER IF NOT EXISTS` 不会修改已有用户的密码。

## 5. 配置新服务

确保 `/srv/law_for_police/.env` 中的数据库配置为：

```dotenv
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=law_for_police
MYSQL_PASSWORD=原有数据库用户密码
MYSQL_DATABASE=law_for_police
MYSQL_PARAMS=charset=utf8mb4&parseTime=true&loc=Local
```

不要把真实密码提交到 Git。`APP_SECRET` 必须继续使用原来的值，不要因为换库而重新生成；它关系到恢复码密文的解密。新数据库为空，服务首次启动时会自动创建应用所需的数据表。

## 6. 编译和启动

在项目目录执行：

```bash
go test ./...
go build -trimpath -ldflags='-s -w' -o bin/lawstudy ./cmd/lawstudy
sudo systemctl start law_for_police
sudo systemctl status law_for_police
curl http://127.0.0.1:8787/api/health
```

确认健康检查返回 `"ok": true` 后，再从浏览器访问学习页面。服务仍按手动启停方式管理，不需要启用开机自启。

**注意：** 新数据库是空库，旧账号、学习记录、笔记、圈画、心得和反馈都留在 `law_for_police-v1`，不会自动迁移到新题库。新题库中的题目 ID 采用 `2026-` 前缀，避免与旧浏览器本地记录中的旧题目 ID 冲突。

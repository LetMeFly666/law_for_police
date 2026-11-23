# 1.0.8 心得笔记与更新历史补丁

将补丁文件覆盖至项目对应路径。后端新增 `GET /api/experiences/community`，需要正常重新编译并重启 Go 服务；不涉及数据库结构变化。前端 Service Worker 缓存升级至 v12。保留原 `.env`、`APP_SECRET` 和数据库。

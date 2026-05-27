# EdgeOne Pages + Edge Functions 迁移方案

这套目录只迁移公开随机图访问能力，不替代现有 Express 后台。后台上传、图库管理、Docker 部署仍按项目根目录运行；EdgeOne Pages 负责静态资源，Edge Functions 负责 `/image/api/...` 随机图接口。

## 目录内容

| 文件 | 说明 |
|------|------|
| `edge-functions/image/api/[[default]].js` | `/image/api/*` Edge Function |
| `edge-functions/image/health.js` | `/image/health` 健康检查 |
| `public/` | Pages 静态输出目录 |
| `scripts/generate-manifest.js` | 从现有 `public/images` 生成 EdgeOne manifest |
| `edgeone.json` | Pages 输出目录和静态资源缓存头示例 |
| `manifest.example.json` | manifest 结构示例 |

## 支持的公开接口

| 路径 | 说明 |
|------|------|
| `GET /image/api/random` | 随机图片，默认 302 跳转 |
| `GET /image/api/random?gallery=anime&device=pc&type=json` | 指定图库、设备类型并返回 JSON |
| `GET /image/api/random?type=mobile` | 兼容旧主题写法，按 `mobile` 随机并跳转 |
| `GET /image/api/:gallery` | 图库快捷随机接口 |
| `GET /image/api/galleries` | 图库统计列表 |
| `GET /image/api/list?gallery=anime&device=mobile&limit=100` | 图片列表 |
| `GET /image/api/stats` | 全局统计 |
| `GET /image/health` | EdgeOne 健康检查 |

参数语义与 Express 版本保持一致：`device` 支持 `pc`、`mobile`、`all`，`type` 支持 `redirect`、`json`、`image`，并兼容 `type=pc`、`type=mobile`。

`type=image` 会由函数读取最终图片 URL 并返回图片内容。个人站点更推荐默认 `redirect`，让图片本身走 Pages 静态资源或 COS + EdgeOne 加速缓存。

## 方案一：小图库直接部署为 Pages 静态资源

适合几十张到几百张图片、想少折腾的场景。

在项目根目录运行：

```bash
npm run edgeone:manifest -- --copy-static
```

这会做两件事：

- 读取 `public/images/{gallery}/pc` 和 `public/images/{gallery}/mobile`
- 生成 `edgeone/public/image/manifest.json`
- 复制图片到 `edgeone/public/image/images/{gallery}/{device}/{filename}`

本地预览：

```bash
cd edgeone
npx edgeone pages dev
```

EdgeOne CLI 本地服务默认运行在 `http://localhost:8088`。可以访问：

```text
http://localhost:8088/image/api/random?type=json
http://localhost:8088/image/api/galleries
http://localhost:8088/image/health
```

部署：

```bash
cd edgeone
npx edgeone pages deploy ./public -n your-project-name -t $EDGEONE_API_TOKEN
```

不要把 `EDGEONE_API_TOKEN` 写进代码、文档或仓库。也可以先在 EdgeOne Pages 控制台连接 Git 仓库，项目根目录选择 `edgeone`，输出目录使用 `./public`。

## 方案二：大图库使用 COS + EdgeOne 加速

适合图片较多、不想把图片全部放进 Pages 静态目录的场景。

1. 在 COS 中准备对象路径：

```text
images/{gallery}/pc/{filename}
images/{gallery}/mobile/{filename}
```

2. 给 COS 绑定 EdgeOne 加速域名，例如：

```text
https://img.example.com/images/anime/pc/001.webp
```

3. 生成 manifest：

```bash
npm run edgeone:manifest -- --image-base-url https://img.example.com/images
```

4. 只把 `edgeone/public/image/manifest.json` 随 Pages 部署。图片继续留在 COS，API 的 JSON 和 302 会指向 `image-base-url` 下的图片。

## 生成脚本参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `--root` | `public/images` | 本地图片根目录 |
| `--output` | `edgeone/public/image/manifest.json` | manifest 输出位置 |
| `--base-path` | `/image` | 对外挂载路径 |
| `--image-path-prefix` | `/image/images` | Pages 静态图片路径前缀 |
| `--image-key-prefix` | `images` | COS 或同步工具里的对象 key 前缀 |
| `--image-base-url` | 空 | COS + EdgeOne 加速域名的图片 URL 前缀 |
| `--copy-static` | 关闭 | 复制图片到 `edgeone/public/image/images`；也可传入自定义目录 |
| `--pretty=false` | 开启 pretty JSON | 关闭格式化输出 |

## Edge Functions 环境变量

这些变量都不是密钥，按需在 EdgeOne Pages 控制台或 CLI 中配置即可。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `BASE_PATH` | `/image` | API 挂载路径 |
| `MANIFEST_PATH` | `/image/manifest.json` | Pages 静态 manifest 路径 |
| `MANIFEST_URL` | 空 | 使用外部 manifest URL 时填写；优先级高于 `MANIFEST_PATH` |
| `PUBLIC_BASE_URL` | 当前请求域名 | JSON 和 redirect 中拼接相对路径时使用 |
| `IMAGE_BASE_URL` | manifest 内配置 | 统一覆盖图片 URL 前缀，适合 COS 加速域名 |
| `IMAGE_KEY_PREFIX` | `images` | manifest 缺少 `key` 时的默认 key 前缀 |
| `MANIFEST_CACHE_SECONDS` | `60` | 函数内存缓存 manifest 的秒数 |

设置变量示例：

```bash
cd edgeone
npx edgeone pages env set PUBLIC_BASE_URL https://your-domain.example
```

## 更新图片流程

小图库：

1. 继续用现有 Express 后台管理本地 `public/images`。
2. 运行 `npm run edgeone:manifest -- --copy-static`。
3. 重新部署 EdgeOne Pages。

COS 大图库：

1. 同步新增、删除或移动后的图片到 COS。
2. 运行 `npm run edgeone:manifest -- --image-base-url https://img.example.com/images`。
3. 重新部署 Pages，或只更新 `manifest.json`。
4. 等待 `MANIFEST_CACHE_SECONDS` 过期。

## 常见问题

`Manifest fetch failed`：检查 `edgeone/public/image/manifest.json` 是否已生成并部署，或 `MANIFEST_URL` 是否可公开访问。

`Manifest is not valid JSON`：manifest 文件不是合法 JSON，重新运行生成脚本。

`非法图库名`：图库名只能包含小写字母、数字、短横线和下划线。

`没有可用图片`：当前图库或设备类型下没有图片，检查 `gallery`、`device` 和 manifest 内容。

`图片源站读取失败`：只影响 `type=image`，通常是 COS 权限、图片 URL 或源站缓存配置问题。默认 `redirect` 和 `json` 不需要函数代理图片内容。

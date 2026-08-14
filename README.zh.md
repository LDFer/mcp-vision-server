# mcp-vision-server

[English](README.md) | 中文

MCP 服务器：暴露 `analyze_image` 工具，把图片转发给可配置的 OpenAI 兼容视觉模型并返回文字回答。任意 MCP 客户端——DSH 的 `@deepseek-ai/dsh-mcp-client`、Claude Desktop 或其他——都可以调用它。

## 用法

通过 stdio 启动服务器：

```sh
export VISION_API_KEY=...
export VISION_MODEL=gpt-4o
npx -y mcp-vision-server
```

传 `--help` 打印环境变量说明。本地从源码运行：`pnpm install && pnpm build && node lib/bin.js`。

bin 启动时也会读取同目录的 `.env` 文件（把 `.env.example` 复制为 `.env` 并填写即可）；环境里已有的变量永远优先于 `.env` 中的值。

### 从 DSH 连接

在 `cordis.yml` 中加一个 `@deepseek-ai/dsh-mcp-client` 实例：

```yaml
- id: mcp-vision
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: vision
    transport: stdio
    command: npx
    args: ['-y', 'mcp-vision-server']
    env:
      VISION_API_BASE_URL: https://open.bigmodel.cn/api/paas/v4
      VISION_API_KEY: !!js process.env.VISION_API_KEY
      VISION_MODEL: glm-4v-plus
```

模型会看到工具 `mcp__vision__analyze_image`。

### 从 Claude Desktop 连接

`claude_desktop_config.json`：

```json
{
  "mcpServers": {
    "vision": {
      "command": "npx",
      "args": ["-y", "mcp-vision-server"],
      "env": {
        "VISION_API_KEY": "...",
        "VISION_MODEL": "gpt-4o"
      }
    }
  }
}
```

## 工具：analyze_image

`analyze_image(image, question?)`

| 参数 | 必填 | 说明 |
|---|---|---|
| `image` | 是 | 图片来源：`http(s)://` URL、本地绝对路径或 `data:<mime>;base64,<data>` URL |
| `question` | 否 | 要回答的问题；缺省使用 `VISION_DEFAULT_PROMPT` |

工具返回视觉模型的文字回答。失败时返回 `isError` 结果和可读的中文消息，而不是抛异常。图片字节只发给配置的视觉 API，永远不会进入调用方客户端的模型上下文。

## 配置

| 环境变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `VISION_API_BASE_URL` | 否 | `https://api.openai.com/v1` | OpenAI 兼容 API 根地址，不带尾斜杠 |
| `VISION_API_KEY` | 是 | — | API key；缺失时启动即报错退出 |
| `VISION_MODEL` | 是 | — | 视觉模型名，如 `gpt-4o`、`glm-4v-plus`、`qwen-vl-max` |
| `VISION_DEFAULT_PROMPT` | 否 | `请详细描述这张图片的内容。` | 未传 question 时的默认提示词 |
| `VISION_MAX_IMAGE_BYTES` | 否 | `20971520` | 图片字节上限 |
| `VISION_TIMEOUT_MS` | 否 | `120000` | 视觉 API 调用超时（毫秒） |

## Model Experience

### analyze_image 工具（经由 MCP 客户端桥接提供）

#### 模型看到的内容

工具以固定的名称 `analyze_image`、描述和输入 schema 提供给 MCP 客户端。描述逐字如下：

##### 逐字工具描述

```markdown
分析一张图片：传入图片 URL、本地绝对路径或 data URL（base64），可附带问题；返回视觉模型的文字回答。
```

##### 输入 schema 字段说明

```markdown
image: 图片来源：http(s) URL、本地绝对路径或 data:image/...;base64,...
question: 可选问题；缺省时默认要求描述图片
```

#### Token 影响

客户端保持工具注册期间产生固定的 schema 成本，每次调用还产生工具结果文本。图片字节本身永远不会进入客户端的模型上下文。

#### KV Cache 影响

每次 `analyze_image` 调用都会向配置的视觉 API 发起一次独立的模型请求，与客户端自身的请求前缀无关；服务器行为不会使客户端的缓存复用失效。桥接后的结果文本以 append-only 方式增长客户端会话。

## 已知限制与暂缓事项

- **仅 stdio**——不支持 Streamable HTTP 传输，服务器不可通过网络访问。
- **单图调用**——每次只传一个 `image` 参数；多图分析暂缓。
- **仅工具**——服务器不暴露 MCP 资源和提示词。
- **不做图片转换**——字节原样透传，大图或非常见格式取决于视觉提供方的容忍度。
- **无 URL 白名单**——服务器会下载调用方传入的任意 URL，没有 SSRF 防御；不要让不可信的调用方使用它。

## 开发

```sh
pnpm install
pnpm test        # 单元测试，每文件 100% 覆盖率门
pnpm test:e2e    # 无 key 的 stdio e2e，桩视觉 API
pnpm build       # 生成 lib/
```

e2e 套件会启动真实 bin 走真实 stdio，并用 HTTP 桩服务一个 OpenAI 兼容 API；不需要任何 API key。

## Vision Bridge（给纯文本模型粘贴图片）

[`vision-bridge.mjs`](vision-bridge.mjs) 是一个 OpenAI 兼容的剥离代理（与 [codex-vision-bridge](https://github.com/tkr520521/codex-vision-bridge) 同一模式）：带图片的请求由识图 MCP 服务器回答，纯文本请求原样转发给真实的纯文本上游。

```sh
# 1. 填入文本上游的 key（仅文本透传需要）
copy vision-bridge.env.example vision-bridge.env
# 2. 启动桥接
start-vision-bridge.cmd        # 或：node vision-bridge.mjs
# 3. 把 provider 指向 http://127.0.0.1:8787/v1，并声明模型 input: [text, image]
#    （例如 settings.yaml 里的 pi-ai provider 条目）
```

Fail-open：视觉服务失败时请求回退为原样透传，不会中断正常流程。

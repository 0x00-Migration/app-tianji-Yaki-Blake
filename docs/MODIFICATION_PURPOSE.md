# Tianji for Dopame OS — 修改目的书

> 文档性质：待执行的改动说明。本文只讲「为什么改、改什么、怎么验、怎么退」，不代表改动已完成。
> 目标版本：截止时 `main` 分支。当前基线：`8bfcf7f`（已 push，CI success，远端 main 与本地一致）。

## 一、结论

盘点发现 3 项可优化点，按性价比排序：

| # | 改动 | 收益 | 成本 | 风险 | 建议 |
|---|---|---|---|---|---|
| ① | 补 `actions`（声明 + handler + 自测 + README） | FAQ Q11 加分 +25（能操作 +10、能调用 +15） | 中 | 中 | 先做可行性验证，通过再落地 |
| ② | SDK/CI 版本 `0.1.3` → `1.2.3` | 与评测环境一致，消除版本错位风险 | 低 | 低 | 直接做 |
| ③ | 修正 README / FINAL_ACCEPTANCE 的事实错误 | 满足 Q10「README 说实话」 | 低 | 无 | 直接做 |

不改 cryptpad 侧任何内容；不改 tianji 上游源码、不改已通过的四项功能验收结果。

---

## 二、改动①：补齐应用动作（actions）

### 目的
FAQ Q17/Q18 明确：总管（AI 助手）通过 `acde:actions` 操作应用，必须在 `acde.config.jsonc` 声明动作、在页面注册 handler、并逐条 `acdev action` 自测，README 还要写明每个动作对应哪项核心任务、测试数据、预期结果。当前 tianji 三项全缺，README 甚至写着「actions 要等下一版 acdev」——这个判断已过时：acdev 1.2.3 已支持，cryptpad 项目刚用同一机制拿到 15 个动作并全部实测通过。不补就等于主动放弃 +25 分。

### 改什么
1. **升 schema**：`acde.config.schema.json` 当前 618 行、无 `actions` 定义；换成 acdev 1.2.3 自带版（749 行，含 `action` 定义）。不换则 config 里的 `actions` 会被判定为非法字段。
2. **声明动作**：在 `acde.config.jsonc` 增加 `actions` 数组，每个动作含 `name`、`description`、`inputSchema`、`outputSchema`、`annotations.readOnly`。候选动作（对应四项核心功能）：
   - `register_account` / `get_login_state` —— 注册登录
   - `create_website` / `list_websites` / `ingest_visit` —— 建站与上报访问
   - `create_monitor` / `get_monitor` —— HTTP 监测
   - `create_status_page` / `get_status_page` —— 状态页
3. **实现 handler**：在页面侧注册 `actions.handle(name, handler)`。tianji 的 UI 是 `backend.fetch` 代理的 upstream SPA，打包后的主资源约 7.49 MB，不适合直接改。做法是在 backend 返回入口 HTML 时注入一段 `<script type="module">`，其中 `import { actions } from 'acde:actions'` 并注册各动作；handler 通过 `fetch` 调 Tianji 自身 HTTP API，复用页面登录态（cookie 由同源请求自动带上）。
4. **逐条自测**：`acdev action tianji <name> '<参数 JSON>'`，核对返回值与页面实际状态。
5. **README 补表**：每个动作写「对应哪项核心任务 / 测试数据 / 预期结果」。

### 前置可行性验证（先做，不通过就不落地）
- 注入的 module script 能否成功 `import { actions } from 'acde:actions'`（`acde:actions` 是页面侧模块，注入脚本是否算「页面上下文」需实测）。
- handler 调 Tianji API 时能否带上页面登录态；总管调用运行在没有浏览器 cookie 的上下文里，可能需要动作内部自行完成登录（用测试账号）或由 backend 侧代持会话。
- `acdev action` 对返回 `output` 的 schema 校验是否严格，outputSchema 要不要写全。

三条任一不通，则本项降级为「不声明 actions」，README 如实写明平台限制，不空谈加分。

### 影响面
- 只动 `acde.config.jsonc`、`acde.config.schema.json`、backend 的 HTML 注入点、README。
- 不重写 upstream 资源、不碰四项已验收功能的行为。
- 注入脚本只加在入口 HTML，不改 API 与静态资源转发逻辑。

### 验证
- `acdev check --platform linux` ✅ / `acdev build` ✅
- `acdev action tianji ...` 每个动作返回 `ok:true` 且 output 符合预期
- 复跑四项核心功能浏览器验收，确认注入脚本没有破坏 upstream UI
- README actions 表与实测结果逐条对齐

### 回滚
删除 `actions` 声明、移除 HTML 注入脚本、还原 schema 与 README 对应段落即可；upstream 与运行数据不受影响。

---

## 三、改动②：CI/SDK 版本对齐到 1.2.3

### 目的
FAQ Q15 要求统一使用 acdev 1.2.3。当前两处仍锁在 0.1.3：
- `package.json:11`：`"@acde/api": "https://pkgs.dopame.ai/acdev/0.1.3/acde-api-0.1.3.tar.gz"`
- `.github/workflows/check.yml:16`：`ACDEV_VERSION: 0.1.3`

CI 虽绿，但用旧版自检，与评测环境不一致。cryptpad 项目已切到 1.2.3。

### 改什么
- `package.json`：`@acde/api` 指向 `acdev/1.2.3/acde-api-1.2.3.tar.gz`，同时更新 `bun.lock`。
- `check.yml`：`ACDEV_VERSION: 1.2.3`。

### 影响面
仅构建链；不改运行时行为。若 1.2.3 下 `bun install --frozen-lockfile` 或 `acdev check/build` 报错，需按日志修配置，不影响已交付包。

### 验证
- 本地 `bun install --frozen-lockfile` → `acdev check --platform linux` → `acdev build`
- push 后 GitHub Actions 在 1.2.3 下 `completed success`，并核对 workflow 日志里 `acdev --version` 为 1.2.3

### 回滚
两处版本号改回 0.1.3、还原 `bun.lock`。

---

## 四、改动③：修正文档事实错误

### 目的
FAQ Q10「README 说实话」要求文档与实际一致。发现一处明确矛盾：

- `docs/FINAL_ACCEPTANCE.md:3` 写着 `No commit or push was made.`（未提交、未推送）
- 实际情况：本地 git log 有 5 个提交，HEAD `8bfcf7f`，远端 main 同为 `8bfcf7f`，三次 CI 均 success。

这会让评测者误判交付状态，必须改。

### 改什么
- `docs/FINAL_ACCEPTANCE.md:3`：删除 `No commit or push was made.`，改为如实写明提交号、push 状态、远端 main 与 CI 结果，并标注取证时点。
- README 同步核对：若「Manager AI」段仍写「actions 等下一版」，随改动①的结果一起改写；若改动①未落地，则保留「未声明 actions」但把「等下一版」改为「本次未实现，见 MODIFICATION_PURPOSE.md 的可行性结论」。

### 影响面
纯文档，不影响代码与运行。

### 验证
- 逐句对照 git 日志、远端 API、CI 状态，确认无第二处「未推送」类残留表述。

### 回滚
文档改回原文（git 可直接 checkout 该文件）。

---

## 五、明确不做的事

- 不改 tianji 上游源码、`upstream/` 子模块、`v2.1.0` pin。
- 不重跑 Dopame guest 验收（宿主无 `/dev/kvm`，架构限制，已放弃；`docs/FINAL_ACCEPTANCE.md` 保留原有 guest 证据，不虚构新验证）。
- 不新增用户可见功能（改动①的动作是给总管调用的入口，不是新的产品功能）。
- 不动任何账号、密钥；不代登录真实用户账号。

## 六、执行顺序与对外确认

1. 先做改动①的可行性验证；同时可直接落改动②③。
2. 改动全部落地并本地验过后，把 README 与 actions 描述的对外文字拿给阿威过目。
3. 确认后 commit + push 到 `main`；push 后从 GitHub 直读远端 main、CI 状态复核，不靠本地缓存下结论。

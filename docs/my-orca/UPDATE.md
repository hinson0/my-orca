# MyOrca 更新指南

`MyOrca` 是基于 `stablyai/orca` 的独立本地定制版，更新流程通过 `pnpm update:my-orca` 一键串起：**拉取上游 → 变基/合并 → 必要时装依赖 → 本地打包 → 安全替换 `/Applications/MyOrca.app`**。

## 常用命令

```bash
# 日常追上游 main（默认 rebase upstream/main，本地打包并替换应用）
pnpm update:my-orca

# 追指定上游 Release Tag（例如 v1.4.330）
pnpm update:my-orca -- --ref v1.4.330

# 仅本地重打并覆盖安装（跳过 git 同步和 pnpm install）
pnpm update:my-orca -- --no-sync

# 同步成功后顺带推送到 origin（rebase 用 --force-with-lease，merge 用普通 push）
pnpm update:my-orca -- --push

# 安装完成后自动打开 MyOrca
pnpm update:my-orca -- --open

# 先演练一遍，只打印步骤不做任何改动
pnpm update:my-orca -- --dry-run
```

其他可选参数：

- `--merge`：改用 `git merge` 而不是 `git rebase`
- `--package`：改跑完整 `pnpm run build:mac`（同时产出 `.dmg` / `.zip` 发行包）；默认只打本机 `.app` 目录包（`--mac dir`）以加快安装
- `--no-build`：跳过构建，直接安装已有 `dist/mac-*/MyOrca.app`
- `--no-install`：只同步和打包，不替换 `/Applications/MyOrca.app`
- `--allow-branch`：允许在非 `main` 分支执行同步
- `--help`：查看完整参数说明

> 签名兜底：未显式设置 `CSC_LINK`、`CSC_NAME` 或 `CSC_IDENTITY_AUTO_DISCOVERY` 时，脚本默认注入 `CSC_IDENTITY_AUTO_DISCOVERY=false` 使用本地临时签名，避免钥匙串自签名证书触发苹果时间戳服务器超时。需要正式签名时显式传入上述环境变量即可。

> 提示：脚本会自动剥离 pnpm 传入的前导 `--`，`pnpm update:my-orca --dry-run` 和 `pnpm update:my-orca -- --dry-run` 都能正常用。

## 遇到 rebase 冲突怎么办

脚本在 `git rebase` 或 `git merge` 失败时会立刻中止，不会继续打包或动 `/Applications/MyOrca.app`。

1. 按 git 提示解决冲突文件并 `git add`
2. 继续完成变基：
   ```bash
   git rebase --continue
   ```
   （如果想放弃本次同步，执行 `git rebase --abort`）
3. 如本次同步变更了 `pnpm-lock.yaml`，先补跑依赖安装：
   ```bash
   pnpm install
   ```
4. 补跑构建与安装：
   ```bash
   pnpm update:my-orca -- --no-sync
   ```

## 常见疑问

### 为什么 `package.json` 的版本号停在 `1.4.214`？

上游 `main` 分支里的 `package.json` 版本号是固定占位符，真正发布 Release 时由 CI 动态注入。因此看 `MyOrca` 是否最新请以 **git commit / tag 历史**为准，不要只看 `1.4.214-local...`。

### 为什么不能用应用内自动更新？

`MyOrca` 通过运行时开关 `IS_OFFICIAL_ORCA_DISTRIBUTION = false` 禁用了官方在线更新源（打包配置仍保留 `publish` 字段，身份隔离决策见 [ADR-0003: Isolated MyOrca App Identity](./adr/0003-my-orca-isolated-identity.md)），否则直接装官方 Release 会覆盖成不含定制功能的版本，而且 macOS 的 Squirrel.Mac 热更新需要付费 Apple 开发者证书签名和公证。

### 覆盖安装会不会丢数据？

不会。`MyOrca` 的配置、工作区状态和聊天记录都存放在独立的 `~/Library/Application Support/MyOrca`。替换 `/Applications/MyOrca.app` 时：

- 如果 `MyOrca` 正在运行，脚本会先通过 `osascript` 发送优雅退出请求，最多等 10 秒；超时则中止并提示手动退出，**不会强杀进程**。
- 替换时使用 `ditto` 拷到临时 staging 目录，再交换目录并保留旧包备份；如果中途失败会自动回滚。

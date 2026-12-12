# 参与 Cuttlely

[English](../CONTRIBUTING.md) | 中文

开发环境、测试和环境变量以英文 [CONTRIBUTING.md](../CONTRIBUTING.md) 为准。

Cuttlely 服务器可通过 Chromata 运行具名的智能体团队，也可从对话流调用这些团队。在仓库根目录启动 Cuttlely：

```bash
pnpm install
pnpm build
bash scripts/start-cuttlely.sh
```

问题与改动请提到 [Cuttlely 仓库](https://github.com/cuttlely/cuttlely)。安全漏洞请按 [SECURITY.md](../SECURITY.md) 私下报告给 Cuttlely 维护者。不可接受的行为请在 Cuttlely 仓库开 issue 报告。

版权与 Apache 2.0 声明保留在 [LICENSE.md](../LICENSE.md)。

本仓库使用 2.x Native 运行时。请在独立分支上使用 Node 24 和 `pnpm install --frozen-lockfile`。仅修改 Markdown 时可运行 `pnpm build && pnpm verify --fast`，其他改动均需运行 `pnpm verify`。提交变更后应重新核对提交哈希与[合并检查](../CONTRIBUTING.md#verify-before-a-pull-request)。

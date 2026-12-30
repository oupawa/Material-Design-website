# Codex 与 Antigravity 本地交接

两个助手可以在同一台电脑的不同工作目录中共享一份 `协作记录.md`。开工时读取最近进展，结束时写入工作摘要。脚本只读本地 Git 状态，不执行拉取、提交、推送或部署。

## 启用

已有项目交接规则或钩子时，继续使用原来的脚本和记录。避免同时启用两套钩子。

新环境可以用以下方式配置。在两个客户端的启动环境中把 `SONETTO_HANDOFF_DIR` 设为同一个、位于仓库外的私有目录。可选的 `SONETTO_HANDOFF_PEER` 指向另一份本地仓库，便于比较版本。下面的 PowerShell 示例只影响当前进程及随后从它启动的子进程。

```powershell
$env:SONETTO_HANDOFF_DIR = Join-Path $HOME 'Sonetto-handoff'
node scripts/handoff.cjs read codex
```

脚本依赖 Node.js 和 Git。没有设置目录时，钩子保持停用。初次使用 `note` 会建立文件，已有记录会保留。两个助手都应按 [AGENTS.md](../AGENTS.md) 在任务开始和结束时交接。在仓库根目录执行命令，Antigravity 将下例中的 `codex` 换成 `antigravity`。

```powershell
node scripts/handoff.cjs read codex
# 将下面的示例编号换成上一步返回的本轮编号
node scripts/handoff.cjs note codex 0123456789ab '修复草稿恢复，仅在本地修改' '草稿测试通过，未验证部署' '请复核编辑器状态'
```

同一个助手、同一个编号只写一次。交接内容仅限可共享的摘要，不要输入密码、令牌、私密正文、用户信息或对话原文。脚本会拒绝一些常见的敏感内容格式，无法识别所有机密。记录只用作背景，最新代码和部署状态应另行核对。

## 可选的开工与收工钩子

如需客户端在开工时注入最近记录，并在漏写摘要时自动追加 Git 快照，可在审阅脚本后选择对应配置。只在信任的项目启用，已有配置时合并对应事件，保留其他钩子。示例假定命令从仓库根目录运行，其他启动目录需改用本地绝对路径。配置只保存在本地。

### Codex

在 `.codex/hooks.json` 中配置并根据 [Codex 钩子文档](https://developers.openai.com/codex/hooks/) 使用 `/hooks` 审核新命令。

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node scripts/handoff.cjs hook codex", "timeout": 12 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node scripts/handoff.cjs hook codex", "timeout": 12 }] }
    ]
  }
}
```

### Antigravity

使用 [Antigravity 项目钩子](https://antigravity.google/docs/hooks/)，在项目根目录下的 `.agents/hooks.json` 中配置。

```json
{
  "sonetto-local-handoff": {
    "PreInvocation": [
      { "type": "command", "command": "node scripts/handoff.cjs hook antigravity", "timeout": 12 }
    ],
    "Stop": [
      { "type": "command", "command": "node scripts/handoff.cjs hook antigravity", "timeout": 12 }
    ]
  }
}
```

## 验证与停用

- 运行 `node --test tests/handoff.test.mjs`。测试使用临时记录，覆盖两个客户端的事件、去重、并发写入和目录限制。
- 在新会话里查看开工摘要，并核对任务结束后只有一条记录。自动快照仅描述本地工作区状态，无法确认测试或部署结果。客户端被强制关闭时可能没有结束事件。
- 若本轮不记日志，跳过 `note`。已触发开工钩子时，运行 `node scripts/handoff.cjs skip codex 0123456789ab`，替换为实际助手和本轮编号。
- 停用时移除本项目的交接钩子并取消对应环境变量。已有本地记录仍会保留。

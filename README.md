# Worktree Manager — v1.0.0-rc.1

A Git Worktree manager for DeepSeek Harness with per-worktree sessions, built-in Git operations, and safe archiving and recovery.

DeepSeek Harness 的本地 Cordis 插件：集中式 Git Worktree、独立任务 Session、受控 Git、验证交接与保守恢复。当前为 **受限日常试用候选**，不等于稳定正式版。

## 开始使用

通过 DSH 原生插件安装入口选择本地 RC 包，在测试 Profile 核对包名 `@local/dsh-worktree-manager`，启用后加载 Host 与 Client。已有链接安装需安排维护时段重新加载插件；不要覆盖整个 Profile。详细安装、升级/回退和使用步骤见 [使用指南](USER-GUIDE.zh-CN.md)。

1. 在 Local 项目建立 Session，从左侧“工作树”面板 Create；Settings 可指定持久化存储根，默认 `{home}/worktrees`。
2. 默认 detached HEAD，不额外创建分支。客户端建立或恢复原生 Workspace / Session，经 Header、Root 和权限验证后请求打开。
3. 在独立 Session 编辑文件，用 `worktree_git` 的 status、diff、stage、commit、create_branch 完成受控 Git 操作。
4. Open 优先恢复原 Owner；Switch 只导航，不修改 SessionHeader.cwd，不抢占绑定。Handoff 验证工作文件和 Index，要求同 HEAD 与干净 Local Index。
5. Archive 保留完整检出，释放 **0 字节**；显示归档后可恢复。**物理 Remove、自动清理继续禁用。**

## 重要边界

- 创建检出、建立 Session、Sandbox 验证与导航分别反馈，不能用一次 Success 表示全部完成。
- 快照总原始载荷上限 **64 MiB**，无法完整保存时拒绝危险操作。失败恢复保留代码与恢复数据，不盲删重试。
- Agent 不获得共享 Git 元数据的通用写权限。受控 Git 核验真实工作树身份、可信 Session Owner 并记录审计；不扩大 Sandbox。
- 新 Windows 目录可能遇到 Win32 5、WRITE_OWNER 或文件继承问题。先只读诊断；任何 ACL 修复应限定对象、备份、明确授权，不自动提权或全盘放权。
- HTTP 错误不表示空工作区或 Local。服务未就绪返回 503，保留的数据标记为历史；有限自动重试后可手动刷新。
- 实际目录迁移、网络共享/多机器协调、任意断电恢复及全部文件系统兼容性不在保证范围。

## 文档

- [使用、配置、存储布局与故障排查](USER-GUIDE.zh-CN.md)
- [Session 绑定与导航](SESSION-BINDING.md)
- [受控 Git 与审计](GIT-SERVICE.md)
- [RC1 发布说明](RELEASE-NOTES-v1.0.0-rc.1.zh-CN.md)
- [发布检查表与验收边界](RELEASE-CHECKLIST.zh-CN.md)

开发仓库另保留原始审计、阶段修复和真实 Desktop 冷启动报告；不随安装包携带测试 Profile、会话历史、诊断日志或本机路径。Desktop 冷启动与 A→B→A 的历史证据已通过；本轮是否复测以发布检查表为准。真实 Desktop 故障注入 503 展示等未完成项仍保留。

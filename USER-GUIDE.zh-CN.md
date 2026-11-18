# Worktree Manager RC1 使用指南

版本：1.0.0-rc.2。当前支持范围为经过目录权限验证的 Windows 本机环境；不是所有磁盘、目录和文件系统均已兼容。

## 安装、启用与升级

先备份原插件安装目录、Profile 配置及 `<DSH_HOME>/worktree-manager` 元数据；另行保留真实 Local/Worktree、共享 Git 对象和 Session 数据。单独复制 Registry 或快照不等于完整备份。先停止相关任务，再在测试 Profile 使用 DSH 原生插件安装功能选择本地包，核对包名 `@local/dsh-worktree-manager`、版本 `1.0.0-rc.2`。本包没有安装脚本或新增 npm 依赖。

原生安装应识别 package.json 的 `dsh.bundle.patch` 并加入 Profile bundles。仅复制文件不会自动启用插件。若手动维护 Profile，应让 dependencies 指向实际安装包，同时在 `dsh.profile.bundles` 中只列入一次该包；不要复制开发者的绝对路径或整份生产配置。Host 入口是 `index.js`，Client 入口是导出的 `./client`，Bundle patch 为 `cordis.patch.yml`，Host 行 ID 为 `worktree-manager`。保持这些名称不变，避免重复启用本插件。

更新链接安装时，先保留旧代码副本再替换链接目标内容；若旧包已是 1.0.0，需显式选择候选版，因为 SemVer 将 1.0.0-rc.2 排在 1.0.0 之前。版本字段变化不迁移 Registry 或 Session，schema 仍为 1。运行中 Host 可能持有旧模块；在用户许可的维护时段通过原生禁用/启用或退出重启加载更新，刷新客户端，再核对面板与服务诊断。本轮交付不替用户重启现有 Desktop。

回退时停止相关任务，恢复保存的代码和原安装引用，保留当前用户数据；不要把旧 Registry 直接覆盖到已有新工作的状态。需要数据回退时，先单独备份当前完整状态，再根据保存的对应代码、元数据、Git、工作文件和 Session 联合恢复。

## 创建与打开

1. 在 Local 项目建立普通 Session，从左侧“工作树”面板选择正确的源 Session。
2. 通过 Settings 设置持久化存储根。默认 `{home}/worktrees`；不要把系统临时目录作为生产存储。
3. Create 准备真实 Git Worktree，默认 detached HEAD，不额外创建分支。需要分支时显式选择 branch 模式，或使用“在此创建分支”。
4. 无 Owner 时，客户端建立以 Worktree 为原始 cwd 的原生 Workspace 和 Session。Host 检查实际 Git 身份、SessionHeader.cwd、Sandbox Root 和写入权限后绑定。
5. 已有 Owner 时，Open 通过原生界面直接恢复保存的 Session。会话头显示当前沙箱模式，较早历史在最近对话显示后逐页加载。

“检出已创建”“会话已建立”“Sandbox 校验完成”“已请求打开”是不同步骤。后续步骤失败不删除已创建代码，也不代表全部成功。重复 Open 应恢复原 Owner；Owner 实际被删除时明确拒绝，需要单独重新关联，不能通过普通 Open 抢占。

Switch 选择另一个 Session，不修改不可变 Header.cwd，也不移动已启动的 Shell/开发服务器。旧宽边界会话显示兼容模式，不视为严格隔离。

## 开发、Git 与 Handoff

普通文件工具只在当前 Session 的工作树边界编辑。共享 Git Common Directory 不向 Agent 开放通用写权限。使用 `worktree_git` 的 status、diff、stage、commit、create_branch 完成固定操作；服务验证可信 Session Owner 与物理 worktree/common-dir/git-dir/index 归属，保留审计，禁用非预期 hooks、filters、签名、pager、textconv 和外部 diff。

Handoff 目前要求 Local 与源 HEAD 相同、Local Index 干净且修改不冲突。分别传输工作文件与 Index 并核验目标内容；不同 HEAD 或复杂不支持状态保守拒绝。传输完成但导航失败会报告部分成功，应先核对目标文件/Index，不盲目重复交接。详见 [Session 绑定](SESSION-BINDING.md) 与 [受控 Git](GIT-SERVICE.md)。

## 归档、恢复与空间

- Archive 原位保留完整检出、Git 注册、Index、未提交及未跟踪文件，主要空间释放为 **0 字节**；“显示归档”后可 Unarchive。
- Restore 优先恢复完整既有检出；缺失/保留检出才使用经验证的恢复数据。中间失败显示 Recovery Required，保留半恢复目录与快照，不无条件删除后重来。
- 物理 Remove 不可用，自动清理强制关闭。手动 Cleanup 仅归档，不释放主要空间；maxRetained 不是磁盘容量上限。
- 快照原始载荷总量上限 **64 MiB**，包括需保留的 tracked/untracked/ignored 常规文件。超限、截断、不完整、链接、子模块或其他不支持状态拒绝危险操作。旧不完整快照不能承诺完整恢复。ACL、扩展元数据及空目录不在快照保证范围。
- detached 提交由保护引用或经过验证的 Git bundle 保持可恢复性；不要手工删除相关 ref、快照或共享 Git 元数据。

## 配置与存储

Settings 写入 Profile 自己的覆盖配置，不修改包内默认值。更改 rootDir 仅影响将来分配，不静默移动已有检出或修改历史 Header。

| 配置 | 默认值 / 行为 |
|---|---|
| rootDir | `{home}/worktrees`，支持 `{repo}`、`{workspace}`、`{repoName}`、`{home}` |
| creationMode / defaultRevision | detached / HEAD |
| includeLocalChanges / includeUntracked | false / false |
| worktreeInclude | true，按 `.worktreeinclude` 选择 ignored 文件；疑似凭据默认不复制 |
| maxConcurrent / multiAgent | 3 / true；持久化预留限制合作进程并发分配 |
| maxRetained | 15，供手动归档使用 |
| autoCleanup | 强制 false，即使旧 Profile 文本写 true 也不会启用调度 |
| handoffConfirm / destructiveProtection | true / true；force 不能绕过完整恢复保护 |
| branchPrefix / uiLocale | `wt/` / auto（也可 zh、en） |

```text
<pool>/<repositoryId>/<worktreeId>/              集中检出
<pool>/<repositoryId>/.retained-…/               历史完整保留目录
<pool>/<repositoryId>/.restore-…/                恢复尝试目录
<DSH_HOME>/worktree-manager/registry.json        元数据，非代码备份
<DSH_HOME>/worktree-manager/git-audit.jsonl      Git 审计，默认 1 MiB/5 个归档
<DSH_HOME>/worktree-manager/snapshots/<repo>/<id>/<stamp>/
  manifest.json、worktree.patch、index.patch、untracked/…、可选 commits.bundle
```

Registry 使用 Windows 本机内核 Mutex、版本重读和原子替换；加载/持久化失败不会伪装空状态。锁仅协调合作进程，不能冻结外部编辑器。实际目录迁移因无法证明外部写入冻结而拒绝；不支持跨卷或 junction 迁移。

## 错误排查与 Windows ACL

HTTP 503 表示 Initializing/Unavailable，500 表示内部失败，404 表示缺少路由或指定资源。真实成功且无工作树才显示空列表。错误时已有数据标记为历史、未刷新；自动重试按 2/5/15/30 秒最多四次，之后手动刷新。不要将未知 Session 状态当作 Local。持续 404 时先查插件是否启用、Router 依赖和 diagnostics.json；保留日志及 Registry，不能删除数据来“重置”。

Win32 5 不能只凭错误码定位。记录失败对象到底是 Worktree 根、已有文件还是 Session 私有 temp，以及 SetNamedSecurityInfoW 的安全信息标志、卷类型、Owner、有效权限、继承与重解析点。已知 DSH 0.2.2-rc.1 的 DACL|LABEL 授予需要相关 WRITE_OWNER 前提；根新建文件成功不证明已有源码已继承当前 capability。

只读诊断优先。确需修复时先精确限定测试对象、保存原始安全描述符和回退方案，取得明确授权，使用适配安装版本的官方工具；官方目录修复不一定处理已有普通文件。不要自动提权、接管所有权、放开整个盘、给 Everyone 完全控制、删除 deny 或关闭 Sandbox。此前指定对象修复不代表整个 F 盘兼容。

已知边界还包括：真实 Desktop 故障注入的 503/500 展示、完整热重载/Host 断线 UI 链路、大规模源码继承、特殊文件系统/网络共享、多机器及任意断电点尚未完整验收；上游运行中 Shell 关闭可能返回 unknown job。上轮某次联合终态快照因审批额度未执行，不能冒称通过；后续独立冷启动快照通过不改写该历史。RC 适用于受限试用，不等同稳定正式版。

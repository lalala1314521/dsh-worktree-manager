# Session 绑定与原生导航（第四阶段）

当前实现以 PHASE4-FIX-REPORT.zh-CN.md 及后续 WINDOWS-ACL-DIAGNOSIS.zh-CN.md 的实测范围为准。后者记录指定测试工作区的环境修复和真实 Session 验证。早期版本保存在 audit-phase4-before/，不把源码契约测试描述为真实 Desktop / ACL 集成通过。

## 创建与打开

1. UI 从明确选择的源 Session 发起受管工作树分配。Host 使用固定的 Git Worktree 流程准备集中目录，默认 detached；源 Session 不改 cwd、不认领新工作树，也没有获得新目录的写权限。
2. 共用 openManagedSession 流程调用真实 Client 接口 workspaces.create({path})，读取 workspaceId。
3. 有 boundSessionId 时优先通过 sessions.using() 激活原任务；没有绑定时才 connectWorkspace(workspaceId)。连接、绑定与导航是独立步骤。
4. Host bindWorkspace 核对真实 Session Header cwd、Sandbox Root 和工作树身份；首次严格绑定还执行自身可写、Local 拒写探针。失败不打开主视图。
5. 校验后调用 uiWorkspace.openSession。该 API 不提供已完成导航的 Promise，UI 因此显示“已请求打开”，不能仅凭该调用宣称界面已切换完成。

同一 Owner 的重复打开不新建任务。关闭但仍保存在磁盘的 Session 由原生激活接口恢复。若保存的 Owner 实际已被删除，当前安全策略是拒绝并要求显式重新关联；不会用普通 Open 夺取所有权。这一产品流程仍待补齐和真实验收。

## Open / Switch / Handoff

- Open：恢复绑定任务，或为未绑定工作树建立独立 Session。
- Switch：原生 Client 选择任务会话，不改 SessionHeader.cwd，不隐式转移 Owner。
- Handoff：先核验并传输支持的工作文件和 Index 状态，再独立请求打开 Local 的会话。Local 优先复用属于该目录的已存在 Session，校验 Header 与沙箱后导航。
- 转移已完成而会话打开失败时报告 PartialSuccess / transferCompleted，不要求用户盲目重复交接。
- enterLocal 不再调用 workingDirectory.set。旧 enter 仅可将同一原始目录的工作目录复位；跨 Header 的请求返回 NavigationRequired。运行中进程不会迁移。

## 权限与可信身份

模型工具身份仍来自 exec.agent.session.id。受控 Git 每次重新核验 Owner、真实 Header、政策和实际 Git 身份；普通 cwd 不赋予 Owner。严格绑定不扩大 additionalWritableRoots，不修改 DSH 核心或权限设置。只读 Session 不能使用管理分配或生命周期写入取得新权限。

Host 的固定分配、备份、恢复和交接是明确的管理操作。它们不会把宿主权限传给普通 Agent 子进程。模型调用生命周期写入仍需属于该工作树的可写 Owner；经过现有连接信任校验的 UI 可执行固定目标的备份与恢复。Windows ACL 后端保证范围必须以真实测试为准，不承诺绝对系统隔离。

## 验收边界

原生 API 结构来自本机安装的 DSH 0.2.2-rc.1 源码。临时仓库测试验证顺序、失败条件、Owner 保留、Header 不变和导航请求；它不等于真实桌面、双 Session ACL 或应用重启验证。实际完成项目及未执行项逐条记在第四阶段报告中。

后续 ACL 专项已在指定 A/B 上验证现有 Desktop 严格绑定/导航；独立真实 DSH Profile 中通过实际 Session、原生工具管线验证自身旧源码编辑、受控提交、互相/Local/Common Directory 拒写、私有 temp 与 dispose/resume。测试 Profile 和现有 Desktop 使用各自持久化 Session，不替换生产 Owner。随后完整 Desktop 冷启动及路由修复复测已验证原有历史、A→B→A、Owner/Workspace/Header/Root 和文件保留。RC 冻结轮是否复测见 RELEASE-CHECKLIST.zh-CN.md，不把该历史结果当作新执行。

全部新目录的 ACL 自动兼容、真实 Desktop 故障注入的 503/500 展示、Host 断线完整 UI、遗失 Owner 的重新关联仍未完成验收。旧宽边界仅兼容，不提供严格隔离保证；任何新权限修复须另行限定对象、备份并明确授权。

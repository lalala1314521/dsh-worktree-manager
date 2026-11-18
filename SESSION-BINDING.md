# Session 绑定与原生导航（第四阶段）

当前实现以 PHASE4-FIX-REPORT.zh-CN.md 及后续 WINDOWS-ACL-DIAGNOSIS.zh-CN.md 的实测范围为准。后者记录指定测试工作区的环境修复和真实 Session 验证。早期版本保存在 audit-phase4-before/，不把源码契约测试描述为真实 Desktop / ACL 集成通过。

## 创建与打开

1. UI 从明确选择的源 Session 发起受管工作树分配。Host 使用固定的 Git Worktree 流程准备集中目录，默认 detached；源 Session 不改 cwd、不认领新工作树，也没有获得新目录的写权限。
2. 未绑定时，客户端通过 workspaces.create({path}) 取得 workspaceId，再通过 connectWorkspace 和 sessions.using() 建立并激活原生 Session。
3. 首次严格绑定时，Host 核对实际 Git 身份、Session Header cwd 和 Sandbox Root，并执行自身可写和 Local 拒写探针。成功后调用 uiWorkspace.openSession 请求导航。
4. 已绑定时，客户端核对原生会话目录中的 Session ID 与 cwd，再直接调用 uiWorkspace.openSession 恢复原会话。会话头显示 DSH 当前报告的沙箱模式。若会话已被删除或路径不匹配，显示错误并保留原绑定。

原生对话先显示最近一页。工作树会话打开后，插件使用当前会话的原生分页接口逐页加载较早历史。离开会话时停止安排后续页。新绑定和受控 Git 写入各自在执行时校验权限。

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

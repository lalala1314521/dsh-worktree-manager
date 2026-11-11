# 受控 Git Operations Service（第四阶段）

本插件保留 Cordis Host → Manager → 统一 lib/git.js 适配器的架构。当前验证结果见 PHASE4-FIX-REPORT.zh-CN.md；早期文档备份在 audit-phase4-before/。

## 固定操作与目标

worktree_git 只支持 status、diff、stage、commit、create_branch。参数由服务构造，不提供任意 shell。身份来自可信 exec.agent，Owner 必须匹配；Header / Sandbox 与真实工作树重新核验。规范化 physical worktree、common-dir、独立 git-dir、index 与 Git 注册信息一致后才执行，身份不符进入 repair-required。

命令固定 git-dir / work-tree / common-dir / index。统一关闭 hooks、filters、签名、pager、外部 diff 与 textconv；配置读取失败中止。status/diff 可用于只读 Owner，写入拒绝只读政策。Git 工具的宿主权限不扩大普通 Agent 的文件沙箱。

## 并发

单工作树操作使用 Windows 内核 Mutex；共享注册和分支操作使用 common-dir 协调。Registry 在独立提交锁内重读 revision、写入同步临时文件并原子替换。审计另有按真实日志路径建立的跨进程 Mutex。普通编辑、编译和测试不持有这些插件管理锁。

## git-audit.jsonl

默认位置为 <DSH_HOME>/worktree-manager/git-audit.jsonl。每次受控 Git 调用有 operationId 和 started / finished 阶段，记录实际 Session、工作树对象、结果、错误类型、Git 尝试和成功状态、退出码以及耗时；成功提交可以记录 HEAD。

日志只允许元数据字段，不记录补丁、文件正文、提交消息、完整 argv、stdout 或 stderr。未知调用者明确记为 sessionId=null，不把模型提供的 Session ID 作为可信身份。

status / diff 同样记录实际受控命令的执行标记，路径或所有权校验提前拒绝时不标记已执行。只读操作的后续核验失败不能报告为“Git 写入已完成”。

单条追加在跨进程 Mutex 内完成并执行文件同步。默认 1 MiB 轮转，保留 5 个归档；归档使用时间与 UUID 命名，新记录可靠写入后才淘汰超额旧审计归档。轮转清理失败返回 rotationWarning；不删除工作树或快照。发现不完整尾行时保留原日志并拒绝继续追加，需要明确修复。

## 写入失败策略

- 审计开始记录不能保存：拒绝执行受控 Git，不改 Index / 提交。
- Git 本身失败或 Owner / 身份校验拒绝：保存 failed 及错误类型；无法再写日志时保留原始错误并附加 auditFailure。
- Git 已完成，但后续核验、元数据或结束日志失败：返回 PartialSuccess 和 gitSucceeded=true，不将其伪装成未执行的提交失败。应先核对 HEAD / Index 再重试。
- 仅有 started 而没有 finished：进程可能在中途退出，结果未知，不能从日志缺尾推断 Git 没有执行。

## 限制

本机合作进程的锁和文件行为可由独立进程夹具验证；任意外部 Git、编辑器、断电或网络文件系统不提供绝对原子保证。真实 DSH subprocess、Desktop 和 Windows ACL 的验收状态需按报告分别阅读，不能用服务适配器测试替代。

后续 WINDOWS-ACL-DIAGNOSIS.zh-CN.md 已记录独立真实 DSH Profile 的实际 worktree_git 提交和非 Owner 拒绝：两工作树的最终 HEAD、提交文件字节、Index 和可信 Session 审计一致。它不替代生产 Desktop 模型回合、所有目录预配置或应用重启验收。

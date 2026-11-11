# Worktree Manager v1.0.0-rc.1

候选版冻结日期：2026-11-10。供权限前提已验证的 Windows 本机目录受限日常试用，不是稳定正式版；不向公共注册表发布。

## 能力与主要修复

- 集中式真实 Git Worktree，默认 detached；显式分支、并行独立检出，保留 Local。
- 原生 Workspace/独立 Session，Header 与 Sandbox 验证，Owner 稳定，重复 Open 和历史导航优先复用。
- 受控 status/diff/stage/commit/create_branch，真实 Git 身份、可信 Session、最小权限、外部执行限制与可靠审计。
- 修复 C1/C2 的 force/快照完整性、H1/H2 的 Git 目标与策略、H3/H4 的原生 API/绑定、H5 的文件/Index Handoff。
- 修复 M2–M7 的 missing、原子分配/幂等、Registry 事务、恢复续作、迁移限制、历史 ID；M8/M9 审计和归档生命周期保留。
- 修复 M1/L1 原生导航与 UI；冷启动路由在 Cordis 依赖作用域注册，请求时解析 Connection，未就绪 503；失败不再显示为空列表或 Local。

## 限制

Archive 保留完整检出、释放 0 字节。物理 Remove 和自动清理禁用，实际目录迁移拒绝。快照原始载荷上限 64 MiB，不完整/截断和不支持状态保守拒绝；快照不保存完整 ACL 等平台元数据。Handoff 要求同 HEAD 和干净 Local Index。

DSH 0.2.2-rc.1 的新目录仍可能发生 Win32 5、缺有效 WRITE_OWNER 或已有文件继承缺漏；指定测试对象通过不能泛化到整个盘。真实 Desktop 503 故障展示等未完成验收保留，详见 [使用指南](USER-GUIDE.zh-CN.md) 与 [发布检查表](RELEASE-CHECKLIST.zh-CN.md)。

## 升级和兼容性

包、Bundle/Host 行和 Client 模块 ID 不变；仅 package 版本改为 1.0.0-rc.1，Registry schema 仍为 1，无新数据迁移。相对旧 1.0.0，此预发布版本在 SemVer 上排序更低，安装时应显式选择，不能依赖自动升级判定。

严格 Owner/Git 身份、不可证明完整时拒绝、不同 HEAD Handoff 拒绝及物理删除不可用，均为既有安全行为而非本轮新增放宽。备份原代码、安装引用与完整用户数据，安排维护窗口加载；运行中模块不会仅因磁盘版本字段变化就被证明已刷新。不要用旧 Registry 覆盖新成果来回退。

本轮不修改任何业务 JS/Bundle 默认配置，不重启生产 Desktop、不修 ACL、不扩大 Sandbox。测试分类和最终结论见发布检查表；历史集成结果不作为本轮重新执行记录。

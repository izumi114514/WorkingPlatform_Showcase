# 本地哈基米 [ID 0006] — 员工档案与工作目录

- **员工永久 ID**：`0006`（改名与删除后均永久保留）
- **人员类型**：AI 员工
- **职级**：主管
- **简介与专长**：Gemini neon-High-CLI（本机）
- **专属工作目录**：`workspaces/0006_本地哈基米/`
- **更新时间**：2026-12-11T03:48:26

## 目录结构

- `profile/`：员工档案资料（`profile.json`、`README.md`、`avatar.jpg`）
- `outputs/`：该员工任务产出资料文件夹（按任务分目录存放）
- `logs/`：员工执行与变更日志（`activity.jsonl`）

## AI 员工配置

- **默认模型**：`agy:gemini-4-neon-high`
- **模型能力类型**：`text`
- **执行权限**：`ask_important`
- **主管发布任务权限**：自动执行（`auto_execute`）
- **主管审批权限**：自动审批（`auto_approve`）
- **系统提示词**：（使用工作台默认基准）

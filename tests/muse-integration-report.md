# Agent E 独立 QA 报告 — 阶段 1（基线与骨架）

- 分支：`feat/muse-hupan-v76-qa`，基线 `de7e9d72a42e73f94fafac1c96a7bd3dd8fc4d07` (v76)
- 环境：Node v24.22.1，内存 SQLite（node:sqlite），全部 mock，无生产数据/凭证/网络
- 日期：2026-12-30（北京时间）
- 范围：A–D 尚在开发，本阶段只做基线复跑、迁移演练、跨域审计骨架、验收矩阵标注。未改任何业务代码，未删改任何既有断言。

## 1. 命令与实际结果

| 命令 | 结果 |
|---|---|
| `for f in tests/*.mjs; do node "$f"; done`（基线 worktree，30 文件） | **30/30 PASS**，与 reference/baseline-tests.txt 完全一致 |
| `node tests/muse-integration-migrations.mjs` | PASS（空库全迁移 + 编号审计 + 0025 升级演练） |
| `node tests/muse-integration-conservation.mjs` | PASS（跨域金额守恒） |
| `node tests/muse-integration-seating.mjs` | PASS（75 桌数据对账） |
| 全量复跑（含新增 4 文件） | **34/34 PASS** |

## 2. 新增文件（E 独占）

- `tests/muse-integration-fixture.mjs` — 共享 fixture：内存 DB、按序应用迁移（支持 through/after 分段，对应"旧库→升级"演练）、D1 形状适配器、订单种子。单独执行无副作用（exit 0），不影响全量通配循环。
- `tests/muse-integration-migrations.mjs` — E02：① 编号审计断言 0000–0025 基线文件不被改名/删除/重排且全局编号连续，新文件必须 ≥0026；② 空库全链迁移后核心表/视图存在；③ 0025 架构下写入哨兵旧数据（订单 + 结算票据/分配），应用 0025 之后全部迁移，断言旧行逐字段不变、金额守恒。当前 0026+ 尚不存在，演练自动随 A–D 迁移落地而扩展。
- `tests/muse-integration-conservation.mjs` — A02/E03 核心：经真实 settlement API 完成 trial 账本收款后，断言 report() 分配净额与 SQL `settlement_allocations` 求和精确一致；live 账本不被 trial 收款污染；收款前后订单历史金额逐字段不变；匿名 401、kitchen/marketing 403。
- `tests/muse-integration-seating.mjs` — B01 数据侧：`tests/fixtures/muse-seating-75.csv`（交接包 reference/seating-75.csv 原样副本）对业务事实对账：75 桌唯一、标准席 342 / 最大席 353、七个分区桌数与席位逐项吻合、T6=6/T7=8/T56=6/T57=8、VIP-1..4 低消与定金吻合、T59 低消 6000 且定金保持空（例外未定）、非包厢桌无定金。
- `tests/fixtures/muse-acceptance-status.csv` — 验收矩阵 33 项逐项状态（机读版）。

## 3. 验收矩阵状态汇总（详见 fixtures/muse-acceptance-status.csv）

- **PASS（1）**：E02（本阶段口径；0026+ 落地后需在集成阶段复跑）。
- **PARTIAL（9）**：A02、A08、B01、C01、D01、E01、E03、E05、E07 — 均已有基线测试或本阶段骨架覆盖核心路径，但依赖 A–D 交付或集成接线才能闭环。
- **NOT_RUN（22）**：A01、A03–A07、B02–B05、C02–C06、D02–D05、E04 — 对应领域尚未交付，无可测实现；不是失败。
- **BLOCKED（1）**：E06 — 本环境无真实 iPad / iOS / Android Telegram WebView 设备；按 QA 规则，浏览器或模拟不算真机验收，不代测。

## 4. 缺陷清单

本阶段 **未发现基线代码缺陷（FAIL = 0）**。演练中触发并核实为"按设计生效"的数据库不变量（非缺陷，供各域知悉）：

1. `require_open_table`（0013）：堂食订单插入要求 enabled 的 dining_tables 行（id 与 dining_id 同时匹配），否则 `table_closed`。
2. `live_order_inventory_guard`（0009）：live 模式订单插入要求 restaurant_settings.live=1 且明细价格/库存与商品一致，否则 `stock_or_price_changed`。
3. 0014 起 `actual_receipts` 禁止直接插入（`invalid settlement`），账本只走 settlement_tickets + 触发器展开 allocations；`settlement_order_state` 是视图而非表。

## 5. 第二阶段（集成后）缺口

1. A–D 分支按 C→D→B→A 顺序合入集成分支后：逐域复测 NOT_RUN/PARTIAL 项（重点 A01 VAT 100→105 全链一致、A04 平台单幂等、B02 导入幂等与在用台保护、B03 并发预约、C03/C04 公共 iPad 会话与清台撤销、D02 周末自助待批准禁售）。
2. 迁移演练复跑：届时 0026–0045 真实存在，验证编号分段归属（C 0026–0030 / D 0031–0035 / B 0036–0040 / A 0041–0045）与空库、0025 升级两条路径。
3. E04 多渠道全流程、E03 完整堂食→POS 模拟→交付→结账 E2E、E07 集成接线后的缓存版本与跨页语言实测。
4. E06 真机验收：需提供真实 iPad 与 iOS/Android Telegram 设备后另行安排；在提供前保持 BLOCKED，不得以模拟结果充数。
5. B01/B02 闭环：B 的 75 桌导入实现落地后，用本阶段已对账的 fixture 做导入幂等与在用台保护复测。

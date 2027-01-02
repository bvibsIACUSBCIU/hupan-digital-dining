-- v102 订单号改版（Beta 定版口径）：全店唯一一条日流水，不分渠道。
-- 每营业日从 0001 开始唯一增长，三种渠道共用同一计数器；订单号 =
-- 渠道字母（T=堂食 / O=外卖 / P=自提）+ 4 位当日流水（例 T0001、O0002）；
-- 长 ID = HP-YYMMDD-<渠道字母><4位流水>（例 HP-270102-T0001）。
-- day_seq 存当日全局流水（整数），随订单落库；历史订单 day_seq 保持
-- NULL、不回填，展示回落旧短码（HP-XXXXXXXX）。
ALTER TABLE guest_orders ADD COLUMN day_seq INTEGER;
CREATE TABLE IF NOT EXISTS order_day_counters (
  day TEXT PRIMARY KEY,
  last_seq INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_guest_orders_day_seq ON guest_orders (service_day, day_seq);

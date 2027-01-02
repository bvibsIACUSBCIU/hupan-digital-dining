-- 网页账户（用户名+密码，2027-01-02）：凭据独立成表，密码只存 PBKDF2 加盐哈希。
-- 顾客身份复用 guest_accounts/guest_sessions（user_id='web:'||id），
-- 员工身份复用 staff_members/staff_sessions（user_id 同上），角色与权限矩阵不变。
-- 服务端 web-accounts.js 另有运行时幂等建表，未跑迁移的库也可安全运行。
CREATE TABLE IF NOT EXISTS web_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS web_accounts_created ON web_accounts(created_at);

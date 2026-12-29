-- v63: reservations record the guest's Telegram user id alongside the
-- existing telegram_name / telegram_username columns.
ALTER TABLE guest_reservations ADD COLUMN tg_user_id TEXT;

-- Plan 307: Pro billed monthly or yearly. Shape only. A purchase remembers what it sells, so a pending monthly checkout
-- isn't offered again to someone who chose yearly, and its payment must be for that product; a subscription remembers
-- its billing, so the $50 guard runs by month inside a yearly period and the admin can tell them apart. Rows from before
-- are monthly (claims) and unknown (subscriptions, read by their period's length). The Worker writes only 'month' or
-- 'year' (plan 267: no CHECK list).
ALTER TABLE claims ADD COLUMN interval TEXT;
ALTER TABLE subscriptions ADD COLUMN interval TEXT;

-- Everyone sets their own password: every sign-in account except the
-- super admin running this is marked "must set own password" and signed out.
-- At their next sign-in (with the shared password) the sign-in page stops
-- them and asks for a new password; saving it clears the mark
-- (fr-set-password Edge Function). Forgot password clears it too.
--
-- Redeploy fr-set-password with the updated code BEFORE running this, or the
-- mark will not clear and people will be asked again.
--
-- Change the email below if someone else runs it. Run whole.

-- 1. Mark everyone else.
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"must_set_password": true}'::jsonb
where lower(email) <> 'achintya.rao@thenudge.org';

-- 2. Sign them out. Their open tabs stop working within the hour, when the
--    current login expires (signed-out sessions cannot be renewed).
delete from auth.sessions
where user_id in (select id from auth.users where lower(email) <> 'achintya.rao@thenudge.org');

-- 3. Check: who is marked, and who has set their own password since.
select email,
       coalesce((raw_app_meta_data ->> 'must_set_password')::boolean, false) as must_set_password
from auth.users order by 2 desc, 1;

-- To mark one person again later (say after resetting their account):
-- update auth.users set raw_app_meta_data = raw_app_meta_data || '{"must_set_password": true}'::jsonb
-- where lower(email) = 'person@thenudge.org';

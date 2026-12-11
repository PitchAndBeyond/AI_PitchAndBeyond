-- Email outbox: no public access, duplicate prevention, claim locking, retry backoff, permanent failure.
\set ON_ERROR_STOP 1

-- E1 enqueue is idempotent per dedupe_key
do $$ begin
  assert enqueue_email('waitlist:1','a@test.dev','waitlist_confirmation','{"name":"A"}'), 'E1a first enqueue';
  assert not enqueue_email('waitlist:1','a@test.dev','waitlist_confirmation','{"name":"A"}'), 'E1b duplicate enqueue';
  assert (select count(*) from email_outbox where dedupe_key='waitlist:1')=1, 'E1c one row';
  begin perform enqueue_email('x:1','a@test.dev','not_a_template');
        raise exception 'E1d bad template'; exception when check_violation then null; end;
end $$;

-- E2 anon and standard users: cannot read the outbox or call any outbox function
set role anon;
do $$ begin
  begin perform count(*) from email_outbox; raise exception 'E2a anon reads outbox';   -- no table access at all (migration 31)
        exception when insufficient_privilege then null; end;
  begin perform enqueue_email('spam:1','x@x.dev','waitlist_confirmation'); raise exception 'E2b anon enqueue';
        exception when insufficient_privilege then null; end;
  begin perform claim_emails(10); raise exception 'E2c anon claim'; exception when insufficient_privilege then null; end;
  begin insert into email_outbox(dedupe_key,to_email,template) values ('x','x@x.dev','waitlist_confirmation');
        raise exception 'E2d anon insert'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin
  assert (select count(*) from email_outbox)=0, 'E2e user reads outbox';
  begin perform mark_email_sent((select gen_random_uuid()),'x'); raise exception 'E2f user mark sent';
        exception when insufficient_privilege then null; end;
end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
-- wrong-city manager cannot read it either (outbox is admin-only)
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000014';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin assert (select count(*) from email_outbox)=0, 'E2g city manager reads outbox'; end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
set request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp","timestamp":1}]}';
do $$ begin assert (select count(*) from email_outbox)=1, 'E2h admin reads delivery log'; end $$;
reset role; reset request.jwt.claim.sub; reset request.jwt.claims;

-- E3 claim takes due rows once; a second claim gets nothing
do $$ declare c int; begin
  select count(*) into c from claim_emails(10);
  assert c = 1, 'E3a claimed one';
  select count(*) into c from claim_emails(10);
  assert c = 0, 'E3b no double claim';
  assert (select status from email_outbox where dedupe_key='waitlist:1')='sending', 'E3c marked sending';
end $$;

-- E4 transient failure → back to pending with backoff; sent rows are never claimed again
do $$ declare i uuid := (select id from email_outbox where dedupe_key='waitlist:1'); c int; begin
  perform mark_email_failed(i, 'HTTP 500');
  assert (select status from email_outbox where id=i)='pending', 'E4a retry pending';
  assert (select next_attempt_at from email_outbox where id=i) > now(), 'E4b backoff in future';
  select count(*) into c from claim_emails(10);
  assert c = 0, 'E4c not claimed before backoff';
  update email_outbox set next_attempt_at = now() - interval '1 second' where id=i;
  select count(*) into c from claim_emails(10);
  assert c = 1, 'E4d claimed after backoff';
  perform mark_email_sent(i, 're_123');
  assert (select status from email_outbox where id=i)='sent', 'E4e sent';
  perform mark_email_failed(i, 'late failure');   -- must not resurrect a sent email
  assert (select status from email_outbox where id=i)='sent', 'E4f sent stays sent';
  update email_outbox set next_attempt_at = now() - interval '1 hour' where id=i;
  select count(*) into c from claim_emails(10);
  assert c = 0, 'E4g sent never re-claimed';
end $$;

-- E5 permanent failure stops immediately; max attempts stops retries
do $$ declare i uuid; c int; begin
  perform enqueue_email('perm:1','bad@test.dev','waitlist_confirmation');
  i := (select id from email_outbox where dedupe_key='perm:1');
  perform claim_emails(10);
  perform mark_email_failed(i, 'invalid address', true);
  assert (select status from email_outbox where id=i)='failed', 'E5a permanent failure';

  perform enqueue_email('max:1','m@test.dev','waitlist_confirmation');
  i := (select id from email_outbox where dedupe_key='max:1');
  update email_outbox set max_attempts = 2 where id=i;
  perform claim_emails(10); perform mark_email_failed(i, 'e1');
  update email_outbox set next_attempt_at = now() where id=i;
  perform claim_emails(10); perform mark_email_failed(i, 'e2');
  assert (select status from email_outbox where id=i)='failed', 'E5b failed after max attempts';
  select count(*) into c from claim_emails(10);
  assert c = 0, 'E5c exhausted not claimed';
end $$;

-- E6 crashed worker: stale 'sending' row is reclaimed after 10 minutes
do $$ declare i uuid; c int; begin
  perform enqueue_email('stale:1','s@test.dev','waitlist_confirmation');
  i := (select id from email_outbox where dedupe_key='stale:1');
  perform claim_emails(10);
  select count(*) into c from claim_emails(10); assert c = 0, 'E6a fresh lock respected';
  update email_outbox set locked_at = now() - interval '11 minutes' where id=i;
  select count(*) into c from claim_emails(10); assert c = 1, 'E6b stale lock reclaimed';
end $$;
select 'ALL EMAIL OUTBOX TESTS PASSED' as result;

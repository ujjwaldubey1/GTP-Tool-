CREATE TRIGGER `events_no_update` BEFORE UPDATE ON `events`
BEGIN
  SELECT RAISE(ABORT, 'events are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `events_no_delete` BEFORE DELETE ON `events`
BEGIN
  SELECT RAISE(ABORT, 'events are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `accounts_block_suppressed` BEFORE INSERT ON `accounts`
WHEN EXISTS (
  SELECT 1 FROM `suppression` s
  WHERE s.`type` = 'domain'
    AND (NEW.`domain` = s.`value` OR substr(NEW.`domain`, -length(s.`value`) - 1) = '.' || s.`value`)
)
BEGIN
  SELECT RAISE(ABORT, 'account domain is suppressed');
END;
--> statement-breakpoint
CREATE TRIGGER `people_block_suppressed` BEFORE INSERT ON `people`
WHEN EXISTS (
  SELECT 1 FROM `suppression` s JOIN `accounts` a ON a.`id` = NEW.`account_id`
  WHERE (s.`type` = 'email' AND s.`value` = NEW.`email`)
     OR (s.`type` = 'domain' AND (
          a.`domain` = s.`value`
          OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`
          OR (NEW.`email` IS NOT NULL AND (
            substr(NEW.`email`, instr(NEW.`email`, '@') + 1) = s.`value`
            OR substr(NEW.`email`, -length(s.`value`) - 1) = '.' || s.`value`
          ))
        ))
)
BEGIN
  SELECT RAISE(ABORT, 'person is suppressed');
END;
--> statement-breakpoint
CREATE TRIGGER `signals_block_suppressed` BEFORE INSERT ON `signals`
WHEN EXISTS (
  SELECT 1 FROM `suppression` s JOIN `accounts` a ON a.`id` = NEW.`account_id`
  WHERE s.`type` = 'domain'
    AND (a.`domain` = s.`value` OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`)
)
BEGIN
  SELECT RAISE(ABORT, 'account domain is suppressed');
END;
--> statement-breakpoint
CREATE TRIGGER `opportunities_guard_insert` BEFORE INSERT ON `outreach_opportunities`
BEGIN
  SELECT RAISE(ABORT, 'person and signal belong to different accounts')
  WHERE (SELECT `account_id` FROM `people` WHERE `id` = NEW.`person_id`)
     <> (SELECT `account_id` FROM `signals` WHERE `id` = NEW.`signal_id`);

  SELECT RAISE(ABORT, 'opportunity is suppressed')
  WHERE EXISTS (
    SELECT 1 FROM `people` p
    JOIN `accounts` a ON a.`id` = p.`account_id`
    JOIN `suppression` s ON (
      (s.`type` = 'email' AND s.`value` = p.`email`)
      OR (s.`type` = 'domain' AND (
        a.`domain` = s.`value`
        OR substr(a.`domain`, -length(s.`value`) - 1) = '.' || s.`value`
        OR (p.`email` IS NOT NULL AND (
          substr(p.`email`, instr(p.`email`, '@') + 1) = s.`value`
          OR substr(p.`email`, -length(s.`value`) - 1) = '.' || s.`value`
        ))
      ))
    )
    WHERE p.`id` = NEW.`person_id`
  );

  SELECT RAISE(ABORT, 'only verified valid emails can be queued')
  WHERE NEW.`status` = 'queued'
    AND (SELECT `email_verification_status` FROM `people` WHERE `id` = NEW.`person_id`) <> 'valid';
END;
--> statement-breakpoint
CREATE TRIGGER `opportunities_guard_update` BEFORE UPDATE ON `outreach_opportunities`
BEGIN
  SELECT RAISE(ABORT, 'opportunity dedupe key is immutable')
  WHERE NEW.`person_id` <> OLD.`person_id` OR NEW.`signal_id` <> OLD.`signal_id` OR NEW.`source_url` <> OLD.`source_url`;

  SELECT RAISE(ABORT, 'only verified valid emails can be queued')
  WHERE NEW.`status` = 'queued'
    AND (SELECT `email_verification_status` FROM `people` WHERE `id` = NEW.`person_id`) <> 'valid';
END;

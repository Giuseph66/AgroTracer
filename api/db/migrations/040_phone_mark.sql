-- Vaga de celular é da pessoa que já entrou por um (Doc 26 §4). Sem marca
-- própria, ela se perdia quando o aparelho compartilhado passava para outra.
ALTER TABLE core.app_user ADD COLUMN IF NOT EXISTS phone_at timestamptz;

UPDATE core.app_user u SET phone_at = entry.at
  FROM (SELECT who, min(at) AS at
          FROM (SELECT user_id AS who, used_at AS at FROM core.pairing_code WHERE used_at IS NOT NULL
                UNION ALL
                SELECT a.actor_id, a.at FROM core.audit_log a WHERE a.action = 'DEVICE_ENTERED'
                UNION ALL
                SELECT d.assigned_user_id, d.enrolled_at FROM core.device d
                 WHERE d.kind = 'MOBILE' AND d.assigned_user_id IS NOT NULL
                UNION ALL
                SELECT e.actor_id, e.received_at FROM core.event e
                  JOIN core.device d ON d.id = e.device_id AND d.kind = 'MOBILE') seen
         GROUP BY who) entry
 WHERE u.id = entry.who AND u.phone_at IS NULL;

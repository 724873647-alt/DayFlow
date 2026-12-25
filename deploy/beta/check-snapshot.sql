-- DayFlow 20.9 / V13. Run this same SELECT on the original and the isolated copy.
-- Compare the entire result locally. No credentials, account names or task text in the output.
WITH accounts AS (
  SELECT 'df_user_' || replace(id::text, '-', '') AS space,
         encode(sha256(convert_to(username, 'UTF8')), 'hex') AS identity_tag
  FROM df_cloud.accounts
), spaces AS (
  SELECT nspname AS space, oid AS namespace_id
  FROM pg_catalog.pg_namespace WHERE nspname ~ '^df_user_[0-9a-f]{32}$'
), expected(tab) AS (
  VALUES ('dayflow_schema_migrations'), ('categories'), ('tags'), ('task_series'),
         ('personal_projects'), ('tasks'), ('task_tags'), ('project_tags'),
         ('task_completion_history'), ('project_action_requests'), ('flexible_goals'),
         ('flexible_goal_tags'), ('flexible_goal_versions'), ('flexible_goal_progress'),
         ('flexible_goal_events'), ('capacity_preferences'), ('notification_settings'),
         ('time_preferences'), ('daily_schedules'), ('plans'), ('reflections')
), inventory AS MATERIALIZED (
  -- Only fixed table names and UUID-derived schema names are used as quoted identifiers.
  -- Hash each row before aggregation, keeping duplicates and ignoring physical row order.
  SELECT a.space, a.identity_tag, e.tab, x.n, x.sig, x.revision
  FROM accounts a
  CROSS JOIN expected e
  LEFT JOIN spaces s ON s.space = a.space
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = s.namespace_id
    AND c.relname = e.tab AND c.relkind = 'r'
  LEFT JOIN LATERAL XMLTABLE('/table/row' PASSING
    CASE WHEN c.oid IS NOT NULL THEN pg_catalog.query_to_xml(format(
      $sql$
        SELECT count(*) AS n, %s AS revision,
               encode(sha256(convert_to(coalesce(string_agg(h, '' ORDER BY h COLLATE "C"), ''), 'UTF8')), 'hex') AS sig
        FROM (
          SELECT t.*, encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') AS h
          FROM %I.%I AS t
        ) AS rows_to_check
      $sql$,
      CASE WHEN e.tab = 'dayflow_schema_migrations' THEN 'max(version)' ELSE '0' END,
      a.space, e.tab), false, false, '') END
    COLUMNS n bigint, sig text, revision integer
  ) AS x ON true
)
SELECT current_database() AS database_name, region, origin,
       (SELECT count(*) FROM accounts) AS accounts,
       (SELECT count(*) FROM spaces) AS workspaces,
       CASE WHEN (SELECT count(*) FROM accounts) >= 2
              AND (SELECT count(*) FROM spaces) = (SELECT count(*) FROM accounts)
              AND bool_and(sig IS NOT NULL AND
                  (tab <> 'dayflow_schema_migrations' OR (n = 13 AND revision = 13)))
            THEN 'OK' ELSE 'CHECK' END AS inventory_status,
       sum(n) FILTER (WHERE tab = 'tasks') AS tasks_including_trash,
       sum(n) FILTER (WHERE tab = 'personal_projects') AS projects,
       sum(n) FILTER (WHERE tab = 'flexible_goals') AS goals,
       encode(sha256(convert_to(string_agg(space || identity_tag || tab || sig,
         '|' ORDER BY space COLLATE "C", tab COLLATE "C"), 'UTF8')), 'hex') AS data_check
FROM df_cloud.site LEFT JOIN inventory ON true
GROUP BY region, origin;

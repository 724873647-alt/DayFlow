import type { Migration } from "./migration-runner.js";

// Applied migrations are immutable. Append new versions for future changes.
export const migrations: readonly Migration[] = [
  { version: 1, name: 'auth-and-extensions', sql: `CREATE TABLE IF NOT EXISTS auth_sessions (token_hash text PRIMARY KEY, credential_version text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS auth_credential_state (id integer PRIMARY KEY CHECK(id=1), fingerprint text NOT NULL, generation text NOT NULL);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);
CREATE EXTENSION IF NOT EXISTS pgcrypto;` },
  { version: 2, name: 'tasks-and-projects', sql: `CREATE TABLE IF NOT EXISTS tasks (id uuid PRIMARY KEY, title text NOT NULL, due_date text, priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')), completed boolean NOT NULL DEFAULT false, category text NOT NULL DEFAULT '收件箱', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS estimated_minutes integer CHECK (estimated_minutes BETWEEN 1 AND 10080);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS planned_date text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS in_progress boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS capacity_preferences (id integer PRIMARY KEY CHECK (id=1), preferences jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS personal_projects (id uuid PRIMARY KEY, title text NOT NULL, goal text NOT NULL, target_date text, conversation jsonb NOT NULL DEFAULT '[]', sources jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES personal_projects(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS depends_on uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS wait_days integer NOT NULL DEFAULT 0 CHECK (wait_days BETWEEN 0 AND 365);` },
  { version: 3, name: 'flexible-goals', sql: `CREATE TABLE IF NOT EXISTS flexible_goals (
 id uuid PRIMARY KEY, title text NOT NULL, cycle text NOT NULL CHECK (cycle IN ('day','week','month')),
 target_count integer NOT NULL CHECK (target_count BETWEEN 1 AND 1000),
 repeat_goal boolean NOT NULL DEFAULT false, start_date date NOT NULL,
 priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
 estimated_minutes integer CHECK (estimated_minutes BETWEEN 1 AND 10080),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE flexible_goals ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;
ALTER TABLE flexible_goals ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS flexible_goal_progress (
 goal_id uuid NOT NULL REFERENCES flexible_goals(id) ON DELETE RESTRICT,
 period_start date NOT NULL, completed_count integer NOT NULL DEFAULT 0 CHECK (completed_count BETWEEN 0 AND 100000),
 PRIMARY KEY(goal_id,period_start)
);
CREATE INDEX IF NOT EXISTS tasks_project_id_idx ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tasks_due_date_idx ON tasks(due_date);` },
  { version: 4, name: 'plans-and-preferences', sql: `CREATE TABLE IF NOT EXISTS plans (id uuid PRIMARY KEY, title text NOT NULL, date text NOT NULL, notes text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS reflections (id uuid PRIMARY KEY, period text NOT NULL, date text NOT NULL, content text NOT NULL, metrics jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS time_preferences (id integer PRIMARY KEY CHECK (id=1), preferences jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS daily_schedules (date text PRIMARY KEY, schedule jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());` },
  { version: 5, name: 'task-lifecycle', sql: `ALTER TABLE tasks
 ADD COLUMN completed_at timestamptz,
 ADD COLUMN deleted_at timestamptz;` },
  { version: 6, name: 'task-categories-and-tags', sql: `
CREATE TABLE categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL,
 parent_id uuid REFERENCES categories(id) ON DELETE RESTRICT,
 legacy_name text UNIQUE,
 is_inbox boolean NOT NULL DEFAULT false,
 archived_at timestamptz
);
CREATE UNIQUE INDEX categories_root_name_idx ON categories(name) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX categories_child_name_idx ON categories(parent_id,name) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX categories_inbox_idx ON categories(is_inbox) WHERE is_inbox;
INSERT INTO categories(name,legacy_name,is_inbox)
 VALUES ('收件箱','收件箱',true),('工作','工作',false),('生活','生活',false);
INSERT INTO categories(name,parent_id,legacy_name)
 SELECT seed.name,c.id,seed.name FROM (VALUES
 ('工作','主业'),('工作','兼职'),('工作','创业与商业'),('工作','职业发展'),('工作','财务管理'),
 ('生活','家庭事务'),('生活','个人成长'),('生活','个人健康'),('生活','个人护理'),
 ('生活','学习与阅读'),('生活','社交关系'),('生活','家务管理'),('生活','休闲与旅行')
 ) AS seed(parent,name) JOIN categories c ON c.legacy_name=seed.parent;
INSERT INTO categories(name,legacy_name)
 SELECT DISTINCT category,category FROM tasks
 WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.legacy_name=tasks.category);
ALTER TABLE tasks ADD COLUMN category_id uuid REFERENCES categories(id) ON DELETE RESTRICT;
UPDATE tasks t SET category_id=c.id FROM categories c WHERE c.legacy_name=t.category;
ALTER TABLE tasks ALTER COLUMN category_id SET NOT NULL;
CREATE INDEX tasks_category_id_idx ON tasks(category_id);

CREATE TABLE tags (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL,
 archived_at timestamptz
);
CREATE UNIQUE INDEX tags_name_idx ON tags(lower(name));
INSERT INTO tags(name) VALUES
 ('自我成长'),('知识学习'),('技能提升'),('阅读'),('长期投资自己'),('主动收入'),
 ('时间换收入'),('被动收入建设'),('职业发展'),('个人健康'),('运动健身'),
 ('身体健康'),('心理健康'),('休息恢复'),('个人护理'),('皮肤护理'),('个人形象'),
 ('生活习惯'),('家庭责任'),('亲友关系'),('社交关系'),('旅行体验'),('休闲娱乐'),('兴趣爱好');
CREATE TABLE task_tags (
 task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
 tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
 PRIMARY KEY(task_id,tag_id)
);
CREATE INDEX task_tags_tag_id_idx ON task_tags(tag_id,task_id);

CREATE FUNCTION assign_task_category() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE selected categories%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id
    AND NEW.category IS NOT DISTINCT FROM OLD.category THEN
  RETURN NEW;
 END IF;
 PERFORM pg_advisory_xact_lock(628031,6);
 IF NEW.category_id IS NULL OR
    (TG_OP='UPDATE' AND NEW.category_id=OLD.category_id AND NEW.category IS DISTINCT FROM OLD.category) THEN
  SELECT * INTO selected FROM categories
   WHERE legacy_name=NEW.category OR (parent_id IS NULL AND name=NEW.category)
   ORDER BY (legacy_name IS NOT DISTINCT FROM NEW.category) DESC LIMIT 1;
  IF NOT FOUND THEN
   INSERT INTO categories(name,legacy_name) VALUES(NEW.category,NEW.category) RETURNING * INTO selected;
  ELSIF selected.archived_at IS NOT NULL THEN
   RAISE EXCEPTION 'Category is archived' USING ERRCODE='DF001';
  END IF;
  NEW.category_id=selected.id;
 ELSE
  SELECT * INTO selected FROM categories WHERE id=NEW.category_id AND archived_at IS NULL;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Category does not exist or is archived' USING ERRCODE='DF001';
  END IF;
  NEW.category=selected.name;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER tasks_assign_category BEFORE INSERT OR UPDATE OF category,category_id ON tasks
 FOR EACH ROW EXECUTE FUNCTION assign_task_category();
` },
  { version: 7, name: 'project-lifecycle-and-tag-recommendations', sql: `
ALTER TABLE tags ADD COLUMN recommended boolean NOT NULL DEFAULT false;
INSERT INTO tags(name,recommended) VALUES
 ('知识输入',true),('知识输出',true),('出卖时间赚钱',true),('技能提升',true),('兴趣',true),('副业',true)
 ON CONFLICT (lower(name)) DO UPDATE SET recommended=true;

ALTER TABLE personal_projects
 ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed')),
 ADD COLUMN updated_at timestamptz,
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN deleted_at timestamptz,
 ADD COLUMN category_id uuid REFERENCES categories(id) ON DELETE RESTRICT;
UPDATE personal_projects SET updated_at=created_at,
 category_id=(SELECT id FROM categories WHERE is_inbox);
ALTER TABLE personal_projects ALTER COLUMN updated_at SET NOT NULL,
 ALTER COLUMN updated_at SET DEFAULT now(), ALTER COLUMN category_id SET NOT NULL;
CREATE TABLE project_tags (
 project_id uuid NOT NULL REFERENCES personal_projects(id) ON DELETE RESTRICT,
 tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
 PRIMARY KEY(project_id,tag_id)
);
` },
  { version: 8, name: 'simplified-taxonomy-and-goal-history', sql: `
ALTER TABLE categories ADD COLUMN hidden boolean NOT NULL DEFAULT false;
ALTER TABLE tags ADD COLUMN hidden boolean NOT NULL DEFAULT false;
UPDATE categories SET hidden=true WHERE is_inbox OR legacy_name IN (
 '主业','兼职','创业与商业','职业发展','财务管理','家庭事务','个人成长','个人健康','个人护理',
 '学习与阅读','社交关系','家务管理','休闲与旅行'
) AND parent_id IS NOT NULL;
ALTER TABLE tasks ADD COLUMN previous_category_id uuid REFERENCES categories(id) ON DELETE RESTRICT;
ALTER TABLE personal_projects ADD COLUMN previous_category_id uuid REFERENCES categories(id) ON DELETE RESTRICT;
ALTER TABLE tasks DISABLE TRIGGER tasks_assign_category;
UPDATE tasks t SET previous_category_id=c.id,category_id=c.parent_id
 FROM categories c WHERE t.category_id=c.id AND c.hidden AND c.parent_id IS NOT NULL;
ALTER TABLE tasks ENABLE TRIGGER tasks_assign_category;
UPDATE personal_projects p SET previous_category_id=c.id,category_id=c.parent_id
 FROM categories c WHERE p.category_id=c.id AND c.hidden AND c.parent_id IS NOT NULL;
UPDATE categories c SET parent_id=NULL,name=CASE WHEN EXISTS (
 SELECT 1 FROM categories other WHERE other.id<>c.id AND other.name=c.name AND NOT other.hidden
) OR EXISTS (SELECT 1 FROM categories other WHERE other.id<>c.id AND other.name=c.name AND other.parent_id IS NULL)
 THEN c.name||' ('||c.id::text||')' ELSE c.name END WHERE c.parent_id IS NOT NULL AND NOT c.hidden;
UPDATE tags SET hidden=true,archived_at=COALESCE(archived_at,now()) WHERE NOT recommended AND name IN (
 '自我成长','知识学习','阅读','长期投资自己','主动收入','时间换收入','被动收入建设','职业发展','个人健康',
 '运动健身','身体健康','心理健康','休息恢复','个人护理','皮肤护理','个人形象','生活习惯','家庭责任',
 '亲友关系','社交关系','旅行体验','休闲娱乐','兴趣爱好'
);
DROP INDEX tags_name_idx;
CREATE UNIQUE INDEX tags_name_idx ON tags(lower(name)) WHERE NOT hidden;
UPDATE personal_projects SET status=CASE WHEN status='active' THEN 'paused' ELSE status END WHERE archived_at IS NOT NULL;
ALTER TABLE tasks ADD COLUMN deleted_with_project boolean NOT NULL DEFAULT false;
CREATE TABLE project_action_requests (
 project_id uuid NOT NULL REFERENCES personal_projects(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 PRIMARY KEY(project_id,request_id)
);
CREATE OR REPLACE FUNCTION assign_task_category() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE selected categories%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id
    AND NEW.category IS NOT DISTINCT FROM OLD.category THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(628031,6);
 IF NEW.category_id IS NULL OR
    (TG_OP='UPDATE' AND NEW.category_id=OLD.category_id AND NEW.category IS DISTINCT FROM OLD.category) THEN
  SELECT * INTO selected FROM categories
   WHERE legacy_name=NEW.category OR (parent_id IS NULL AND name=NEW.category)
   ORDER BY (legacy_name IS NOT DISTINCT FROM NEW.category) DESC LIMIT 1;
  IF NOT FOUND THEN
   INSERT INTO categories(name,legacy_name) VALUES(NEW.category,NEW.category) RETURNING * INTO selected;
  ELSIF selected.hidden AND NOT selected.is_inbox THEN
   SELECT * INTO selected FROM categories WHERE id=selected.parent_id;
  END IF;
 ELSE
  SELECT * INTO selected FROM categories WHERE id=NEW.category_id AND (NOT hidden OR is_inbox);
 END IF;
 IF selected.id IS NULL OR selected.archived_at IS NOT NULL THEN
  RAISE EXCEPTION 'Category does not exist or is archived' USING ERRCODE='DF001';
 END IF;
 NEW.category_id=selected.id;
 NEW.category=selected.name;
 RETURN NEW;
END;
$$;

ALTER TABLE flexible_goals
 ADD COLUMN time_zone text NOT NULL DEFAULT 'UTC',
 ADD COLUMN category_id uuid REFERENCES categories(id) ON DELETE RESTRICT;
CREATE TABLE flexible_goal_tags (
 goal_id uuid NOT NULL REFERENCES flexible_goals(id) ON DELETE RESTRICT,
 tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
 PRIMARY KEY(goal_id,tag_id)
);
CREATE TABLE flexible_goal_versions (
 goal_id uuid NOT NULL REFERENCES flexible_goals(id) ON DELETE RESTRICT,
 effective_date date NOT NULL,
 cycle text NOT NULL CHECK (cycle IN ('day','week','month')),
 target_count integer NOT NULL CHECK (target_count BETWEEN 1 AND 1000),
 repeat_goal boolean NOT NULL,
 estimated_minutes integer CHECK (estimated_minutes BETWEEN 1 AND 10080),
 PRIMARY KEY(goal_id,effective_date)
);
INSERT INTO flexible_goal_versions(goal_id,effective_date,cycle,target_count,repeat_goal,estimated_minutes)
 SELECT id,start_date,cycle,target_count,repeat_goal,estimated_minutes FROM flexible_goals;
ALTER TABLE flexible_goal_progress ADD COLUMN version_date date;
ALTER TABLE flexible_goal_progress ADD FOREIGN KEY(goal_id,version_date)
 REFERENCES flexible_goal_versions(goal_id,effective_date) ON DELETE RESTRICT;
CREATE TABLE flexible_goal_events (
 goal_id uuid NOT NULL REFERENCES flexible_goals(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 period_start date NOT NULL,
 delta integer NOT NULL CHECK (delta IN (-1,1)),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(goal_id,request_id)
);
CREATE FUNCTION goal_period_start(value date, cycle text) RETURNS date
 LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT CASE cycle WHEN 'day' THEN value WHEN 'week' THEN date_trunc('week',value::timestamp)::date
 ELSE date_trunc('month',value::timestamp)::date END
 $$;
` },
  { version: 9, name: "task_actual_duration", sql: `
ALTER TABLE tasks ADD COLUMN actual_minutes integer CHECK (actual_minutes BETWEEN 0 AND 10080);
CREATE INDEX tasks_completed_at_idx ON tasks(completed_at) WHERE deleted_at IS NULL AND completed AND completed_at IS NOT NULL;
` },
  { version: 10, name: "task_completion_history", sql: `
CREATE TABLE task_completion_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
 completed_at timestamptz NOT NULL,
 revoked_at timestamptz,
 actual_minutes integer CHECK (actual_minutes BETWEEN 0 AND 10080),
 CHECK (revoked_at IS NULL OR revoked_at >= completed_at)
);
CREATE UNIQUE INDEX task_completion_history_active_idx ON task_completion_history(task_id) WHERE revoked_at IS NULL;
CREATE INDEX task_completion_history_date_idx ON task_completion_history(completed_at);
INSERT INTO task_completion_history(task_id,completed_at,actual_minutes)
 SELECT id,completed_at,actual_minutes FROM tasks WHERE completed AND completed_at IS NOT NULL;
CREATE FUNCTION record_task_completion_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF OLD.completed AND (NOT NEW.completed OR NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
   UPDATE task_completion_history SET revoked_at=GREATEST(clock_timestamp(),completed_at)
    WHERE task_id=NEW.id AND revoked_at IS NULL;
  END IF;
 END IF;
 IF NEW.completed AND NEW.completed_at IS NOT NULL THEN
  INSERT INTO task_completion_history(task_id,completed_at,actual_minutes)
   VALUES(NEW.id,NEW.completed_at,NEW.actual_minutes)
   ON CONFLICT (task_id) WHERE revoked_at IS NULL DO UPDATE SET actual_minutes=EXCLUDED.actual_minutes;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER task_completion_history_trigger AFTER INSERT OR UPDATE OF completed,completed_at,actual_minutes ON tasks
 FOR EACH ROW EXECUTE FUNCTION record_task_completion_history();
` },
  { version: 11, name: "project_and_goal_achievements", sql: `
ALTER TABLE personal_projects ADD COLUMN completion_celebrated boolean NOT NULL DEFAULT false;
UPDATE personal_projects SET completion_celebrated=true WHERE status='completed';
ALTER TABLE flexible_goal_progress DROP CONSTRAINT flexible_goal_progress_completed_count_check,
 ALTER COLUMN completed_count TYPE bigint,
 ADD CONSTRAINT flexible_goal_progress_completed_count_check CHECK (completed_count >= 0),
 ADD COLUMN achieved boolean NOT NULL DEFAULT false;
WITH event_totals AS (
 SELECT goal_id,period_start,
  sum(delta) OVER (PARTITION BY goal_id,period_start ORDER BY recorded_at,request_id
    ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS subsequent_change
 FROM flexible_goal_events
)
UPDATE flexible_goal_progress p SET achieved=true
 FROM flexible_goal_versions v
 WHERE v.goal_id=p.goal_id AND v.effective_date=p.version_date
 AND (p.completed_count>=v.target_count OR EXISTS (
  SELECT 1 FROM event_totals e WHERE e.goal_id=p.goal_id AND e.period_start=p.period_start
   AND p.completed_count-COALESCE(e.subsequent_change,0)>=v.target_count
 ));
` },
  { version: 12, name: "workspace_settings_and_project_completion", sql: `
CREATE TABLE notification_settings (
 singleton boolean PRIMARY KEY CHECK (singleton),
 preferences jsonb NOT NULL
);
ALTER TABLE personal_projects ADD COLUMN completed_at timestamptz;
CREATE FUNCTION record_project_completed_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status <> 'completed' THEN
  NEW.completed_at=NULL;
 ELSIF TG_OP='INSERT' THEN
  NEW.completed_at=clock_timestamp();
 ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
  NEW.completed_at=clock_timestamp();
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER project_completed_at_trigger BEFORE INSERT OR UPDATE OF status ON personal_projects
 FOR EACH ROW EXECUTE FUNCTION record_project_completed_at();
CREATE INDEX flexible_goal_events_period_idx ON flexible_goal_events(goal_id,period_start,recorded_at DESC);
` },
  { version: 13, name: "finite_task_series", sql: `
CREATE TABLE task_series (
 id uuid PRIMARY KEY,
 definition jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 stopped_at timestamptz
);
ALTER TABLE tasks ADD COLUMN series_id uuid REFERENCES task_series(id) ON DELETE RESTRICT,
 ADD COLUMN series_date text,
 ADD CONSTRAINT tasks_series_pair CHECK ((series_id IS NULL) = (series_date IS NULL)),
 ADD CONSTRAINT tasks_series_occurrence UNIQUE(series_id,series_date);
` },
];

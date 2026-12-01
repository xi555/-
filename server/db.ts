import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Pool, PoolClient } from 'pg';
import type { Database as SqlJsDatabase } from 'sql.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function getDataDir(): string {
  return process.env.ITQAN_DATA_DIR
    ? path.resolve(process.env.ITQAN_DATA_DIR)
    : path.resolve(ROOT_DIR, 'data');
}

const PLACEHOLDER_PG_HOSTS = new Set(['base', 'host', 'hostname', 'your-host', 'example.com', 'db-host']);

export function isValidPostgresUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^postgres(ql)?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = (parsed.hostname || '').trim().toLowerCase();
    if (!host || PLACEHOLDER_PG_HOSTS.has(host)) return false;
    return true;
  } catch {
    return false;
  }
}

let loggedInvalidPgWarning = false;

export function getExternalPostgresUrl(): string {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL_NON_POOLING,
  ];
  for (const candidate of candidates) {
    const val = (candidate || '').trim();
    if (!val) continue;
    if (isValidPostgresUrl(val)) {
      return val;
    }
    if (!loggedInvalidPgWarning) {
      loggedInvalidPgWarning = true;
      console.warn('[ITQAN DB] Ignoring invalid or placeholder PostgreSQL URL in environment variables.');
    }
  }
  return '';
}

export function isVercelRuntime(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

export interface ItqanDb {
  dialect: 'postgres' | 'sqlite';
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  runSql(sql: string, params?: unknown[]): Promise<void>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: ItqanDb) => Promise<T>): Promise<T>;
  persistNow(): Promise<void>;
}

/**
 * Translates SQLite-compatible `?` placeholders and `INSERT OR IGNORE` statements
 * into PostgreSQL-compatible `$1, $2, ...` placeholders and `ON CONFLICT DO NOTHING`.
 */
function adaptSqlForPostgres(sql: string): string {
  let out = sql;
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(out)) {
    out = out.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
    if (!/\bON\s+CONFLICT\b/i.test(out)) {
      out = `${out.trim().replace(/;$/, '')} ON CONFLICT DO NOTHING`;
    }
  }

  let paramIndex = 0;
  let result = '';
  let inSingleQuote = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (ch === "'") {
      if (inSingleQuote && out[i + 1] === "'") {
        result += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      result += ch;
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      paramIndex += 1;
      result += `$${paramIndex}`;
    } else {
      result += ch;
    }
  }
  return result;
}

function shouldUsePostgresSsl(connectionString: string): boolean | { rejectUnauthorized: false } {
  const lower = connectionString.toLowerCase();
  if (
    lower.includes('sslmode=disable') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1')
  ) {
    return false;
  }
  return { rejectUnauthorized: false };
}

const CORE_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS system_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS centers (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    governorate TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    director_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    founded_at TEXT NOT NULL DEFAULT '',
    supervising_body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'نشط',
    notes TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS permissions (
    key TEXT PRIMARY KEY,
    label_ar TEXT NOT NULL,
    category TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    national_id TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    center_id TEXT,
    phone TEXT NOT NULL DEFAULT '',
    birth_date TEXT NOT NULL DEFAULT '',
    job_title TEXT NOT NULL DEFAULT '',
    hire_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'نشط',
    password_hash TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    linked_entity_id TEXT,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    webauthn_credential_id TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS user_permissions (
    user_id TEXT NOT NULL,
    permission_key TEXT NOT NULL,
    PRIMARY KEY (user_id, permission_key)
  );

  CREATE TABLE IF NOT EXISTS guardians (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    relation TEXT NOT NULL DEFAULT 'ولي أمر',
    address TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS teachers (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    national_id TEXT NOT NULL UNIQUE,
    birth_date TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    qiraat_courses TEXT NOT NULL DEFAULT '',
    academic_qualification TEXT NOT NULL DEFAULT '',
    ijazat TEXT NOT NULL DEFAULT '',
    memorization_amount TEXT NOT NULL DEFAULT '',
    experience_years INTEGER NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL DEFAULT '',
    training_courses TEXT NOT NULL DEFAULT '',
    employment_status TEXT NOT NULL DEFAULT 'نشط',
    notes TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS teacher_qualifications (
    id TEXT PRIMARY KEY,
    teacher_id TEXT NOT NULL,
    title TEXT NOT NULL,
    issuer TEXT NOT NULL DEFAULT '',
    year TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS circles (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    center_id TEXT NOT NULL,
    teacher_id TEXT,
    substitute_teacher_id TEXT,
    age_group TEXT NOT NULL DEFAULT '',
    quran_level TEXT NOT NULL DEFAULT '',
    work_days TEXT NOT NULL DEFAULT '[]',
    start_time TEXT NOT NULL DEFAULT '16:00',
    end_time TEXT NOT NULL DEFAULT '18:00',
    location TEXT NOT NULL DEFAULT '',
    max_capacity INTEGER NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'نشطة',
    plan_summary TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    national_id TEXT NOT NULL UNIQUE,
    birth_date TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    teacher_id TEXT,
    circle_id TEXT,
    photo_url TEXT DEFAULT '',
    guardian_name TEXT NOT NULL DEFAULT '',
    guardian_phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    school_grade TEXT NOT NULL DEFAULT '',
    enrolled_at TEXT NOT NULL DEFAULT '',
    previous_memorization TEXT NOT NULL DEFAULT '',
    tajweed_level TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'منتظم',
    notes TEXT NOT NULL DEFAULT '',
    transfer_history TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS circle_memberships (
    id TEXT PRIMARY KEY,
    circle_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    joined_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS attendance_sessions (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    circle_id TEXT NOT NULL,
    date TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    notes TEXT DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE(circle_id, date)
  );

  CREATE TABLE IF NOT EXISTS attendance_records (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    center_id TEXT NOT NULL,
    circle_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE(session_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS quran_surahs (
    number INTEGER PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT NOT NULL,
    ayah_count INTEGER NOT NULL,
    juz_start INTEGER NOT NULL,
    juz_end INTEGER NOT NULL,
    revelation_type TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS quran_ayahs (
    id TEXT PRIMARY KEY,
    surah_number INTEGER NOT NULL,
    ayah_number INTEGER NOT NULL,
    juz_number INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS recitations (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    circle_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    date TEXT NOT NULL,
    surah_number INTEGER NOT NULL,
    from_ayah INTEGER NOT NULL,
    to_ayah INTEGER NOT NULL,
    type TEXT NOT NULL,
    mem_errors INTEGER NOT NULL DEFAULT 0,
    tajweed_errors INTEGER NOT NULL DEFAULT 0,
    prompts_count INTEGER NOT NULL DEFAULT 0,
    mem_score DOUBLE PRECISION NOT NULL DEFAULT 100,
    tajweed_score DOUBLE PRECISION NOT NULL DEFAULT 100,
    rating TEXT NOT NULL,
    pages_count DOUBLE PRECISION NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    next_homework TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS memorization_records (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    surah_number INTEGER NOT NULL,
    from_ayah INTEGER NOT NULL,
    to_ayah INTEGER NOT NULL,
    recorded_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_records (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    surah_number INTEGER NOT NULL,
    from_ayah INTEGER NOT NULL,
    to_ayah INTEGER NOT NULL,
    review_kind TEXT NOT NULL,
    recorded_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS memorization_plans (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    name TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    target_amount TEXT NOT NULL DEFAULT '',
    daily_mem TEXT NOT NULL DEFAULT '',
    daily_review TEXT NOT NULL DEFAULT '',
    weekly_goal TEXT NOT NULL DEFAULT '',
    monthly_goal TEXT NOT NULL DEFAULT '',
    recitation_days TEXT NOT NULL DEFAULT '[]',
    progress_percent DOUBLE PRECISION NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'نشطة',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    circle_id TEXT,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    syllabus TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    examiner_name TEXT NOT NULL DEFAULT '',
    total_score DOUBLE PRECISION NOT NULL DEFAULT 100,
    passing_score DOUBLE PRECISION NOT NULL DEFAULT 60,
    status TEXT NOT NULL DEFAULT 'مجدول',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS exam_components (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL,
    name TEXT NOT NULL,
    max_score DOUBLE PRECISION NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exam_participants (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL,
    student_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS exam_results (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL,
    center_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    mem_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    tajweed_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    performance_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    total_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    percentage DOUBLE PRECISION NOT NULL DEFAULT 0,
    grade TEXT NOT NULL DEFAULT '',
    passed INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'مسودة',
    examiner_notes TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE(exam_id, student_id)
  );

  CREATE TABLE IF NOT EXISTS grading_scales (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    min_score DOUBLE PRECISION NOT NULL,
    max_score DOUBLE PRECISION NOT NULL,
    label TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS certificate_templates (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    style_key TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS certificates (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    student_id TEXT,
    exam_id TEXT,
    serial_number TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    template_id TEXT NOT NULL,
    recipient_name TEXT NOT NULL,
    center_name TEXT NOT NULL,
    title TEXT NOT NULL,
    body_text TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    score TEXT DEFAULT '',
    grade TEXT DEFAULT '',
    issue_date TEXT NOT NULL,
    teacher_name TEXT NOT NULL DEFAULT '',
    examiner_name TEXT NOT NULL DEFAULT '',
    director_name TEXT NOT NULL DEFAULT '',
    include_stamp INTEGER NOT NULL DEFAULT 1,
    course_or_competition TEXT NOT NULL DEFAULT '',
    style_config TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    assignee_name TEXT NOT NULL DEFAULT '',
    assigned_at TEXT NOT NULL,
    due_date TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'متوسطة',
    progress INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'جديدة',
    follow_up_notes TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    attendees TEXT NOT NULL DEFAULT '',
    absentees TEXT NOT NULL DEFAULT '',
    agenda TEXT NOT NULL DEFAULT '',
    minutes TEXT NOT NULL DEFAULT '',
    decisions TEXT NOT NULL DEFAULT '',
    recommendations TEXT NOT NULL DEFAULT '',
    responsible TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    center_id TEXT,
    decision_number TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    issuing_authority TEXT NOT NULL DEFAULT '',
    target_audience TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    execution_status TEXT NOT NULL DEFAULT 'قيد التنفيذ',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS supervisory_visits (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    supervisor_name TEXT NOT NULL,
    circle_id TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    date TEXT NOT NULL,
    objectives TEXT NOT NULL DEFAULT '',
    strengths TEXT NOT NULL DEFAULT '',
    improvements TEXT NOT NULL DEFAULT '',
    pedagogical_notes TEXT NOT NULL DEFAULT '',
    recommendations TEXT NOT NULL DEFAULT '',
    follow_up_actions TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS admin_plans (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    title TEXT NOT NULL,
    period TEXT NOT NULL,
    objectives TEXT NOT NULL DEFAULT '',
    kpis TEXT NOT NULL DEFAULT '',
    responsibilities TEXT NOT NULL DEFAULT '',
    activities TEXT NOT NULL DEFAULT '',
    completion_percent DOUBLE PRECISION NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    trainer_name TEXT NOT NULL DEFAULT '',
    target_audience TEXT NOT NULL DEFAULT '',
    hours INTEGER NOT NULL DEFAULT 10,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'جارية',
    participants TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    center_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    date TEXT NOT NULL,
    target_audience TEXT NOT NULL DEFAULT '',
    participants_count INTEGER NOT NULL DEFAULT 0,
    supervising_team TEXT NOT NULL DEFAULT '',
    follow_up_owner TEXT NOT NULL DEFAULT '',
    objectives TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    pedagogical_notes TEXT NOT NULL DEFAULT '',
    outcomes TEXT NOT NULL DEFAULT '',
    recommendations TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    center_id TEXT,
    target_scope TEXT NOT NULL,
    target_id TEXT,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    read_by TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    center_id TEXT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    before_value TEXT DEFAULT '',
    after_value TEXT DEFAULT '',
    device_id TEXT NOT NULL DEFAULT 'web',
    sync_status TEXT NOT NULL DEFAULT 'متزامن',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS center_settings (
    center_id TEXT PRIMARY KEY,
    work_days TEXT NOT NULL DEFAULT '["السبت","الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس"]',
    default_start_time TEXT NOT NULL DEFAULT '16:00',
    default_end_time TEXT NOT NULL DEFAULT '18:00',
    absence_alert_threshold INTEGER NOT NULL DEFAULT 3,
    passing_score DOUBLE PRECISION NOT NULL DEFAULT 60,
    grading_scale TEXT NOT NULL DEFAULT '[]',
    default_certificate_template TEXT NOT NULL DEFAULT 'emerald_royal',
    report_header TEXT NOT NULL DEFAULT 'إتقان — إدارة مراكز تحفيظ القرآن الكريم',
    hijri_offset INTEGER NOT NULL DEFAULT 0,
    center_display_name TEXT NOT NULL DEFAULT '',
    director_name TEXT NOT NULL DEFAULT '',
    logo_data_url TEXT NOT NULL DEFAULT '',
    logo_deleted INTEGER NOT NULL DEFAULT 0,
    logo_position TEXT NOT NULL DEFAULT 'top-center',
    logo_size INTEGER NOT NULL DEFAULT 160,
    stamp_label TEXT NOT NULL DEFAULT 'ختم مركز العجمي القديم',
    signature_data_url TEXT NOT NULL DEFAULT '',
    certificate_templates TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS sync_applied_mutations (
    mutation_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`;

// ==================================================
// PostgreSQL Backend (External Persistent DB / Vercel)
// ==================================================
let pgPool: Pool | null = null;
let pgAdapterPromise: Promise<ItqanDb> | null = null;

function makePgDb(executor: Pool | PoolClient, poolRef: Pool): ItqanDb {
  const db: ItqanDb = {
    dialect: 'postgres',
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await executor.query(adaptSqlForPostgres(sql), params);
      return res.rows as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const rows = await db.queryAll<T>(sql, params);
      return rows.length > 0 ? rows[0] : null;
    },
    async runSql(sql: string, params: unknown[] = []): Promise<void> {
      await executor.query(adaptSqlForPostgres(sql), params);
    },
    async exec(sql: string): Promise<void> {
      await executor.query(sql);
    },
    async transaction<T>(fn: (tx: ItqanDb) => Promise<T>): Promise<T> {
      const client = await poolRef.connect();
      try {
        await client.query('BEGIN');
        const txDb = makePgDb(client, poolRef);
        const result = await fn(txDb);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async persistNow(): Promise<void> {
      // PostgreSQL commits are immediately durable
    },
  };
  return db;
}

async function initPostgresSchema(db: ItqanDb): Promise<void> {
  await db.exec(CORE_TABLES_DDL);
  await db.exec(`
    ALTER TABLE certificates ADD COLUMN IF NOT EXISTS course_or_competition TEXT NOT NULL DEFAULT '';
    ALTER TABLE certificates ADD COLUMN IF NOT EXISTS style_config TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE recitations ADD COLUMN IF NOT EXISTS pages_count DOUBLE PRECISION NOT NULL DEFAULT 0;

    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS center_display_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS director_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS logo_data_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS logo_deleted INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS logo_position TEXT NOT NULL DEFAULT 'top-center';
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS logo_size INTEGER NOT NULL DEFAULT 160;
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS stamp_label TEXT NOT NULL DEFAULT 'ختم مركز العجمي القديم';
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS signature_data_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE center_settings ADD COLUMN IF NOT EXISTS certificate_templates TEXT NOT NULL DEFAULT '[]';

    UPDATE center_settings
    SET center_display_name = 'مركز العجمي القديم لتعليم وتحفيظ القرآن الكريم والسنة النبوية'
    WHERE center_id = 'ctr-ajami' AND (center_display_name IS NULL OR center_display_name = '');

    INSERT INTO user_permissions (user_id, permission_key)
    SELECT id, 'manage_students' FROM users WHERE role = 'teacher' AND deleted = 0
    ON CONFLICT (user_id, permission_key) DO NOTHING;
  `);
}

async function getPostgresDb(connectionString: string): Promise<ItqanDb> {
  if (pgAdapterPromise) return pgAdapterPromise;
  pgAdapterPromise = (async () => {
    const { Pool: PgPool } = await import('pg');
    const pool = new PgPool({
      connectionString,
      ssl: shouldUsePostgresSsl(connectionString),
      max: isVercelRuntime() ? 5 : 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pgPool = pool;
    const db = makePgDb(pool, pool);
    await initPostgresSchema(db);
    return db;
  })().catch(async (err) => {
    const oldPool = pgPool;
    pgPool = null;
    pgAdapterPromise = null;
    if (oldPool) {
      await oldPool.end().catch(() => {});
    }
    throw err;
  });
  return pgAdapterPromise;
}

// ==================================================
// Local SQLite Backend (Local Dev / Non-Vercel Only)
// ==================================================
let sqliteInstance: SqlJsDatabase | null = null;
let sqliteAdapterPromise: Promise<ItqanDb> | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function tryLoadSqliteFile(
  SQL: Awaited<ReturnType<typeof import('sql.js')['default']>>,
  filePath: string
): SqlJsDatabase | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size === 0) return null;
    const fileBuffer = fs.readFileSync(filePath);
    const candidate = new SQL.Database(fileBuffer);
    candidate.exec('SELECT name FROM sqlite_master LIMIT 1');
    return candidate;
  } catch (err) {
    console.warn(`[ITQAN DB] Failed to open ${filePath}, attempting recovery:`, err);
    return null;
  }
}

function writeFileAtomicFsync(filePath: string, data: Buffer): void {
  const tmpPath = `${filePath}.tmp`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeSync(fd, data, 0, data.length, 0);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}

export function persistDbNow(): void {
  if (!sqliteInstance) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const dataDir = getDataDir();
  const dbPath = path.join(dataDir, 'itqan.sqlite');
  const bakPath = path.join(dataDir, 'itqan.sqlite.bak');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  let data: Uint8Array;
  try {
    data = sqliteInstance.export();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('busy or locked') || msg.includes('write transactions')) {
      schedulePersistDb();
      return;
    }
    throw err;
  }
  const buf = Buffer.from(data);
  writeFileAtomicFsync(dbPath, buf);
  writeFileAtomicFsync(bakPath, buf);
}

function schedulePersistDb(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistDbNow();
  }, 50);
}

function initSqliteSchema(db: SqlJsDatabase): void {
  db.exec(CORE_TABLES_DDL);

  const ensureColumn = (table: string, column: string, definition: string) => {
    const stmt = db.prepare(`PRAGMA table_info(${table})`);
    const cols: Array<{ name: string }> = [];
    try {
      while (stmt.step()) cols.push(stmt.getAsObject() as { name: string });
    } finally {
      stmt.free();
    }
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('certificates', 'course_or_competition', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('certificates', 'style_config', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('recitations', 'pages_count', 'DOUBLE PRECISION NOT NULL DEFAULT 0');

  ensureColumn('center_settings', 'center_display_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('center_settings', 'director_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('center_settings', 'logo_data_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('center_settings', 'logo_deleted', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('center_settings', 'logo_position', "TEXT NOT NULL DEFAULT 'top-center'");
  ensureColumn('center_settings', 'logo_size', 'INTEGER NOT NULL DEFAULT 160');
  ensureColumn('center_settings', 'stamp_label', "TEXT NOT NULL DEFAULT 'ختم مركز العجمي القديم'");
  ensureColumn('center_settings', 'signature_data_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('center_settings', 'certificate_templates', "TEXT NOT NULL DEFAULT '[]'");

  db.exec(`
    UPDATE center_settings
    SET center_display_name = 'مركز العجمي القديم لتعليم وتحفيظ القرآن الكريم والسنة النبوية'
    WHERE center_id = 'ctr-ajami' AND (center_display_name IS NULL OR center_display_name = '');

    INSERT OR IGNORE INTO user_permissions (user_id, permission_key)
    SELECT id, 'manage_students' FROM users WHERE role = 'teacher' AND deleted = 0;
  `);
}

function makeSqliteAdapter(db: SqlJsDatabase): ItqanDb {
  const adapter: ItqanDb = {
    dialect: 'sqlite',
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      try {
        if (params.length > 0) stmt.bind(params as (string | number | Uint8Array | null)[]);
        const rows: T[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return rows;
      } finally {
        stmt.free();
      }
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const rows = await adapter.queryAll<T>(sql, params);
      return rows.length > 0 ? rows[0] : null;
    },
    async runSql(sql: string, params: unknown[] = []): Promise<void> {
      const stmt = db.prepare(sql);
      try {
        if (params.length > 0) stmt.bind(params as (string | number | Uint8Array | null)[]);
        stmt.step();
      } finally {
        stmt.free();
      }
      schedulePersistDb();
    },
    async exec(sql: string): Promise<void> {
      db.exec(sql);
      schedulePersistDb();
    },
    async transaction<T>(fn: (tx: ItqanDb) => Promise<T>): Promise<T> {
      db.exec('BEGIN TRANSACTION');
      try {
        const res = await fn(adapter);
        db.exec('COMMIT');
        persistDbNow();
        return res;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
    async persistNow(): Promise<void> {
      persistDbNow();
    },
  };
  return adapter;
}

async function getLocalSqliteDb(): Promise<ItqanDb> {
  if (sqliteAdapterPromise) return sqliteAdapterPromise;
  sqliteAdapterPromise = (async () => {
    const dataDir = getDataDir();
    const dbPath = path.join(dataDir, 'itqan.sqlite');
    const bakPath = path.join(dataDir, 'itqan.sqlite.bak');

    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const { default: initSqlJs } = await import('sql.js');
    const wasmDirCwd = path.resolve(process.cwd(), 'node_modules/sql.js/dist');
    const wasmDirRoot = path.resolve(ROOT_DIR, 'node_modules/sql.js/dist');
    const wasmDir = fs.existsSync(wasmDirRoot) ? wasmDirRoot : wasmDirCwd;

    const SQL = await initSqlJs({
      locateFile: (file: string) => path.join(wasmDir, file),
    });

    const existingDbExists = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0;
    const restored =
      tryLoadSqliteFile(SQL, dbPath) ||
      tryLoadSqliteFile(SQL, bakPath) ||
      tryLoadSqliteFile(SQL, `${dbPath}.tmp`);

    if (restored) {
      sqliteInstance = restored;
    } else {
      if (existingDbExists) {
        const corruptArchive = `${dbPath}.corrupt.${Date.now()}`;
        try {
          fs.copyFileSync(dbPath, corruptArchive);
          console.error(
            `[ITQAN DB CRITICAL] Existing SQLite file failed integrity check. Preserved copy at ${corruptArchive}`
          );
        } catch {
          // ignore copy error
        }
      }
      sqliteInstance = new SQL.Database();
    }

    initSqliteSchema(sqliteInstance);
    persistDbNow();
    return makeSqliteAdapter(sqliteInstance);
  })().catch((err) => {
    sqliteAdapterPromise = null;
    throw err;
  });
  return sqliteAdapterPromise;
}

let pgFallbackToLocal = false;

export async function getDb(): Promise<ItqanDb> {
  const pgUrl = getExternalPostgresUrl();
  if (pgUrl && !pgFallbackToLocal) {
    try {
      return await getPostgresDb(pgUrl);
    } catch (err) {
      if (isVercelRuntime()) {
        throw err;
      }
      pgFallbackToLocal = true;
      console.warn(
        '[ITQAN DB] External PostgreSQL is unreachable in local/preview environment; using local SQLite instead:',
        err instanceof Error ? err.message : err
      );
    }
  }
  if (isVercelRuntime()) {
    throw new Error(
      'قاعدة البيانات الخارجية غير مهيأة أو رابط الاتصال غير صالح على Vercel. يرجى إضافة متغير البيئة DATABASE_URL أو POSTGRES_URL (PostgreSQL يبدأ بـ postgresql://) في إعدادات المشروع على Vercel.'
    );
  }
  return getLocalSqliteDb();
}

export function getDbPersistenceInfo(): {
  storageMode: 'external_postgres' | 'custom_persistent_dir' | 'local_app_directory';
  isCustomDataDir: boolean;
  dbExists: boolean;
  dbSizeBytes: number;
  lastSavedAt: string | null;
} {
  if (getExternalPostgresUrl() && !pgFallbackToLocal) {
    return {
      storageMode: 'external_postgres',
      isCustomDataDir: true,
      dbExists: true,
      dbSizeBytes: 0,
      lastSavedAt: new Date().toISOString(),
    };
  }
  const dataDir = getDataDir();
  const dbPath = path.join(dataDir, 'itqan.sqlite');
  let dbExists = false;
  let dbSizeBytes = 0;
  let lastSavedAt: string | null = null;
  try {
    if (fs.existsSync(dbPath)) {
      const st = fs.statSync(dbPath);
      dbExists = true;
      dbSizeBytes = st.size;
      lastSavedAt = st.mtime.toISOString();
    }
  } catch {
    // ignore stat error
  }
  const isCustomDataDir = Boolean(process.env.ITQAN_DATA_DIR && process.env.ITQAN_DATA_DIR.trim().length > 0);
  return {
    storageMode: isCustomDataDir ? 'custom_persistent_dir' : 'local_app_directory',
    isCustomDataDir,
    dbExists,
    dbSizeBytes,
    lastSavedAt,
  };
}

export async function getOrCreateSystemMeta(
  db: ItqanDb,
  key: string,
  factory: () => string
): Promise<string> {
  const existing = await db.queryOne<{ value: string }>('SELECT value FROM system_meta WHERE key = ?', [key]);
  if (existing?.value) return existing.value;
  const value = factory();
  await db.runSql(
    'INSERT INTO system_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value]
  );
  await db.persistNow();
  return value;
}

export async function queryAll<T = Record<string, unknown>>(
  db: ItqanDb,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  return db.queryAll<T>(sql, params);
}

export async function queryOne<T = Record<string, unknown>>(
  db: ItqanDb,
  sql: string,
  params: unknown[] = []
): Promise<T | null> {
  return db.queryOne<T>(sql, params);
}

export async function runSql(db: ItqanDb, sql: string, params: unknown[] = []): Promise<void> {
  return db.runSql(sql, params);
}

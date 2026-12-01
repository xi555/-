import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import initSqlJs from 'sql.js';
import type { Database } from 'sql.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.ITQAN_DATA_DIR
  ? path.resolve(process.env.ITQAN_DATA_DIR)
  : path.resolve(ROOT_DIR, 'data');
const DB_PATH = path.join(DATA_DIR, 'itqan.sqlite');
const DB_BAK_PATH = path.join(DATA_DIR, 'itqan.sqlite.bak');

let dbInstance: Database | null = null;
let saveTimer: NodeJS.Timeout | null = null;

function tryLoadDatabaseFile(SQL: Awaited<ReturnType<typeof initSqlJs>>, filePath: string): Database | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size === 0) return null;
    const fileBuffer = fs.readFileSync(filePath);
    const candidate = new SQL.Database(fileBuffer);
    // Sanity probe to verify SQLite header and tables are readable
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

export function getDbPersistenceInfo(): {
  dataDir: string;
  dbPath: string;
  backupPath: string;
  isCustomDataDir: boolean;
  dbExists: boolean;
  dbSizeBytes: number;
  lastSavedAt: string | null;
} {
  let dbExists = false;
  let dbSizeBytes = 0;
  let lastSavedAt: string | null = null;
  try {
    if (fs.existsSync(DB_PATH)) {
      const st = fs.statSync(DB_PATH);
      dbExists = true;
      dbSizeBytes = st.size;
      lastSavedAt = st.mtime.toISOString();
    }
  } catch {
    // ignore stat error
  }
  return {
    dataDir: DATA_DIR,
    dbPath: DB_PATH,
    backupPath: DB_BAK_PATH,
    isCustomDataDir: Boolean(process.env.ITQAN_DATA_DIR && process.env.ITQAN_DATA_DIR.trim().length > 0),
    dbExists,
    dbSizeBytes,
    lastSavedAt,
  };
}

export async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const wasmDirCwd = path.resolve(process.cwd(), 'node_modules/sql.js/dist');
  const wasmDirRoot = path.resolve(ROOT_DIR, 'node_modules/sql.js/dist');
  const wasmDir = fs.existsSync(wasmDirRoot) ? wasmDirRoot : wasmDirCwd;

  const SQL = await initSqlJs({
    locateFile: (file: string) => path.join(wasmDir, file),
  });

  const existingDbExists = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
  const restored =
    tryLoadDatabaseFile(SQL, DB_PATH) ||
    tryLoadDatabaseFile(SQL, DB_BAK_PATH) ||
    tryLoadDatabaseFile(SQL, `${DB_PATH}.tmp`);

  if (restored) {
    dbInstance = restored;
  } else {
    if (existingDbExists) {
      const corruptArchive = `${DB_PATH}.corrupt.${Date.now()}`;
      try {
        fs.copyFileSync(DB_PATH, corruptArchive);
        console.error(
          `[ITQAN DB CRITICAL] Existing SQLite file failed integrity check. Preserved copy at ${corruptArchive}`
        );
      } catch {
        // ignore copy error
      }
    }
    dbInstance = new SQL.Database();
  }

  initSchema(dbInstance);
  persistDbNow();
  return dbInstance;
}

export function persistDbNow(): void {
  if (!dbInstance) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  let data: Uint8Array;
  try {
    data = dbInstance.export();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('busy or locked') || msg.includes('write transactions')) {
      schedulePersistDb();
      return;
    }
    throw err;
  }
  const buf = Buffer.from(data);
  writeFileAtomicFsync(DB_PATH, buf);
  // Maintain an atomic fsynced rolling backup copy to protect against abrupt crashes
  writeFileAtomicFsync(DB_BAK_PATH, buf);
}

export function schedulePersistDb(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistDbNow();
  }, 80);
}

export function getOrCreateSystemMeta(db: Database, key: string, factory: () => string): string {
  const existing = queryOne<{ value: string }>(db, 'SELECT value FROM system_meta WHERE key = ?', [key]);
  if (existing?.value) return existing.value;
  const value = factory();
  runSql(db, 'INSERT OR REPLACE INTO system_meta (key, value) VALUES (?, ?)', [key, value]);
  persistDbNow();
  return value;
}

export function queryAll<T = Record<string, unknown>>(db: Database, sql: string, params: unknown[] = []): T[] {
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
}

export function queryOne<T = Record<string, unknown>>(db: Database, sql: string, params: unknown[] = []): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function runSql(db: Database, sql: string, params: unknown[] = []): void {
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) stmt.bind(params as (string | number | Uint8Array | null)[]);
    stmt.step();
  } finally {
    stmt.free();
  }
  schedulePersistDb();
}

function initSchema(db: Database): void {
  db.exec(`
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
      mem_score REAL NOT NULL DEFAULT 100,
      tajweed_score REAL NOT NULL DEFAULT 100,
      rating TEXT NOT NULL,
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
      progress_percent REAL NOT NULL DEFAULT 0,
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
      total_score REAL NOT NULL DEFAULT 100,
      passing_score REAL NOT NULL DEFAULT 60,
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
      max_score REAL NOT NULL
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
      mem_score REAL NOT NULL DEFAULT 0,
      tajweed_score REAL NOT NULL DEFAULT 0,
      performance_score REAL NOT NULL DEFAULT 0,
      total_score REAL NOT NULL DEFAULT 0,
      percentage REAL NOT NULL DEFAULT 0,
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
      min_score REAL NOT NULL,
      max_score REAL NOT NULL,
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
      completion_percent REAL NOT NULL DEFAULT 0,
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
      passing_score REAL NOT NULL DEFAULT 60,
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
  `);

  // Safe non-destructive additive migrations for existing SQLite databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = queryAll<{ name: string }>(db, `PRAGMA table_info(${table})`);
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('certificates', 'course_or_competition', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('certificates', 'style_config', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('recitations', 'pages_count', 'REAL NOT NULL DEFAULT 0');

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

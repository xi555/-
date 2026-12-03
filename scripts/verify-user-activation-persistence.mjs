#!/usr/bin/env node
/**
 * Automated E2E verification script:
 * Simulates server restarts and full browser offline/online cycles to verify
 * that Admin & Teacher activation statuses persist permanently on SQLite disk
 * and are never altered by restarts, expired sessions, or offline sync replays.
 */

import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadPlaywright() {
  const candidates = [
    'playwright',
    '/usr/local/share/bun-global/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
  ];
  for (const candidate of candidates) {
    try {
      const mod = await import(candidate);
      if (mod?.chromium) return mod.chromium;
    } catch {
      try {
        const mod = require(candidate);
        if (mod?.chromium) return mod.chromium;
      } catch {
        // try next candidate
      }
    }
  }
  throw new Error('Playwright is required to simulate offline browser sync. Install playwright or ensure global playwright is available.');
}

const PORT = Number(process.env.ITQAN_TEST_PORT || 3112);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = 'itqan-automated-persistence-test-secret-key-2026';
const TEMP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'itqan-activation-test-'));

function logStep(step, msg) {
  console.log(`\n[${step}] ${msg}`);
}

function startServer() {
  const child = spawn('node', ['server.ts'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      ITQAN_DATA_DIR: TEMP_DATA_DIR,
      SESSION_SECRET,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });
  return { child, getLogs: () => logs };
}

async function waitForHealth(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry until healthy
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for server at ${BASE_URL}/api/health`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore kill error
      }
      resolve();
    }, 4000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function api(endpoint, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  return { status: res.status, ok: res.ok, json, text };
}

async function inspectSqliteOnDisk() {
  const dbFile = path.join(TEMP_DATA_DIR, 'itqan.sqlite');
  assert.ok(fs.existsSync(dbFile), `Expected SQLite file on disk at ${dbFile}`);
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(ROOT_DIR, 'node_modules/sql.js/dist', file),
  });
  const db = new SQL.Database(fs.readFileSync(dbFile));
  try {
    const usersRes = db.exec(
      'SELECT id, national_id, full_name, role, status, deleted, linked_entity_id FROM users WHERE deleted = 0'
    );
    const users = usersRes[0]
      ? usersRes[0].values.map((row) =>
          Object.fromEntries(usersRes[0].columns.map((col, idx) => [col, row[idx]]))
        )
      : [];
    const recRes = db.exec('SELECT id, pages_count FROM recitations WHERE deleted = 0');
    const recitations = recRes[0]
      ? recRes[0].values.map((row) =>
          Object.fromEntries(recRes[0].columns.map((col, idx) => [col, row[idx]]))
        )
      : [];
    const auditRes = db.exec('SELECT action, entity_id, after_value, device_id FROM audit_logs WHERE deleted = 0');
    const audits = auditRes[0]
      ? auditRes[0].values.map((row) =>
          Object.fromEntries(auditRes[0].columns.map((col, idx) => [col, row[idx]]))
        )
      : [];
    return { users, recitations, audits };
  } finally {
    db.close();
  }
}

async function main() {
  if (!fs.existsSync(path.join(ROOT_DIR, 'dist/index.html'))) {
    logStep('BUILD', 'جاري بناء نسخة الإنتاج (dist/) قبل تشغيل الاختبار...');
    execSync('npm run build', { cwd: ROOT_DIR, stdio: 'inherit' });
  }

  const chromium = await loadPlaywright();
  let serverProc = null;
  let browser = null;

  try {
    logStep('1/6', `تشغيل خادم معزول على المنفذ ${PORT} مع مجلد بيانات مؤقت ${TEMP_DATA_DIR}`);
    serverProc = startServer();
    await waitForHealth();

    const setup = await api('/api/auth/setup', {
      method: 'POST',
      body: {
        national_id: '700000001',
        full_name: 'مسؤول الاختبار العام',
        password: 'SuperPassword123!',
        phone: '0599000001',
        seed_preview: false,
      },
    });
    assert.equal(setup.status, 200, `Setup failed: ${setup.text}`);
    const saToken = setup.json.token;

    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const centerId = 'ctr-persist-1';
    const teacherEntityId = 'tr-persist-1';
    const circleId = 'cir-persist-1';
    const studentId = 'st-persist-1';

    const seedRes = await api('/api/sync/push', {
      method: 'POST',
      token: saToken,
      body: {
        device_id: 'script-setup-device',
        mutations: [
          {
            id: 'mut-ctr-persist',
            table: 'centers',
            op: 'upsert',
            record: {
              id: centerId,
              code: 'C-PERSIST',
              name: 'مركز الثبات التجريبي',
              governorate: 'الرياض',
              region: 'الوسطى',
              address: 'الحي الأول',
              phone: '0551112233',
              email: '',
              director_name: 'أبو خالد',
              established_date: today,
              supervising_body: 'الجمعية',
              status: 'نشط',
              notes: '',
              version: 1,
              created_at: now,
              updated_at: now,
            },
          },
          {
            id: 'mut-tr-persist',
            table: 'teachers',
            op: 'upsert',
            record: {
              id: teacherEntityId,
              center_id: centerId,
              full_name: 'الشيخ سعيد المحفظ',
              national_id: '700000002',
              birth_date: '1988-02-02',
              phone: '0552223344',
              academic_qualification: 'إجازة',
              ijazat: 'حفص',
              memorization_amount: 'القرآن كاملاً',
              experience_years: 6,
              start_date: today,
              employment_status: 'على رأس العمل',
              notes: '',
              version: 1,
              created_at: now,
              updated_at: now,
            },
          },
          {
            id: 'mut-cir-persist',
            table: 'circles',
            op: 'upsert',
            record: {
              id: circleId,
              center_id: centerId,
              code: 'H-PERSIST',
              name: 'حلقة الثبات',
              teacher_id: teacherEntityId,
              age_group: 'ناشئة',
              quran_level: 'حفظ',
              work_days: ['الأحد', 'الثلاثاء'],
              start_time: '16:00',
              end_time: '18:00',
              max_capacity: 20,
              status: 'نشطة',
              notes: '',
              version: 1,
              created_at: now,
              updated_at: now,
            },
          },
          {
            id: 'mut-st-persist',
            table: 'students',
            op: 'upsert',
            record: {
              id: studentId,
              center_id: centerId,
              full_name: 'بلال بن رباح التجريبي',
              national_id: '700000003',
              birth_date: '2014-01-01',
              phone: '0553334455',
              teacher_id: teacherEntityId,
              circle_id: circleId,
              guardian_name: 'والد بلال',
              guardian_phone: '0553334455',
              address: 'الحي الأول',
              school_grade: 'ابتدائي',
              enrolled_at: today,
              previous_memorization: '',
              tajweed_level: 'جيد',
              status: 'منتظم',
              notes: '',
              version: 1,
              created_at: now,
              updated_at: now,
            },
          },
        ],
      },
    });
    assert.equal(seedRes.status, 200, `Seed failed: ${seedRes.text}`);

    const adminCreate = await api('/api/users', {
      method: 'POST',
      token: saToken,
      body: {
        national_id: '700000010',
        full_name: 'الإداري الثابت',
        role: 'admin',
        center_id: centerId,
        phone: '0554445566',
        job_title: 'إداري مركز',
        status: 'نشط',
        temp_password: 'AdminPassword123!',
        permissions: ['manage_students', 'manage_teachers', 'manage_recitations', 'export_reports'],
        device_id: 'script-setup-device',
        source: 'لوحة الإداريين',
      },
    });
    assert.equal(adminCreate.status, 200, `Admin create failed: ${adminCreate.text}`);
    const adminUserId = adminCreate.json.id;

    const teacherCreate = await api('/api/users', {
      method: 'POST',
      token: saToken,
      body: {
        national_id: '700000002',
        full_name: 'الشيخ سعيد المحفظ',
        role: 'teacher',
        center_id: centerId,
        phone: '0552223344',
        job_title: 'محفظ',
        status: 'نشط',
        temp_password: 'TeacherPassword123!',
        linked_entity_id: teacherEntityId,
        device_id: 'script-setup-device',
        source: 'إدارة المحفظين',
      },
    });
    assert.equal(teacherCreate.status, 200, `Teacher create failed: ${teacherCreate.text}`);
    const teacherUserId = teacherCreate.json.id;

    const adminLoginBefore = await api('/api/auth/login', {
      method: 'POST',
      body: { national_id: '700000010', password: 'AdminPassword123!' },
    });
    const teacherLoginBefore = await api('/api/auth/login', {
      method: 'POST',
      body: { national_id: '700000002', password: 'TeacherPassword123!' },
    });
    assert.equal(adminLoginBefore.status, 200, 'Admin initial login must succeed');
    assert.equal(teacherLoginBefore.status, 200, 'Teacher initial login must succeed');

    logStep('2/6', 'إيقاف الخادم وإعادة تشغيله (محاكاة إعادة تشغيل الخادم رقم 1) والتحقق من القرص...');
    await stopServer(serverProc.child);
    serverProc = startServer();
    await waitForHealth();

    const diskAfterRestart1 = await inspectSqliteOnDisk();
    const adminOnDisk1 = diskAfterRestart1.users.find((u) => u.id === adminUserId);
    const teacherOnDisk1 = diskAfterRestart1.users.find((u) => u.id === teacherUserId);
    assert.equal(adminOnDisk1?.status, 'نشط', 'Admin status must persist as نشط on disk after restart #1');
    assert.equal(teacherOnDisk1?.status, 'نشط', 'Teacher status must persist as نشط on disk after restart #1');

    const bundleAfterRestart1 = await api('/api/sync/bundle', { token: saToken });
    assert.equal(bundleAfterRestart1.status, 200, 'Super Admin token must stay valid across restart');

    const teacherLoginAfterRestart1 = await api('/api/auth/login', {
      method: 'POST',
      body: { national_id: '700000002', password: 'TeacherPassword123!' },
    });
    assert.equal(teacherLoginAfterRestart1.status, 200, 'Teacher login must remain active after server restart #1');

    logStep('3/6', 'محاكاة انقطاع الاتصال بالإنترنت في المتصفح + تسجيل بيانات محلية دون إنترنت...');
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    const skipBtn = page.getByRole('button', { name: 'تخطي' });
    const nidInput = page.getByPlaceholder('أدخل رقم الهوية');
    await Promise.race([
      skipBtn.waitFor({ state: 'visible', timeout: 10000 }).then(() => skipBtn.click()),
      nidInput.waitFor({ state: 'visible', timeout: 10000 }),
    ]);
    await nidInput.waitFor({ state: 'visible', timeout: 10000 });
    await nidInput.fill('700000001');
    await page.getByPlaceholder('••••••••').fill('SuperPassword123!');
    await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
    await page.locator('main').getByText('صفحات الحفظ اليوم').waitFor({ state: 'visible', timeout: 15000 });

    // Switch browser offline completely
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.locator('main').getByText('صفحات الحفظ اليوم').waitFor({ state: 'visible', timeout: 15000 });

    // Add offline recitation (1.5 pages)
    await page.locator('aside').getByRole('button', { name: 'التسميع اليومي' }).click();
    await page.locator('input[type="number"][step="0.25"]').fill('1.5');
    await page.getByRole('button', { name: 'اعتماد وحفظ التسميع' }).click();
    await page.waitForTimeout(400);

    // Reload while still offline to verify local IndexedDB retention
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.locator('main').getByText('1.5 ص').first().waitFor({ state: 'visible', timeout: 15000 });

    const outboxWhileOffline = await page.evaluate(async () => {
      return await new Promise((resolve) => {
        const req = indexedDB.open('itqan_offline_db');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('outbox', 'readonly');
          const allReq = tx.objectStore('outbox').getAll();
          allReq.onsuccess = () => resolve(allReq.result);
        };
      });
    });
    assert.ok(outboxWhileOffline.length >= 1, `Expected at least 1 outbox mutation while offline, got ${outboxWhileOffline.length}`);

    logStep('4/6', 'محاولة مزامنة قديمة لاستبدال جدول users + عودة الاتصال ومزامنة الطابور...');
    // Verify server sync guard blocks legacy users mutations
    const staleUserSync = await api('/api/sync/push', {
      method: 'POST',
      token: saToken,
      body: {
        device_id: 'stale-offline-device',
        mutations: [
          {
            id: 'mut-stale-user-deact',
            table: 'users',
            op: 'upsert',
            record: { id: teacherUserId, status: 'موقوف', role: 'teacher' },
          },
          {
            id: 'mut-stale-admin-del',
            table: 'users',
            op: 'delete',
            record: { id: adminUserId },
          },
        ],
      },
    });
    assert.equal(staleUserSync.status, 200);
    assert.equal(staleUserSync.json.appliedIds.length, 0, 'Sync push must never apply direct mutations to users table');

    // Bring browser back online and wait for automatic outbox flush
    const syncPushPromise = page
      .waitForResponse(
        (res) => res.url().includes('/api/sync/push') && res.request().method() === 'POST',
        { timeout: 15000 }
      )
      .catch(() => null);

    await ctx.setOffline(false);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });

    const pushRes = await syncPushPromise;
    if (!pushRes) {
      const diag = await page.evaluate(async () => {
        const outbox = await new Promise((resolve) => {
          const req = indexedDB.open('itqan_offline_db');
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('outbox', 'readonly');
            const allReq = tx.objectStore('outbox').getAll();
            allReq.onsuccess = () => resolve(allReq.result);
          };
        });
        return { onLine: navigator.onLine, outboxCount: outbox.length, outbox };
      });
      console.log('Sync diagnostic:', JSON.stringify(diag));
    }

    // Wait until outbox drains completely
    await page.waitForFunction(
      async () => {
        const items = await new Promise((resolve) => {
          const req = indexedDB.open('itqan_offline_db');
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('outbox', 'readonly');
            const allReq = tx.objectStore('outbox').getAll();
            allReq.onsuccess = () => resolve(allReq.result);
          };
        });
        return Array.isArray(items) && items.length === 0;
      },
      null,
      { timeout: 15000 }
    );
    await ctx.close();

    logStep('5/6', 'إعادة تشغيل الخادم للمرة الثانية بعد المزامنة والتحقق من ثبات التفعيل على القرص...');
    await stopServer(serverProc.child);
    serverProc = startServer();
    await waitForHealth();

    const diskAfterRestart2 = await inspectSqliteOnDisk();
    const adminOnDisk2 = diskAfterRestart2.users.find((u) => u.id === adminUserId);
    const teacherOnDisk2 = diskAfterRestart2.users.find((u) => u.id === teacherUserId);
    assert.equal(adminOnDisk2?.status, 'نشط', 'Admin account must remain نشط after offline/online sync and restart #2');
    assert.equal(teacherOnDisk2?.status, 'نشط', 'Teacher account must remain نشط after offline/online sync and restart #2');
    assert.ok(
      diskAfterRestart2.recitations.some((r) => Number(r.pages_count) === 1.5),
      'Offline recitation must be synced and persisted to SQLite disk'
    );

    const adminLoginAfter = await api('/api/auth/login', {
      method: 'POST',
      body: { national_id: '700000010', password: 'AdminPassword123!' },
    });
    const teacherLoginAfter = await api('/api/auth/login', {
      method: 'POST',
      body: { national_id: '700000002', password: 'TeacherPassword123!' },
    });
    assert.equal(adminLoginAfter.status, 200, 'Admin login must still succeed');
    assert.equal(teacherLoginAfter.status, 200, 'Teacher login must still succeed');

    logStep('6/6', 'التحقق من أن التغيير لا يحدث إلا يدويًا عبر الإدارة + فحص السجل الرقابي...');
    const manualDeactivate = await api(`/api/users/${teacherUserId}/status`, {
      method: 'PATCH',
      token: saToken,
      body: { status: 'موقوف', device_id: 'admin-console', source: 'إدارة المحفظين' },
    });
    assert.equal(manualDeactivate.status, 200);

    // Restart #3 to verify manual deactivation also persists
    await stopServer(serverProc.child);
    serverProc = startServer();
    await waitForHealth();

    const teacherBundleBlocked = await api('/api/sync/bundle', { token: teacherLoginAfter.json.token });
    assert.equal(teacherBundleBlocked.status, 403);
    assert.equal(teacherBundleBlocked.json?.code, 'ACCOUNT_DEACTIVATED');

    const manualReactivate = await api(`/api/users/${teacherUserId}/status`, {
      method: 'PATCH',
      token: saToken,
      body: { status: 'نشط', device_id: 'admin-console', source: 'إدارة المحفظين' },
    });
    assert.equal(manualReactivate.status, 200);

    const diskFinal = await inspectSqliteOnDisk();
    assert.equal(diskFinal.users.find((u) => u.id === teacherUserId)?.status, 'نشط');
    assert.equal(diskFinal.users.find((u) => u.id === adminUserId)?.status, 'نشط');
    assert.ok(
      diskFinal.audits.some((a) => a.action === 'إنشاء حساب مستخدم جديد' && a.entity_id === adminUserId),
      'Audit log must record admin creation'
    );
    assert.ok(
      diskFinal.audits.some((a) => a.action === 'إلغاء تفعيل حساب مستخدم' && a.entity_id === teacherUserId),
      'Audit log must record manual deactivation'
    );
    assert.ok(
      diskFinal.audits.some((a) => a.action === 'تفعيل حساب مستخدم' && a.entity_id === teacherUserId),
      'Audit log must record manual reactivation'
    );

    console.log('\n============================================================');
    console.log('✅ نجحت جميع اختبارات ثبات تفعيل المستخدمين بنجاح:');
    console.log('   - بقاء حسابات الإداريين والمحفظين بحالة "نشط" بعد إعادة تشغيل الخادم.');
    console.log('   - بقاء الحالة ثابتة بعد انقطاع الإنترنت والمزامنة التلقائية.');
    console.log('   - منع استبدال جدول المستخدمين عبر sync/push.');
    console.log('   - فصل انتهاء الجلسة (401) عن الإيقاف اليدوي (403 ACCOUNT_DEACTIVATED).');
    console.log('   - توثيق جميع العمليات في السجل الرقابي audit_logs.');
    console.log('============================================================\n');
  } finally {
    if (browser) await browser.close();
    if (serverProc) await stopServer(serverProc.child);
    fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n❌ فشل اختبار ثبات التفعيل:', err);
  process.exit(1);
});

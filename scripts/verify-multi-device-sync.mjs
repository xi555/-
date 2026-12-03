#!/usr/bin/env node
/**
 * Automated Two-Device Real-Time Cloud Sync Verification Script
 * Tests all 7 mandatory scenarios across two completely isolated browser contexts
 * (Device 1 and Device 2) against an isolated server & SQLite database.
 */

import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  throw new Error('Playwright is required to run two-device browser tests.');
}

const PORT = Number(process.env.ITQAN_SYNC_TEST_PORT || 3115);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = 'itqan-multi-device-sync-secret-2026';
const TEMP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'itqan-sync-test-'));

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

async function loginViaUi(page, nationalId, password) {
  const logs = [];
  page.on('pageerror', (err) => logs.push(`PAGEERROR: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') logs.push(`CONSOLE: ${msg.text()}`);
  });
  page.on('response', (res) => {
    if (res.url().includes('/api/') && res.status() >= 400) {
      logs.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
  const skipBtn = page.getByRole('button', { name: 'تخطي' });
  const nidInput = page.getByPlaceholder('أدخل رقم الهوية');
  await Promise.race([
    skipBtn.waitFor({ state: 'visible', timeout: 10000 }).then(() => skipBtn.click()),
    nidInput.waitFor({ state: 'visible', timeout: 10000 }),
  ]);
  await nidInput.waitFor({ state: 'visible', timeout: 10000 });
  await nidInput.fill(nationalId);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  try {
    await page.locator('main').getByText('صفحات الحفظ اليوم').waitFor({ state: 'visible', timeout: 15000 });
  } catch (err) {
    const bodyText = await page.locator('body').innerText().catch(() => '');
    console.error('[LOGIN DIAG] logs=', logs, 'bodySnippet=', bodyText.slice(0, 500));
    throw err;
  }
}

async function main() {
  if (!fs.existsSync(path.join(ROOT_DIR, 'dist/index.html'))) {
    logStep('BUILD', 'بناء نسخة الإنتاج قبل تشغيل اختبار الجهازين...');
    execSync('npm run build', { cwd: ROOT_DIR, stdio: 'inherit' });
  }

  const chromium = await loadPlaywright();
  let serverProc = null;
  let browser = null;

  const SUPER_NID = '800000001';
  const SUPER_PWD = 'MasterPass2026!';
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const centerId = 'ctr-sync-main';
  const teacherId = 'tr-sync-1';
  const circleId = 'cir-sync-1';
  const initialStudentId = 'std-sync-initial';

  try {
    logStep('SETUP', `تشغيل خادم معزول على المنفذ ${PORT} وتجهيز البيانات الأساسية الموحدة...`);
    serverProc = startServer();
    await waitForHealth();

    const setupRes = await api('/api/auth/setup', {
      method: 'POST',
      body: {
        national_id: SUPER_NID,
        full_name: 'المسؤول الموحد للاختبار',
        password: SUPER_PWD,
        phone: '0599001122',
        seed_preview: false,
      },
    });
    assert.equal(setupRes.status, 200, `Setup failed: ${setupRes.text}`);
    const saToken = setupRes.json.token;

    const pushSeed = await api('/api/sync/push', {
      method: 'POST',
      token: saToken,
      body: {
        device_id: 'initial-cloud-seed',
        mutations: [
          {
            id: 'mut-seed-ctr',
            table: 'centers',
            op: 'upsert',
            record: {
              id: centerId,
              code: 'C-SYNC',
              name: 'مركز الإتقان الموحد',
              governorate: 'الرياض',
              region: 'الوسطى',
              address: 'حي النور',
              phone: '0551112200',
              email: '',
              director_name: 'أحمد العلي',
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
            id: 'mut-seed-tr',
            table: 'teachers',
            op: 'upsert',
            record: {
              id: teacherId,
              center_id: centerId,
              full_name: 'الشيخ عمر المحفظ',
              national_id: '800000002',
              birth_date: '1986-01-01',
              phone: '0551113300',
              academic_qualification: 'إجازة',
              ijazat: 'حفص',
              memorization_amount: 'القرآن كاملاً',
              experience_years: 8,
              start_date: today,
              employment_status: 'على رأس العمل',
              notes: '',
              version: 1,
              created_at: now,
              updated_at: now,
            },
          },
          {
            id: 'mut-seed-cir',
            table: 'circles',
            op: 'upsert',
            record: {
              id: circleId,
              center_id: centerId,
              name: 'حلقة الفرقان الموحدة',
              code: 'H-SYNC-1',
              teacher_id: teacherId,
              substitute_teacher_id: null,
              type: 'حفظ',
              quran_level: 'متوسط',
              work_days: ['الأحد', 'الثلاثاء', 'الخميس'],
              start_time: '16:00',
              end_time: '18:00',
              max_capacity: 25,
              status: 'نشطة',
              notes: '',
              version: 1,
              created_at: now,
              updated_at: now,
            },
          },
          {
            id: 'mut-seed-std0',
            table: 'students',
            op: 'upsert',
            record: {
              id: initialStudentId,
              center_id: centerId,
              full_name: 'طالب سابق موحد',
              national_id: '800000100',
              birth_date: '2013-05-10',
              phone: '0552221100',
              teacher_id: teacherId,
              circle_id: circleId,
              guardian_name: 'والد الطالب',
              guardian_phone: '0552221100',
              address: 'الرياض',
              school_grade: 'ابتدائي',
              enrolled_at: today,
              previous_memorization: 'جزء عم',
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
    assert.equal(pushSeed.status, 200, `Seed push failed: ${pushSeed.text}`);
    assert.equal(pushSeed.json.appliedIds.length, 4);

    browser = await chromium.launch({ headless: true });

    // Create two completely separate BrowserContexts = Device 1 and Device 2
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    // TEST 1: Device 1 login -> pre-existing data loads cleanly (no zero data)
    logStep('TEST 1/7', 'تسجيل الدخول من الجهاز الأول والتحقق من ظهور جميع البيانات...');
    await loginViaUi(page1, SUPER_NID, SUPER_PWD);
    await page1.locator('aside').getByRole('button', { name: 'الطلاب' }).click();
    await page1.locator('main').getByText('طالب سابق موحد').waitFor({ state: 'visible', timeout: 15000 });
    const dev1Id = await page1.evaluate(() => localStorage.getItem('itqan_device_id'));

    // TEST 2: Device 2 (fresh browser context) login with same account -> identical data immediately
    logStep('TEST 2/7', 'تسجيل الدخول بالحساب نفسه من الجهاز الثاني والتحقق من تطابق البيانات...');
    await loginViaUi(page2, SUPER_NID, SUPER_PWD);
    await page2.locator('aside').getByRole('button', { name: 'الطلاب' }).click();
    await page2.locator('main').getByText('طالب سابق موحد').waitFor({ state: 'visible', timeout: 15000 });
    const dev2Id = await page2.evaluate(() => localStorage.getItem('itqan_device_id'));
    assert.notEqual(dev1Id, dev2Id, 'Device 1 and Device 2 must have distinct device IDs');

    // TEST 3: Add student on Device 1 -> appears automatically on Device 2 without page reload
    logStep('TEST 3/7', 'إضافة طالب من الجهاز الأول والتحقق من ظهوره تلقائيًا على الجهاز الثاني...');
    const ADDED_NAME = 'طالب المزامنة الجديد';
    const ADDED_NID = '800000101';
    await page1.getByRole('button', { name: 'إضافة طالب' }).click();
    const modalForm1 = page1.locator('form').filter({ has: page1.getByRole('button', { name: 'حفظ الطالب' }) });
    await modalForm1.locator('input').nth(0).fill(ADDED_NAME);
    await modalForm1.locator('input').nth(1).fill(ADDED_NID);
    await page1.getByRole('button', { name: 'حفظ الطالب' }).click();

    await page1.locator('main').getByText(ADDED_NAME).waitFor({ state: 'visible', timeout: 10000 });
    await page2.locator('main').getByText(ADDED_NAME).waitFor({ state: 'visible', timeout: 15000 });

    // TEST 4: Edit student on Device 2 -> edit reflects automatically on Device 1 without reload
    logStep('TEST 4/7', 'تعديل بيانات الطالب من الجهاز الثاني والتحقق من ظهوره تلقائيًا على الجهاز الأول...');
    const EDITED_NAME = 'طالب المزامنة المعدل من الثاني';
    const studentRow2 = page2.locator('tbody tr', { hasText: ADDED_NAME });
    await studentRow2.locator('button[title="تعديل"]').click();
    const modalForm2 = page2.locator('form').filter({ has: page2.getByRole('button', { name: 'حفظ الطالب' }) });
    await modalForm2.locator('input').nth(0).fill(EDITED_NAME);
    await page2.getByRole('button', { name: 'حفظ الطالب' }).click();

    await page2.locator('main').getByText(EDITED_NAME).waitFor({ state: 'visible', timeout: 10000 });
    await page1.locator('main').getByText(EDITED_NAME).waitFor({ state: 'visible', timeout: 15000 });

    // TEST 5: Record attendance AND recitation on Device 1 -> appears automatically on Device 2
    logStep('TEST 5/7', 'تسجيل حضور وتسميع من الجهاز الأول والتحقق من ظهورهما على الجهاز الثاني...');
    await page1.locator('aside').getByRole('button', { name: 'الحضور والغياب' }).click();
    await page1.locator('main').getByText(EDITED_NAME).waitFor({ state: 'visible', timeout: 10000 });
    await page1.getByRole('button', { name: /حفظ الكشف|تحديث الكشف/ }).click();
    await page1.getByRole('button', { name: 'تحديث الكشف' }).waitFor({ state: 'visible', timeout: 10000 });

    // Check attendance updated automatically on Device 2
    await page2.locator('aside').getByRole('button', { name: 'الحضور والغياب' }).click();
    await page2.getByRole('button', { name: 'تحديث الكشف' }).waitFor({ state: 'visible', timeout: 15000 });

    // Record recitation on Device 1 for EDITED_NAME
    await page1.locator('aside').getByRole('button', { name: 'التسميع اليومي' }).click();
    const studentSelect1 = page1.locator('main form select').first();
    const targetOptionVal = await studentSelect1
      .locator('option', { hasText: EDITED_NAME })
      .getAttribute('value');
    assert.ok(targetOptionVal, 'Expected edited student in recitation selector');
    await studentSelect1.selectOption(targetOptionVal);
    await page1.getByTestId('recitation-pages-count-input').fill('2.5');
    await page1.getByRole('button', { name: 'اعتماد وحفظ التسميع' }).click();
    await page1.locator('main').getByText('2.5 صفحة').first().waitFor({ state: 'visible', timeout: 10000 });

    // Check recitation appeared automatically on Device 2 without page reload
    await page2.locator('aside').getByRole('button', { name: 'التسميع اليومي' }).click();
    const studentSelect2 = page2.locator('main form select').first();
    await studentSelect2.selectOption(targetOptionVal);
    await page2.locator('main').getByText('2.5 صفحة').first().waitFor({ state: 'visible', timeout: 15000 });

    // TEST 6: Page reload on both devices + Logout & Re-login on Device 2 -> persistence check
    logStep('TEST 6/7', 'تحديث الصفحة وإعادة تسجيل الدخول والتأكد من استمرار البيانات وتطابقها...');
    await page1.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page1.locator('aside').getByRole('button', { name: 'الطلاب' }).click();
    await page1.locator('main').getByText(EDITED_NAME).waitFor({ state: 'visible', timeout: 15000 });

    await page2.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
    await page2.locator('aside').getByRole('button', { name: 'الطلاب' }).click();
    await page2.locator('main').getByText(EDITED_NAME).waitFor({ state: 'visible', timeout: 15000 });

    // Logout & Re-login on Device 2
    await page2.locator('aside button[title="تسجيل الخروج"]').click();
    await page2.getByPlaceholder('أدخل رقم الهوية').waitFor({ state: 'visible', timeout: 10000 });
    await page2.getByPlaceholder('أدخل رقم الهوية').fill(SUPER_NID);
    await page2.getByPlaceholder('••••••••').fill(SUPER_PWD);
    await page2.getByRole('button', { name: 'تسجيل الدخول' }).click();
    await page2.locator('main').getByText('صفحات الحفظ اليوم').waitFor({ state: 'visible', timeout: 20000 });
    await page2.locator('aside').getByRole('button', { name: 'الطلاب' }).click();
    await page2.locator('main').getByText(EDITED_NAME).waitFor({ state: 'visible', timeout: 15000 });

    // TEST 7: Offline disconnect -> add record while offline -> reconnect -> sync with zero loss & zero duplicates
    logStep('TEST 7/7', 'اختبار انقطاع الإنترنت وعودته والتحقق من عدم فقدان البيانات أو تكرارها...');
    await ctx1.setOffline(true);
    await page1.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page1.waitForTimeout(300);

    const OFFLINE_NAME = 'طالب أوفلاين آمن';
    const OFFLINE_NID = '800000102';
    await page1.getByRole('button', { name: 'إضافة طالب' }).click();
    const modalFormOffline = page1.locator('form').filter({ has: page1.getByRole('button', { name: 'حفظ الطالب' }) });
    await modalFormOffline.locator('input').nth(0).fill(OFFLINE_NAME);
    await modalFormOffline.locator('input').nth(1).fill(OFFLINE_NID);
    await page1.getByRole('button', { name: 'حفظ الطالب' }).click();
    await page1.locator('main').getByText(OFFLINE_NAME).waitFor({ state: 'visible', timeout: 10000 });

    // Verify mutation queued in Device 1's IndexedDB outbox while offline
    await page1.waitForFunction(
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
        return Array.isArray(items) && items.length >= 1;
      },
      null,
      { timeout: 6000 }
    );

    // Bring Device 1 back online
    await ctx1.setOffline(false);
    await page1.evaluate(() => window.dispatchEvent(new Event('online')));

    // Wait until outbox drains completely on Device 1
    await page1.waitForFunction(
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

    // Wait for offline student to appear automatically on Device 2 without reload
    await page2.locator('main').getByText(OFFLINE_NAME).waitFor({ state: 'visible', timeout: 15000 });

    // Verify exact counts on both devices and on the server API (no duplicates!)
    const serverBundle = await api('/api/sync/bundle', { token: saToken });
    assert.equal(serverBundle.status, 200);
    assert.equal(serverBundle.json.students.length, 3, `Expected 3 unique students on server, got ${serverBundle.json.students.length}`);
    assert.equal(
      serverBundle.json.students.filter((s) => s.full_name === EDITED_NAME).length,
      1,
      'Must have exactly 1 copy of edited student'
    );
    assert.equal(
      serverBundle.json.students.filter((s) => s.full_name === OFFLINE_NAME).length,
      1,
      'Must have exactly 1 copy of offline-queued student'
    );

    const rowCount1 = await page1.locator('tbody tr').count();
    const rowCount2 = await page2.locator('tbody tr').count();
    assert.equal(rowCount1, 3, `Device 1 must display 3 students, got ${rowCount1}`);
    assert.equal(rowCount2, 3, `Device 2 must display 3 students, got ${rowCount2}`);

    console.log('\n============================================================');
    console.log('✅ نجحت جميع اختبارات المزامنة المركزية بين جهازين (7/7):');
    console.log('   1. دخول الجهاز الأول وعرض كامل البيانات دون صفرية.');
    console.log('   2. دخول الجهاز الثاني وعرض نفس البيانات فورًا من السحابة.');
    console.log('   3. إضافة طالب من الجهاز الأول وظهوره تلقائيًا على الجهاز الثاني.');
    console.log('   4. تعديل الطالب من الجهاز الثاني وانعكاسه تلقائيًا على الجهاز الأول.');
    console.log('   5. مزامنة الحضور والتسميع مباشرة بين الجهازين.');
    console.log('   6. بقاء وتطابق البيانات بعد تحديث الصفحة وإعادة تسجيل الدخول.');
    console.log('   7. العمل دون إنترنت والمزامنة عند العودة دون فقدان أو تكرار.');
    console.log('============================================================\n');

    await ctx1.close();
    await ctx2.close();
  } finally {
    if (browser) await browser.close();
    if (serverProc) await stopServer(serverProc.child);
    fs.rmSync(TEMP_DATA_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n❌ فشل اختبار المزامنة بين جهازين:', err);
  process.exit(1);
});

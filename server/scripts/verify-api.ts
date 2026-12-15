import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';
import { createApp } from '../src/index.js';
import { getCairoNow } from '../src/time.js';
import { createAppointmentAtomic } from '../src/bookingEngine.js';
import { getClinicConfig } from '../src/db.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function addDaysCairo(baseDateStr: string, days: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function nextWorkingDate(workingDays: number[], minOffset = 1): string {
  const cairo = getCairoNow();
  for (let offset = minOffset; offset <= 14; offset++) {
    const candidate = addDaysCairo(cairo.date, offset);
    const [y, m, d] = candidate.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (workingDays.includes(dow)) return candidate;
  }
  throw new Error('No working date found within 14 days');
}

function nextClosedDate(workingDays: number[]): string {
  const cairo = getCairoNow();
  for (let offset = 1; offset <= 14; offset++) {
    const candidate = addDaysCairo(cairo.date, offset);
    const [y, m, d] = candidate.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (!workingDays.includes(dow)) return candidate;
  }
  throw new Error('No closed date found within 14 days');
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'egypt-clinic-test-'));
  const dbPath = path.join(tmpDir, 'test-clinic.db');
  const { app, db } = createApp({ dbPath });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('1) Testing /api/health & /api/config...');
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.currency, 'EGP');
    assert.equal(healthJson.timezone, 'Africa/Cairo');

    const cfgRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    const cfg = cfgJson.config;
    const futureWorkingDate = nextWorkingDate(cfg.schedule.workingDays, 2);
    const closedDate = nextClosedDate(cfg.schedule.workingDays);

    console.log('2) Testing patient registration & Egyptian phone validation...');
    const badPhoneRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'أحمد علي', phone: '0501234567', password: 'Password123!' }),
    });
    assert.equal(badPhoneRes.status, 400);

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'أحمد محمود', phone: '+20 100 555 4433', password: 'Password123!' }),
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    const patientToken = regJson.token as string;
    assert.equal(regJson.user.phone, '01005554433');

    console.log('3) Testing booking + exact duplicate 409 + partial interval overlap 409...');
    const b1Res = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${patientToken}`,
      },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup', // 30 min -> 11:00 to 11:30
        customerName: 'أحمد محمود',
        customerPhone: '01005554433',
        notes: 'ألم بالصدر منذ يومين',
        appointmentDate: futureWorkingDate,
        startTime: '11:00',
      }),
    });
    assert.equal(b1Res.status, 201);
    const b1Json = await b1Res.json();
    const b1Id = b1Json.appointment.id as string;
    assert.ok(b1Json.appointment.referenceCode.startsWith('CLN-'));
    assert.ok(b1Json.appointment.whatsappUrl.includes('https://wa.me/20'));

    // Exact duplicate -> 409
    const dupRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'سعيد حسن',
        customerPhone: '01122334455',
        appointmentDate: futureWorkingDate,
        startTime: '11:00',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Partial overlap (11:15 inside 11:00-11:30) -> 409
    const overlapRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-followup',
        customerName: 'منى عادل',
        customerPhone: '01234567890',
        appointmentDate: futureWorkingDate,
        startTime: '11:15',
      }),
    });
    assert.equal(overlapRes.status, 409);

    console.log('4) Testing 10-way concurrent race condition on 12:00...');
    const raceRequests = Array.from({ length: 10 }, (_, idx) =>
      fetch(`${baseUrl}/api/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'human',
          providerId: 'doc-ahmed',
          serviceId: 'h-checkup',
          customerName: `متسابق رقم ${idx + 1}`,
          customerPhone: `0151111111${idx}`,
          appointmentDate: futureWorkingDate,
          startTime: '12:00',
        }),
      })
    );
    const raceResults = await Promise.all(raceRequests);
    const createdCount = raceResults.filter((r) => r.status === 201).length;
    const conflictCount = raceResults.filter((r) => r.status === 409).length;
    assert.equal(createdCount, 1, `Expected strictly 1 winner, got ${createdCount}`);
    assert.equal(conflictCount, 9, `Expected strictly 9 conflicts, got ${conflictCount}`);

    console.log('5) Testing past date, past time today, closed day, and after-hours rejections...');
    const pastRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'عميل قديم',
        customerPhone: '01099887766',
        appointmentDate: '2024-01-10',
        startTime: '11:00',
      }),
    });
    assert.equal(pastRes.status, 400);

    // Past time today via deterministic nowOverride
    const dbCfg = getClinicConfig(db);
    assert.throws(
      () =>
        createAppointmentAtomic(db, dbCfg, {
          mode: 'human',
          providerId: 'doc-sara',
          serviceId: 'h-checkup',
          customerName: 'اختبار وقت منتهي',
          customerPhone: '01099887766',
          appointmentDate: futureWorkingDate,
          startTime: '10:30',
          nowOverride: { date: futureWorkingDate, time: '14:00', minutes: 14 * 60, dayOfWeek: 1 },
        }),
      /قديماً|قديم|منتهٍ/
    );

    const closedRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'عميل يوم إجازة',
        customerPhone: '01099887766',
        appointmentDate: closedDate,
        startTime: '11:00',
      }),
    });
    assert.equal(closedRes.status, 400);

    const afterHoursRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'عميل متأخر',
        customerPhone: '01099887766',
        appointmentDate: futureWorkingDate,
        startTime: '23:00',
      }),
    });
    assert.equal(afterHoursRes.status, 400);

    console.log('6) Testing cancellation releases lock and allows re-booking...');
    const cancelRes = await fetch(`${baseUrl}/api/appointments/${b1Id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${patientToken}` },
    });
    assert.equal(cancelRes.status, 200);

    const rebookRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'عميل جديد بعد الإلغاء',
        customerPhone: '01200001111',
        appointmentDate: futureWorkingDate,
        startTime: '11:00',
      }),
    });
    assert.equal(rebookRes.status, 201);

    console.log('7) Verifying AES-256-GCM encryption in raw SQLite...');
    const inspectDb = new DatabaseSync(dbPath);
    const rawRow = inspectDb
      .prepare('SELECT phone_encrypted, notes_encrypted FROM appointments WHERE id = ?')
      .get(b1Id) as { phone_encrypted: string; notes_encrypted: string };
    assert.ok(!rawRow.phone_encrypted.includes('01005554433'), 'Plaintext phone leaked in SQLite!');
    assert.ok(!rawRow.notes_encrypted.includes('ألم بالصدر'), 'Plaintext notes leaked in SQLite!');
    inspectDb.close();

    console.log('8) Testing Admin login, switching to Vet mode, vet booking & vet anti-overlap...');
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD,
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminJson = await adminLoginRes.json();
    const adminToken = adminJson.token as string;
    assert.equal(adminJson.user.role, 'admin');

    const updatedCfg = structuredClone(cfg);
    updatedCfg.facility.mode = 'vet';
    updatedCfg.facility.clinicName = 'عيادة الرحمة البيطرية';
    const modeSwitchRes = await fetch(`${baseUrl}/api/admin/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ config: updatedCfg }),
    });
    assert.equal(modeSwitchRes.status, 200);

    const vetBookRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'vet',
        providerId: 'vet-omar',
        serviceId: 'v-checkup',
        animalType: 'قطط',
        petName: 'لوزة',
        customerName: 'كريم طارق',
        customerPhone: '01144556677',
        appointmentDate: futureWorkingDate,
        startTime: '13:00',
      }),
    });
    assert.equal(vetBookRes.status, 201);
    const vetBookJson = await vetBookRes.json();
    assert.ok(vetBookJson.appointment.referenceCode.startsWith('VET-'));

    const vetDupRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'vet',
        providerId: 'vet-omar',
        serviceId: 'v-vaccine',
        animalType: 'كلاب',
        customerName: 'طارق نبيل',
        customerPhone: '01077889900',
        appointmentDate: futureWorkingDate,
        startTime: '13:00',
      }),
    });
    assert.equal(vetDupRes.status, 409);

    console.log('ALL SERVER & ANTI-OVERLAP VERIFICATION TESTS PASSED!');
  } finally {
    db.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});

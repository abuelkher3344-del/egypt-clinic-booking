import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

// Deterministic test-only secrets if .env is not present in CI/sandbox
process.env.DATA_ENCRYPTION_KEY ||= crypto.randomBytes(32).toString('hex');
process.env.PHONE_HMAC_KEY ||= 'test-phone-hmac-key-2026-bayan';
process.env.JWT_SECRET ||= 'test-jwt-secret-key-2026-bayan-iso';
process.env.ADMIN_EMAIL ||= 'admin@shifaclinic.eg';
process.env.ADMIN_PASSWORD ||= 'AdminTest@2026!';

import { createApp } from '../src/index.js';
import { getCairoNow, addDaysUtc } from '../src/time.js';
import { createAppointmentAtomic } from '../src/bookingEngine.js';
import { getClinicConfig } from '../src/db.js';
import { decryptField } from '../src/security.js';
import { DEMO_TENANT_ID } from '../src/tenantIsolation.js';

function nextWorkingDate(workingDays: number[], minOffset = 2): string {
  const cairo = getCairoNow();
  for (let offset = minOffset; offset <= 21; offset++) {
    const candidate = addDaysUtc(cairo.date, offset);
    const [y, m, d] = candidate.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (workingDays.includes(dow)) return candidate;
  }
  throw new Error('No working date found');
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bayan-clinic-iso-test-'));
  const { app, tenantManager } = createApp({ dataRoot: tmpDir });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('1) Checking /api/health & /api/config (Demo Portal)...');
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.version, '2.0.0');
    assert.equal(health.tenantId, DEMO_TENANT_ID);

    const cfgRes = await fetch(`${baseUrl}/api/config`);
    const cfgJson = await cfgRes.json();
    const cfg = cfgJson.config;
    const workDate = nextWorkingDate(cfg.schedule.workingDays, 2);
    const holidayDate = nextWorkingDate(cfg.schedule.workingDays, 6);

    console.log('2) Logging in as Super Admin in Demo Portal...');
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD,
      }),
    });
    assert.equal(adminLogin.status, 200);
    const demoAdminToken = (await adminLogin.json()).token as string;

    console.log('3) Provisioning Tenant A (clinic-alpha) and Tenant B (clinic-beta)...');
    const provARes = await fetch(`${baseUrl}/api/tenants/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${demoAdminToken}`,
      },
      body: JSON.stringify({
        tenantId: 'clinic-alpha',
        displayName: 'مركز ألفا التخصصي',
        edition: 'client_online',
        adminEmail: 'alpha@clinic.eg',
        adminPassword: 'AlphaPass@2026',
      }),
    });
    assert.equal(provARes.status, 201);
    const provA = await provARes.json();
    const keyA = provA.rawAccessKey as string;

    const provBRes = await fetch(`${baseUrl}/api/tenants/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${demoAdminToken}`,
      },
      body: JSON.stringify({
        tenantId: 'clinic-beta',
        displayName: 'مركز بيتا البيطري',
        edition: 'client_online',
        adminEmail: 'beta@clinic.eg',
        adminPassword: 'BetaPass@2026',
      }),
    });
    assert.equal(provBRes.status, 201);
    const provB = await provBRes.json();
    const keyB = provB.rawAccessKey as string;

    // Verify physical DB-per-tenant isolation on disk
    assert.ok(fs.existsSync(path.join(tmpDir, 'tenants', 'tenant_demo_portal.db')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'tenants', 'clinic-alpha.db')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'tenants', 'clinic-beta.db')));

    const headersA = { 'Content-Type': 'application/json', 'X-Tenant-Id': 'clinic-alpha', 'X-Tenant-Key': keyA };
    const headersB = { 'Content-Type': 'application/json', 'X-Tenant-Id': 'clinic-beta', 'X-Tenant-Key': keyB };

    // Missing/wrong X-Tenant-Key must fail with 403
    const badKeyRes = await fetch(`${baseUrl}/api/config`, {
      headers: { 'X-Tenant-Id': 'clinic-alpha', 'X-Tenant-Key': 'WRONG-KEY' },
    });
    assert.equal(badKeyRes.status, 403);

    // Login as Tenant A & Tenant B clinic_admin
    const loginA = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ identifier: 'alpha@clinic.eg', password: 'AlphaPass@2026' }),
    });
    assert.equal(loginA.status, 200);
    const tokenA = (await loginA.json()).token as string;

    const loginB = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ identifier: 'beta@clinic.eg', password: 'BetaPass@2026' }),
    });
    assert.equal(loginB.status, 200);
    const tokenB = (await loginB.json()).token as string;

    console.log('4) Testing atomic second-level lock (HH:MM:SS) & 10-way race condition in Tenant A...');
    const apt1Res = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'مريض سري ألفا',
        customerPhone: '01011223344',
        notes: 'ملاحظة طبية سرية خاصة بألفا',
        appointmentDate: workDate,
        startTime: '11:00:30',
      }),
    });
    assert.equal(apt1Res.status, 201);
    const apt1 = (await apt1Res.json()).appointment;
    assert.equal(apt1.startTimeHms, '11:00:30');

    // Exact second duplicate -> 409
    const dupSecRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'مكرر بالثانية',
        customerPhone: '01055667788',
        appointmentDate: workDate,
        startTime: '11:00:30',
      }),
    });
    assert.equal(dupSecRes.status, 409);

    // Partial overlap inside 11:00:30 - 11:30:30 -> 409
    const overlapRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-followup',
        customerName: 'متداخل جزئياً',
        customerPhone: '01233445566',
        appointmentDate: workDate,
        startTime: '11:15:00',
      }),
    });
    assert.equal(overlapRes.status, 409);

    // 10-way concurrent race on 12:00:00
    const race = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        fetch(`${baseUrl}/api/appointments`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            mode: 'human',
            providerId: 'doc-ahmed',
            serviceId: 'h-checkup',
            customerName: `متسابق ${idx + 1}`,
            customerPhone: `0151111111${idx}`,
            appointmentDate: workDate,
            startTime: '12:00:00',
          }),
        })
      )
    );
    assert.equal(race.filter((r) => r.status === 201).length, 1);
    assert.equal(race.filter((r) => r.status === 409).length, 9);

    console.log('5) Testing ZERO cross-tenant leakage (Appointments, Staff, Records, JWT, HKDF, Backups)...');
    // Create staff & medical record in Tenant A
    const stfRes = await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ fullName: 'موظف ألفا السري', jobTitle: 'استقبال', phone: '01099887766' }),
    });
    assert.equal(stfRes.status, 201);

    const recRes = await fetch(`${baseUrl}/api/records`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        recordType: 'medical_record',
        patientName: 'مريض سري ألفا',
        phone: '01011223344',
        payload: { title: 'تشخيص سري', details: 'تقرير طبي خاص بمركز ألفا فقط' },
      }),
    });
    assert.equal(recRes.status, 201);

    // Query Tenant B -> MUST see strictly 0 records from Tenant A!
    const bApts = await (await fetch(`${baseUrl}/api/admin/appointments`, { headers: { ...headersB, Authorization: `Bearer ${tokenB}` } })).json();
    const bStaff = await (await fetch(`${baseUrl}/api/admin/staff`, { headers: { ...headersB, Authorization: `Bearer ${tokenB}` } })).json();
    const bRecs = await (await fetch(`${baseUrl}/api/records`, { headers: { ...headersB, Authorization: `Bearer ${tokenB}` } })).json();
    assert.equal(bApts.appointments.length, 0, 'Cross-tenant appointment leak detected!');
    assert.equal(bStaff.staff.length, 0, 'Cross-tenant staff leak detected!');
    assert.equal(bRecs.records.length, 0, 'Cross-tenant clinical record leak detected!');

    // Using Tenant A JWT against Tenant B -> MUST return 403 and log CROSS_TENANT_ACCESS_DENIED
    const hijackRes = await fetch(`${baseUrl}/api/admin/appointments`, {
      headers: { ...headersB, Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(hijackRes.status, 403);
    const bLogs = await (await fetch(`${baseUrl}/api/admin/audit-logs`, { headers: { ...headersB, Authorization: `Bearer ${tokenB}` } })).json();
    assert.ok(bLogs.logs.some((l: { action: string }) => l.action === 'CROSS_TENANT_ACCESS_DENIED'));

    // Raw SQLite encryption & per-tenant HKDF key isolation proof
    const dbA = new DatabaseSync(path.join(tmpDir, 'tenants', 'clinic-alpha.db'));
    const rawRow = dbA
      .prepare('SELECT phone_encrypted, notes_encrypted FROM appointments WHERE id = ?')
      .get(apt1.id) as { phone_encrypted: string; notes_encrypted: string };
    assert.ok(!rawRow.phone_encrypted.includes('01011223344'));
    assert.ok(!rawRow.notes_encrypted.includes('سرية'));
    // Decrypt with Tenant A succeeds, decrypt with Tenant B THROWS!
    assert.equal(decryptField(rawRow.phone_encrypted, 'clinic-alpha'), '01011223344');
    assert.throws(() => decryptField(rawRow.phone_encrypted, 'clinic-beta'));
    dbA.close();

    // Encrypted backup cross-tenant rejection
    const expRes = await fetch(`${baseUrl}/api/tenant/backup/export`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ passphrase: 'StrongBackupPass@2026' }),
    });
    assert.equal(expRes.status, 200);
    const envelopeA = (await expRes.json()).envelope;

    const impCrossRes = await fetch(`${baseUrl}/api/tenant/backup/import`, {
      method: 'POST',
      headers: { ...headersB, Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ envelope: envelopeA, passphrase: 'StrongBackupPass@2026' }),
    });
    assert.equal(impCrossRes.status, 403);

    const impSelfRes = await fetch(`${baseUrl}/api/tenant/backup/import`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ envelope: envelopeA, passphrase: 'StrongBackupPass@2026' }),
    });
    assert.equal(impSelfRes.status, 200);

    console.log('6) Testing holiday lock, manual slot lock, cancellation & RBAC...');
    const holRes = await fetch(`${baseUrl}/api/schedule/blocks`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ scope: 'facility', kind: 'holiday', dateFrom: holidayDate, dateTo: holidayDate, reason: 'إجازة رسمية' }),
    });
    assert.equal(holRes.status, 201);
    const bookOnHol = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'عميل إجازة',
        customerPhone: '01099887711',
        appointmentDate: holidayDate,
        startTime: '11:00:00',
      }),
    });
    assert.equal(bookOnHol.status, 400);

    // Cancel apt1 -> releases lock -> rebook succeeds
    const cancelRes = await fetch(`${baseUrl}/api/appointments/${apt1.id}/cancel`, {
      method: 'POST',
      headers: { ...headersA, Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(cancelRes.status, 200);

    const rebookRes = await fetch(`${baseUrl}/api/appointments`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        mode: 'human',
        providerId: 'doc-ahmed',
        serviceId: 'h-checkup',
        customerName: 'إعادة حجز بعد الإلغاء',
        customerPhone: '01100001111',
        appointmentDate: workDate,
        startTime: '11:00:30',
      }),
    });
    assert.equal(rebookRes.status, 201);

    // Patient RBAC denial check
    const regPat = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'مراجع اختبار', phone: '01044332211', password: 'Password@123' }),
    });
    assert.equal(regPat.status, 201);
    const patToken = (await regPat.json()).token as string;
    const patDenyAdmin = await fetch(`${baseUrl}/api/admin/audit-logs`, {
      headers: { ...headersA, Authorization: `Bearer ${patToken}` },
    });
    assert.equal(patDenyAdmin.status, 403);

    // Deterministic past time rejection inside engine
    const demoDb = tenantManager.getDatabase(DEMO_TENANT_ID);
    const demoCfg = getClinicConfig(demoDb);
    assert.throws(() =>
      createAppointmentAtomic(demoDb, demoCfg, {
        tenantId: DEMO_TENANT_ID,
        mode: 'human',
        providerId: 'doc-sara',
        serviceId: 'h-checkup',
        customerName: 'وقت منتهي',
        customerPhone: '01099887766',
        appointmentDate: workDate,
        startTime: '10:30:00',
        nowOverride: { date: workDate, time: '14:00', timeHms: '14:00:00', minutes: 840, seconds: 50400, dayOfWeek: 1 },
      })
    );

    console.log('ALL v2.0.0 MULTI-TENANT ISOLATION, HKDF, BACKUP, RBAC & SECOND-LEVEL LOCK TESTS PASSED!');
  } finally {
    tenantManager.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
